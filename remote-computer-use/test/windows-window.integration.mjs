// Real desktop opt-in. Only start and interact with the synthetic WindowTest application.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { connectCodex } from './codex-client.ts';
import { windowsSSH } from './windows-ssh.mjs';
import { runHost } from '../scripts/accept-host.ts';
import { startPractice } from '../scripts/practice-window.mjs';
import { openMac, checkChat } from '../windows/connection.mjs';
import { readPair, pairCode, prepare, cliOptions } from '../windows/portable.mjs';

function windows() {
  const app = JSON.parse(
    execFileSync('.build/rcu-driver', ['windows', 'local.swarm.WindowTest'], { encoding: 'utf8' }),
  );
  assert(!app.error, app.error);
  return app.windows;
}

test(
  'practice mode starts an independent Mac application, pins its window and closes only its process',
  { timeout: 25000 },
  async (t) => {
    const sample = await startPractice();
    t.after(() => sample.close());
    const { target } = sample;
    assert.equal(target.bundleId, 'local.swarm.WindowTest');
    assert.equal(sample.signal.aborted, false);
    const matches = (item) => item.pid === target.pid && item.window_id === target.windowId;
    assert(windows().some(matches));
    await sample.close();
    assert(sample.signal.aborted);
    assert(!windows().some(matches));
  },
);

test(
  'the Mac approval preview waits for the operator and closes on cancellation without applying input',
  { timeout: 20000 },
  async (t) => {
    const { approveWindow } = await import('../scripts/operator.mjs');
    const { NativeDesktop } = await import('../src/native.ts');
    const sample = await startPractice();
    const desktop = new NativeDesktop('macos', sample.target);
    t.after(async () => {
      desktop.close();
      await sample.close();
    });
    const frame = await desktop.observe();
    const stop = new AbortController();
    const intent = {
      target: frame.target,
      action: { type: 'set_text', text: '演示文本', x: 188, y: 220 },
    };
    let settled = false;
    const pending = approveWindow(intent, stop.signal, frame.png_base64).finally(() => {
      settled = true;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert(!settled, 'a visible native prompt must wait for a decision');
    } finally {
      stop.abort();
    }
    assert.equal(await pending, false);
    const again = await desktop.observe();
    assert(frame.png_base64 === again.png_base64);
  },
);

test('the native Mac window picker fails closed when its app is absent', () => {
  const data = JSON.parse(
    execFileSync('.build/rcu-driver', ['pick-window', 'local.swarm.MissingTestTarget'], {
      encoding: 'utf8',
    }),
  );
  assert.deepEqual(data, { error: 'target_unavailable' });
});

async function windowConversation(t, approve) {
  const root = await mkdtemp(join(tmpdir(), 'SWARM 窗口 '));
  const sample = await startPractice();
  const { target } = sample;
  const ready = Promise.withResolvers();
  const stop = new AbortController();
  const events = [];
  const task = runHost(
    {
      dir: root,
      port: 0,
      ttl: 55,
      mode: 'window',
      window: approve ? { target, policy: 'confirm_each', approve } : { target },
      ssh: {
        host: '192.168.1.20',
        port: 22,
        user: 'operator',
        key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
      },
      signal: AbortSignal.any([stop.signal, sample.signal]),
      onChatStep: (name, n) => events.push([name, n]),
    },
    ready.resolve,
  );
  t.after(async () => {
    stop.abort();
    await sample.close();
    await task;
    await rm(root, { recursive: true, force: true });
  });
  const event = await Promise.race([
    ready.promise,
    task.then(() => {
      throw Error('window host not ready');
    }),
  ]);
  const pair = await readPair(event.pair, pairCode(await readFile(event.pair, 'utf8')));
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
  const first = await capture();
  const click = { type: 'click', x: 240, y: 140 };
  const early = await invoke('act', {
    lease_id,
    frame_id: first.frame_id,
    action_id: 'early',
    action: click,
  });
  assert.equal(early.error, 'resume_required');
  const grant = await invoke('resume', { ...bind, lease_id });
  assert.equal(grant.remaining_actions, approve ? 2 : 0);
  const before = await capture();
  assert.notEqual(first.frame_id, before.frame_id);
  const finish = async () => {
    assert.equal((await invoke('release', { lease_id })).status, 'released');
    assert.equal((await task).status, 'released');
    assert(events.every(([name, n]) => typeof name === 'string' && n === undefined));
    assert.equal(events.at(-1)[0], 'release');
    await assert.rejects(readFile(event.pair), { code: 'ENOENT' });
    await assert.rejects(link.http('identify'));
  };
  return { before, capture, finish, invoke, lease_id, click, events };
}

test(
  'Windows pairing through offline Codex and SSH only returns the chosen PNG in read-only mode',
  { timeout: 40000 },
  async (t) => {
    const { before, capture, finish, invoke, lease_id, click, events } =
      await windowConversation(t);
    const reply = await invoke('act', {
      lease_id,
      frame_id: before.frame_id,
      action_id: 'denied',
      action: click,
    });
    assert.equal(reply.error, 'read_only');
    assert(before.png_base64 === (await capture()).png_base64);
    assert(!events.some(([op]) => op === 'act'));
    await finish();
  },
);

test(
  'the practice app receives Chinese text and one click, each bound to a separate approved screenshot',
  { timeout: 40000 },
  async (t) => {
    const previews = [];
    const typed = { type: 'set_text', text: 'SWARM 中文测试', x: 185, y: 220 };
    const allowed = [typed, { type: 'click', x: 240, y: 140 }];
    const { before, capture, finish, invoke, lease_id, click, events } = await windowConversation(
      t,
      async (intent, signal, image) => {
        assert.match(intent.target, /^local\.swarm\.WindowTest:/);
        assert(!signal.aborted);
        assert.deepEqual(intent.action, allowed[previews.length]);
        previews.push(image);
        return true;
      },
    );
    async function apply(frame, action_id, action) {
      const request = { lease_id, frame_id: frame.frame_id, action_id, action };
      const reply = await invoke('act', request);
      assert.equal(reply.status, 'applied', reply.error);
      assert(previews.at(-1) === frame.png_base64);
      assert.deepEqual(await invoke('receipt', { lease_id, action_id }), reply);
      await delay(220);
      const next = await capture();
      assert(frame.png_base64 !== next.png_base64);
      return next;
    }
    const middle = await apply(before, 'write-chinese', typed);
    const final = await apply(middle, 'one-click', click);
    const excess = await invoke('act', {
      lease_id,
      frame_id: final.frame_id,
      action_id: 'no-budget',
      action: click,
    });
    assert.equal(excess.error, 'action_limit');
    assert.equal(previews.length, 2);
    assert.equal(events.filter(([op]) => op === 'act').length, 2);
    await finish();
    const dir = join('.local', 'windows-window-test');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const [name, image] of Object.entries({ before, typed: middle, after: final })) {
      await writeFile(join(dir, name + '.png'), Buffer.from(image.png_base64, 'base64'), {
        mode: 0o600,
      });
    }
  },
);

test(
  'denial in a Mac window reaches Codex, returns a rejected receipt and changes no pixels',
  { timeout: 40000 },
  async (t) => {
    let requests = 0;
    const { before, capture, finish, invoke, lease_id, click } = await windowConversation(
      t,
      async () => {
        requests++;
        return false;
      },
    );
    const id = { lease_id, action_id: 'do-not-click' };
    const denied = await invoke('act', { ...id, frame_id: before.frame_id, action: click });
    assert.equal(denied.error, 'approval_denied');
    assert.equal((await invoke('receipt', id)).status, 'rejected');
    assert.equal(requests, 1);
    assert(before.png_base64 === (await capture()).png_base64);
    await finish();
  },
);
