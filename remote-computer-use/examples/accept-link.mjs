// Minimal client for this service's stateless JSON responses. No general-purpose RPC or redirects.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';

export class CheckError extends Error {}
export function check(value, code = 'unexpected_response') {
  if (!value) throw new CheckError(code);
}
const version = '2025-11-25';
const desktopOperations = ['identify', 'acquire', 'observe', 'resume', 'act', 'receipt', 'release'];
const allowedErrors = new Set([
  'task_closed',
  'task_pending',
  'task_missing',
  'unauthorized',
  'acceptance_scope',
  'busy',
  'wrong_environment',
  'wrong_target',
  'wrong_policy',
  'binding_mismatch',
  'lease_gone',
  'stale_frame',
  'action_limit',
  'receipt_missing',
  'request_cancelled',
  'driver_unavailable',
  'outcome_unknown',
]);

export async function connect(alias, port, pair, signal) {
  check(!signal.aborted, 'cancelled');
  const env = { LC_ALL: 'C', RCU_PORT: port, RCU_REMOTE_PORT: String(pair.port) };
  for (const key of ['PATH', 'HOME', 'SSH_AUTH_SOCK', 'RCU_SSH_CONFIG']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const script = fileURLToPath(new URL('tunnel.sh', import.meta.url));
  const ssh = spawn('/bin/sh', [script, alias], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let problem = 'ssh_failed';
  let ended = false;
  const exit = once(ssh, 'close').then(() => {
    ended = true;
  });
  ssh.stderr.on('data', (chunk) => {
    const text = String(chunk);
    if (text.includes('Host key verification failed')) problem = 'ssh_host_key';
    if (text.includes('Address already in use')) problem = 'local_port_in_use';
    if (text.includes('Permission denied')) problem = 'ssh_authentication';
    if (text.includes('dedicated')) problem = 'ssh_configuration';
  });
  async function close() {
    if (ended) return;
    ssh.kill('SIGTERM');
    const timer = setTimeout(() => ssh.kill('SIGKILL'), 2000);
    try {
      await exit;
    } finally {
      clearTimeout(timer);
    }
  }
  const output = createInterface({ input: ssh.stdout });
  try {
    const ready = await Promise.race([
      once(output, 'line', { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }),
      exit.then(() => []),
    ]);
    check(String(ready[0]).trim() === 'RCU_SSH_READY' && !ended, problem);
  } catch (error) {
    await close();
    throw error instanceof CheckError
      ? error
      : new CheckError(signal.aborted ? 'cancelled' : 'ssh_failed');
  }
  return createLink({
    pair,
    port,
    signal,
    close,
    alive: () => !ended && ssh.exitCode === null && ssh.signalCode === null,
  });
}

export function createLink({ pair, port, signal, close, alive }) {
  const task = pair.mode === 'task';
  const required = task
    ? ['identify', 'submit', 'resume', 'status', 'cancel', 'finish']
    : desktopOperations;
  const prefix = task ? 'swarm_' : 'rcu_';
  async function post(path, body, options = {}) {
    check(alive(), 'connection_lost');
    const timeout = AbortSignal.timeout(
      options.cleanup
        ? 1800
        : task &&
            (path === '/v1/tasks/resume' ||
              path === '/v1/tasks/cancel' ||
              ['swarm_resume', 'swarm_cancel'].includes(body?.params?.name))
          ? 330000
          : 15000,
    );
    const req = request({
      method: 'POST',
      hostname: '127.0.0.1',
      port: Number(port),
      path,
      agent: false,
      signal: options.cleanup ? timeout : AbortSignal.any([signal, timeout]),
      headers: {
        authorization: 'Bearer ' + pair.token,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(path === '/mcp' && body.method !== 'initialize'
          ? { 'MCP-Protocol-Version': version }
          : {}),
      },
    });
    const response = once(req, 'response');
    req.end(JSON.stringify(body));
    const [res] = await response;
    if (res.statusCode === 202 && body.method === 'notifications/initialized') {
      res.resume();
      return;
    }
    if (res.statusCode !== 200) {
      res.destroy();
      throw new CheckError(res.statusCode === 401 ? 'unauthorized' : 'request_rejected');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of res) {
      length += chunk.length;
      check(length <= 1024 * 1024);
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      throw new CheckError('unexpected_response');
    }
  }
  let id = 0;
  async function rpc(method, params) {
    const msg = { jsonrpc: '2.0', id: ++id, method, params };
    const reply = await post('/mcp', msg);
    check(
      reply?.jsonrpc === '2.0' && reply.id === msg.id && reply.result && !reply.error,
      'mcp_protocol',
    );
    return reply.result;
  }
  async function initialize() {
    const init = await rpc('initialize', {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 'swarm-acceptance', version: '1' },
    });
    check(init.protocolVersion === version && init.capabilities?.tools, 'mcp_protocol');
    await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' });
    const { tools } = await rpc('tools/list', {});
    check(
      Array.isArray(tools) &&
        (!task || tools.length === required.length) &&
        required.every((name) => tools.some((tool) => tool.name === prefix + name)),
      'mcp_tools',
    );
  }
  async function tool(op, params = {}) {
    const result = await rpc('tools/call', { name: prefix + op, arguments: params });
    const data = result.structuredContent;
    check(
      !result.isError && data && (task || !data.error),
      allowedErrors.has(data?.error) ? data.error : 'tool_failed',
    );
    if (op === 'observe') {
      const png = result.content.find(
        (item) => item.type === 'image' && item.mimeType === 'image/png',
      );
      check(png?.data?.startsWith('iVBORw0KGgo'), 'invalid_image');
    }
    return data;
  }
  return {
    close,
    initialize,
    tool,
    http: (op, params = {}, options) => post((task ? '/v1/tasks/' : '/v1/') + op, params, options),
  };
}
