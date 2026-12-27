import assert from 'node:assert/strict';
import { test } from 'node:test';
import { httpClient } from './support.ts';
import { temporaryHost } from './accept-support.ts';

test(
  'the dedicated host ignores normal credentials, requires a staged demo and removes its pairing on stop',
  { timeout: 8000 },
  async (t) => {
    const { url, ordinary, request, child, pair, finished } = await temporaryHost(t);
    assert.equal((await httpClient(url, ordinary).request('identify')).status, 401);
    const { body: info } = await request('identify');
    assert.equal(info.env_id, 'demo-' + pair.session);
    assert.equal(info.backend, 'demo');
    assert.equal(info.target, 'demo-counter');
    assert.deepEqual(info.actions, ['click']);
    assert.equal(info.max_actions, 1);
    const bind = {
      env_id: info.env_id,
      run_id: 'round-1',
      thread_id: 'trial',
      target: info.target,
    };
    assert.equal((await request('acquire', bind)).body.error, 'acceptance_scope');
    const grant = await request('acquire', { ...bind, observe_first: true });
    assert.equal(grant.status, 200);
    const { lease_id } = grant.body;
    const frame = (await request('observe', { lease_id })).body;
    assert.equal(frame.demo.count, 0);
    const denied = await request('act', {
      lease_id,
      action_id: 'early',
      frame_id: frame.frame_id,
      action: { type: 'click', x: 540, y: 150 },
    });
    assert.equal(denied.body.error, 'acceptance_scope');
    child.kill('SIGINT');
    const { report } = await finished();
    assert.equal(report.status, 'cancelled');
    assert.deepEqual(report.rounds, []);
  },
);

test(
  'the temporary host expires while waiting without an operator or an active client',
  { timeout: 6000 },
  async (t) => {
    const { finished } = await temporaryHost(t, 1);
    const { report, code } = await finished();
    assert.equal(report.status, 'expired');
    assert.notEqual(code, 0);
  },
);

test(
  'only the resumed MCP turn can press the demo button, with no typing or second action',
  { timeout: 8000 },
  async (t) => {
    const { url, token, pair, request, finished } = await temporaryHost(t);
    let sequence = 0;
    async function call(op: string, args: object) {
      const response = await fetch(url + '/mcp', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++sequence,
          method: 'tools/call',
          params: { name: 'rcu_' + op, arguments: args },
        }),
      });
      const json = await response.json();
      return json.result.structuredContent;
    }
    const binding = {
      env_id: 'demo-' + pair.session,
      run_id: 'round-1',
      thread_id: 'bound',
      target: 'demo-counter',
    };
    const params = { ...binding, observe_first: true };
    assert.equal(
      (await request('acquire', { ...params, target: 'local.swarm.WindowTest:2:3' })).body.error,
      'acceptance_scope',
    );
    assert.equal((await call('acquire', params)).error, 'acceptance_scope');
    const { lease_id } = (await request('acquire', params)).body;
    const initial = (await request('observe', { lease_id })).body;
    assert.equal(initial.demo.count, 0);
    assert.equal(
      (await request('resume', { ...binding, lease_id })).body.error,
      'acceptance_scope',
    );
    assert.equal(
      (await call('resume', { ...binding, thread_id: 'wrong', lease_id })).error,
      'binding_mismatch',
    );
    assert.equal((await call('resume', { ...binding, lease_id })).remaining_actions, 1);
    const ready = await call('observe', { lease_id });
    const req = { lease_id, frame_id: ready.frame_id, action_id: 'test' };
    for (const action of [
      { type: 'set_text', x: 200, y: 320, text: 'disabled' },
      { type: 'click', x: 400, y: 100 },
    ]) {
      assert.equal((await call('act', { ...req, action })).error, 'acceptance_scope');
    }
    const action = { type: 'click', x: 540, y: 150 };
    const applied = await call('act', { ...req, action });
    assert.equal(applied.status, 'applied');
    assert.equal(
      (await call('act', { ...req, action, action_id: 'again' })).error,
      'acceptance_scope',
    );
    assert.deepEqual(await call('receipt', { lease_id, action_id: 'test' }), applied);
    assert.equal((await call('observe', { lease_id })).demo.count, 1);
    assert.equal((await call('release', { lease_id })).status, 'released');
    const next = (await request('acquire', { ...params, run_id: 'round-2' })).body;
    await request('release', { lease_id: next.lease_id });
    const { report } = await finished();
    assert.equal(report.status, 'cancelled');
    assert.equal(report.rounds.length, 1);
    assert.equal(report.rounds[0].receipt, applied.application_receipt);
  },
);

test(
  'terminal hangup revokes the Mac pair and leaves only a cancelled report',
  { timeout: 6000 },
  async (t) => {
    const { child, finished } = await temporaryHost(t);
    child.kill('SIGHUP');
    const { report } = await finished();
    assert.equal(report.status, 'cancelled');
    assert.deepEqual(report.rounds, []);
  },
);
