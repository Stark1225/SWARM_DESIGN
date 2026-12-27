import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { targetSchema } from '../src/native.ts';

// Start our own app with a private stdin pipe, not an existing instance with the same bundle ID.
export async function startPractice() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const build = spawnSync('/bin/sh', ['scripts/build-fixture.sh'], { cwd: root, stdio: 'inherit' });
  if (build.status !== 0) throw Error('practice_failed');
  const app = spawn('.build/WindowTest.app/Contents/MacOS/WindowTest', ['--practice'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: '/usr/bin:/bin' },
  });
  const stop = new AbortController();
  app.stdin.on('error', () => {});
  const finished = new Promise((resolve) =>
    app.once('close', () => {
      stop.abort();
      resolve();
    }),
  );
  app.once('error', () => stop.abort());
  async function close() {
    app.stdin.end();
    const force = setTimeout(() => app.kill(), 1500);
    try {
      await finished;
    } finally {
      clearTimeout(force);
    }
  }
  const lines = createInterface({ input: app.stdout });
  try {
    const [raw] = await once(lines, 'line', {
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10000)]),
    });
    const info = JSON.parse(raw);
    if (!info.ready || info.pid !== app.pid) throw Error();
    const target = targetSchema.parse({
      bundleId: 'local.swarm.WindowTest',
      pid: app.pid,
      windowId: info.window_id,
    });
    return { target, signal: stop.signal, close };
  } catch {
    await close();
    throw Error('practice_failed');
  } finally {
    lines.close();
  }
}
