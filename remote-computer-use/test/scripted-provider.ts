import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';

type DocumentBinding = { task_id: string; thread_id: string; env_id: string; target: string };
type Item = {
  type: string;
  role?: string;
  content?: Array<{ text: string }>;
  output?: string | Array<{ text: string }>;
};

// Each response is derived from what the CLI actually sent, without retaining a transcript.
// The second CLI process must restore the lease, first observation and first answer itself.
function next(input: Item[], enabled: string[], document?: DocumentBinding) {
  function call(name: string, args: object) {
    const tool = (document ? 'swarm_' : 'rcu_') + name;
    assert(enabled.includes(tool), 'Not enabled: ' + tool);
    return {
      type: 'function_call',
      name: tool,
      namespace: 'mcp__swarm_rcu',
      arguments: JSON.stringify(args),
      call_id: 'call_' + randomUUID(),
    };
  }
  function answer(data: object) {
    return {
      type: 'message',
      role: 'assistant',
      phase: 'final_answer',
      content: [{ type: 'output_text', text: JSON.stringify(data) }],
    };
  }
  const replies = input
    .filter((v) => v.type === 'function_call_output')
    .map((v) => {
      const text = typeof v.output === 'string' ? v.output : v.output?.[0]?.text;
      assert(text?.includes('{'), 'Expected structured tool output');
      return JSON.parse(text!.slice(text!.indexOf('{')));
    });
  const [info, grant, first, , fresh, act, , last] = replies;
  const previous = input.find((v) => v.role === 'assistant');
  if (document) {
    if (!info) return call('identify', {});
    assert.equal(info.env_id, document.env_id);
    assert.equal(info.target, document.target);
    assert.equal(info.kind, 'textedit_sample');
    if (!grant) return call('submit', { ...document, kind: info.kind });
    assert.equal(grant.status, 'awaiting_confirmation');
    assert.equal(grant.initial, 'empty');
    if (!enabled.includes('swarm_resume')) return answer(grant);
    assert(previous?.content?.[0]?.text, 'The first turn was not restored');
    assert.deepEqual(JSON.parse(previous.content[0].text), grant);
    const { task_id, thread_id, env_id, target } = grant;
    const restored = { task_id, thread_id, env_id, target };
    assert.deepEqual(restored, document);
    if (replies.length === 2) return call('resume', restored);
    assert.equal(first.status, 'passed');
    if (replies.length === 3) return call('status', restored);
    assert.equal(replies.length, 4);
    assert.deepEqual(replies[3], first);
    return answer(first);
  }
  const second = enabled.includes('rcu_resume');
  assert.equal(enabled.includes('rcu_act'), second);
  if (second) {
    assert(previous && first && grant, 'Original CLI context not recovered');
    assert.equal(JSON.parse(previous.content![0]!.text).challenge, first.demo.challenge);
  }
  if (!info) return call('identify', {});
  const binding = {
    env_id: 'lab',
    target: 'demo-counter',
    run_id: 'counter-test',
    thread_id: 'counter-chat',
  };
  if (!grant) return call('acquire', { ...binding, observe_first: true });
  const lease = { lease_id: grant.lease_id };
  if (!first) return call('observe', lease);
  const challenge = first.demo.challenge;
  if (!second) return answer({ challenge, count: first.demo.count });
  const key = { ...lease, action_id: 'plus-one' };
  switch (replies.length) {
    case 3:
      return call('resume', { ...binding, ...lease });
    case 4:
      return call('observe', lease);
    case 5:
      return call('act', {
        ...key,
        frame_id: fresh.frame_id,
        action: { type: 'click', x: 540, y: 150 },
      });
    case 6:
      return call('receipt', key);
    case 7:
      return call('observe', lease);
    case 8:
      return call('release', lease);
    case 9:
      return answer({ challenge, count: last.demo.count, receipt: act.application_receipt });
    default:
      throw Error('Unexpected CLI tool sequence');
  }
}

export async function scriptedProvider(t: TestContext, token: string, document?: DocumentBinding) {
  let failure: unknown;
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/responses') {
      res.writeHead(404).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = Buffer.concat(chunks).toString();
      assert(!payload.includes(token) && !req.headers.authorization, 'Unexpected credentials');
      if (document) assert(!/png_base64|lease_id|frame_id|SWARM-[A-F0-9]{12}/.test(payload));
      const body = JSON.parse(payload);
      const tools = body.tools.find((v: { name: string }) => v.name === 'mcp__swarm_rcu');
      const item = next(
        body.input,
        tools.tools.map((v: { name: string }) => v.name),
        document,
      );
      const id = 'resp_' + randomUUID();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const msg of [
        { type: 'response.created', response: { id, status: 'in_progress' } },
        { type: 'response.output_item.added', output_index: 0, item },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id, status: 'completed', output: [item] } },
      ])
        res.write('event: ' + msg.type + '\ndata: ' + JSON.stringify(msg) + '\n\n');
      res.end();
    } catch (err) {
      failure = err;
      res.writeHead(400).end('Unexpected protocol request');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  return {
    config: [
      'model_provider="fixture"',
      'model="fixture-model"',
      'model_providers.fixture.name="Local scripted test"',
      'model_providers.fixture.base_url="http://127.0.0.1:' + addr.port + '/v1"',
      'model_providers.fixture.wire_api="responses"',
      'model_providers.fixture.request_max_retries=0',
      'model_providers.fixture.stream_max_retries=0',
    ],
    check() {
      if (failure) throw failure;
    },
  };
}
