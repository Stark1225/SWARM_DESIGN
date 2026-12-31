import { execFile, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

import { targetSchema } from '../src/native.ts';

const driver = fileURLToPath(new URL('../.build/rcu-driver', import.meta.url));
const env = { PATH: '/usr/bin:/bin' };

export function operatorCommand(command, ...args) {
  const r = spawnSync(driver, [command, ...args], {
    env,
    encoding: 'utf8',
    timeout: ['open-textedit', 'check-textedit'].includes(command) ? 15000 : undefined,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.status !== 0) throw Error('driver_unavailable');
  const result = JSON.parse(r.stdout);
  if (result.error) throw Error(result.error);
  return result;
}

// The target comes from the Mac picker. Waiting for focus cannot approve or perform input.
export async function prepareWindow(target, signal) {
  if (signal.aborted) return false;
  return new Promise((resolve) => {
    execFile(
      driver,
      ['prepare-input', target.bundleId, String(target.pid), String(target.windowId)],
      { env, signal, timeout: 27000, maxBuffer: 1024 },
      (err, stdout) => {
        try {
          resolve(!err && !signal.aborted && JSON.parse(stdout).ready === true);
        } catch {
          resolve(false);
        }
      },
    );
  });
}

// No command line, file, log or return channel contains an image or a text field's contents.
// A cancellation, failed child or malformed answer never grants permission.
export async function approveWindow(intent, signal, png) {
  if (signal.aborted || !png || !intent.target) return false;
  const { type, x, y, text } = intent.action;
  const replacement =
    type === 'set_text'
      ? JSON.stringify(text).replace(
          /[\p{Cf}\p{Zl}\p{Zp}\u0080-\u009f]/gu,
          (ch) => '[U+' + ch.codePointAt(0).toString(16) + ']',
        )
      : undefined;
  const approved = await new Promise((resolve) => {
    const child = execFile(
      driver,
      ['approve'],
      { env, signal, timeout: 27000, maxBuffer: 1024 },
      (err, stdout) => {
        try {
          resolve(!err && JSON.parse(stdout).approved === true);
        } catch {
          resolve(false);
        }
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ target: intent.target, type, x, y, replacement, png }));
  });
  if (!approved || signal.aborted) return false;
  // Let the panel leave the window list before the driver re-checks focus and pixels.
  await delay(160);
  return !signal.aborted;
}

// Local-only progress UI after release. It has no action channel. The Mac driver
// checks the exact sample and foreground again before presenting its own window.
export function startSaveProgress(target) {
  const parsed = targetSchema.safeParse(target);
  if (!parsed.success || !parsed.data.document) throw Error('document_scope');
  const { document, pid, windowId } = parsed.data;
  const child = spawn(driver, ['task-progress', document, String(pid), String(windowId)], {
    env,
    stdio: ['pipe', 'ignore', 'ignore'],
    timeout: 212000,
  });
  child.stdin.on('error', () => {});
  child.on('error', () => {});
  const exit = new Promise((resolve) => child.once('close', resolve));
  return async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1000);
    try {
      await exit;
    } finally {
      clearTimeout(timer);
    }
  };
}
