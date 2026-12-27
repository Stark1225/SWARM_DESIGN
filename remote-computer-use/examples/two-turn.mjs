// Independent demo client. Only this process's private demo can be targeted.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, lstat, writeFile, unlink } from 'node:fs/promises';

// These standalone clients only talk to the caller's loopback, including when --use-env-proxy is set.
for (const key of ['NO_PROXY', 'no_proxy']) {
  process.env[key] = [process.env[key], '127.0.0.1'].filter(Boolean).join(',');
}

const { RCU_TOKEN, RCU_ENV_ID, RCU_PORT = '7821', RCU_THREAD_ID } = process.env;
const folder = new URL('../.local/', import.meta.url);
const session = new URL('counter-session.json', folder);
const target = 'demo-counter';
function requireCondition(ok, error) {
  if (!ok) throw new Error(error);
}
async function call(op, params = {}) {
  const res = await fetch('http://127.0.0.1:' + RCU_PORT + '/v1/' + op, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + RCU_TOKEN },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(/^[a-z_]{1,64}$/.test(data?.error) ? data.error : 'request_failed');
  return data;
}
async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
async function first() {
  requireCondition(!(await exists(session)), 'session_exists');
  const binding = {
    env_id: RCU_ENV_ID,
    target,
    run_id: randomUUID(),
    thread_id: RCU_THREAD_ID ?? randomUUID(),
  };
  const grant = await call('acquire', { ...binding, observe_first: true });
  const { lease_id, expires_at } = grant;
  try {
    requireCondition(
      grant.observe_first === true && Object.entries(binding).every(([k, v]) => grant[k] === v),
      'binding_mismatch',
    );
    const frame = await call('observe', { lease_id });
    requireCondition(
      frame.target === target &&
        frame.demo?.count === 0 &&
        /^[\dA-F]{8}$/.test(frame.demo.challenge),
      'wrong_counter',
    );
    const challenge = frame.demo.challenge;
    const record = { ...binding, lease_id, expires_at, challenge, action_id: randomUUID() };
    await writeFile(session, JSON.stringify(record) + '\n', {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    return { status: 'observed', ...binding, count: 0, challenge, expires_at };
  } catch (e) {
    await call('release', { lease_id }).catch(() => {});
    throw e;
  }
}
async function continueSession(command) {
  requireCondition(await exists(session), 'no_session');
  const stat = await lstat(session);
  requireCondition(
    stat.isFile() && (stat.mode & 0o077) === 0 && stat.size < 4096,
    'unsafe_session_file',
  );
  const record = JSON.parse(await readFile(session, 'utf8'));
  const { env_id, run_id, thread_id, lease_id, action_id, expires_at, challenge } = record;
  requireCondition(
    env_id === RCU_ENV_ID &&
      record.target === target &&
      (!RCU_THREAD_ID || RCU_THREAD_ID === thread_id),
    'binding_mismatch',
  );
  requireCondition(/^[a-f0-9-]{36}$/.test(action_id), 'invalid_session');
  const binding = { env_id, run_id, thread_id, target, lease_id };
  const key = { lease_id, action_id };
  const marker = new URL('counter-' + action_id + '.sent', folder);
  async function clear() {
    await call('release', { lease_id }).catch((e) => {
      if (e.message !== 'lease_gone') throw e;
    });
    await unlink(session);
    if (await exists(marker)) await unlink(marker);
  }
  if (command === 'cancel') {
    await clear();
    return { status: 'released' };
  }
  if (!(await exists(marker))) {
    if (command === 'click') {
      const resumed = await call('resume', binding);
      requireCondition(
        Object.entries(binding).every(([k, v]) => resumed[k] === v) &&
          resumed.expires_at === expires_at,
        'binding_mismatch',
      );
      requireCondition(resumed.remaining_actions > 0, 'action_limit');
    }
    const frame = await call('observe', { lease_id });
    requireCondition(
      frame.target === target && frame.demo?.count === 0 && frame.demo.challenge === challenge,
      'counter_changed',
    );
    if (command === 'status') return { status: 'observed', challenge, count: 0, expires_at };
    // A later invocation must reconcile by receipt, even if the process dies before the HTTP reply.
    await writeFile(marker, 'submitted\n', { flag: 'wx', mode: 0o600, flush: true });
    await call('act', {
      ...key,
      frame_id: frame.frame_id,
      action: { type: 'click', x: 540, y: 150 },
    });
  }
  const receipt = await call('receipt', key);
  requireCondition(receipt.status === 'applied', receipt.error ?? receipt.status);
  const after = await call('observe', { lease_id });
  requireCondition(
    after.target === target &&
      after.demo?.count === 1 &&
      after.demo.challenge === null &&
      after.demo.receipt === receipt.application_receipt &&
      /^[\dA-F]{8}$/.test(after.demo.receipt),
    'verification_failed',
  );
  await clear();
  return {
    status: 'verified',
    env_id,
    run_id,
    thread_id,
    challenge,
    count: 1,
    receipt: after.demo.receipt,
  };
}
async function main() {
  const command = process.argv[2];
  requireCondition(
    ['observe', 'click', 'status', 'cancel'].includes(command),
    'usage: observe | click | status | cancel',
  );
  requireCondition(
    RCU_ENV_ID && RCU_TOKEN && /^[1-9][0-9]{0,4}$/.test(RCU_PORT) && Number(RCU_PORT) <= 65535,
    'invalid_configuration',
  );
  requireCondition((process.env.RCU_TARGET ?? target) === target, 'wrong_target');
  requireCondition((process.env.RCU_INPUT_POLICY ?? 'demo_auto') === 'demo_auto', 'wrong_policy');
  const info = await call('identify');
  requireCondition(
    info.version === '1' &&
      info.env_id === RCU_ENV_ID &&
      info.backend === 'demo' &&
      info.target === target &&
      info.input_policy === 'demo_auto',
    'wrong_environment',
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const dir = await lstat(folder);
  requireCondition(dir.isDirectory() && (dir.mode & 0o077) === 0, 'unsafe_session_directory');
  return command === 'observe' ? first() : continueSession(command);
}
main()
  .then((value) => console.log(JSON.stringify(value)))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
