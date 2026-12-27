import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setup } from './support.ts';
import { sshFixture } from './ssh.ts';
import { scriptedProvider } from './scripted-provider.ts';

const live = process.env.RCU_DIALOGUE === 'chatgpt';
const firstTools = ['identify', 'acquire', 'observe'];
const nextTools = ['resume', 'observe', 'act', 'receipt', 'release'];
const firstPrompt =
  '仅使用 swarm_rcu 的工具测试隔离计数器。先调用 rcu_identify，核对 env_id=lab、backend=demo、target=demo-counter。用 env_id=lab、target=demo-counter、run_id=counter-test、thread_id=counter-chat、observe_first=true 申请租约，再观察一次。首轮不要点击或释放，保留租约供下轮使用。只输出 JSON，challenge 是画面本轮标识，count 是当前整数。';
const secondPrompt =
  '继续上一轮的租约，沿用原环境、目标、任务和会话标识。先用 rcu_resume 接续，再重新观察核对原标识和读数 0。仅在核对成功时，使用新 frame_id 调用 rcu_act 一次，action_id=plus-one，点击 +1 按钮中心 (540,150)。用 rcu_receipt 查询结果，观察新画面，最后释放原租约。出现错误请停止，不能重发或换租约。只输出 JSON，challenge 是第一轮标识，count 是最终整数，receipt 是应用回执。';

test(
  'two CLI processes resume exactly one counter task using the original conversation',
  { timeout: live ? 270000 : 40000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'swarm-rcu-cli-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = join(root, 'workspace');
    await mkdir(workspace, { mode: 0o700 });
    const model = live ? process.env.RCU_TEST_MODEL : undefined;
    if (live)
      assert(
        model && /^[A-Za-z0-9_.-]+$/.test(model),
        'Set RCU_TEST_MODEL to a model available for this ChatGPT login.',
      );
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: root,
      CODEX_HOME: root,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1',
    };
    if (live) {
      const loginHome = process.env.RCU_TEST_CODEX_HOME;
      assert(
        loginHome,
        'Set RCU_TEST_CODEX_HOME to an isolated Codex home logged in with ChatGPT.',
      );
      env.CODEX_HOME = loginHome;
      // A process-level NO_PROXY can suppress macOS proxy discovery. Preserve an existing HTTPS route.
      const explicitProxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
      if (explicitProxy) env.HTTPS_PROXY = explicitProxy;
      else if (process.platform === 'darwin') {
        const settings =
          spawnSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8' }).stdout ?? '';
        const local = settings.match(/^\s*HTTPSProxy\s*:\s*(127\.0\.0\.1|localhost)\s*$/m);
        const port = settings.match(/^\s*HTTPSPort\s*:\s*(\d{1,5})\s*$/m);
        if (local && port && /^\s*HTTPSEnable\s*:\s*1\s*$/m.test(settings)) {
          env.HTTPS_PROXY = 'http://' + local[1] + ':' + port[1];
        }
      }
      const status = spawnSync(
        'codex',
        ['login', 'status', '-c', 'forced_login_method="chatgpt"'],
        { env, cwd: workspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      assert(
        status.status === 0 && (status.stdout + status.stderr).includes('Logged in using ChatGPT'),
        'ChatGPT login required. No fallback.',
      );
    }
    let stage = 1;
    let presses = 0;
    const host = await setup(t, {
      ttlMs: 240000,
      maxActions: 1,
      approve: async (intent) => {
        const { action } = intent;
        if (
          stage !== 2 ||
          presses > 0 ||
          intent.action_id !== 'plus-one' ||
          intent.run_id !== 'counter-test' ||
          intent.thread_id !== 'counter-chat' ||
          intent.target !== 'demo-counter' ||
          action.type !== 'click' ||
          action.x !== 540 ||
          action.y !== 150
        )
          return false;
        presses++;
        return true;
      },
    });
    const viaSSH = process.env.RCU_TEST_SSH === '1';
    assert(!(live && viaSSH), 'The SSH rehearsal is offline only.');
    const ssh = viaSSH ? await sshFixture(t, host) : undefined;
    let tunnel = await ssh?.open();
    const provider = live ? undefined : await scriptedProvider(t, host.token);
    const run = async (thread?: string) => {
      const enabled = thread ? nextTools : firstTools;
      const allowed = enabled.map((name) => 'rcu_' + name);
      const cfg = [
        'sandbox_mode="read-only"',
        'web_search="disabled"',
        'skills.include_instructions=false',
        'project_doc_max_bytes=0',
        'features.shell_tool=false',
        'features.multi_agent=false',
        'features.apps=false',
        'features.plugins=false',
        'features.hooks=false',
        'check_for_update_on_startup=false',
        'analytics.enabled=false',
        'feedback.enabled=false',
        ...(provider
          ? provider.config
          : [
              'model_provider="openai"',
              'forced_login_method="chatgpt"',
              'model=' + JSON.stringify(model),
              'model_reasoning_effort="low"',
            ]),
        'mcp_servers.swarm_rcu.url="' + (tunnel?.url ?? host.url) + '/mcp"',
        'mcp_servers.swarm_rcu.bearer_token_env_var="RCU_TOKEN"',
        'mcp_servers.swarm_rcu.required=true',
        'mcp_servers.swarm_rcu.enabled_tools=' + JSON.stringify(allowed),
        ...allowed.map(
          (name) => 'mcp_servers.swarm_rcu.tools.' + name + '.approval_mode="approve"',
        ),
      ];
      const schema = join(root, 'reply-' + stage + '.json');
      const properties = {
        challenge: { type: 'string' },
        count: { type: 'integer' },
        ...(thread ? { receipt: { type: 'string' } } : {}),
      };
      await writeFile(
        schema,
        JSON.stringify({
          type: 'object',
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        }),
      );
      const args = [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '--ignore-user-config',
        ...cfg.flatMap((item) => ['-c', item]),
        ...(thread ? ['resume', thread] : []),
        '--output-schema',
        schema,
        thread ? secondPrompt : firstPrompt,
      ];
      const proc = spawn('codex', args, {
        env: { ...env, RCU_TOKEN: host.token },
        cwd: workspace,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: live ? 120000 : 16000,
      });
      const exit = once(proc, 'close');
      let threadID: string | undefined;
      let message: string | undefined;
      let completed = 0;
      let usage: Record<string, number> | undefined;
      let errors = '';
      let lastError = '';
      const actions: Array<{
        tool: string;
        params: Record<string, any>;
        output: Record<string, any>;
      }> = [];
      proc.stderr.on('data', (chunk) => {
        errors = (errors + String(chunk)).slice(-1800);
      });
      try {
        for await (const line of createInterface({ input: proc.stdout })) {
          const e = JSON.parse(line);
          if (e.type === 'thread.started') threadID = e.thread_id;
          if (e.type === 'turn.completed') {
            completed++;
            usage = e.usage;
          }
          if (e.type === 'turn.failed' || e.type === 'error') {
            lastError = String(e.error?.message ?? e.message ?? '');
            errors += lastError;
          }
          if (e.type !== 'item.completed') continue;
          const item = e.item;
          if (item.type === 'agent_message') message = item.text;
          if (item.type !== 'mcp_tool_call') continue;
          assert.equal(item.server, 'swarm_rcu');
          assert(allowed.includes(item.tool));
          assert.equal(item.status, 'completed', 'Unexpected MCP failure in ' + item.tool);
          const output = item.result?.structured_content;
          assert(
            output && !output.error,
            'Tool rejected: ' + item.tool + ' ' + String(output?.error ?? ''),
          );
          if (item.tool === 'rcu_observe') {
            const png = item.result.content.find((v: { type: string }) => v.type === 'image');
            assert(png?.mimeType === 'image/png' && png.data.startsWith('iVBORw0KGgo'));
          }
          actions.push({ tool: item.tool.slice(4), params: item.arguments, output });
        }
        const [code] = await exit;
        provider?.check();
        if (code !== 0 || completed !== 1) {
          const reason =
            [
              ...new Set(
                errors.match(
                  /request timed out|timed out|unauthorized|forbidden|invalid_request_error|failed to connect|connection refused|rate limit|model not found|(?:HTTP|status) [45]\d\d|usage limit|mcp startup failed|requires authentication|websocket|TLS|invalid schema|unsupported value/gi,
                ),
              ),
            ].join(', ') || 'inspect CLI connectivity and authentication';
          const safe = lastError
            .replaceAll(host.token, '[removed]')
            .replaceAll(root, '[temporary]')
            .replace(
              /[\w.%-]+@[\w.-]+|[A-Za-z0-9_-]{26,}|(?:\/Users\/|\/var\/)[^\s"]+/g,
              '[removed]',
            )
            .slice(0, 420);
          throw Error(
            'Turn ' +
              stage +
              ' did not complete. ' +
              reason +
              ' · ' +
              actions.length +
              ' completed tools. ' +
              safe,
          );
        }
        assert(threadID && message);
        return { threadID, actions, usage, reply: JSON.parse(message) };
      } finally {
        if (proc.exitCode === null) proc.kill();
        await exit;
      }
    };
    const first = await run();
    assert.deepEqual(
      first.actions.map((x) => x.tool),
      firstTools,
    );
    const [identity, acquired, original] = first.actions;
    assert.equal(identity!.output.backend, 'demo');
    const grant = acquired!.output;
    assert.equal(grant.observe_first, true);
    assert.equal(grant.env_id, 'lab');
    assert.equal(grant.target, 'demo-counter');
    assert.equal(grant.thread_id, 'counter-chat');
    assert.equal(grant.run_id, 'counter-test');
    assert.equal(original!.params.lease_id, grant.lease_id);
    const challenge = original!.output.demo.challenge;
    assert.match(challenge, /^[A-F0-9]{8}$/);
    assert.equal(original!.output.demo.count, 0);
    assert.deepEqual(first.reply, { challenge, count: 0 });
    assert.equal(presses, 0);
    t.diagnostic('First turn read ' + challenge + ' at 0. Input remained locked.');
    if (ssh && tunnel) {
      await tunnel.stop();
      tunnel = await ssh.open();
      t.diagnostic('Reconnected with a new SSH transport before resuming the CLI conversation.');
    }
    stage = 2;
    const second = await run(first.threadID);
    assert.equal(first.threadID, second.threadID);
    assert.deepEqual(
      second.actions.map((x) => x.tool),
      ['resume', 'observe', 'act', 'receipt', 'observe', 'release'],
    );
    assert(second.actions.every((x) => x.params.lease_id === grant.lease_id));
    const [resumed, view, action, receipt, after, released] = second.actions;
    assert.equal(resumed!.output.expires_at, grant.expires_at);
    assert.equal(resumed!.output.remaining_actions, 1);
    assert.notEqual(view!.output.frame_id, original!.output.frame_id);
    assert.equal(view!.output.demo.challenge, challenge);
    assert.equal(view!.output.demo.count, 0);
    assert.equal(action!.params.frame_id, view!.output.frame_id);
    assert.equal(action!.output.status, 'applied');
    assert.equal(presses, 1);
    assert.deepEqual(receipt!.output, action!.output);
    const proof = after!.output.demo.receipt;
    assert.equal(after!.output.demo.count, 1);
    assert.equal(after!.output.demo.challenge, null);
    assert.equal(proof, receipt!.output.application_receipt);
    assert.match(proof, /^[A-F0-9]{8}$/);
    assert.deepEqual(second.reply, { challenge, count: 1, receipt: proof });
    assert.equal(released!.output.status, 'released');
    const independent = await host.request('receipt', {
      lease_id: grant.lease_id,
      action_id: 'plus-one',
    });
    assert.deepEqual(independent.body, receipt!.output);
    assert.equal(
      (await host.request('observe', { lease_id: grant.lease_id })).body.error,
      'lease_gone',
    );
    const mode = live ? 'chatgpt' : 'scripted';
    const evidence = {
      mode,
      model,
      ...(viaSSH ? { transport: 'OpenSSH', reconnected: true } : {}),
      same_thread: true,
      same_lease: true,
      presses,
      post_release_receipt_verified: true,
      turns: [first, second].map((turn) => ({
        tools: turn.actions.map((x) => x.tool),
        reply: turn.reply,
        ...(live ? { usage: turn.usage } : {}),
      })),
    };
    const evidenceDir = viaSSH ? '.local/ssh-test' : '.local/cli-test';
    await mkdir(evidenceDir, { mode: 0o700, recursive: true });
    await writeFile(join(evidenceDir, mode + '.json'), JSON.stringify(evidence, null, 2) + '\n', {
      mode: 0o600,
    });
    t.diagnostic(mode + ' · same conversation and lease, one click, receipt ' + proof);
  },
);
