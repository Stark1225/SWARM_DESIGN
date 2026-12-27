// Opt-in, bounded test of the isolated acceptance endpoint. Never targets a real window.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { check, CheckError, connect } from './accept-link.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sample = (value) => typeof value === 'string' && /^[A-F0-9]{8}$/.test(value);
const dir = '.local/acceptance';

async function configuration() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        init: { type: 'boolean' },
        help: { type: 'boolean' },
        ssh: { type: 'string' },
        pair: { type: 'string' },
      },
    }));
  } catch {
    throw new CheckError('invalid_configuration');
  }
  if (values.help) {
    console.log(
      'node examples/accept.mjs --init\nnode examples/accept.mjs --ssh <alias> [--pair .local/accept.json]',
    );
    return;
  }
  check(
    process.platform !== 'win32' && Number(process.versions.node.split('.')[0]) >= 24,
    'node24_and_posix_required',
  );
  const port = process.env.RCU_PORT ?? '17821';
  if (values.init) check(!values.ssh && !values.pair, 'invalid_configuration');
  else
    check(
      values.ssh &&
        /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.ssh) &&
        /^[1-9]\d{0,4}$/.test(port) &&
        Number(port) <= 65535,
      'invalid_configuration',
    );
  for (const path of ['.local', dir]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    const stat = await lstat(path);
    check(
      stat.isDirectory() && stat.uid === process.getuid?.() && !(stat.mode & 0o077),
      'private_directory',
    );
  }
  if (values.init) {
    const path = '.local/ssh_config';
    const template = await readFile(new URL('ssh_config.example', import.meta.url));
    let created = true;
    try {
      await writeFile(path, template, { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      created = false;
    }
    console.log(
      JSON.stringify({
        status: created ? 'initialized' : 'preserved',
        config: path,
        pair: '.local/accept.json',
      }),
    );
    return;
  }
  values.pair ??= '.local/accept.json';
  const file = await lstat(values.pair).catch(() => null);
  check(
    file?.isFile() && file.uid === process.getuid?.() && !(file.mode & 0o077) && file.size < 2048,
    'private_pair_required',
  );
  let pair;
  try {
    pair = JSON.parse(await readFile(values.pair, 'utf8'));
  } catch {
    throw new CheckError('invalid_pair');
  }
  check(
    pair?.format === 'rcu-pair-v1' &&
      typeof pair.session === 'string' &&
      uuid.test(pair.session) &&
      typeof pair.token === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(pair.token) &&
      Number.isInteger(pair.port) &&
      pair.port >= 1 &&
      pair.port <= 65535 &&
      Number.isSafeInteger(pair.expires_at),
    'invalid_pair',
  );
  check(pair.expires_at > Date.now(), 'pair_expired');
  return { alias: values.ssh, port, pair };
}

function identity(info, env) {
  check(info?.version === '1' && info.env_id === env, 'wrong_environment');
  check(info.backend === 'demo' && info.target === 'demo-counter', 'wrong_target');
  check(
    info.input_policy === 'demo_auto' &&
      info.max_actions === 1 &&
      Array.isArray(info.actions) &&
      info.actions.length === 1 &&
      info.actions[0] === 'click',
    'wrong_policy',
  );
}
function sameBinding(data, binding) {
  check(
    Object.entries(binding).every(([key, value]) => data?.[key] === value),
    'binding_mismatch',
  );
}

export async function runAcceptance({ pair, signal, dir, openLink, onRound }) {
  const report = dir + '/' + pair.session + '.' + randomUUID() + '.caller.json';
  const result = {
    format: 'rcu-acceptance-v1',
    session: pair.session,
    role: 'caller',
    status: 'failed',
    reconnects: 0,
    recoveries: 0,
    rounds: [],
  };
  const env_id = 'demo-' + pair.session;
  let trusted = false;
  let stage = 'connect',
    link,
    lease;
  async function open() {
    trusted = false;
    check(Date.now() < pair.expires_at, 'pair_expired');
    link = await openLink();
  }
  async function reconnect() {
    await link.close();
    await open();
    await link.initialize();
    identity(await link.tool('identify'), env_id);
    trusted = true;
    result.reconnects++;
  }

  async function observeFirst(n) {
    stage = 'identify';
    identity(await link.http('identify'), env_id);
    trusted = true;
    const binding = {
      env_id,
      target: 'demo-counter',
      run_id: 'round-' + n,
      thread_id: randomUUID(),
    };
    stage = 'acquire';
    const grant = await link.http('acquire', { ...binding, observe_first: true });
    sameBinding(grant, binding);
    check(
      grant.observe_first === true &&
        uuid.test(grant.lease_id) &&
        Number.isSafeInteger(grant.expires_at),
      'binding_mismatch',
    );
    lease = { lease_id: grant.lease_id };
    stage = 'observe';
    const before = await link.http('observe', lease);
    check(
      before.target === binding.target &&
        before.demo?.count === 0 &&
        sample(before.demo.challenge) &&
        uuid.test(before.frame_id) &&
        before.png_base64?.startsWith('iVBORw0KGgo'),
      'wrong_counter',
    );
    const challenge = before.demo.challenge;
    check(!result.rounds.some((r) => r.challenge === challenge), 'reused_counter');

    return { binding, firstFrame: before.frame_id, challenge, expiresAt: grant.expires_at };
  }
  async function resumeTurn({ binding, firstFrame, challenge, expiresAt }) {
    stage = 'reconnect';
    await reconnect();
    stage = 'resume';
    const resume = { ...binding, ...lease };
    const continued = await link.tool('resume', resume);
    sameBinding(continued, resume);
    check(
      continued.remaining_actions === 1 && continued.expires_at === expiresAt,
      'binding_mismatch',
    );
    const frame = await link.tool('observe', lease);
    check(
      frame.target === binding.target &&
        frame.demo?.count === 0 &&
        frame.demo.challenge === challenge &&
        uuid.test(frame.frame_id) &&
        frame.frame_id !== firstFrame,
      'wrong_counter',
    );

    return frame;
  }
  async function pressOnce(frame) {
    stage = 'act';
    const key = { ...lease, action_id: randomUUID() };
    // One submission only. A transport error never causes a second click.
    let applied, proof;
    try {
      applied = await link.tool('act', {
        ...key,
        frame_id: frame.frame_id,
        action: { type: 'click', x: 540, y: 150 },
      });
      check(
        applied.status === 'applied' &&
          applied.frame_id === frame.frame_id &&
          applied.action_id === key.action_id,
        'outcome_unknown',
      );
      stage = 'receipt';
      proof = await link.tool('receipt', key);
    } catch (error) {
      if (signal.aborted || (error instanceof CheckError && error.message !== 'connection_lost'))
        throw error;
      stage = 'reconcile';
      await reconnect();
      // The original action may already have reached the app. Query its id only.
      for (let tries = 0; tries < 10; tries++) {
        proof = await link.tool('receipt', key).catch((err) => {
          if (err instanceof CheckError && err.message === 'busy') return { status: 'processing' };
          throw err;
        });
        if (proof.status !== 'processing') break;
        await delay(150, undefined, { signal });
      }
      check(proof?.status === 'applied', 'outcome_unknown');
      result.recoveries++;
    }
    const receipt = proof.application_receipt;
    check(
      proof.status === 'applied' &&
        proof.frame_id === frame.frame_id &&
        proof.action_id === key.action_id &&
        sample(receipt) &&
        (!applied || receipt === applied.application_receipt) &&
        !result.rounds.some((r) => r.receipt === receipt),
      'receipt_mismatch',
    );

    return receipt;
  }
  async function verifyAndRelease(challenge, frameId, receipt) {
    const after = await link.tool('observe', lease);
    check(
      after.target === 'demo-counter' &&
        after.demo?.count === 1 &&
        after.demo.challenge === null &&
        after.demo.receipt === receipt &&
        uuid.test(after.frame_id) &&
        after.frame_id !== frameId,
      'verification_failed',
    );
    stage = 'release';
    check((await link.tool('release', lease)).status === 'released', 'release_failed');
    lease = undefined;
    result.rounds.push({ challenge, initial: 0, final: 1, receipt });
    onRound?.(result.rounds.length);
  }
  try {
    await open();
    for (let n = 1; n <= 3; n++) {
      const initial = await observeFirst(n);
      const frame = await resumeTurn(initial);
      const receipt = await pressOnce(frame);
      await verifyAndRelease(initial.challenge, frame.frame_id, receipt);
    }
    result.status = 'passed';
  } catch (error) {
    result.stage = stage;
    result.error = error instanceof CheckError ? error.message : 'connection_lost';
    if (signal.aborted) {
      result.status = 'cancelled';
      result.error = 'cancelled';
    }
    if (lease && trusted) await link.http('release', lease, { cleanup: true }).catch(() => {});
  } finally {
    await link?.close();
  }
  await writeFile(report, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return {
    status: result.status,
    passed: result.rounds.length,
    report,
    stage: result.stage,
    error: result.error,
  };
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  try {
    const config = await configuration();
    if (config) {
      const { alias, port, pair } = config;
      const result = await runAcceptance({
        pair,
        signal: abort.signal,
        dir,
        openLink: () => connect(alias, port, pair, abort.signal),
      });
      console.log(JSON.stringify(result));
      if (result.status !== 'passed') process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof CheckError ? error.message : 'acceptance_client_failed');
    process.exitCode = 1;
  }
}
