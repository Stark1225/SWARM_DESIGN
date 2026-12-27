import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Receipts } from '../src/receipts.ts';
import { runHost } from '../scripts/accept-host.ts';
import { httpClient } from './support.ts';
import { readPair, pairCode } from '../windows/portable.mjs';

const ssh = {
  host: '192.168.1.20',
  port: 22,
  user: 'operator',
  key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
};
const target = { bundleId: 'local.swarm.WindowTest', pid: 123, windowId: 401 };

async function start(t, window, onWindowError) {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-pair-'));
  const stop = new AbortController();
  const ready = Promise.withResolvers();
  const task = runHost(
    { dir, port: 0, ttl: 10, mode: 'window', ssh, window, signal: stop.signal, onWindowError },
    ready.resolve,
  );
  t.after(async () => {
    stop.abort();
    await task;
    await rm(dir, { recursive: true, force: true });
  });
  const event = await Promise.race([
    ready.promise,
    task.then(() => {
      throw Error('not ready');
    }),
  ]);
  const raw = await readFile(event.pair, 'utf8');
  const pair = await readPair(event.pair, pairCode(raw));
  return {
    file: event.pair,
    pair,
    task,
    stop,
    ...httpClient('http://127.0.0.1:' + event.port, pair.token),
  };
}

test('Mac single-window pairing is read-only by default and cannot redirect to a second target', async (t) => {
  const { file, pair, request } = await start(t, { target });
  assert.match(file, /Mac-Window-Read-.*\.pair\.json$/);
  assert.equal(pair.mode, 'window');
  assert.equal(pair.target, 'local.swarm.WindowTest:123:401');
  assert.equal(pair.input_policy, 'read_only');
  assert.equal(pair.max_actions, 0);
  const { body: id } = await request('identify');
  assert.equal(id.backend, 'macos');
  assert.equal((await request('summary')).status, 404);
  assert.equal((await request('windowSummary')).status, 404);
  assert.equal(id.env_id, 'window-' + pair.session);
  assert.equal(id.input_policy, 'read_only');
  assert.equal(id.target, pair.target);
  assert.deepEqual(id.actions, []);
  const bind = { run_id: 'task', thread_id: 'conversation', env_id: id.env_id, target: id.target };
  for (const wrong of [
    'demo-counter',
    'local.swarm.WindowTest:123:402',
    'local.swarm.WindowTest:124:401',
  ]) {
    assert.equal((await request('acquire', { ...bind, target: wrong })).body.error, 'wrong_target');
  }
  const { body: grant } = await request('acquire', bind);
  assert(grant.lease_id);
  assert.deepEqual((await request('release', { lease_id: grant.lease_id })).body, {
    status: 'released',
  });
});

test('a real-window pair rejects missing approval, unknown policies and mixed mode options before sharing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-invalid-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = { dir, ssh, ttl: 1, port: 0, mode: 'window', window: { target } };
  let published = false;
  for (const change of [
    { window: { target, policy: 'confirm_each' } },
    { window: { target, policy: 'disabled' } },
    { window: { target, policy: 'read_only', approve: async () => true } },
    { window: { target, policy: 'confirm_each', approve: 'yes' } },
    { window: { target, policy: 'read_only', prepareInput: async () => true } },
    { window: { target, policy: 'confirm_each', approve: async () => true, prepareInput: 'yes' } },
    { mode: 'chat' },
    { mode: 'other' },
    { ssh: undefined },
    { window: undefined },
    { window: { target: { ...target, windowId: 0 } } },
  ]) {
    await assert.rejects(
      runHost({ ...config, ...change }, () => {
        published = true;
      }),
      /configuration/,
    );
  }
  assert.equal(published, false);
});

test('confirmed pairs force an observation and resume before acting and end after release', async (t) => {
  const { request, file, task, pair } = await start(t, {
    target,
    policy: 'confirm_each',
    approve: async () => false,
  });
  assert.match(file, /Mac-Window-Confirm-.*\.pair\.json$/);
  assert.equal(pair.input_policy, 'confirm_each');
  assert.equal(pair.max_actions, 2);
  const { body: id } = await request('identify');
  assert.equal(id.input_policy, 'confirm_each');
  assert.deepEqual(id.actions, ['click', 'set_text']);
  const bind = { run_id: 'task', thread_id: 'conversation', env_id: id.env_id, target: id.target };
  const {
    body: { lease_id },
  } = await request('acquire', { ...bind, observe_first: false });
  assert(lease_id);
  assert.equal((await request('resume', { ...bind, lease_id })).body.error, 'observation_required');
  assert.equal((await request('release', { lease_id })).body.status, 'released');
  assert.equal((await task).status, 'released');
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  await assert.rejects(request('acquire', bind));
});

test('Mac window diagnostics report only a failure code, never a token, lease or user text', async (t) => {
  const events = [];
  const { request, token } = await start(
    t,
    { target, policy: 'confirm_each', approve: async () => false },
    (...args) => events.push(args),
  );
  const { body: id } = await request('identify');
  const {
    body: { lease_id },
  } = await request('acquire', {
    env_id: id.env_id,
    target: id.target,
    run_id: 'test',
    thread_id: 'test',
  });
  const denied = await request('act', {
    lease_id,
    frame_id: 'f14791a0-819e-4601-88b6-cef5e3464187',
    action_id: 'private',
    action: { type: 'set_text', text: token, x: 0, y: 0 },
  });
  assert.equal(denied.body.error, 'resume_required');
  assert.deepEqual(events, [['resume_required']]);
});

test('local totals count a successful receipt only once and only when queried after completion', () => {
  const receipts = new Receipts();
  const write = {
    lease_id: 'private-lease',
    action_id: 'private-write',
    frame_id: 'private-frame',
    action: { type: 'set_text', text: 'private-text', x: 1, y: 1 },
  };
  const press = { ...write, action_id: 'private-click', action: { type: 'click', x: 2, y: 2 } };
  const first = receipts.begin(write);
  assert.equal(receipts.lookup(write).status, 'processing');
  first.body.status = 'applied';
  assert.equal(receipts.replay(write).status, 'applied');
  assert.equal(receipts.localSummary().queriedApplied, 0);
  receipts.begin(press).body.status = 'applied';
  assert.deepEqual(receipts.lookup(write), {
    action_id: write.action_id,
    frame_id: write.frame_id,
    status: 'applied',
  });
  receipts.lookup(write);
  receipts.replay(press);
  assert.deepEqual(receipts.localSummary(), {
    writes: 1,
    clicks: 1,
    queriedApplied: 1,
    rejected: 0,
    unknown: 0,
    processing: 0,
  });
  receipts.lookup(press);
  assert.equal(receipts.localSummary().queriedApplied, 2);
});

test('local totals keep rejected, unknown and unfinished actions separate from applied input', () => {
  const receipts = new Receipts();
  for (const status of ['rejected', 'unknown', 'processing']) {
    const request = {
      lease_id: 'private',
      action_id: status,
      frame_id: 'private-frame',
      action: { type: 'click', x: 0, y: 0 },
    };
    receipts.begin(request).body.status = status;
    receipts.lookup(request);
    receipts.lookup(request);
  }
  assert.deepEqual(receipts.localSummary(), {
    writes: 0,
    clicks: 0,
    queriedApplied: 0,
    rejected: 1,
    unknown: 1,
    processing: 1,
  });
});
