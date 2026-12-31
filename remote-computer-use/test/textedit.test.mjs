import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename } from 'node:path';
import { link, symlink, unlink, writeFile, readFile } from 'node:fs/promises';
import { Computer, inputs } from '../src/computer.ts';
import { targetSchema } from '../src/native.ts';
import * as samples from '../scripts/textedit.mjs';

const target = {
  bundleId: 'com.apple.TextEdit',
  pid: 123,
  windowId: 456,
  document: 'SWARM-' + 'A'.repeat(12) + '.txt',
};
const bind = {
  env_id: 'fixture',
  run_id: 'run',
  thread_id: 'thread',
  target: 'com.apple.TextEdit:123:456',
};

test('the document name is a local TextEdit marker and never a remote path or parameter', () => {
  assert.deepEqual(targetSchema.parse(target), target);
  for (const document of [
    '../' + target.document,
    target.document + '\n',
    'test.txt',
    target.document.toLowerCase(),
  ]) {
    assert.equal(targetSchema.safeParse({ ...target, document }).success, false);
  }
  assert.equal(
    targetSchema.safeParse({ ...target, bundleId: 'local.swarm.WindowTest' }).success,
    false,
  );
  assert.equal(inputs.acquire.safeParse({ ...bind, document: target.document }).success, false);
});

test('the TextEdit lease has at most one approval even with an older Windows v2 client', async (t) => {
  for (const maxActions of [0, 2]) {
    const computer = new Computer({
      envId: bind.env_id,
      backend: 'macos',
      target,
      maxActions,
      approve: async () => false,
    });
    t.after(() => computer.revoke());
    const id = await computer.call('identify', {});
    assert.equal(id.target, bind.target);
    assert.equal(id.max_actions, maxActions);
    assert(!JSON.stringify(id).includes(target.document));
    const { lease_id } = await computer.call('acquire', bind);
    assert.equal(
      (await computer.call('resume', { ...bind, lease_id })).remaining_actions,
      Math.min(maxActions, 1),
    );
    await computer.call('release', { lease_id });
  }
});

test('disk verification distinguishes an empty file, exact UTF-8, other data and aliases', async (t) => {
  const path = await samples.createBlankDocument();
  const sample = { ...target, document: basename(path) };
  t.after(() => unlink(path).catch(() => {}));
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'pending');
  await writeFile(path, samples.sampleText + '\n');
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'changed');
  await writeFile(path, 'X'.repeat(Buffer.byteLength(samples.sampleText)));
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'changed');
  await writeFile(path, samples.sampleText);
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'saved');
  const second = path + '.other';
  await link(path, second);
  t.after(() => unlink(second));
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'changed');
  await unlink(path);
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'unavailable');
  await symlink(second, path);
  assert.equal(await samples.waitForTextEditSave(sample, 0), 'unavailable');
});

test('disk verification waits for a later save without generating the text itself', async (t) => {
  const path = await samples.createBlankDocument();
  t.after(() => unlink(path));
  const sample = { ...target, document: basename(path) };
  const pending = samples.waitForTextEditSave(sample, 2000);
  await new Promise((resolve) => setTimeout(resolve, 75));
  await writeFile(path, samples.sampleText);
  assert.equal(await pending, 'saved');
});

test('ending a scheduled task interrupts its extended read-only autosave wait', async (t) => {
  const path = await samples.createBlankDocument();
  t.after(() => unlink(path));
  const stop = new AbortController();
  const pending = samples.waitForDocumentSave({ ...target, document: basename(path) }, stop.signal);
  stop.abort();
  assert.equal(await pending, 'unavailable');
  assert.equal((await readFile(path)).length, 0);
});

test('the local saving status window is unavailable for a generic or unpinned window', async () => {
  const { startSaveProgress } = await import('../scripts/operator.mjs');
  for (const input of [
    { ...target, document: undefined },
    { ...target, bundleId: 'other.app' },
    { ...target, document: 'file.txt' },
  ]) {
    assert.throws(() => startSaveProgress(input), /document_scope/);
  }
});
