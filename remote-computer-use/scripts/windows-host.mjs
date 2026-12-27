// macOS operator helper. Uses an existing system SSH login and a local-only demo.
import { networkInterfaces, userInfo } from 'node:os';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { runHost } from './accept-host.ts';
import { pairCode, parsePair, privateAddress } from '../windows/portable.mjs';

function sshAvailable(address) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: address, port: 22 });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(2500, () => finish(false));
    socket.once('error', () => finish(false));
    socket.once('data', (chunk) => finish(chunk.toString().startsWith('SSH-2.0-')));
    socket.once('close', () => finish(false));
  });
}

const labels = { accept: '1 · 自动验收', chat: '2 · Codex 中文对话' };

export async function choosePairing({ answer, addresses, user, mode }) {
  if (mode !== undefined && !['accept', 'chat'].includes(mode)) throw Error('configuration');
  while (!mode) {
    const choice = (
      await answer(
        '\n  1   自动验收       三轮测试，无需登录 Codex\n' +
          '  2   Codex 中文对话  在 Windows 上用中文操作隔离计数器\n' +
          '  0   退出\n\n选择模式，输入 1 或 2 再回车 > ',
      )
    )
      .trim()
      .normalize('NFKC');
    if (choice === '0') return;
    if (choice === '1') mode = 'accept';
    if (choice === '2') mode = 'chat';
  }
  if (!addresses.length) throw Error('lan');
  let host = addresses.length === 1 ? addresses[0] : undefined;
  while (!host) {
    const rows = addresses.map((ip, i) => '  ' + (i + 1) + '   ' + ip).join('\n');
    const choice =
      (
        await answer(
          '\n已选择 ' +
            labels[mode] +
            '\n' +
            rows +
            '\n选择 Windows 能访问的内网地址，回车用 1，0 退出 > ',
        )
      )
        .trim()
        .normalize('NFKC') || '1';
    if (choice === '0') return;
    if (/^[1-9]\d*$/.test(choice)) host = addresses[Number(choice) - 1];
  }
  const account =
    (
      await answer(
        '\n已选择 ' +
          labels[mode] +
          '\nMac 内网地址  ' +
          host +
          '\n已获准远程登录的 Mac 短用户名，回车用当前账户，0 退出 > ',
      )
    ).trim() || user;
  if (account === '0') return;
  return { mode, host, user: account };
}

async function choose(mode) {
  const addresses = [
    ...new Set(
      Object.values(networkInterfaces())
        .flat()
        .filter((x) => x && !x.internal && privateAddress(x.address))
        .map((x) => x.address),
    ),
  ];
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\nSWARM_DESIGN · Windows 配对  |  只开放隔离计数器，限时 10 分钟');
    console.log('本程序使用已授权的 Mac 远程登录，不会修改系统设置。');
    const selected = await choosePairing({
      answer: (text) => term.question(text),
      addresses,
      user: userInfo().username,
      mode,
    });
    if (!selected) return;
    const { host, user } = selected;
    // macOS can generate host keys when the first system SSH connection arrives.
    if (!(await sshAvailable(host))) throw Error('ssh');
    const pub = await readFile('/etc/ssh/ssh_host_ed25519_key.pub', 'utf8').catch(() => '');
    const [type, key] = pub.trim().split(/\s+/);
    if (type !== 'ssh-ed25519' || !key) throw Error('ssh');
    return { mode: selected.mode, ssh: { host, user, port: 22, key } };
  } finally {
    term.close();
    process.stdin.pause();
  }
}

function showChatStep(operation, count) {
  const messages = {
    identify: 'Windows 已连接。请在 Windows 的 Codex 窗口输入中文指令。',
    acquire: '已开始计数器任务。',
    observe:
      '已返回计数器画面' + (Number.isSafeInteger(count) ? '，当前读数为 ' + count : '') + '。',
    resume: '已接续原任务。',
    act: '已返回本次操作结果。',
    receipt: '已返回应用回执。',
    release: '本次任务已释放，可按 Control+C 结束配对。',
  };
  console.log(messages[operation]);
}

async function main() {
  const { values } = parseArgs({ options: { mode: { type: 'string' } } });
  const options = await choose(values.mode);
  if (!options) return;
  const result = await runHost(
    { ...options, ttl: 600, port: 7821, onChatStep: showChatStep },
    async ({ pair, expires_at }) => {
      const raw = await readFile(pair, 'utf8');
      parsePair(raw);
      const code = pairCode(raw).match(/.{4}/g).join('-');
      console.log('\n配对已就绪    ' + labels[options.mode]);
      console.log('请通过私密渠道仅把下方文件传到自己的 Windows 电脑。');
      console.log(resolve(pair));
      console.log('\n在 Windows 双击 2-Mac.cmd，按提示输入本机校验码  ' + code);
      console.log(
        options.mode === 'chat'
          ? 'Windows 应显示“Codex 中文对话”。确认后在 Windows 的 Codex 中提问。'
          : 'Windows 应显示“三轮自动验收”。确认后自动执行三轮。',
      );
      console.log('配对到期时间  ' + new Date(expires_at).toLocaleTimeString('zh-CN'));
      console.log('请保持本窗口打开，关闭窗口将结束配对。按 Control+C 可提前停止。');
      console.log('正在等待 Windows 连接…');
      spawnSync('/usr/bin/open', ['-R', resolve(pair)], { stdio: 'ignore' });
    },
  );
  if (options.mode === 'chat') {
    console.log('对话配对已关闭。');
  } else if (result.status === 'passed') {
    console.log('Mac 端已完成 3/3 轮。收到 Windows 端的 .caller.json 后可运行以下核对命令。');
    console.log(result.verify);
  } else console.log('验收已结束  ' + result.status);
}
const errors = {
  configuration: '请选择自动验收或 Codex 中文对话。',
  ssh: '未检测到已开启的 Mac 远程登录或 Ed25519 主机公钥。请在系统设置的“通用 → 共享 → 远程登录”中核对授权。仅使用 Windows CLI 无需开启它。',
  lan: '请选择本机有效的内网 IPv4 地址，并确认两台电脑在受信任的同一内网。',
  invalid_pair: '请检查 Mac 短用户名和本机 SSH 公钥。',
  private_directory: '请检查 .local 和 .local/acceptance 的目录所有权及访问权限。',
  EADDRINUSE: '本机 7821 端口已占用。请先结束上一次电脑端服务。',
};
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(
      errors[e.code] ?? errors[e.message] ?? '配对未能启动。请检查本机环境和项目依赖。',
    );
    process.exitCode = 1;
  });
