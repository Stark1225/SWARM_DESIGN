import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { setup, binding } from './support.ts';

const mac = { skip: process.platform !== 'darwin', timeout: 15000 };
async function client(t: TestContext, host: { url: string; token: string }) {
  const folder = await mkdtemp(join(tmpdir(), 'rcu-client-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await cp('examples', join(folder, 'examples'), { recursive: true });
  async function run(command: string, thread = binding.thread_id) {
    const proc = spawn(process.execPath, ['examples/two-turn.mjs', command], {
      cwd: folder,
      env: {
        PATH: process.env.PATH,
        RCU_PORT: new URL(host.url).port,
        RCU_ENV_ID: binding.env_id,
        RCU_TOKEN: host.token,
        RCU_THREAD_ID: thread,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 8000,
    });
    let out = '',
      err = '';
    proc.stdout.on('data', (chunk) => (out += chunk));
    proc.stderr.on('data', (chunk) => (err += chunk));
    const [code] = await once(proc, 'close');
    assert(!(out + err).includes(host.token));
    assert(!/png_base64|lease_id/.test(out));
    return { code, err, data: out ? JSON.parse(out) : undefined };
  }
  return { run, folder };
}

test(
  'two independent CLI processes share a staged demo without printing session secrets',
  mac,
  async (t) => {
    const host = await setup(t);
    const { run, folder } = await client(t, host);
    const first = await run('observe');
    assert.equal(first.code, 0, first.err);
    assert.equal(first.data.status, 'observed');
    assert.equal(first.data.count, 0);
    assert.match(first.data.challenge, /^[0-9A-F]{8}$/);
    const saved = join(folder, '.local', 'counter-session.json');
    const stored = await readFile(saved, 'utf8');
    assert(!stored.includes(host.token));
    assert(!stored.includes('png_base64'));
    assert.equal((await stat(saved)).mode & 0o777, 0o600);
    assert.equal((await run('observe')).code, 1);
    assert.match((await run('click', 'different-thread')).err, /binding_mismatch/);
    assert.equal((await run('status')).data.status, 'observed');
    const second = await run('click');
    assert.equal(second.code, 0, second.err);
    assert.equal(second.data.status, 'verified');
    assert.equal(second.data.challenge, first.data.challenge);
    assert.equal(second.data.count, 1);
    assert.match(second.data.receipt, /^[0-9A-F]{8}$/);
    assert.deepEqual(await readdir(join(folder, '.local')), []);
    assert.equal((await run('click')).code, 1);
    assert.equal((await run('observe')).data.count, 0);
    assert.equal((await run('cancel')).data.status, 'released');
    assert.equal((await host.request('acquire', binding)).status, 200);
  },
);

test(
  'after the click response is lost the next process reconciles without sending another action',
  mac,
  async (t) => {
    const host = await setup(t);
    const events: string[] = [];
    const relay = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const path = req.url!;
      events.push(path);
      const reply = await fetch(host.url + path, {
        method: 'POST',
        body: Buffer.concat(chunks),
        headers: { 'content-type': 'application/json', authorization: req.headers.authorization! },
      });
      const body = await reply.text();
      if (path === '/v1/act') return res.destroy();
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(body);
    });
    relay.listen(0, '127.0.0.1');
    await once(relay, 'listening');
    t.after(() => {
      relay.close();
      relay.closeAllConnections();
    });
    const addr = relay.address();
    assert(addr && typeof addr !== 'string');
    const { run } = await client(t, { url: 'http://127.0.0.1:' + addr.port, token: host.token });
    const observation = await run('observe');
    assert.equal(observation.code, 0);
    const lost = await run('click');
    assert.equal(lost.code, 1);
    const recovered = await run('status');
    assert.equal(recovered.code, 0, recovered.err);
    assert.equal(recovered.data.status, 'verified');
    assert.equal(recovered.data.challenge, observation.data.challenge);
    assert.equal(recovered.data.count, 1);
    assert.deepEqual(events.slice(events.indexOf('/v1/act')), [
      '/v1/act',
      '/v1/identify',
      '/v1/receipt',
      '/v1/observe',
      '/v1/release',
    ]);
  },
);

test('a cancelled or expired lease is not reported as ready by a later client', mac, async (t) => {
  const host = await setup(t);
  const { run } = await client(t, host);
  assert.equal((await run('observe')).code, 0);
  host.revoke();
  const status = await run('status');
  assert.equal(status.code, 1);
  assert.match(status.err, /lease_gone/);
  assert.equal((await run('click')).code, 1);
  assert.equal((await run('cancel')).code, 0);
  assert.equal((await run('observe')).data.count, 0);
});
