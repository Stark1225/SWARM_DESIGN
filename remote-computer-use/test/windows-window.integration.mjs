// Real desktop opt-in. Only start and interact with the synthetic WindowTest application.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Computer } from '../src/computer.ts';
import { prepareWindow } from '../scripts/operator.mjs';
import { startPractice } from '../scripts/practice-window.mjs';
import { windowConversation } from './window-conversation.mjs';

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
    assert.deepEqual(await finish(), {
      observations: 3,
      writes: 0,
      clicks: 0,
      queriedApplied: 0,
      rejected: 0,
      unknown: 0,
      processing: 0,
    });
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
      { switchAway: true },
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
    assert.deepEqual(await finish(), {
      observations: 4,
      writes: 1,
      clicks: 1,
      queriedApplied: 2,
      rejected: 0,
      unknown: 0,
      processing: 0,
    });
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
    assert.deepEqual(await finish(), {
      observations: 3,
      writes: 0,
      clicks: 0,
      queriedApplied: 0,
      rejected: 1,
      unknown: 0,
      processing: 0,
    });
  },
);

async function focusTest(t, options) {
  const sample = await startPractice();
  const machine = new Computer({
    backend: 'macos',
    envId: 'focus-test',
    target: sample.target,
    maxActions: 2,
    ...options,
  });
  t.after(async () => {
    machine.revoke();
    await sample.close();
  });
  const binding = {
    env_id: 'focus-test',
    run_id: 'focus',
    thread_id: 'test',
    target: (await machine.call('identify', {})).target,
  };
  const { lease_id } = await machine.call('acquire', { ...binding, observe_first: true });
  const observe = (signal) => machine.call('observe', { lease_id }, signal);
  const resume = () => machine.call('resume', { ...binding, lease_id });
  const release = () => machine.call('release', { lease_id });
  const action = (frame) => {
    const id = { lease_id, action_id: 'single-input' };
    const request = {
      ...id,
      frame_id: frame.frame_id,
      action: { type: 'set_text', text: 'SWARM 中文测试', x: 185, y: 220 },
    };
    return {
      act: () => machine.call('act', request),
      receipt: () => machine.call('receipt', id),
    };
  };
  return { observe, resume, release, action };
}

test(
  'a background target never asks for approval or spends input budget, even when its app has another instance',
  { timeout: 20000 },
  async (t) => {
    let approvals = 0;
    const { observe, resume, release, action } = await focusTest(t, {
      approve: async () => {
        approvals++;
        return true;
      },
    });
    await observe();
    await resume();
    const other = await startPractice();
    t.after(() => other.close());
    const frame = await observe();
    const { act, receipt } = action(frame);
    for (let i = 0; i < 2; ++i) await assert.rejects(act(), /not_foreground/);
    assert.equal(approvals, 0);
    const proof = await receipt();
    assert.equal(proof.status, 'rejected');
    assert.equal(proof.error, 'not_foreground');
    assert.equal((await resume()).remaining_actions, 2);
    assert((await observe()).png_base64 === frame.png_base64);
    await release();
  },
);

test(
  'resumed observation waits for the selected Mac window, then returns a fresh frame before approval',
  { timeout: 20000 },
  async (t) => {
    let prompts = 0;
    let approvals = 0;
    const { observe, resume, release, action } = await focusTest(t, {
      prepareInput: async (target, signal) => {
        prompts++;
        return prepareWindow(target, signal);
      },
      approve: async () => {
        approvals++;
        return false;
      },
    });
    const other = await startPractice();
    t.after(() => other.close());
    const before = await observe();
    assert.equal(prompts, 0, 'first turn remains observation-only');
    await resume();
    const [next] = await Promise.all([
      observe(),
      (async () => {
        await delay(1200);
        assert.equal(prompts, 1);
        assert.equal(approvals, 0);
        await assert.rejects(resume(), /busy/);
        await other.close();
      })(),
    ]);
    assert.equal(next.target, before.target);
    assert.notEqual(next.frame_id, before.frame_id);
    assert(next.png_base64 !== before.png_base64);
    assert.equal(approvals, 0);
    const { act, receipt } = action(next);
    await assert.rejects(act(), /approval_denied/);
    assert.equal(approvals, 1);
    assert.equal((await receipt()).status, 'rejected');
    assert.equal((await resume()).remaining_actions, 1);
    await release();
  },
);

test(
  'cancelling a focus wait or releasing its lease dismisses the notice and invalidates old frames',
  { timeout: 20000 },
  async (t) => {
    let prompts = 0;
    let approvals = 0;
    const completed = [];
    const { observe, resume, release, action } = await focusTest(t, {
      prepareInput: (target, signal) => {
        prompts++;
        const dialog = prepareWindow(target, signal);
        completed.push(dialog);
        return dialog;
      },
      approve: async () => {
        approvals++;
        return true;
      },
    });
    const old = await observe();
    await resume();
    const other = await startPractice();
    t.after(() => other.close());
    const cancel = new AbortController();
    const waiting = assert.rejects(observe(cancel.signal), /request_cancelled/);
    await delay(800);
    assert.equal(prompts, 1);
    cancel.abort();
    await waiting;
    assert.equal(await completed[0], false);
    await assert.rejects(action(old).act(), /stale_frame/);
    assert.equal((await resume()).remaining_actions, 2);
    const again = assert.rejects(observe(), /lease_gone/);
    await delay(800);
    assert.equal(prompts, 2);
    assert.equal((await release()).status, 'released');
    await again;
    assert.equal(await completed[1], false);
    assert.equal(approvals, 0);
  },
);

test(
  'a positive focus response cannot substitute for the selected foreground window',
  { timeout: 20000 },
  async (t) => {
    let prompts = 0;
    const { observe, resume, release } = await focusTest(t, {
      prepareInput: async () => {
        prompts++;
        return true;
      },
      approve: async () => false,
    });
    const other = await startPractice();
    t.after(() => other.close());
    await observe();
    await resume();
    await assert.rejects(observe(), /not_foreground/);
    assert.equal(prompts, 1);
    assert.equal((await resume()).remaining_actions, 2);
    await release();
  },
);

test(
  'changing focus during approval prevents input even when the operator accepted',
  { timeout: 20000 },
  async (t) => {
    let approvals = 0;
    let prompts = 0;
    const { observe, resume, release, action } = await focusTest(t, {
      prepareInput: async () => {
        prompts++;
        return false;
      },
      approve: async () => {
        approvals++;
        const other = await startPractice();
        t.after(() => other.close());
        return true;
      },
    });
    await observe();
    await resume();
    const frame = await observe();
    assert.equal(prompts, 0);
    const { act, receipt } = action(frame);
    await assert.rejects(act(), /not_foreground/);
    assert.equal(approvals, 1);
    const proof = await receipt();
    assert.equal(proof.error, 'not_foreground');
    assert.equal(proof.status, 'rejected');
    assert.equal((await resume()).remaining_actions, 1);
    await release();
  },
);
