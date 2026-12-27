// Real loopback OpenSSH, portable Windows client logic and an isolated, offline Codex CLI.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareWindow } from '../scripts/operator.mjs';
import { connectCodex } from './codex-client.ts';
import { windowsSSH } from './windows-ssh.mjs';
import { runHost } from '../scripts/accept-host.ts';
import { startPractice } from '../scripts/practice-window.mjs';
import { openMac, checkChat } from '../windows/connection.mjs';
import { readPair, pairCode, prepare, cliOptions } from '../windows/portable.mjs';

export async function windowConversation(
  t,
  approve,
  { switchAway = false, target: external } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'SWARM 窗口 '));
  const sample = external ? undefined : await startPractice();
  const target = external ?? sample.target;
  const ready = Promise.withResolvers();
  const stop = new AbortController();
  const events = [];
  const task = runHost(
    {
      dir: root,
      port: 0,
      ttl: 55,
      mode: 'window',
      window: approve
        ? { target, policy: 'confirm_each', approve, prepareInput: prepareWindow }
        : { target },
      ssh: {
        host: '192.168.1.20',
        port: 22,
        user: 'operator',
        key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
      },
      signal: sample ? AbortSignal.any([stop.signal, sample.signal]) : stop.signal,
      onChatStep: (name, n) => events.push([name, n]),
    },
    ready.resolve,
  );
  t.after(async () => {
    stop.abort();
    await sample?.close();
    await task;
    await rm(root, { recursive: true, force: true });
  });
  const event = await Promise.race([
    ready.promise,
    task.then(() => {
      throw Error('window host not ready');
    }),
  ]);
  const raw = await readFile(event.pair, 'utf8');
  if (target.document) assert(!raw.includes(target.document));
  const pair = await readPair(event.pair, pairCode(raw));
  assert.equal(pair.target, [target.bundleId, target.pid, target.windowId].join(':'));
  const host = { url: 'http://127.0.0.1:' + pair.port, token: pair.token };
  let link;
  t.after(async () => {
    await link?.close();
  });
  const ssh = await windowsSSH(t, host);
  link = await openMac({ ...pair, ssh: ssh.ssh }, ssh.options, stop.signal);
  await checkChat(link, pair);
  const options = await prepare(root, { LOCALAPPDATA: root, PATH: process.env.PATH });
  const cli = cliOptions(options, { pair, port: link.port });
  const client = await connectCodex(
    t,
    { url: 'http://127.0.0.1:' + link.port, token: pair.token },
    cli.args,
  );
  const invoke = client.invoke;
  const id = await invoke('identify');
  assert.equal(id.target, pair.target);
  assert.equal(id.input_policy, approve ? 'confirm_each' : 'read_only');
  const bind = {
    env_id: id.env_id,
    target: id.target,
    run_id: 'window-test',
    thread_id: client.threadId,
  };
  const { lease_id } = await invoke('acquire', { ...bind, observe_first: true });
  assert(lease_id);
  const capture = async () => {
    const shot = await invoke('observe', { lease_id });
    assert.equal(shot.error, undefined);
    assert.equal(shot.target, pair.target);
    assert.equal(shot.demo, undefined);
    assert(shot.png_base64.startsWith('iVBORw0KGgo'));
    return shot;
  };
  const other = switchAway ? await startPractice() : undefined;
  if (other) t.after(() => other.close());
  const first = await capture();
  const click = { type: 'click', x: 240, y: 140 };
  const early = await invoke('act', {
    lease_id,
    frame_id: first.frame_id,
    action_id: 'early',
    action: target.document ? { type: 'set_text', text: 'blocked', x: 1, y: 1 } : click,
  });
  assert.equal(early.error, 'resume_required');
  const resume = () => invoke('resume', { ...bind, lease_id });
  const grant = await resume();
  assert.equal(grant.remaining_actions, approve ? (target.document ? 1 : 2) : 0);
  const [before] = await Promise.all([capture(), other && delay(1200).then(() => other.close())]);
  if (other) assert(first.png_base64 !== before.png_base64);
  assert.notEqual(first.frame_id, before.frame_id);
  const finish = async () => {
    assert.deepEqual(await invoke('release', { lease_id }), { status: 'released' });
    const result = await task;
    assert.equal(result.status, 'released');
    assert(events.every(([name, n]) => typeof name === 'string' && n === undefined));
    assert.equal(events.at(-1)[0], 'release');
    await assert.rejects(readFile(event.pair), { code: 'ENOENT' });
    await assert.rejects(link.http('identify'));
    return result.windowSummary;
  };
  return { before, capture, finish, invoke, lease_id, click, events, resume };
}
