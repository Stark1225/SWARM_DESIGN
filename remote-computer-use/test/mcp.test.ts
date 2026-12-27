import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { setup, binding } from './support.ts';

test('an MCP client discovers the seven operations and can resume a lease over JSON', async (t) => {
  const { url, token, request } = await setup(t);
  const client = new Client({ name: 'integration-client', version: '1' });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  async function call(params: { name: string; arguments: Record<string, unknown> }) {
    return CallToolResultSchema.parse(await client.callTool(params));
  }
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(), [
    'rcu_acquire',
    'rcu_act',
    'rcu_identify',
    'rcu_observe',
    'rcu_receipt',
    'rcu_release',
    'rcu_resume',
  ]);
  const fail = await call({ name: 'rcu_acquire', arguments: { ...binding, env_id: 'wrong' } });
  assert.equal(fail.isError, true);
  assert.deepEqual(fail.structuredContent, { error: 'wrong_environment' });
  const lease = await call({ name: 'rcu_acquire', arguments: { ...binding, observe_first: true } });
  const lease_id = lease.structuredContent?.lease_id;
  assert.equal(typeof lease_id, 'string');
  if (process.platform === 'darwin') {
    const view = await call({ name: 'rcu_observe', arguments: { lease_id } });
    assert.ok(view.content[1]?.type === 'image');
    assert.equal(view.content[1].mimeType, 'image/png');
    assert.equal(view.structuredContent?.png_base64, undefined);
    const identity = { lease_id, ...binding, target: 'demo-counter' };
    const first = await call({ name: 'rcu_resume', arguments: { ...identity, run_id: 'wrong' } });
    assert.equal(first.structuredContent?.error, 'binding_mismatch');
    const resumed = await call({ name: 'rcu_resume', arguments: identity });
    assert.equal(resumed.structuredContent?.remaining_actions, 1);
    const second = await request('observe', { lease_id });
    assert.notEqual(second.body.frame_id, view.structuredContent?.frame_id);
    const action_id = 'from-mcp';
    const action = await call({
      name: 'rcu_act',
      arguments: {
        lease_id,
        action_id,
        frame_id: second.body.frame_id,
        action: { type: 'click', x: 530, y: 146 },
      },
    });
    assert.equal(action.structuredContent?.status, 'applied');
    assert.deepEqual(
      (await request('receipt', { lease_id, action_id })).body,
      action.structuredContent,
    );
  }
  assert.equal((await request('release', { lease_id })).body.status, 'released');
});
