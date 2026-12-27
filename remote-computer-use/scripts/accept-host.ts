import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, lstat, writeFile, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Acceptance, type End } from '../src/acceptance.ts';
import { serve, type Endpoint } from '../src/http.ts';
import { Computer, type Operation } from '../src/computer.ts';
import type { Frame } from '../src/native.ts';

type HostRun = {
  dir?: string;
  port: number;
  ttl: number;
  mode: 'accept' | 'chat';
  ssh?: { host: string; port: number; user: string; key: string };
  signal?: AbortSignal;
  onChatStep?: (operation: Operation, count?: number) => void;
};
type Ready = { status: 'ready'; pair: string; port: number; expires_at: number };

// Report only completed demonstration operations to the operator. A preflight
// may identify the host more than once. Never forward a frame, token or binding.
function chatEndpoint(session: string, progress: HostRun['onChatStep']): Endpoint {
  const computer = new Computer({ envId: 'demo-' + session, backend: 'demo', maxActions: 1 });
  let connected = false;
  return {
    revoke: () => computer.revoke(),
    async call(operation, params, caller, via) {
      const result = await computer.call(operation, params, caller);
      if (via === 'mcp' && (operation !== 'identify' || !connected)) {
        if (operation === 'identify') connected = true;
        const count = operation === 'observe' ? (result.demo as Frame['demo'])?.count : undefined;
        progress?.(operation, count);
      }
      return result;
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: { port: { type: 'string', default: '7821' }, ttl: { type: 'string', default: '600' } },
  });
  if (
    !/^\d{1,5}$/.test(values.port) ||
    Number(values.port) > 65535 ||
    !/^\d{1,3}$/.test(values.ttl) ||
    Number(values.ttl) < 1 ||
    Number(values.ttl) > 600
  )
    throw Error('configuration');
  const result = await runHost(
    { port: Number(values.port), ttl: Number(values.ttl), mode: 'accept' },
    (event) => console.log(JSON.stringify(event)),
  );
  console.log(JSON.stringify(result));
  if (result.status !== 'passed') process.exitCode = 1;
}

export async function runHost(options: HostRun, ready: (event: Ready) => void | Promise<void>) {
  if (
    !Number.isInteger(options.ttl) ||
    options.ttl < 1 ||
    options.ttl > 600 ||
    (options.mode === 'chat' && !options.ssh)
  )
    throw Error('configuration');
  const session = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const dir = options.dir ?? '.local/acceptance';
  for (const path of options.dir ? [dir] : ['.local', dir]) {
    await mkdir(path, { mode: 0o700, recursive: true });
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw Error('private_directory');
  }
  const prefix = options.ssh ? (options.mode === 'chat' ? 'Codex-Chat-' : 'Auto-Check-') : '';
  const pair = dir + '/' + prefix + session + '.pair.json';
  const report = dir + '/' + session + '.host.json';
  const expires_at = Date.now() + options.ttl * 1000;
  const end = Promise.withResolvers<End>();
  const trial =
    options.mode === 'accept' ? new Acceptance(session, expires_at, end.resolve) : undefined;
  const host = await serve(
    { port: options.port, token },
    trial ?? chatEndpoint(session, options.onChatStep),
  );
  const cancel = () => end.resolve('cancelled');
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  process.on('SIGHUP', cancel);
  options.signal?.addEventListener('abort', cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => end.resolve('expired'), expires_at - Date.now());
  let status: End = 'failed';
  let created = false;
  try {
    const port = Number(new URL(host.url).port);
    const header = options.ssh
      ? { format: 'swarm-windows-v1', mode: options.mode, ssh: options.ssh }
      : { format: 'rcu-pair-v1' };
    await writeFile(pair, JSON.stringify({ ...header, session, token, port, expires_at }) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    created = true;
    await ready({ status: 'ready', port, pair, expires_at });
    status = await end.promise;
  } finally {
    clearTimeout(timer);
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    process.off('SIGHUP', cancel);
    options.signal?.removeEventListener('abort', cancel);
    await host.close(status === 'passed' || status === 'cancelled');
    if (created)
      await unlink(pair).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
  }
  if (!trial) return { status };
  const summary = {
    format: 'rcu-acceptance-v1',
    session,
    role: 'host',
    status,
    rounds: trial.rounds,
  };
  await writeFile(report, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const verify =
    status === 'passed'
      ? 'npm run accept:verify -- ' + session + ' ./received.caller.json'
      : undefined;
  return { status, passed: trial.rounds.length, report, verify };
}
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((e: unknown) => {
    const reason =
      (e as NodeJS.ErrnoException)?.code === 'EADDRINUSE'
        ? 'port_in_use'
        : e instanceof Error && ['configuration', 'private_directory'].includes(e.message)
          ? e.message
          : 'acceptance_host_failed';
    console.error(reason);
    process.exitCode = 1;
  });
