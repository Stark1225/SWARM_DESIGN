import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, binding } from './support.ts';
import { connectCodex } from './codex-client.ts';

test(
  'Codex App Server can obtain a PNG and dispatch one demo action through MCP',
  { timeout: 25000 },
  async (t) => {
    const host = await setup(t);
    const { threadId, invoke: call } = await connectCodex(t, host);
    assert.equal((await call('identify', {})).backend, 'demo');
    const { lease_id } = await call('acquire', { ...binding, thread_id: threadId });
    const frame = await call('observe', { lease_id });
    assert.equal(frame.demo.count, 0);
    const action_id = 'codex-smoke';
    const check = await call('act', {
      lease_id,
      action_id,
      frame_id: frame.frame_id,
      action: { type: 'click', x: 512, y: 153 },
    });
    const after = await call('observe', { lease_id });
    assert.equal(after.demo.count, 1);
    assert.equal(after.demo.receipt, check.application_receipt);
    assert.deepEqual(await call('receipt', { lease_id, action_id }), check);
    assert.equal((await call('release', { lease_id })).status, 'released');
    t.diagnostic(
      'Returned a PNG and verified the application receipt ' + check.application_receipt,
    );
  },
);
