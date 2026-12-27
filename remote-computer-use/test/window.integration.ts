import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { connectCodex } from './codex-client.ts';
import { sshFixture } from './ssh.ts';
import { setup, binding } from './support.ts';

// Opt in only. This app is owned by the test, never attached to an existing user window.
test(
  'real macOS window: target a separate process, apply an AX action and verify its own report',
  { timeout: 15000 },
  async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'swarm-window-'));
    const log = join(folder, 'events');
    const done = join(folder, 'done');
    await writeFile(log, '', { mode: 0o600 });
    const launch = spawn(
      '/usr/bin/open',
      ['-n', '-W', '--stdout', log, '.build/WindowTest.app', '--args', done],
      { stdio: ['ignore', 'inherit', 'inherit'] },
    );
    const exit = once(launch, 'close');
    t.after(async () => {
      await writeFile(done, '');
      await exit;
      await rm(folder, { recursive: true, force: true });
    });
    let next = 0;
    async function readEvent() {
      for (let i = 0; i < 100; i++) {
        const lines = (await readFile(log, 'utf8')).split('\n');
        if (lines.length > next + 1) return JSON.parse(lines[next++]!);
        if (launch.exitCode !== null) break;
        await delay(50);
      }
      throw new Error('Native test app did not return its own evidence');
    }
    const first = await readEvent();
    const images = new Map<string, Buffer>();
    assert(first.ready);
    t.diagnostic('Target window key = ' + first.key + ', foreground = ' + first.active);
    const target = {
      pid: first.pid,
      windowId: first.window_id,
      bundleId: 'local.swarm.WindowTest',
    };
    const approvals: string[] = [];
    const host = await setup(t, {
      backend: 'macos',
      target,
      maxActions: 4,
      approve: async ({ action_id }) => {
        approvals.push(action_id);
        return true;
      },
    });
    const expectedTarget = [target.bundleId, target.pid, target.windowId].join(':');
    const ssh = process.env.RCU_TEST_SSH === '1' ? await sshFixture(t, host) : undefined;
    const link = ssh ? await ssh.open() : host;
    if (ssh) {
      const check = await ssh.run('preflight', [], {
        RCU_TARGET: expectedTarget,
        RCU_INPUT_POLICY: 'confirm_each',
      });
      assert.equal(check.code, 0, check.err);
      assert.equal(check.data.status, 'ready');
      t.diagnostic('OpenSSH preflight verified the exact window and input policy.');
    }
    const codex = process.env.RCU_TEST_CODEX === '1' ? await connectCodex(t, link) : undefined;
    const invoke =
      codex?.invoke ?? (async (op: string, args: object) => (await link.request(op, args)).body);
    const info = await invoke('identify', {});
    assert.equal(info.env_id, binding.env_id);
    assert.equal(info.target, expectedTarget);
    const identity = {
      ...binding,
      target: expectedTarget,
      thread_id: codex?.threadId ?? binding.thread_id,
    };
    const { lease_id, expires_at } = await invoke('acquire', { ...identity, observe_first: true });
    assert(lease_id);
    async function capture(name: string) {
      const shot = await invoke('observe', { lease_id });
      assert.equal(shot.error, undefined);
      assert.equal(shot.target, 'local.swarm.WindowTest:' + target.pid + ':' + target.windowId);
      images.set(name, Buffer.from(shot.png_base64, 'base64'));
      return shot;
    }
    const firstTurn = await capture('read-only');
    const denied = await invoke('act', {
      lease_id,
      frame_id: firstTurn.frame_id,
      action_id: 'early',
      action: { type: 'click', x: 240, y: 140 },
    });
    assert.equal(denied.error, 'resume_required');
    const resumed = await invoke('resume', { ...identity, lease_id });
    assert.equal(resumed.expires_at, expires_at);
    assert.equal(resumed.remaining_actions, 4);
    const previous = await capture('initial');
    assert.notEqual(previous.frame_id, firstTurn.frame_id);
    await writeFile(done + '.refresh', '');
    const refreshed = await readEvent();
    assert.equal(refreshed.changed, true);
    assert.notEqual(first.challenge, refreshed.challenge);
    await delay(180);
    const stale = await invoke('act', {
      lease_id,
      frame_id: previous.frame_id,
      action_id: 'stale',
      action: { type: 'click', x: 240, y: 140 },
    });
    assert.equal(stale.error, 'stale_frame');
    assert.deepEqual(approvals, []);
    assert.equal((await invoke('receipt', { lease_id, action_id: 'stale' })).status, 'rejected');
    assert.equal((await invoke('resume', { ...identity, lease_id })).remaining_actions, 4);
    const before = await capture('before');
    const text = 'SWARM · 中文输入测试';
    const filled = await invoke('act', {
      lease_id,
      frame_id: before.frame_id,
      action_id: 'fill',
      action: { type: 'set_text', text, x: 185, y: 220 },
    });
    assert.equal(filled.status, 'applied', filled.error);
    await delay(160);
    const typed = await capture('typed');
    assert.ok(before.png_base64 !== typed.png_base64);
    const press = {
      lease_id,
      frame_id: typed.frame_id,
      action_id: 'press',
      action: { type: 'click', x: 240, y: 140 },
    };
    const response = await invoke('act', press);
    assert.equal(response.status, 'applied', response.error);
    assert.deepEqual(await invoke('act', press), response);
    const seen = await readEvent();
    assert.equal(seen.count, 1);
    assert.equal(seen.note, text);
    assert.notEqual(seen.code, first.challenge);
    assert.match(seen.code, /^[0-9A-F]{8}$/);
    await delay(250);
    const after = await capture('after');
    assert.ok(before.png_base64 !== after.png_base64);
    assert.deepEqual(await invoke('receipt', { lease_id, action_id: 'press' }), response);
    await writeFile(done + '.cover', '');
    assert.equal((await readEvent()).covered, true);
    const covered = await invoke('observe', { lease_id });
    assert.equal(covered.error, undefined);
    const wrongWindow = await invoke('act', {
      lease_id,
      frame_id: covered.frame_id,
      action_id: 'covered',
      action: { type: 'click', x: 240, y: 140 },
    });
    assert.equal(wrongWindow.error, 'window_mismatch', JSON.stringify(wrongWindow));
    assert.deepEqual(approvals, ['fill', 'press']);
    assert.equal((await invoke('resume', { ...identity, lease_id })).remaining_actions, 2);
    assert.equal((await invoke('release', { lease_id })).status, 'released');
    await writeFile(done, '');
    const audit = await readEvent();
    assert.equal(audit.final_count, 1);
    const evidenceDir = ssh ? '.local/ssh-test/window' : '.local/window-test';
    await mkdir(evidenceDir, { recursive: true, mode: 0o700 });
    for (const [name, png] of images) {
      await writeFile(join(evidenceDir, name + '.png'), png, { mode: 0o600 });
    }
    await writeFile(
      join(evidenceDir, 'evidence.json'),
      JSON.stringify(
        {
          via: (codex ? 'Codex App Server + MCP' : 'HTTP JSON') + (ssh ? ' + OpenSSH' : ''),
          backend: 'macos',
          env_id: info.env_id,
          run_id: binding.run_id,
          target_app: target.bundleId,
          initial: 0,
          first_turn_input: denied.error,
          same_lease: resumed.lease_id === lease_id,
          initial_challenge: first.challenge,
          challenge_after_refresh: refreshed.challenge,
          stale_frame: stale.error,
          covered: wrongWindow.error,
          repeated_press_request: true,
          count: audit.final_count,
          receipt: seen.code,
          text_observed: seen.note === text,
        },
        null,
        2,
      ) + '\n',
      { mode: 0o600 },
    );
    t.diagnostic('Independent application receipt ' + seen.code + ', count ' + seen.count);
  },
);
