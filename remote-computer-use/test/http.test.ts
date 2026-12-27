import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { listen } from '../src/http.ts';
import { setup, binding } from './support.ts';

test('identify checks the computer credential before disclosing the configured target', async (t) => {
  const token = randomBytes(32).toString('hex');
  const host = await listen({ port: 0, token, envId: 'test-mac', backend: 'demo' });
  t.after(() => host.close());
  const url = host.url + '/v1/identify';
  const headers = { 'content-type': 'application/json' };
  const denied = await fetch(url, { method: 'POST', headers, body: '{}' });
  assert.equal(denied.status, 401);
  assert.doesNotMatch(await denied.text(), /test-mac/);

  const result = await fetch(url, {
    method: 'POST',
    headers: { ...headers, authorization: 'Bearer ' + token },
    body: '{}',
  });
  assert.equal(result.status, 200);
  const info = await result.json();
  assert.equal(info.env_id, 'test-mac');
  assert.equal(info.backend, 'demo');
  assert.equal(info.target, 'demo-counter');
  assert.equal(info.version, '1');
  assert(!JSON.stringify(info).includes(token));
});

test('a lease pins the expected environment and excludes a second thread until release', async (t) => {
  const { request } = await setup(t);
  const wrong = await request('acquire', { ...binding, env_id: 'other-mac' });
  assert.equal(wrong.body.error, 'wrong_environment');

  const acquired = await request('acquire', binding);
  assert.equal(acquired.status, 200);
  assert.equal(acquired.body.thread_id, binding.thread_id);
  const lease_id = acquired.body.lease_id;
  assert.match(lease_id, /^[\w-]{24,}$/);
  const conflict = await request('acquire', { ...binding, thread_id: 'other' });
  assert.equal(conflict.status, 409);
  assert(!JSON.stringify(conflict).includes(lease_id));

  assert.equal((await request('release', { lease_id })).body.status, 'released');
  const fresh = await request('acquire', binding);
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.lease_id, lease_id);
  assert.equal((await request('release', { lease_id })).status, 410);
  assert.equal((await request('acquire', binding)).status, 409);
});

test('expiration and local emergency stop leave no reusable lease', async (t) => {
  const { request, revoke } = await setup(t, { ttlMs: 70 });
  const first = await request('acquire', binding);
  await delay(100);
  assert.equal(
    (await request('observe', { lease_id: first.body.lease_id })).body.error,
    'lease_gone',
  );
  const second = await request('acquire', binding);
  assert.equal(second.status, 200);
  revoke();
  assert.equal((await request('release', { lease_id: second.body.lease_id })).status, 410);
});

test('HTTP rejects browser origins, malformed bodies, oversized payloads and target overrides', async (t) => {
  const { token, url, request } = await setup(t);
  const post = (body: string, extra: Record<string, string> = {}) =>
    fetch(url + '/v1/identify', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra },
      body,
    });
  assert.equal((await post('{}', { origin: 'https://client.example' })).status, 403);
  assert.equal((await post('{}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('{oops')).status, 400);
  assert.equal((await post(JSON.stringify({ content: 'z'.repeat(36000) }))).status, 413);
  assert.equal((await request('acquire', { ...binding, backend: 'macos' })).status, 400);
  assert.equal((await request('acquire', { ...binding, env_id: 'impossible host' })).status, 400);
  assert.equal((await request('identify')).status, 200);
});

test('missing or weak credentials and untargeted native servers cannot start', async () => {
  const config = {
    token: randomBytes(32).toString('hex'),
    port: 0,
    envId: 'lab',
    backend: 'macos' as const,
  };
  await assert.rejects(listen({ ...config, token: 'test' }));
  await assert.rejects(listen(config));
  await assert.rejects(
    listen({
      ...config,
      target: { pid: 42, windowId: 1, bundleId: 'local.swarm.WindowTest' },
      maxActions: 1,
    }),
  );
});
