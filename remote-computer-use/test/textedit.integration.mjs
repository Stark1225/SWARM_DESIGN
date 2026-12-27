// Explicit opt-in. A real TextEdit instance, only the test's new blank document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, stat, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { NativeDesktop } from '../src/native.ts';
import {
  startTextEdit,
  createBlankDocument,
  inspectTextEdit,
  sampleText,
  waitForTextEditSave,
} from '../scripts/textedit.mjs';
import { windowConversation } from './window-conversation.mjs';

function writeAtCentre(frame) {
  return {
    type: 'set_text',
    text: sampleText,
    x: Math.floor(frame.width / 2),
    y: Math.floor(frame.height / 2),
  };
}

async function refused(target, modify, expected) {
  const desktop = new NativeDesktop('macos', target);
  try {
    const frame = await desktop.observe(true);
    const proposal = modify(writeAtCentre(frame));
    await assert.rejects(desktop.preflight(frame.frame_id, proposal, Date.now() + 6000), expected);
  } finally {
    desktop.close();
  }
}

test(
  'offline Codex over SSH reads only the pinned TextEdit file, writes once and verifies autosave after release',
  { timeout: 120000 },
  async (t) => {
    const sample = await startTextEdit();
    const { target, path } = sample;
    t.after(() => {
      inspectTextEdit(target);
      execFileSync(
        '/usr/bin/swift',
        [
          'test/fixture/CloseTextEdit.swift',
          String(target.pid),
          String(target.windowId),
          target.document,
        ],
        { timeout: 15000 },
      );
    });
    assert.equal(target.bundleId, 'com.apple.TextEdit');
    assert.match(target.document, /^SWARM-[A-F0-9]{12}\.txt$/);
    assert.equal((await stat(path)).mode & 0o077, 0);
    assert.equal((await readFile(path)).length, 0);
    assert.equal(inspectTextEdit(target), 'empty');

    // Losing private permissions must also stop the native driver before capture.
    try {
      await chmod(path, 0o640);
      assert.throws(() => inspectTextEdit(target), /document_changed/);
    } finally {
      await chmod(path, 0o600);
    }
    // Changing just the marker must block capture, even if the other sample is also blank.
    const other = await createBlankDocument();
    const wrong = new NativeDesktop('macos', { ...target, document: basename(other) });
    try {
      await assert.rejects(wrong.observe(), /document_changed/);
    } finally {
      wrong.close();
      await unlink(other);
    }
    await refused(target, ({ x, y }) => ({ type: 'click', x, y }), /document_scope/);
    await refused(target, (action) => ({ ...action, text: 'not the sample' }), /document_scope/);
    await refused(
      target,
      (action) => ({ ...action, y: 12 }),
      /unsupported_control|target_obstructed|window_mismatch/,
    );
    assert.equal(inspectTextEdit(target), 'empty');

    const read = await windowConversation(t, undefined, { target });
    const denied = await read.invoke('act', {
      lease_id: read.lease_id,
      action_id: 'read-only',
      frame_id: read.before.frame_id,
      action: writeAtCentre(read.before),
    });
    assert.equal(denied.error, 'read_only');
    assert.deepEqual(await read.finish(), {
      observations: 2,
      writes: 0,
      clicks: 0,
      queriedApplied: 0,
      rejected: 0,
      unknown: 0,
      processing: 0,
    });
    assert.equal(inspectTextEdit(target), 'empty');
    t.diagnostic(
      'Read-only pairing released without input. Wrong marker, click, title bar and other text refused.',
    );

    const rejected = await windowConversation(t, async () => false, { target });
    const rejectKey = { lease_id: rejected.lease_id, action_id: 'declined' };
    const declined = await rejected.invoke('act', {
      ...rejectKey,
      frame_id: rejected.before.frame_id,
      action: writeAtCentre(rejected.before),
    });
    assert.equal(declined.error, 'approval_denied');
    assert.equal((await rejected.invoke('receipt', rejectKey)).status, 'rejected');
    assert.equal((await rejected.resume()).remaining_actions, 0);
    assert.equal((await rejected.finish()).rejected, 1);
    assert.equal(inspectTextEdit(target), 'empty');
    t.diagnostic('A declined approval leaves the document empty and consumes the only attempt.');

    let approvals = 0;
    let proposal;
    const action_id = 'sample-write';
    const session = await windowConversation(
      t,
      async (intent, signal, preview) => {
        assert.equal(++approvals, 1);
        assert.equal(intent.target, [target.bundleId, target.pid, target.windowId].join(':'));
        assert.equal(intent.frame_id, session.before.frame_id);
        assert.equal(intent.action_id, action_id);
        assert.deepEqual(intent.action, proposal);
        assert(preview === session.before.png_base64);
        assert.equal(inspectTextEdit(target), 'empty');
        assert.equal((await stat(path)).size, 0);
        return !signal.aborted;
      },
      { target },
    );
    const { before, capture, finish, invoke, lease_id, events } = session;
    assert(!JSON.stringify(before).includes(path));
    const key = { lease_id, action_id };
    proposal = writeAtCentre(before);
    const applied = await invoke('act', { ...key, frame_id: before.frame_id, action: proposal });
    assert.equal(applied.status, 'applied', applied.error);
    assert.deepEqual(await invoke('receipt', key), applied);
    const after = await capture();
    assert(before.png_base64 !== after.png_base64);
    assert.equal(inspectTextEdit(target), 'matched');
    assert.equal(approvals, 1);
    assert.equal(events.filter(([op]) => op === 'act').length, 1);
    assert.deepEqual(await finish(), {
      observations: 3,
      writes: 1,
      clicks: 0,
      queriedApplied: 1,
      rejected: 0,
      unknown: 0,
      processing: 0,
    });
    t.diagnostic(
      'One approved write, matching receipt and AX body, zero clicks. Pairing removed and listener closed.',
    );
    await refused(target, (action) => action, /document_changed/);
    const started = Date.now();
    assert.equal(await waitForTextEditSave(target), 'saved');
    assert((await readFile(path)).equals(Buffer.from(sampleText)));
    t.diagnostic(
      'TextEdit autosave verified after ' + Math.round((Date.now() - started) / 100) / 10 + ' s.',
    );
    const output = join('.local', 'textedit-test');
    await mkdir(output, { recursive: true, mode: 0o700 });
    for (const [name, frame] of Object.entries({ before, after })) {
      await writeFile(join(output, name + '.png'), Buffer.from(frame.png_base64, 'base64'), {
        mode: 0o600,
      });
    }
  },
);
