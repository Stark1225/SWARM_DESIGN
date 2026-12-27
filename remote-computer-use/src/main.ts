import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { listen } from './http.ts';
import type { Approve } from './computer.ts';
import { targetSchema, type WindowTarget } from './native.ts';

function integer(text: string, min: number, max: number) {
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw Error('参数应为 ' + min + ' 到 ' + max + ' 的整数。');
  }
  return value;
}

function terminalApproval(target?: WindowTarget): Approve {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw Error('--confirm 必须在本机交互式终端使用。');
  return async (request, signal) => {
    const code = randomBytes(3).toString('hex');
    // Keep the TTY in its normal line mode. Restoring raw mode can block on a paused terminal.
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    try {
      // Strip presentation controls so an untrusted input cannot change the displayed prompt.
      const detail = JSON.stringify(request.action).replace(
        /[\p{Cf}\p{Zl}\p{Zp}\u0080-\u009f]/gu,
        (ch) => '[U+' + ch.codePointAt(0)!.toString(16) + ']',
      );
      const label = target
        ? target.bundleId + ' · PID ' + target.pid + ' · 窗口 ' + target.windowId
        : '隔离测试窗口';
      const prompt =
        '\n目标 ' +
        label +
        '\n任务 ' +
        request.run_id +
        ' · 会话 ' +
        request.thread_id +
        '\n请求 ' +
        detail +
        '\n仅批准本次操作请输入 ' +
        code +
        '，其他输入拒绝。\n> ';
      if ((await rl.question(prompt, { signal })).trim() !== code) return false;
      if (target) {
        process.stderr.write('请在 4 秒内切回目标窗口，保持画面不变。\n');
        await delay(4000, undefined, { signal });
      }
      return true;
    } finally {
      rl.close();
      process.stdin.pause();
    }
  };
}

async function main() {
  const { values } = parseArgs({
    strict: true,
    options: {
      port: { type: 'string' },
      ttl: { type: 'string', default: '180' },
      'max-actions': { type: 'string' },
      'read-only': { type: 'boolean' },
      confirm: { type: 'boolean' },
      macos: { type: 'boolean' },
      bundle: { type: 'string' },
      pid: { type: 'string' },
      window: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'npm start -- [--port 7821] [--ttl 180] [--max-actions 1] [--read-only | --confirm]\n' +
        '指定真实窗口时追加 --macos --bundle <ID> --pid <PID> --window <窗口编号>。默认仅观察。',
    );
    return;
  }
  const envId = process.env.RCU_ENV_ID;
  const token = process.env.RCU_TOKEN;
  if (!envId || !token) throw Error('请先运行 npm run setup，或配置 RCU_ENV_ID 和 RCU_TOKEN。');
  const backend = values.macos ? 'macos' : 'demo';
  let target: WindowTarget | undefined;
  if (values.macos) {
    const chosen = targetSchema.safeParse({
      bundleId: values.bundle,
      pid: Number(values.pid),
      windowId: Number(values.window),
    });
    if (!chosen.success) throw Error('真实窗口需要明确指定 --bundle、--pid 和 --window。');
    target = chosen.data;
  } else if (values.bundle || values.pid || values.window) {
    throw Error('真实窗口必须显式指定 --macos。');
  }
  if (values['read-only'] && values.confirm) throw Error('不能同时设置只读和输入确认。');
  const readOnly = values['read-only'] || (values.macos && !values.confirm);
  const maxActions = readOnly ? 0 : integer(values['max-actions'] ?? '1', 1, 100);
  const host = await listen({
    envId,
    token,
    backend,
    target,
    maxActions,
    approve: values.confirm ? terminalApproval(target) : undefined,
    port: integer(values.port ?? process.env.RCU_PORT ?? '7821', 0, 65535),
    ttlMs: integer(values.ttl, 1, 600) * 1000,
  });
  console.log(JSON.stringify({ url: host.url, env_id: envId, backend, max_actions: maxActions }));
  console.error('对接地址 ' + host.url + '/mcp · Ctrl+C 撤销会话并停止。');
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await host.close();
    process.exitCode = 0;
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : '启动失败');
  process.exitCode = 1;
});
