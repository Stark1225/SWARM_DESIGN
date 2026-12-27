import type { TestContext } from 'node:test';
import { randomBytes } from 'node:crypto';
import { listen, type HostOptions } from '../src/http.ts';

export const binding = { env_id: 'lab', run_id: 'run-1', thread_id: 'thread-4' };

export async function setup(t: TestContext, overrides: Partial<HostOptions> = {}) {
  const token = randomBytes(32).toString('hex');
  const host = await listen({
    token,
    envId: binding.env_id,
    port: 0,
    backend: 'demo',
    ...overrides,
  });
  t.after(() => host.close());
  return { ...host, ...httpClient(host.url, token) };
}

export function httpClient(url: string, token: string) {
  async function request(operation: string, params: object = {}, signal?: AbortSignal) {
    const res = await fetch(url + '/v1/' + operation, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal,
    });
    return { status: res.status, body: await res.json() };
  }
  return { url, token, request };
}
