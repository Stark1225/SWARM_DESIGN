import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type TestContext } from 'node:test';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { httpClient } from './support.ts';

export async function temporaryHost(t: TestContext, seconds = 60) {
  const cwd = await mkdtemp(join(tmpdir(), 'swarm-accept-'));
  const ordinary = 'ordinaryRCUCredentialExample'.repeat(2);
  const child = spawn(
    process.execPath,
    [resolve('scripts/accept-host.ts'), '--port', '0', '--ttl', String(seconds)],
    {
      cwd,
      env: { PATH: process.env.PATH, RCU_TOKEN: ordinary, RCU_ENV_ID: 'ignored' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const exit = once(child, 'close');
  t.after(async () => {
    child.kill();
    await exit;
    await rm(cwd, { recursive: true, force: true });
  });
  let diagnostics = '';
  child.stderr.on('data', (chunk) => (diagnostics += chunk));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const line = (await lines.next()).value;
  assert(line, 'No temporary host pairing file');
  const event = JSON.parse(line);
  assert.equal(event.status, 'ready');
  const path = join(cwd, event.pair);
  assert.equal((await lstat(path)).mode & 0o777, 0o600);
  const pair = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(pair.format, 'rcu-pair-v1');
  assert.match(pair.session, /^[a-f0-9-]{36}$/);
  assert.match(pair.token, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(pair.token, ordinary);
  assert(!line.includes(pair.token));
  const url = 'http://127.0.0.1:' + pair.port;
  const endpoint = httpClient(url, pair.token);
  const finished = async () => {
    const last = (await lines.next()).value;
    assert(last);
    const final = JSON.parse(last);
    const [code] = await exit;
    const userReport = await readFile(join(cwd, final.report), 'utf8');
    assert(!(last + userReport + diagnostics).includes(pair.token));
    assert(!/lease_id|thread_id|RCU_TOKEN|png_base64|Bearer|frame_id|\/Users\//.test(userReport));
    await assert.rejects(lstat(path), { code: 'ENOENT' });
    await assert.rejects(endpoint.request('identify'));
    return { code, report: JSON.parse(userReport) };
  };
  return { ...endpoint, child, ordinary, pair, path, cwd, finished };
}
