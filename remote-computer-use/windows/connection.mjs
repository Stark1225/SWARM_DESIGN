import { spawn } from 'node:child_process';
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

// The only local child is OpenSSH. No login shell, personal ssh_config, shell command,
// environment-supplied tunnel, or command from the pairing file is involved.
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
      '-v',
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
    // Let the OS client own all terminal prompts. Its private local log signals
    // successful authentication and bind *before* any bearer token can be sent.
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
      const log = await readFile(trace, 'utf8').catch(() => '');
      check(alive() && Date.now() < deadline, problem(log));
      if (
        /^debug1: Entering interactive session\./m.test(log) &&
        log.includes('Local forwarding listening on 127.0.0.1 port ' + port + '.')
      )
        break;
      await delay(100);
    }
    return { ...createLink({ pair, port, signal, close, alive }), port, exit };
  } catch (error) {
    await close();
    throw error instanceof CheckError ? error : new CheckError('ssh_failed');
  }
}

export async function checkChat(link, pair) {
  check(pair.mode === 'chat', 'wrong_mode');
  const match = (info) => {
    check(info.version === '1' && info.env_id === 'demo-' + pair.session, 'wrong_environment');
    check(info.backend === 'demo' && info.target === 'demo-counter', 'wrong_target');
    check(info.input_policy === 'demo_auto' && info.max_actions === 1, 'wrong_policy');
  };
  match(await link.http('identify'));
  await link.initialize();
  match(await link.tool('identify'));
}
