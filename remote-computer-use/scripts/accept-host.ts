import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, lstat, writeFile, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Acceptance, type End } from '../src/acceptance.ts';
import { serve, type Endpoint } from '../src/http.ts';
import {
  Computer,
  checked,
  inputs,
  type Operation,
  type Approve,
  type PrepareInput,
} from '../src/computer.ts';
import { DocumentTask, terminalStates, type TaskOptions } from '../src/task.ts';
import { Fault } from '../src/errors.ts';
import { targetSchema, type Frame, type WindowTarget } from '../src/native.ts';

type HostEnd = End | 'released' | 'finished' | 'unacknowledged';
type HostRun = {
  dir?: string;
  port: number;
  ttl: number;
  mode: 'accept' | 'chat' | 'window' | 'task';
  task?: Omit<TaskOptions, 'envId' | 'onFinish' | 'ttlMs' | 'deadline'>;
  window?: {
    target: WindowTarget;
    policy?: 'read_only' | 'confirm_each';
    approve?: Approve;
    prepareInput?: PrepareInput;
  };
  ssh?: { host: string; port: number; user: string; key: string };
  signal?: AbortSignal;
  onChatStep?: (operation: Operation, count?: number) => void;
  onWindowError?: (code: string) => void;
};
type Ready = { status: 'ready'; pair: string; port: number; expires_at: number };

// Report only completed operations to the operator. A preflight
// may identify the host more than once. Never forward a frame, token or binding.
function chatEndpoint(
  computer: Computer,
  { onChatStep: progress, onWindowError }: Pick<HostRun, 'onChatStep' | 'onWindowError'>,
  finish?: (reason: 'expired' | 'released') => void,
): Endpoint {
  let connected = false;
  let deadline: NodeJS.Timeout | undefined;
  return {
    revoke() {
      clearTimeout(deadline);
      computer.revoke();
    },
    async call(operation, params, caller, via) {
      // A window share grants a single lease. The client cannot skip the read-only first turn.
      if (finish && operation === 'acquire') {
        if (deadline) throw new Fault('busy');
        params = { ...checked(inputs.acquire, params), observe_first: true };
      }
      const result = await computer.call(operation, params, caller).catch((error: unknown) => {
        if (finish && error instanceof Fault) onWindowError?.(error.message);
        throw error;
      });
      if (finish && operation === 'acquire') {
        deadline = setTimeout(() => finish('expired'), Number(result.expires_at) - Date.now());
      }
      if (finish && operation === 'release') finish('released');
      if (
        (via === 'mcp' || (finish && operation !== 'identify')) &&
        (operation !== 'identify' || !connected)
      ) {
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
    !['accept', 'chat', 'window', 'task'].includes(options.mode) ||
    (options.mode === 'task') !== (options.task !== undefined) ||
    (options.mode === 'task' &&
      (!options.task?.target?.document ||
        !targetSchema.safeParse(options.task.target).success ||
        typeof options.task.approve !== 'function' ||
        typeof options.task.inspect !== 'function' ||
        typeof options.task.saved !== 'function' ||
        (options.task.prepareInput !== undefined &&
          typeof options.task.prepareInput !== 'function'))) ||
    (options.mode !== 'accept' && !options.ssh) ||
    (options.mode === 'window') !== (options.window !== undefined)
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
  const target = targetSchema.safeParse(options.window?.target);
  const policy = options.window?.policy === undefined ? 'read_only' : options.window.policy;
  const confirm = policy === 'confirm_each';
  if (
    options.mode === 'window' &&
    (!target.success ||
      !['read_only', 'confirm_each'].includes(policy) ||
      (options.window?.prepareInput !== undefined &&
        (!confirm || typeof options.window.prepareInput !== 'function')) ||
      (confirm
        ? typeof options.window?.approve !== 'function'
        : options.window?.approve !== undefined))
  )
    throw Error('configuration');
  const window = options.mode === 'window' ? target.data : undefined;
  const prefix = options.task
    ? 'Swarm-Task-'
    : window
      ? confirm
        ? 'Mac-Window-Confirm-'
        : 'Mac-Window-Read-'
      : options.ssh
        ? options.mode === 'chat'
          ? 'Codex-Chat-'
          : 'Auto-Check-'
        : '';
  const pair = dir + '/' + prefix + session + '.pair.json';
  const report = dir + '/' + session + '.host.json';
  const expires_at = Date.now() + options.ttl * 1000;
  const end = Promise.withResolvers<HostEnd>();
  const trial =
    options.mode === 'accept' ? new Acceptance(session, expires_at, end.resolve) : undefined;
  const computer = window
    ? new Computer({
        envId: 'window-' + session,
        backend: 'macos',
        target: window,
        maxActions: confirm ? 2 : 0,
        approve: options.window?.approve,
        prepareInput: options.window?.prepareInput,
      })
    : undefined;
  let retention: NodeJS.Timeout | undefined;
  const task = options.task
    ? new DocumentTask({
        ...options.task,
        envId: 'task-' + session,
        deadline: expires_at,
        ttlMs: Math.min(180000, options.ttl * 1000),
        onFinish: () => end.resolve('finished'),
        onUpdate(state) {
          if ((terminalStates as readonly string[]).includes(state) && !retention) {
            retention = setTimeout(() => end.resolve('unacknowledged'), 60000).unref();
          }
          options.task?.onUpdate?.(state);
        },
      })
    : undefined;
  const host = await serve(
    { port: options.port, token },
    task ??
      trial ??
      chatEndpoint(
        computer ?? new Computer({ envId: 'demo-' + session, backend: 'demo', maxActions: 1 }),
        options,
        window ? end.resolve : undefined,
      ),
  );
  const cancel = () => end.resolve('cancelled');
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  process.on('SIGHUP', cancel);
  options.signal?.addEventListener('abort', cancel, { once: true });
  if (options.signal?.aborted) cancel();
  const timer = setTimeout(() => end.resolve('expired'), expires_at - Date.now());
  let status: HostEnd = 'failed';
  let created = false;
  try {
    const port = Number(new URL(host.url).port);
    const info = await (task ?? computer)?.call('identify', {});
    const header = info
      ? {
          ...(task
            ? { format: 'swarm-windows-v3', mode: 'task', kind: 'textedit_sample' }
            : { format: 'swarm-windows-v2', mode: 'window' }),
          ssh: options.ssh,
          target: info.target,
          input_policy: info.input_policy,
          max_actions: info.max_actions,
        }
      : options.ssh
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
    clearTimeout(retention);
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    process.off('SIGHUP', cancel);
    options.signal?.removeEventListener('abort', cancel);
    await host.close(
      status === 'passed' ||
        status === 'cancelled' ||
        status === 'released' ||
        status === 'finished' ||
        status === 'unacknowledged',
    );
    if (created)
      await unlink(pair).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
  }
  if (task) return { status, taskResult: task.summary() };
  if (computer) return { status, windowSummary: computer.localSummary() };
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
