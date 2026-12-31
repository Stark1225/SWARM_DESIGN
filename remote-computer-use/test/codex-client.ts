import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { TestContext } from 'node:test';

// Ephemeral App Server, isolated settings, no user credentials or model calls.
export async function connectCodex(
  t: TestContext,
  { url, token }: { url: string; token: string },
  configArgs?: string[],
  profile: 'rcu' | 'swarm' = 'rcu',
) {
  const home = await mkdtemp(join(tmpdir(), 'swarm-codex-'));
  if (!configArgs)
    await writeFile(
      join(home, 'config.toml'),
      [
        'sandbox_mode = "read-only"',
        '[mcp_servers.swarm_rcu]',
        'url = "' + url + '/mcp"',
        'bearer_token_env_var = "RCU_TOKEN"',
        'required = true',
        'startup_timeout_sec = 8',
      ].join('\n'),
      { mode: 0o600 },
    );
  const cli = spawn('codex', ['app-server', ...(configArgs ?? [])], {
    cwd: home,
    env: {
      HOME: home,
      CODEX_HOME: home,
      PATH: process.env.PATH,
      RCU_TOKEN: token,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(cli, 'close');
  cli.stderr.resume();
  t.after(async () => {
    cli.stdin.end();
    cli.kill();
    await exit;
    await rm(home, { recursive: true, force: true });
  });
  const responses = createInterface({ input: cli.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  function write(obj: object) {
    cli.stdin.write(JSON.stringify(obj) + '\n');
  }
  async function rpc(method: string, params: object) {
    const id = ++seq;
    write({ id, method, params });
    while (true) {
      const line = await responses.next();
      if (line.done) throw Error('Codex closed before ' + method);
      const data = JSON.parse(line.value);
      if (data.id !== id || data.method) continue;
      if (data.error)
        throw Error(method + ': ' + data.error.message.replaceAll(token, '[redacted]'));
      return data.result;
    }
  }
  await rpc('initialize', {
    clientInfo: { name: 'swarm_rcu_test', title: 'RCU integration', version: '1.0.0' },
  });
  write({ method: 'initialized' });
  const { thread } = await rpc('thread/start', {
    cwd: home,
    ephemeral: true,
    sandbox: 'read-only',
  });
  const threadId = thread.id;
  const status = await rpc('mcpServerStatus/list', { threadId });
  const remote = status.data.find((d: { name: string }) => d.name === 'swarm_rcu');
  assert(remote, 'server not discovered');
  const tools = Object.keys(remote.tools).sort();
  t.diagnostic('Discovered ' + tools.join(', '));
  assert.deepEqual(
    tools,
    profile === 'swarm'
      ? [
          'swarm_cancel',
          'swarm_finish',
          'swarm_identify',
          'swarm_resume',
          'swarm_status',
          'swarm_submit',
        ]
      : [
          'rcu_acquire',
          'rcu_act',
          'rcu_identify',
          'rcu_observe',
          'rcu_receipt',
          'rcu_release',
          'rcu_resume',
        ],
  );
  async function invoke(tool: string, args: object = {}) {
    const result = await rpc('mcpServer/tool/call', {
      threadId,
      server: 'swarm_rcu',
      tool: profile + '_' + tool,
      arguments: args,
    });
    const data = result.structuredContent;
    if (result.isError) {
      assert.ok(data?.error, 'Codex tool failed: ' + tool);
    } else if (tool === 'observe') {
      const image = result.content.find((part: { type: string }) => part.type === 'image');
      assert.equal(image?.mimeType, 'image/png');
      data.png_base64 = image.data;
    }
    return data;
  }
  return { threadId, invoke };
}
