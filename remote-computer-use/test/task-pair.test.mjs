import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHost } from '../scripts/accept-host.ts';
import { httpClient } from './support.ts';
import {
  readPair,
  pairCode,
  parsePair,
  chatScope,
  connectionPrompt,
  cliOptions,
} from '../windows/portable.mjs';
import { checkChat } from '../windows/connection.mjs';
import { createLink } from '../examples/accept-link.mjs';

const ssh = {
  host: '192.168.1.20',
  port: 22,
  user: 'operator',
  key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
};
const target = {
  bundleId: 'com.apple.TextEdit',
  pid: 720,
  windowId: 820,
  document: 'SWARM-' + 'A'.repeat(12) + '.txt',
};
const task = {
  target,
  approve: async () => false,
  inspect: () => assert.fail('No document access in preflight'),
  saved: async () => assert.fail('No disk access in preflight'),
};

async function pairHost(t) {
  const dir = await mkdtemp(join(tmpdir(), 'SWARM task '));
  const stop = new AbortController();
  const ready = Promise.withResolvers();
  const run = runHost(
    { dir, mode: 'task', task, port: 0, ttl: 12, ssh, signal: stop.signal },
    ready.resolve,
  );
  t.after(async () => {
    stop.abort();
    await run.catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const event = await Promise.race([ready.promise, run.then(() => assert.fail('not ready'))]);
  const raw = await readFile(event.pair, 'utf8');
  const pair = JSON.parse(raw);
  return {
    event,
    raw,
    pair,
    stop,
    run,
    ...httpClient('http://127.0.0.1:' + pair.port, pair.token),
  };
}

test('task pairing pins one new TextEdit document, has no desktop routes and cleans up after cancellation', async (t) => {
  const { event, raw, pair, request, stop, run } = await pairHost(t);
  assert.match(event.pair, /Swarm-Task-.*\.pair\.json$/);
  assert(!raw.includes(target.document));
  assert.equal(pair.mode, 'task');
  assert.equal(pair.format, 'swarm-windows-v3');
  assert.equal(pair.kind, 'textedit_sample');
  assert.equal(pair.max_actions, 1);
  assert.equal(pair.input_policy, 'confirm_each');
  assert.equal(pair.target, 'com.apple.TextEdit:720:820');
  assert.equal((await request('acquire')).status, 404);
  assert.equal((await request('tasks/identify')).body.env_id, 'task-' + pair.session);
  stop.abort();
  assert.equal((await run).status, 'cancelled');
  await assert.rejects(readFile(event.pair), { code: 'ENOENT' });
});

test('Windows pins v3 policy, checks both protocols and offers only the two-stage task conversation', async (t) => {
  const { event, raw, pair, stop } = await pairHost(t);
  assert.deepEqual(await readPair(event.pair, pairCode(raw)), pair);
  assert.deepEqual(chatScope(pair), {
    env_id: 'task-' + pair.session,
    backend: 'macos',
    target: pair.target,
    kind: 'textedit_sample',
    input_policy: 'confirm_each',
    max_actions: 1,
  });
  assert.match(connectionPrompt(pair), /SWARM 文档任务.*一次/s);
  assert.match(connectionPrompt(pair), /不.*截图/);
  const { args } = cliOptions({ env: {} }, { pair, port: 6001 });
  const lines = args.join('\n');
  assert.match(lines, /tool_timeout_sec=330/);
  assert.match(
    lines,
    /swarm_submit.*awaiting_confirmation.*swarm_resume.*swarm_status.*swarm_cancel.*swarm_finish/s,
  );
  assert(!lines.includes(pair.token));
  assert.doesNotMatch(lines, /rcu_act|rcu_observe/);
  const link = createLink({
    pair,
    port: pair.port,
    signal: stop.signal,
    alive: () => true,
    close: async () => {},
  });
  await checkChat(link, pair);
  const live = await link.tool('identify');
  for (const extra of [
    { kind: 'other' },
    { actions: ['set_text', 'click'] },
    { max_actions: 2 },
    { target: 'com.apple.TextEdit:720:821' },
  ]) {
    await assert.rejects(
      checkChat({ ...link, tool: async () => ({ ...live, ...extra }) }, pair),
      /wrong_policy|wrong_target/,
    );
  }
  for (const extra of [
    { format: 'swarm-windows-v2' },
    { mode: 'window' },
    { kind: 'other' },
    { input_policy: 'read_only' },
    { max_actions: 2 },
    { target: 'com.other:1:2' },
    { target: 'com.apple.TextEdit:1:4294967296' },
    { text: 'custom' },
    { document: 'file.txt' },
  ]) {
    assert.throws(() => parsePair(JSON.stringify({ ...pair, ...extra })), /invalid_pair/);
  }
});

test('the host refuses a mixed task and desktop or a task with no fixed file, readback or local approval', async () => {
  const base = { mode: 'task', task, port: 0, ttl: 5, ssh };
  for (const overrides of [
    { window: { target } },
    { mode: 'chat' },
    { task: undefined },
    { ssh: undefined },
    ...[
      { target: { ...target, document: undefined } },
      { target: { ...target, bundleId: 'com.other' } },
      { saved: null },
      { approve: undefined },
      { inspect: 'bad' },
    ].map((values) => ({ task: { ...task, ...values } })),
  ]) {
    await assert.rejects(
      runHost({ ...base, ...overrides }, () => assert.fail('not a valid scope')),
      /configuration/,
    );
  }
});

test('a caller cannot promote incomplete evidence or a report from another conversation to success', async () => {
  const { readReport } = await import('../examples/swarm-task.mjs');
  const binding = {
    task_id: 'one',
    thread_id: 'thread',
    env_id: 'task-demo',
    target: 'com.apple.TextEdit:123:456',
  };
  const ok = {
    ...binding,
    kind: 'textedit_sample',
    expires_at: Date.now() + 9000,
    status: 'passed',
    initial: 'empty',
    body: 'matched',
    receipt: 'applied',
    save: 'saved',
    release: 'released',
  };
  assert.deepEqual(readReport(ok, binding), ok);
  for (const bad of [
    { status: 'fake' },
    { save: 'pending' },
    { receipt: 'unknown' },
    { release: 'revoked' },
    { body: 'unchecked' },
    { initial: 'unchecked' },
    { error: 'save_pending' },
    { thread_id: 'other' },
    { png_base64: 'raw' },
  ]) {
    assert.throws(() => readReport({ ...ok, ...bad }, binding), /invalid_report/);
  }
});
