// Opt-in, offline. The only eligible window is this test's own fresh, private TextEdit sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNewTextEdit } from './textedit-fixture.mjs';
import { mkdtemp, stat, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectTextEdit, sampleText, waitForDocumentSave } from '../scripts/textedit.mjs';
import { prepareWindow } from '../scripts/operator.mjs';
import { runHost } from '../scripts/accept-host.ts';
import { openMac, checkChat } from '../windows/connection.mjs';
import { readPair, pairCode, prepare, cliOptions } from '../windows/portable.mjs';
import { connectCodex } from './codex-client.ts';
import { windowsSSH } from './windows-ssh.mjs';

test(
  'a single task crosses OpenSSH and offline Codex, verifies a real TextEdit autosave, and closes on acknowledgement',
  { timeout: 365000 },
  withNewTextEdit(async (t, { target, path }) => {
    const root = await mkdtemp(join(tmpdir(), 'SWARM 任务 '));
    const ready = Promise.withResolvers();
    const stop = new AbortController();
    const events = [];
    let approvals = 0;
    const expected = [target.bundleId, target.pid, target.windowId].join(':');
    const task = runHost(
      {
        dir: root,
        port: 0,
        ttl: 350,
        mode: 'task',
        signal: stop.signal,
        ssh: {
          host: '192.168.1.20',
          port: 22,
          user: 'operator',
          key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
        },
        task: {
          target,
          inspect: inspectTextEdit,
          saved: waitForDocumentSave,
          prepareInput: prepareWindow,
          onUpdate: (state) => events.push(state),
          approve: async (intent, signal, preview) => {
            assert.equal(++approvals, 1);
            assert.equal(intent.target, expected);
            assert.equal(intent.action.type, 'set_text');
            assert.equal(intent.action.text, sampleText);
            assert(preview.startsWith('iVBORw0KGgo'));
            assert.equal(inspectTextEdit(target), 'empty');
            assert.equal((await stat(path)).size, 0);
            return !signal.aborted;
          },
        },
      },
      ready.resolve,
    );
    let link;
    t.after(async () => {
      stop.abort();
      await link?.close();
      await task;
      await rm(root, { recursive: true, force: true });
    });
    const event = await Promise.race([
      ready.promise,
      task.then(() => assert.fail('host not ready')),
    ]);
    const raw = await readFile(event.pair, 'utf8');
    assert(!raw.includes(target.document));
    const pair = await readPair(event.pair, pairCode(raw));
    assert.equal(pair.mode, 'task');
    assert.equal(pair.target, expected);
    const host = { url: 'http://127.0.0.1:' + pair.port, token: pair.token };
    const ssh = await windowsSSH(t, host);
    link = await openMac({ ...pair, ssh: ssh.ssh }, ssh.options, stop.signal);
    await checkChat(link, pair);
    const options = await prepare(root, { LOCALAPPDATA: root, PATH: process.env.PATH });
    const cli = cliOptions(options, { pair, port: link.port });
    const { threadId, invoke } = await connectCodex(
      t,
      { url: 'http://127.0.0.1:' + link.port, token: pair.token },
      cli.args,
      'swarm',
    );
    const info = await invoke('identify');
    assert.equal(info.env_id, 'task-' + pair.session);
    const scope = {
      task_id: 'test-document',
      thread_id: threadId,
      env_id: info.env_id,
      target: pair.target,
    };
    const submit = { ...scope, kind: 'textedit_sample' };
    const first = await invoke('submit', submit);
    assert.equal(first.status, 'awaiting_confirmation', first.error);
    assert.equal(first.initial, 'empty');
    assert.equal(approvals, 0);
    assert.equal(inspectTextEdit(target), 'empty');
    assert.deepEqual(await link.http('status', scope), first);
    t.diagnostic('The first turn verified a blank document, with no approval or write.');
    const started = Date.now();
    const final = await invoke('resume', scope);
    t.diagnostic('Second turn took ' + Math.round((Date.now() - started) / 1000) + ' seconds.');
    t.diagnostic(
      'Evidence ' +
        [final.status, final.receipt, final.body, final.release, final.save].join(' / '),
    );
    assert.equal(final.status, 'passed', final.error);
    const evidence = {
      status: 'passed',
      initial: 'empty',
      receipt: 'applied',
      body: 'matched',
      release: 'released',
      save: 'saved',
    };
    assert.deepEqual(final, { ...submit, expires_at: first.expires_at, ...evidence });
    assert.deepEqual(await link.http('status', scope), final);
    assert.deepEqual(await invoke('resume', scope), final);
    assert.equal(approvals, 1);
    assert.deepEqual(events, ['preparing', 'awaiting_confirmation', 'running', 'saving', 'passed']);
    assert.equal(inspectTextEdit(target), 'matched');
    assert((await readFile(path)).equals(Buffer.from(sampleText)));
    assert.doesNotMatch(
      JSON.stringify([info, first, final]),
      /png_base64|lease_id|frame_id|文档测试|\.txt/,
    );
    assert.deepEqual(await invoke('finish', scope), { status: 'closed' });
    const result = await task;
    assert.equal(result.status, 'finished');
    assert.deepEqual(result.taskResult, evidence);
    await assert.rejects(readFile(event.pair), { code: 'ENOENT' });
    await assert.rejects(
      fetch(host.url + '/v1/tasks/identify', { method: 'POST', signal: AbortSignal.timeout(1000) }),
    );
    t.diagnostic(
      'One bounded approval, applied receipt, matched AX body, released lease, exact UTF-8 autosave. Pair and listener removed.',
    );
  }),
);
