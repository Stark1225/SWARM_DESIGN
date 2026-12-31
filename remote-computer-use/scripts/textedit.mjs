// The caller cannot supply a path. All documents are new private, local test files.
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { lstat, mkdir, open, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { targetSchema } from '../src/native.ts';
import { operatorCommand, startSaveProgress } from './operator.mjs';

import { sampleText } from '../src/task.ts';
export { sampleText };
const local = fileURLToPath(new URL('../.local', import.meta.url));
const folder = join(local, 'textedit');

async function checkFolders(create = false) {
  for (const dir of [local, folder]) {
    if (create) await mkdir(dir, { mode: 0o700, recursive: true });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0)
      throw Error('private_directory');
  }
}

export async function createBlankDocument() {
  await checkFolders(true);
  const document = 'SWARM-' + randomBytes(6).toString('hex').toUpperCase() + '.txt';
  const path = join(folder, document);
  await writeFile(path, '', { flag: 'wx', mode: 0o600 });
  return path;
}

export async function startTextEdit() {
  if (operatorCommand('doctor').desktop_locked) throw Error('desktop_locked');
  const path = await createBlankDocument();
  const document = basename(path);
  const opened = operatorCommand('open-textedit', document);
  const target = targetSchema.parse({ ...opened, document });
  if (inspectTextEdit(target) !== 'empty') throw Error('document_changed');
  return { target, path };
}

export function inspectTextEdit(target) {
  const { document, pid, windowId } = targetSchema.parse(target);
  if (!document) throw Error('document_changed');
  const { state } = operatorCommand('check-textedit', document, String(pid), String(windowId));
  if (state !== 'empty' && state !== 'matched') throw Error('document_changed');
  return state;
}

async function savedState(document) {
  await checkFolders();
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  const file = await open(join(folder, document), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const meta = await file.stat();
    if (
      !meta.isFile() ||
      meta.uid !== process.getuid?.() ||
      meta.nlink !== 1 ||
      (meta.mode & 0o077) !== 0
    )
      return 'changed';
    if (meta.size === 0) return 'pending';
    const expected = Buffer.from(sampleText);
    if (meta.size !== expected.length) return 'changed';
    const data = Buffer.alloc(expected.length + 1);
    const { bytesRead } = await file.read(data);
    return data.subarray(0, bytesRead).equals(expected) ? 'saved' : 'changed';
  } finally {
    await file.close();
  }
}

// TextEdit owns autosave. Inspect only the private sample after releasing the input lease.
export function waitForTextEditSave(target, timeoutMs = 45000) {
  return verifySave(target, Math.min(45000, Math.max(0, timeoutMs)));
}

// TextEdit can defer autosave well beyond a minute. Never send Save or retry a write.
export async function waitForDocumentSave(target, signal, timeoutMs = 210000) {
  if (signal?.aborted) return 'unavailable';
  const close = startSaveProgress(target);
  try {
    return await verifySave(target, Math.min(210000, Math.max(0, timeoutMs)), signal);
  } finally {
    await close();
  }
}

async function verifySave(target, timeoutMs, signal) {
  const { document } = targetSchema.parse(target);
  if (!document) throw Error('document_changed');
  const end = performance.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) return 'unavailable';
    const state = await savedState(document).catch(() => 'unavailable');
    const remaining = end - performance.now();
    if (state !== 'pending' || !(remaining > 0)) return state;
    try {
      await delay(Math.min(400, remaining), undefined, { signal });
    } catch {
      return 'unavailable';
    }
  }
}
