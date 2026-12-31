import { chatScope } from './portable.mjs';
import { execFile, spawn } from 'node:child_process';
import { request } from 'node:http';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { check, CheckError, createLink } from '../examples/accept-link.mjs';

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  return port;
}

function problem(text) {
  if (/Host key verification failed|HOST IDENTIFICATION HAS CHANGED/i.test(text))
    return 'ssh_host_key';
  if (/Permission denied|Authentication failed/i.test(text)) return 'ssh_authentication';
  if (/Address already in use|cannot listen to port/i.test(text)) return 'local_port_in_use';
  if (/Connection refused|timed out|No route to host/i.test(text)) return 'ssh_network';
  return 'ssh_failed';
}

const exec = promisify(execFile);

// netstat translates its state column on some systems. Local address, zero
// foreign endpoint and owning PID identify the exact IPv4 listening socket.
export function hasWindowsListener(table, pid, port) {
  return table.split(/\r?\n/).some((line) => {
    const fields = line.trim().split(/\s+/);
    return (
      fields.length >= 5 &&
      fields[0] === 'TCP' &&
      fields[1] === '127.0.0.1:' + port &&
      fields[2] === '0.0.0.0:0' &&
      fields.at(-1) === String(pid)
    );
  });
}

async function ownsListener(pid, port, signal) {
  const opts = { timeout: 4000, windowsHide: true, signal, maxBuffer: 8 * 1024 * 1024 };
  try {
    if (process.platform === 'win32') {
      const tool = join(process.env.SystemRoot, 'System32', 'netstat.exe');
      const { stdout } = await exec(tool, ['-a', '-n', '-o', '-p', 'TCP'], opts);
      return hasWindowsListener(stdout, pid, port);
    }
    // The integration harness uses native OpenSSH on macOS.
    const { stdout } = await exec(
      '/usr/sbin/lsof',
      ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fpn'],
      opts,
    );
    const fields = stdout.split('\n');
    return fields.includes('p' + pid) && fields.includes('n127.0.0.1:' + port);
  } catch {
    throw new CheckError(signal.aborted ? 'cancelled' : 'listener_check_failed');
  }
}

// The computer service must challenge an anonymous client. No credential,
// session ID or user data travels on this request. Never follow redirects.
function probe(port, signal) {
  return new Promise((resolve) => {
    const req = request(
      {
        method: 'POST',
        hostname: '127.0.0.1',
        port,
        path: '/v1/identify',
        agent: false,
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      },
      (res) => {
        const ok = res.statusCode === 401 && res.headers['www-authenticate'] === 'Bearer';
        res.resume();
        resolve(ok ? 'ready' : 'unexpected_service');
      },
    );
    req.on('error', (err) =>
      resolve(err.code === 'ECONNREFUSED' ? 'pending' : 'forward_unavailable'),
    );
    req.end();
  });
}

// No login shell, personal ssh_config or command from the pairing file.
export async function openMac(pair, options, signal) {
  check(!signal.aborted, 'cancelled');
  check(Date.now() < pair.expires_at, 'pair_expired');
  const { ssh } = pair;
  const port = await freePort();
  const cwd = await mkdtemp(join(options.data, 'link-'));
  const trace = join(cwd, 'connection.log');
  let child,
    exit,
    ended = false;
  const alive = () => child && !ended && child.exitCode === null && child.signalCode === null;
  async function close() {
    if (alive()) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      try {
        await exit;
      } finally {
        clearTimeout(timer);
      }
    }
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
  try {
    await writeFile(join(cwd, 'known_hosts'), 'swarm-mac ssh-ed25519 ' + ssh.key + '\n', {
      mode: 0o600,
      flag: 'wx',
    });
    await writeFile(join(cwd, 'empty.conf'), '', { mode: 0o600, flag: 'wx' });
    const args = [
      '-F',
      'empty.conf',
      '-N',
      '-T',
      '-a',
      '-x',
      '-E',
      'connection.log',
      '-o',
      'UserKnownHostsFile=known_hosts',
      '-o',
      'GlobalKnownHostsFile=none',
      '-o',
      'HostKeyAlias=swarm-mac',
      '-o',
      'HostKeyAlgorithms=ssh-ed25519',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'UpdateHostKeys=no',
      '-o',
      'CheckHostIP=no',
      '-o',
      'GatewayPorts=no',
      '-o',
      'Tunnel=no',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ConnectTimeout=10',
      '-o',
      'ConnectionAttempts=1',
      '-o',
      'NumberOfPasswordPrompts=1',
      '-o',
      'ServerAliveInterval=10',
      '-o',
      'ServerAliveCountMax=2',
      ...(options.identity
        ? ['-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-i', options.identity]
        : []),
      '-p',
      String(ssh.port),
      '-l',
      ssh.user,
      '-L',
      '127.0.0.1:' + port + ':127.0.0.1:' + pair.port,
      ssh.host,
    ];
    // The OS client owns terminal prompts. Its error log is only read after exit.
    child = spawn(options.file, args, { cwd, env: options.env, stdio: 'inherit', shell: false });
    exit = new Promise((resolve) => {
      child.once('error', () => {
        ended = true;
        resolve();
      });
      child.once('close', () => {
        ended = true;
        resolve();
      });
    });
    const deadline = Math.min(pair.expires_at, Date.now() + 90000);
    while (true) {
      check(!signal.aborted, 'cancelled');
      if (!alive()) {
        const log = await readFile(trace, 'utf8').catch(() => '');
        throw new CheckError(problem(log));
      }
      check(Date.now() < pair.expires_at, 'pair_expired');
      check(Date.now() < deadline, 'ssh_timeout');
      const status = await probe(port, signal);
      check(!signal.aborted, 'cancelled');
      if (!alive()) continue;
      if (status === 'pending') {
        await delay(180);
        continue;
      }
      check(status === 'ready', status);
      check(await ownsListener(child.pid, port, signal), 'listener_owner_mismatch');
      check(alive(), 'connection_lost');
      check(!signal.aborted && Date.now() < pair.expires_at, 'pair_expired');
      break;
    }
    return { ...createLink({ pair, port, signal, close, alive }), port, exit };
  } catch (error) {
    await close();
    throw error instanceof CheckError ? error : new CheckError('ssh_failed');
  }
}

export async function checkChat(link, pair) {
  const expected = chatScope(pair);
  const match = (info) => {
    check(info?.version === '1' && info.env_id === expected.env_id, 'wrong_environment');
    check(info.backend === expected.backend && info.target === expected.target, 'wrong_target');
    check(
      info.input_policy === expected.input_policy && info.max_actions === expected.max_actions,
      'wrong_policy',
    );
    if (pair.mode === 'task') check(info.kind === expected.kind, 'wrong_policy');
    const actions =
      pair.mode === 'task' ? ['set_text'] : expected.max_actions ? ['click', 'set_text'] : [];
    check(
      Array.isArray(info.actions) &&
        info.actions.length === actions.length &&
        actions.every((a) => info.actions.includes(a)),
      'wrong_policy',
    );
  };
  match(await link.http('identify'));
  await link.initialize();
  match(await link.tool('identify'));
}
