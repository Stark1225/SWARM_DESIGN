import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, binding } from './support.ts';
import { sshFixture } from './ssh.ts';

test(
  'OpenSSH rejects an untrusted host or occupied port and connects only to the pinned service',
  { timeout: 30000 },
  async (t) => {
    const host = await setup(t);
    const { open, url, run } = await sshFixture(t, host);
    const other = await setup(t);
    const restricted = await open('rcu-test', { RCU_REMOTE_PORT: new URL(other.url).port });
    assert.match((await run('preflight', [], { RCU_TOKEN: other.token })).err, /unreachable/);
    await restricted.stop();
    await assert.rejects(open('wrong-key'), /ssh_host_key_rejected/);
    await assert.rejects(
      open('rcu-test', { RCU_PORT: new URL(host.url).port }),
      /ssh_port_occupied/,
    );
    const tunnel = await open();
    assert.notEqual(url, host.url);
    assert.equal((await fetch(url + '/v1/identify', { method: 'POST' })).status, 401);
    await tunnel.stop();
    await assert.rejects(fetch(url + '/v1/identify', { method: 'POST' }), /fetch failed/);
  },
);

test(
  'preflight checks the selected environment, exact target and policy without taking a lease',
  { timeout: 30000 },
  async (t) => {
    const host = await setup(t, {
      backend: 'macos',
      target: { bundleId: 'local.swarm.WindowTest', pid: 1234, windowId: 5678 },
    });
    const { open, run } = await sshFixture(t, host);
    const tunnel = await open();
    const expected = { RCU_TARGET: 'local.swarm.WindowTest:1234:5678' };
    const check = (overrides: NodeJS.ProcessEnv = {}) => run('preflight', [], overrides);
    assert.match((await check()).err, /wrong_target/);
    assert.match(
      (await check({ ...expected, RCU_ENV_ID: 'another-mac' })).err,
      /wrong_environment/,
    );
    assert.match(
      (await check({ ...expected, RCU_TARGET: 'local.swarm.WindowTest:1234:5679' })).err,
      /wrong_target/,
    );
    assert.match(
      (await check({ ...expected, RCU_INPUT_POLICY: 'confirm_each' })).err,
      /wrong_policy/,
    );
    assert.match((await check({ ...expected, RCU_TOKEN: 'X'.repeat(32) })).err, /unauthorized/);
    const ok = await check(expected);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.data, {
      status: 'ready',
      backend: 'macos',
      input_policy: 'read_only',
      max_actions: 0,
      ttl_ms: 180000,
    });
    const grant = await host.request('acquire', { ...binding, target: expected.RCU_TARGET });
    assert.equal(grant.status, 200);
    await host.request('release', { lease_id: grant.body.lease_id });
    await tunnel.stop();
    const offline = await check(expected);
    assert.equal(offline.code, 1);
    assert.match(offline.err, /unreachable/);
  },
);

test(
  'an independent client resumes over a new SSH connection and applies just one click',
  { timeout: 30000 },
  async (t) => {
    const host = await setup(t);
    const { open, run } = await sshFixture(t, host);
    const first = await open();
    const check = await run('preflight');
    assert.equal(check.code, 0, check.err);
    assert.equal(check.data.input_policy, 'demo_auto');
    assert.match(
      (await run('smoke', [], { RCU_TARGET: 'local.swarm.WindowTest:1234:5678' })).err,
      /wrong_target/,
    );
    assert.match(
      (await run('two-turn', ['observe'], { RCU_INPUT_POLICY: 'read_only' })).err,
      /wrong_policy/,
    );
    const smoke = await run('smoke');
    assert.equal(smoke.code, 0, smoke.err);
    assert.equal(smoke.data.passed, 3);
    assert.deepEqual(
      smoke.data.rounds.map((row: { count: number }) => row.count),
      [1, 1, 1],
    );
    const turn1 = await run('two-turn', ['observe']);
    assert.equal(turn1.code, 0, turn1.err);
    assert.equal(turn1.data.count, 0);
    await first.stop();
    assert.equal((await run('two-turn', ['status'])).code, 1);
    const second = await open();
    const status = await run('two-turn', ['status']);
    assert.equal(status.data.challenge, turn1.data.challenge);
    assert.equal(status.data.count, 0);
    const turn2 = await run('two-turn', ['click']);
    assert.equal(turn2.code, 0, turn2.err);
    assert.equal(turn2.data.status, 'verified');
    assert.equal(turn2.data.count, 1);
    assert.match(turn2.data.receipt, /^[A-F0-9]{8}$/);
    for (const key of ['env_id', 'run_id', 'thread_id', 'challenge'])
      assert.equal(turn2.data[key], turn1.data[key]);
    assert.match((await run('two-turn', ['click'])).err, /no_session/);
    t.diagnostic('SSH reconnect verified, same task, 0 → 1, receipt ' + turn2.data.receipt);
    await second.stop();
  },
);

test(
  'losing the SSH transport during approval cancels input and leaves a queryable rejection',
  { timeout: 15000 },
  async (t) => {
    const shown = Promise.withResolvers<AbortSignal>();
    const approve = Promise.withResolvers<boolean>();
    const host = await setup(t, {
      approve: async (_request, signal) => {
        shown.resolve(signal);
        return approve.promise;
      },
    });
    const { open } = await sshFixture(t, host);
    const link = await open();
    const { lease_id } = (await link.request('acquire', binding)).body;
    const { frame_id } = (await link.request('observe', { lease_id })).body;
    const key = { lease_id, action_id: 'disconnect' };
    const interrupted = assert.rejects(
      link.request('act', {
        ...key,
        frame_id,
        action: { type: 'click', x: 540, y: 150 },
      }),
      /fetch failed/,
    );
    const signal = await shown.promise;
    await link.stop();
    await interrupted;
    const connected = await open();
    const receipt = (await connected.request('receipt', key)).body;
    assert.equal(signal.aborted, true);
    assert.equal(receipt.status, 'rejected');
    assert.equal(receipt.error, 'request_cancelled');
    approve.resolve(true);
    assert.equal((await connected.request('observe', { lease_id })).body.demo.count, 0);
    assert.equal((await connected.request('release', { lease_id })).body.status, 'released');
    assert.deepEqual((await connected.request('receipt', key)).body, receipt);
  },
);
