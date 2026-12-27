import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the tunnel checks aliases and both ports before invoking ssh', async () => {
  for (const [alias, local, remote] of [
    ['-oProxyCommand', '7821', '7821'],
    ['a b', '7821', '7821'],
    ['caller@host', '7821', '7821'],
    ['rcu-test', '0', '7821'],
    ['rcu-test', '7821', '65536'],
    ['rcu-test', '7821:localhost', '7821'],
  ] as const) {
    const child = spawn('/bin/sh', ['examples/tunnel.sh', alias], {
      env: { PATH: '', RCU_PORT: local, RCU_REMOTE_PORT: remote },
    });
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    assert.equal((await once(child, 'close'))[0], 2);
    assert.match(err, /Usage:/);
  }
});

test('a mistyped SSH alias or extra forward cannot start a connection', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'swarm-alias-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Never resolve the intentionally misspelled host, even if the validation regresses.
  await writeFile(join(dir, 'ssh'), '#!/bin/sh\nexit 33\n', { mode: 0o700 });
  const config = join(dir, 'ssh_config');
  const base = 'Host lab-mac\n  HostName test.invalid\n';
  for (const [alias, extra] of [
    ['lab-typo', ''],
    ['lab-mac', '  LocalForward=9000 127.0.0.1:9001'],
    ['lab-mac', '  RemoteForward 9999 127.0.0.1:9001'],
    ['lab-mac', '  Include other-file'],
  ] as const) {
    await writeFile(config, base + extra + '\n');
    const child = spawn('/bin/sh', ['examples/tunnel.sh', alias], {
      env: { PATH: dir + ':/usr/bin:/bin', RCU_SSH_CONFIG: config },
    });
    assert.equal((await once(child, 'close'))[0], 2);
  }
});

test('preflight only sends identify, rejects redirects and malformed replies, and prints no secrets', async (t) => {
  const token = randomBytes(32).toString('hex');
  const input = {
    version: '1',
    env_id: 'lab',
    backend: 'demo',
    target: 'demo-counter',
    input_policy: 'demo_auto',
    ttl_ms: 180000,
    max_actions: 1,
    actions: ['click', 'set_text'],
  };
  const httpRequests: string[] = [];
  let status = 200;
  let body = JSON.stringify(input);
  const server = createServer((req, res) => {
    httpRequests.push(req.method + ' ' + req.url);
    assert(req.headers.authorization === 'Bearer ' + token);
    res.writeHead(status, { 'content-type': 'application/json', location: '/forbidden' });
    res.end(body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const env = {
    RCU_TOKEN: token,
    RCU_ENV_ID: 'lab',
    RCU_PORT: String(address.port),
    NODE_USE_ENV_PROXY: '1',
    HTTP_PROXY: 'http://127.0.0.1:' + address.port,
  };
  async function check(expected: string, extra: NodeJS.ProcessEnv = {}) {
    const child = spawn(process.execPath, ['examples/preflight.mjs'], {
      env: { ...env, ...extra },
    });
    let out = '',
      err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    const [code] = await once(child, 'close');
    assert(!(out + err).includes(token));
    assert.equal(code, expected === 'ready' ? 0 : 1);
    if (code === 0) assert.equal(JSON.parse(out).status, 'ready');
    else assert.equal(err.trim(), expected);
  }
  await check('invalid_configuration', { RCU_PORT: '7821@localhost' });
  await check('invalid_configuration', { RCU_TOKEN: '' });
  assert.equal(httpRequests.length, 0);
  await check('ready');
  status = 307;
  await check('unexpected_response');
  status = 200;
  for (const malformed of [
    'not JSON ' + token,
    'x'.repeat(4097),
    JSON.stringify({ ...input, version: '2' }),
    JSON.stringify({ ...input, max_actions: 0 }),
    JSON.stringify({ ...input, actions: ['click', 'arbitrary_command'] }),
  ]) {
    body = malformed;
    await check('unexpected_response');
  }
  assert.deepEqual(httpRequests, Array(7).fill('POST /v1/identify'));
});

test('the standalone demo clients stay on loopback with Node environment proxies enabled', async (t) => {
  let tunneled = 0;
  let direct = 0;
  const server = createServer((req, res) => {
    if (req.url === '/v1/identify') direct++;
    res.writeHead(401).end('{"error":"unauthorized"}');
  });
  server.on('connect', (_req, socket) => {
    tunneled++;
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const port = String(addr.port);
  for (const script of ['smoke', 'two-turn']) {
    const child = spawn(process.execPath, ['examples/' + script + '.mjs', 'observe'], {
      env: {
        NODE_USE_ENV_PROXY: '1',
        HTTP_PROXY: 'http://127.0.0.1:' + port,
        NO_PROXY: 'internal.invalid',
        RCU_PORT: port,
        RCU_TOKEN: randomBytes(32).toString('hex'),
        RCU_ENV_ID: 'lab',
      },
      stdio: 'ignore',
      timeout: 3000,
    });
    assert.equal((await once(child, 'close'))[0], 1);
  }
  assert.equal(tunneled, 0);
  assert.equal(direct, 2);
});
