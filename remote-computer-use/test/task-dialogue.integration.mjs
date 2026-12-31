import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { fixture, binding, submit } from './task-fixture.ts';
import { serve } from '../src/http.ts';
import { cliOptions, prepare } from '../windows/portable.mjs';
import { openMac, checkChat } from '../windows/connection.mjs';
import { windowsSSH } from './windows-ssh.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { scriptedProvider } from './scripted-provider.ts';

// Exercise actual exec + exec resume in a temporary CODEX_HOME, no account or model.
// The scripted provider must recover the binding from the previous turn's tool output.
async function documentDialogue(t, token, scope) {
  const provider = await scriptedProvider(t, token, scope);
  let thread;
  return async function turn(cli) {
    const second = !!thread;
    const tools = second ? ['swarm_resume', 'swarm_status'] : ['swarm_identify', 'swarm_submit'];
    const config = [
      ...cli.args.filter(
        (v, i) => i % 2 === 1 && !/^(forced_login_method|model_provider)=/.test(v),
      ),
      ...provider.config,
      'web_search="disabled"',
      'skills.include_instructions=false',
      'project_doc_max_bytes=0',
      'features.apps=false',
      'features.plugins=false',
      'analytics.enabled=false',
      'feedback.enabled=false',
      'mcp_servers.swarm_rcu.enabled_tools=' + JSON.stringify(tools),
      ...tools.map((name) => 'mcp_servers.swarm_rcu.tools.' + name + '.approval_mode="approve"'),
    ];
    const args = [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--ignore-user-config',
      ...config.flatMap((value) => ['-c', value]),
      ...(second ? ['resume', thread] : []),
      second
        ? '继续原任务，写入指定文字，验收后返回报告。'
        : '提交 SWARM 文档任务，只检查空白，等我确认。',
    ];
    const proc = spawn('codex', args, {
      cwd: cli.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
      env: {
        HOME: cli.env.CODEX_HOME,
        CODEX_HOME: cli.env.CODEX_HOME,
        PATH: process.env.PATH,
        RCU_TOKEN: cli.env.RCU_TOKEN,
        NO_PROXY: '127.0.0.1,localhost,::1',
      },
    });
    const exit = once(proc, 'close');
    proc.stderr.resume();
    const calls = [];
    let restored, message;
    try {
      for await (const line of createInterface({ input: proc.stdout })) {
        assert(!line.includes(cli.env.RCU_TOKEN) && !line.includes('png_base64'));
        const event = JSON.parse(line);
        if (event.type === 'thread.started') restored = event.thread_id;
        if (event.type !== 'item.completed') continue;
        const item = event.item;
        if (item.type === 'agent_message') message = JSON.parse(item.text);
        if (item.type !== 'mcp_tool_call') continue;
        assert.equal(item.server, 'swarm_rcu');
        assert.equal(item.status, 'completed');
        assert(!item.result.content.some((part) => part.type === 'image'));
        calls.push({ name: item.tool, report: item.result.structured_content });
      }
      const [code] = await exit;
      provider.check();
      assert.equal(code, 0);
      assert(restored);
      if (second) assert.equal(restored, thread);
      else thread = restored;
      assert.deepEqual(
        calls.map((x) => x.name),
        tools,
      );
      assert.deepEqual(message, calls.at(-1).report);
      if (second) assert.deepEqual(calls[0].report, message);
      return message;
    } finally {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill();
      await exit;
    }
  };
}

// Independent of the login desktop. This complements the real TextEdit test.
test(
  'a second Codex process recovers the original task over OpenSSH without any screenshot or repeated input',
  { timeout: 60000 },
  async (t) => {
    const { task, screen } = fixture(t);
    const token = randomBytes(32).toString('base64url');
    const host = await serve({ token, port: 0 }, task);
    t.after(() => host.close());
    const root = await mkdtemp(join(tmpdir(), 'swarm-task-exec-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const controller = new AbortController();
    let link;
    t.after(async () => {
      controller.abort();
      await link?.close();
    });
    const fixtureSSH = await windowsSSH(t, { url: host.url, token });
    const pair = {
      format: 'swarm-windows-v3',
      mode: 'task',
      kind: submit.kind,
      port: Number(new URL(host.url).port),
      ssh: fixtureSSH.ssh,
      token,
      session: binding.env_id.slice(5),
      target: binding.target,
      input_policy: 'confirm_each',
      max_actions: 1,
      expires_at: Date.now() + 60000,
    };
    const options = await prepare(root, { LOCALAPPDATA: root, PATH: process.env.PATH });
    const open = async () => {
      const link = await openMac(pair, fixtureSSH.options, controller.signal);
      try {
        await checkChat(link, pair);
        return link;
      } catch (error) {
        await link.close();
        throw error;
      }
    };
    link = await open();
    const turn = await documentDialogue(t, token, binding);
    const first = await turn(cliOptions(options, { pair, port: link.port }));
    assert.equal(first.status, 'awaiting_confirmation');
    assert.equal(first.initial, 'empty');
    assert.deepEqual(await link.http('status', binding), first);
    assert.equal(screen.inputs.length, 0);
    await link.close();
    link = await open();
    const result = await turn(cliOptions(options, { pair, port: link.port }));
    assert.deepEqual(result, {
      ...submit,
      expires_at: first.expires_at,
      status: 'passed',
      initial: 'empty',
      receipt: 'applied',
      body: 'matched',
      release: 'released',
      save: 'saved',
    });
    assert.equal(screen.proposals.length, 1);
    assert.equal(screen.inputs.length, 1);
    assert.deepEqual(await link.tool('finish', binding), { status: 'closed' });
    t.diagnostic(
      'First process submitted, second opened a new SSH tunnel, resumed and queried the same task. No model calls or desktop access.',
    );
  },
);
