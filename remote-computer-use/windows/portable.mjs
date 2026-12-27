import { createHash } from 'node:crypto';
import { mkdir, lstat, readFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { delimiter, isAbsolute, join } from 'node:path';

function need(ok, code = 'invalid_pair') {
  if (!ok) throw Error(code);
}

export function privateAddress(ip) {
  return (
    typeof ip === 'string' &&
    isIPv4(ip) &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(ip)
  );
}
const portNumber = (p) => Number.isInteger(p) && p >= 1 && p <= 65535;
const shape = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  Object.keys(obj).length === keys.split(' ').length &&
  Object.keys(obj).sort().join(' ') === keys;
export function parsePair(raw) {
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    throw Error('invalid_pair');
  }
  need(
    shape(p, 'expires_at format mode port session ssh token') &&
      p.format === 'swarm-windows-v1' &&
      ['accept', 'chat'].includes(p.mode) &&
      typeof p.session === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(p.session) &&
      typeof p.token === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(p.token) &&
      portNumber(p.port) &&
      Number.isSafeInteger(p.expires_at) &&
      p.expires_at <= Date.now() + 630000,
  );
  need(p.expires_at > Date.now(), 'pair_expired');
  const h = p.ssh;
  need(
    shape(h, 'host key port user') &&
      privateAddress(h.host) &&
      portNumber(h.port) &&
      typeof h.user === 'string' &&
      /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(h.user) &&
      h.user.toLowerCase() !== 'root' &&
      typeof h.key === 'string' &&
      /^AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/.test(h.key),
  );
  return p;
}

// Match the exact file shown by the Mac operator, before attempting SSH.
export function pairCode(raw) {
  return createHash('sha256').update(raw).digest('hex').slice(0, 12).toUpperCase();
}
export async function readPair(file, code) {
  const stat = await lstat(file).catch(() => null);
  need(stat?.isFile() && stat.size < 2048);
  const raw = await readFile(file, 'utf8');
  const p = parsePair(raw);
  need(pairCode(raw) === code.replaceAll('-', '').trim().toUpperCase(), 'pair_code');
  return p;
}

export async function prepare(root, system = process.env) {
  need(system.LOCALAPPDATA && isAbsolute(system.LOCALAPPDATA), 'profile_missing');
  const data = join(system.LOCALAPPDATA, 'SWARM_DESIGN');
  const cwd = join(data, 'workspace');
  const home = join(data, 'codex');
  for (const path of [data, home, cwd]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    need((await lstat(path)).isDirectory(), 'profile_missing');
  }
  const env = {};
  // Keep Windows networking, console and browser-login settings. No inherited service
  // credentials, Codex overrides, executable hooks or global provider selection.
  for (const [key, value] of Object.entries(system)) {
    if (
      /^(?:SystemRoot|windir|SystemDrive|ComSpec|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TEMP|TMP|USERNAME|USERDOMAIN|COMPUTERNAME|ProgramFiles(?:\(x86\))?|ProgramW6432|ProgramData|CommonProgramFiles(?:\(x86\))?|PUBLIC|PATHEXT|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|ALLUSERSPROFILE|OS|LANG|TERM|COLORTERM|WT_SESSION|SSH_AUTH_SOCK|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$/i.test(
        key,
      )
    )
      env[key] = value;
  }
  const folder = join(root, 'runtime', 'codex');
  env.CODEX_HOME = home;
  env.PATH = [join(folder, 'bin'), join(folder, 'codex-path'), system.PATH ?? system.Path]
    .filter(Boolean)
    .join(delimiter);
  return { env, cwd, data, file: join(folder, 'bin', 'codex.exe') };
}

export function cliOptions(options, remote) {
  const env = { ...options.env };
  const config = [
    'forced_login_method="chatgpt"',
    'model_provider="openai"',
    'sandbox_mode="read-only"',
    'approval_policy="on-request"',
    'check_for_update_on_startup=false',
  ];
  if (remote) {
    const { pair, port } = remote;
    need(pair.mode === 'chat', 'wrong_mode');
    need(portNumber(port));
    need(pair.expires_at > Date.now(), 'pair_expired');
    env.RCU_TOKEN = pair.token;
    const old = Object.keys(env).find((k) => k.toUpperCase() === 'NO_PROXY');
    const local = ['127.0.0.1', 'localhost', '::1', old && env[old]].filter(Boolean).join(',');
    if (old) delete env[old];
    env.NO_PROXY = local;
    config.push(
      'features.shell_tool=false',
      'features.hooks=false',
      'features.multi_agent=false',
      'shell_environment_policy.exclude=["RCU_*"]',
      'mcp_servers.swarm_rcu.url="http://127.0.0.1:' + port + '/mcp"',
      'mcp_servers.swarm_rcu.bearer_token_env_var="RCU_TOKEN"',
      'mcp_servers.swarm_rcu.required=true',
      'mcp_servers.swarm_rcu.startup_timeout_sec=10',
      'mcp_servers.swarm_rcu.tool_timeout_sec=50',
      'developer_instructions=' +
        JSON.stringify(
          '用中文回复。只能用 swarm_rcu 操作 demo-' +
            pair.session +
            ' 的 demo-counter。先 identify 核对环境。第一轮用 observe_first=true 申请租约并观察，然后等待。第二轮仅在用户明确要求后才可用原绑定 resume 并重新 observe，最多点击一次加号，核对 receipt 和结果并 release。失败不补点。不要输出凭据。',
        ),
    );
  } else {
    config.push('developer_instructions="默认用中文回复。"');
  }
  return { ...options, env, args: config.flatMap((v) => ['-c', v]) };
}
