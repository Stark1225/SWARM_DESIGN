import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

test(
  'start a loopback-only server as an independent process without printing its key',
  { timeout: 6000 },
  async (t) => {
    const key = randomBytes(32).toString('hex');
    const child = spawn(process.execPath, ['src/main.ts', '--port', '0'], {
      env: { PATH: process.env.PATH, RCU_ENV_ID: 'independent', RCU_TOKEN: key },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exit = once(child, 'close');
    t.after(() => {
      child.kill();
    });
    let diagnostics = '';
    child.stderr.on('data', (chunk) => {
      diagnostics += chunk;
    });
    const out = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const line = (await out.next()).value;
    assert.ok(line, 'server did not become ready');
    assert(!line.includes(key));
    const info = JSON.parse(line);
    assert.match(info.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const res = await fetch(info.url + '/v1/identify', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal((await res.json()).env_id, 'independent');
    child.kill('SIGTERM');
    assert.equal((await exit)[0], 0);
    assert(!diagnostics.includes(key));
  },
);

test('a noninteractive launcher cannot enable real input or omit the exact window', () => {
  const key = randomBytes(32).toString('hex');
  const target = ['--bundle', 'local.swarm.WindowTest', '--pid', '100', '--window', '20'];
  for (const args of [
    ['--macos'],
    target,
    ['--macos', ...target, '--confirm'],
    ['--confirm', '--read-only'],
    ['--ttl', '601'],
    ['--max-actions', '101'],
  ]) {
    const result = spawnSync(process.execPath, ['src/main.ts', '--port', '0', ...args], {
      env: { PATH: process.env.PATH, RCU_ENV_ID: 'test-cli', RCU_TOKEN: key },
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.equal(result.status, 1);
    assert(!result.stderr.includes(key));
    assert.equal(result.stdout, '');
  }
});
