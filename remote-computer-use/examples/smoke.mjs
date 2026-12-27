// Standalone client. No project imports, npm packages or model key required.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// These standalone clients only talk to the caller's loopback, including when --use-env-proxy is set.
for (const key of ['NO_PROXY', 'no_proxy']) {
  process.env[key] = [process.env[key], '127.0.0.1'].filter(Boolean).join(',');
}

const { RCU_TOKEN, RCU_ENV_ID, RCU_PORT = '7821' } = process.env;
if (!RCU_TOKEN || !RCU_ENV_ID)
  throw Error('Set RCU_ENV_ID and RCU_TOKEN through a secure environment.');
if ((process.env.RCU_TARGET ?? 'demo-counter') !== 'demo-counter') throw Error('wrong_target');
if ((process.env.RCU_INPUT_POLICY ?? 'demo_auto') !== 'demo_auto') throw Error('wrong_policy');
if (!/^[1-9][0-9]{0,4}$/.test(RCU_PORT) || Number(RCU_PORT) > 65535)
  throw Error('Invalid RCU_PORT');

async function call(op, params = {}) {
  const res = await fetch('http://127.0.0.1:' + RCU_PORT + '/v1/' + op, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + RCU_TOKEN },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw Error(op + ' failed: ' + res.status + ' ' + data.error);
  return data;
}

const info = await call('identify');
assert.equal(info.version, '1');
assert.equal(info.env_id, RCU_ENV_ID, 'Environment mismatch. Aborting.');
assert.equal(info.backend, 'demo', 'This client is restricted to the private demo.');
assert.equal(info.target, 'demo-counter');
assert.equal(info.input_policy, 'demo_auto', 'Smoke test requires automated demo input.');
const rounds = [];
for (let i = 0; i < 3; i++) {
  const lease = await call('acquire', {
    env_id: RCU_ENV_ID,
    target: 'demo-counter',
    run_id: randomUUID(),
    thread_id: 'smoke-' + i,
  });
  const { lease_id } = lease;
  try {
    const frame = await call('observe', { lease_id });
    assert.equal(frame.target, 'demo-counter');
    assert.equal(frame.demo.count, 0);
    assert.match(frame.demo.challenge, /^[0-9A-F]{8}$/);
    assert.equal(
      Buffer.from(frame.png_base64, 'base64').subarray(0, 8).toString('hex'),
      '89504e470d0a1a0a',
    );

    const action_id = randomUUID();
    const cmd = {
      lease_id,
      frame_id: frame.frame_id,
      action_id,
      action: { type: 'click', x: 540, y: 150 },
    };
    const result = await call('act', cmd);
    assert.equal(result.status, 'applied');
    // Simulate retrying a lost response; this must not produce a second input.
    assert.deepEqual(await call('act', cmd), result);
    assert.deepEqual(await call('receipt', { lease_id, action_id }), result);
    const end = await call('observe', { lease_id });
    assert.equal(end.demo.count, 1);
    assert.equal(end.demo.receipt, result.application_receipt);
    assert.equal(end.demo.challenge, null);
    assert.ok(frame.png_base64 !== end.png_base64);
    rounds.push({
      challenge: frame.demo.challenge,
      receipt: end.demo.receipt,
      count: end.demo.count,
    });
  } finally {
    await call('release', { lease_id });
  }
}
assert.equal(new Set(rounds.map((r) => r.challenge)).size, 3);
console.log(JSON.stringify({ passed: rounds.length, rounds }, null, 2));
