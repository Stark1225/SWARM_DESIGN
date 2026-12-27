import assert from 'node:assert/strict';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import { binding, httpClient } from './support.ts';

const exec = promisify(execFile);
const loopback = '127.0.0.1';
async function freePort() {
  const socket = createServer();
  socket.listen(0, loopback);
  await once(socket, 'listening');
  const address = socket.address();
  assert(address && typeof address !== 'string');
  socket.close();
  await once(socket, 'close');
  return address.port;
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close');
  child.kill('SIGTERM');
  const timeout = setTimeout(() => child.kill('SIGKILL'), 2000);
  try {
    await closed;
  } finally {
    clearTimeout(timeout);
  }
}

// A private, short-lived OpenSSH server. No system configuration, user keys or login shells.
export async function sshFixture(t: TestContext, host: { url: string; token: string }) {
  assert.notEqual(process.getuid?.(), 0, 'Run the SSH fixture as an ordinary macOS user');
  const dir = await mkdtemp(join(tmpdir(), 'swarm-ssh-'));
  const children = new Set<ChildProcess>();
  t.after(async () => {
    try {
      for (const child of [...children].reverse()) await stop(child);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
  const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: dir, LC_ALL: 'C' };
  const port = await freePort();
  const destination = new URL(host.url).port;
  const write = (name: string, data: string) => writeFile(join(dir, name), data, { mode: 0o600 });
  await cp('examples', join(dir, 'examples'), { recursive: true });
  for (const key of ['host', 'caller']) {
    await exec(
      '/usr/bin/ssh-keygen',
      ['-q', '-t', 'ed25519', '-N', '', '-C', 'rcu-test', '-f', key],
      {
        cwd: dir,
        env,
      },
    );
    const publicKey = await readFile(join(dir, key + '.pub'), 'utf8');
    await write(key + '.known', '[' + loopback + ']:' + port + ' ' + publicKey);
  }
  await write(
    'sshd_config',
    `AddressFamily inet
ListenAddress 127.0.0.1
Port ${port}
PidFile "${dir}/pid"
HostKey "${dir}/host"
AuthorizedKeysFile "${dir}/caller.pub"
StrictModes yes
UsePAM no
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PermitTTY no
MaxSessions 0
PermitTunnel no
X11Forwarding no
AllowAgentForwarding no
AllowStreamLocalForwarding no
AllowTcpForwarding local
PermitOpen 127.0.0.1:${destination}
PermitListen none
GatewayPorts no
LogLevel INFO
`,
  );
  await write(
    'ssh_config',
    `Host wrong-key
  UserKnownHostsFile "${dir}/caller.known"
Host rcu-test wrong-key
  HostName 127.0.0.1
  Port ${port}
  IdentityFile "${dir}/caller"
  IdentitiesOnly yes
  IdentityAgent none
  UserKnownHostsFile "${dir}/host.known"
  GlobalKnownHostsFile /dev/null
`,
  );
  const daemon = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', join(dir, 'sshd_config')], {
    cwd: dir,
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  children.add(daemon);
  const lines = createInterface({ input: daemon.stderr });
  const [first] = await Promise.race([
    once(lines, 'line', { signal: AbortSignal.timeout(6000) }),
    once(daemon, 'close').then(() => {
      throw Error('Private sshd could not start');
    }),
  ]);
  assert.match(first, /^Server listening on 127\.0\.0\.1 port /);

  const local = await freePort();
  const url = 'http://' + loopback + ':' + local;
  const callerEnv = {
    ...env,
    RCU_PORT: String(local),
    RCU_REMOTE_PORT: destination,
    RCU_SSH_CONFIG: join(dir, 'ssh_config'),
  };
  async function open(alias = 'rcu-test', overrides: NodeJS.ProcessEnv = {}) {
    const client = spawn('/bin/sh', ['examples/tunnel.sh', alias], {
      cwd: dir,
      env: { ...callerEnv, ...overrides },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.add(client);
    const output = createInterface({ input: client.stdout });
    let stderr = '';
    client.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-2048);
    });
    const result = await Promise.race([
      once(output, 'line', { signal: AbortSignal.timeout(10000) }),
      once(client, 'close').then(() => []),
    ]);
    if (!result.length) {
      assert(!stderr.includes(host.token));
      if (stderr.includes('Host key verification failed')) throw Error('ssh_host_key_rejected');
      if (stderr.includes('Address already in use')) throw Error('ssh_port_occupied');
      throw Error('ssh_start_failed');
    }
    assert.equal(result[0], 'RCU_SSH_READY');
    return { ...httpClient(url, host.token), stop: () => stop(client) };
  }
  async function run(script: string, args: string[] = [], overrides: NodeJS.ProcessEnv = {}) {
    const proc = spawn(process.execPath, ['examples/' + script + '.mjs', ...args], {
      cwd: dir,
      env: { ...callerEnv, RCU_ENV_ID: binding.env_id, RCU_TOKEN: host.token, ...overrides },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 16000,
    });
    let out = '',
      err = '';
    proc.stdout.on('data', (chunk) => (out += chunk));
    proc.stderr.on('data', (chunk) => (err += chunk));
    const [code] = await once(proc, 'close');
    assert(!(out + err).includes(host.token));
    assert(!/png_base64|lease_id/.test(out));
    return { code, err, data: out ? JSON.parse(out) : undefined };
  }
  return { open, run, url, dir };
}
