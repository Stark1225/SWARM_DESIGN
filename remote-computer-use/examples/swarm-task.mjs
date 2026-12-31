// Dependency-free reference caller. Supply a verified, open loopback tunnel and the same
// four identifiers on every turn. Never put a credential in arguments or a result.
import { fileURLToPath } from 'node:url';
import { check, CheckError, createLink } from './accept-link.mjs';

const kind = 'textedit_sample';
const evidence = {
  initial: 'empty',
  receipt: 'applied',
  body: 'matched',
  release: 'released',
  save: 'saved',
};
const fields = {
  status: [
    'preparing',
    'awaiting_confirmation',
    'running',
    'cancelling',
    'saving',
    'cancelled',
    'expired',
    'failed',
    'rejected',
    'unknown',
    'unverified',
    'passed',
  ],
  initial: ['unchecked', 'empty'],
  receipt: ['none', 'applied', 'unknown', 'rejected'],
  body: ['unchecked', 'matched'],
  release: ['none', 'released', 'revoked'],
  save: ['unchecked', 'pending', 'changed', 'unavailable', 'saved'],
};
const terminal = ['cancelled', 'expired', 'failed', 'rejected', 'unknown', 'unverified', 'passed'];
const matches = (data, expected) => Object.entries(expected).every(([k, v]) => data?.[k] === v);
export function readReport(data, binding) {
  const keys = [...Object.keys(binding), ...Object.keys(fields), 'kind', 'expires_at', 'error'];
  check(
    matches(data, { ...binding, kind }) &&
      Object.keys(data).every((k) => keys.includes(k)) &&
      Number.isSafeInteger(data.expires_at) &&
      data.expires_at >= 0 &&
      Object.entries(fields).every(([k, values]) => values.includes(data[k])) &&
      (data.error === undefined ||
        (typeof data.error === 'string' && /^[a-z_]{1,64}$/.test(data.error))) &&
      (data.status === 'passed'
        ? matches(data, evidence) && data.error === undefined
        : data.save !== 'saved'),
    'invalid_report',
  );
  return data;
}

export async function runTask(args, env, signal) {
  const [op, flag] = args;
  check(['submit', 'resume', 'status', 'cancel', 'finish'].includes(op), 'invalid_operation');
  if (op === 'resume') check(args.length === 2 && flag === '--confirmed', 'confirmation_required');
  else check(args.length === 1, 'invalid_operation');
  const {
    RCU_ENV_ID: env_id,
    RCU_TARGET: target,
    RCU_TASK_ID: task_id,
    RCU_THREAD_ID: thread_id,
    RCU_PORT: port,
    RCU_TOKEN: token,
  } = env;
  const name = (value) =>
    typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(value);
  check(
    [env_id, thread_id, task_id].every(name) &&
      env_id.startsWith('task-') &&
      /^com\.apple\.TextEdit:[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(target) &&
      /^[1-9]\d{0,4}$/.test(port) &&
      Number(port) <= 65535 &&
      typeof token === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(token),
    'invalid_configuration',
  );
  const binding = { task_id, thread_id, env_id, target };
  const link = createLink({
    pair: { mode: 'task', token },
    port,
    signal,
    alive: () => !signal.aborted,
    close: async () => {},
  });
  const info = await link.http('identify');
  check(
    matches(info, {
      kind,
      version: '1',
      env_id,
      target,
      backend: 'macos',
      input_policy: 'confirm_each',
      max_actions: 1,
    }) &&
      Array.isArray(info.actions) &&
      info.actions.length === 1 &&
      info.actions[0] === 'set_text',
    'wrong_scope',
  );
  if (op === 'resume' || op === 'finish') {
    const state = readReport(await link.http('status', binding), binding);
    if (op === 'finish') {
      check(terminal.includes(state.status), 'task_pending');
      const response = await link.http('finish', binding);
      check(response?.status === 'closed', 'invalid_report');
      return { status: 'closed' };
    }
    if (state.status !== 'awaiting_confirmation') return state;
    check(
      state.initial === 'empty' &&
        state.receipt === 'none' &&
        state.release === 'none' &&
        state.expires_at > Date.now(),
      'confirmation_expired',
    );
  }
  const request = op === 'submit' ? { ...binding, kind } : binding;
  return readReport(await link.http(op, request), binding);
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  try {
    const report = await runTask(process.argv.slice(2), process.env, stop.signal);
    console.log(JSON.stringify(report));
    if (terminal.includes(report.status) && report.status !== 'passed') process.exitCode = 2;
  } catch (error) {
    console.error(error instanceof CheckError ? error.message : 'request_failed');
    process.exitCode = 1;
  }
}
