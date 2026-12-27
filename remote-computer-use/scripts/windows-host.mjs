// macOS operator helper. Uses an existing system SSH login and a local-only demo.
import { networkInterfaces, userInfo } from 'node:os';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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

async function choose() {
  const addresses = [
    ...new Set(
      Object.values(networkInterfaces())
        .flat()
        .filter((x) => x && !x.internal && privateAddress(x.address))
        .map((x) => x.address),
    ),
  ];
  if (!addresses.length) throw Error('lan');
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\nSWARM_DESIGN · Windows 配对  |  只开放隔离计数器，限时 10 分钟');
    console.log('本程序使用已授权的 Mac 远程登录，不会修改系统设置。');
    for (const [i, ip] of addresses.entries()) console.log('  ' + (i + 1) + '   ' + ip);
    const n = (await term.question('选择 Windows 能访问的本机内网地址，回车用 1 > ')).trim() || '1';
    const host = addresses[Number(n) - 1];
    if (!host) throw Error('lan');
    // macOS can generate host keys when the first system SSH connection arrives.
    if (!(await sshAvailable(host))) throw Error('ssh');
    const pub = await readFile('/etc/ssh/ssh_host_ed25519_key.pub', 'utf8').catch(() => '');
    const [type, key] = pub.trim().split(/\s+/);
    if (type !== 'ssh-ed25519' || !key) throw Error('ssh');
    const user =
      (await term.question('已获准远程登录的 Mac 短用户名，回车用当前账户 > ')).trim() ||
      userInfo().username;
    const action = (await term.question('1 自动验收，2 连接 Codex 中文对话，其他键退出 > ')).trim();
    if (!['1', '2'].includes(action)) return;
    return { mode: action === '1' ? 'accept' : 'chat', ssh: { host, user, port: 22, key } };
  } finally {
    term.close();
    process.stdin.pause();
  }
}

async function main() {
  const options = await choose();
  if (!options) return;
  const result = await runHost(
    { ...options, ttl: 600, port: 7821 },
    async ({ pair, expires_at }) => {
      const raw = await readFile(pair, 'utf8');
      parsePair(raw);
      const code = pairCode(raw).match(/.{4}/g).join('-');
      console.log('\n请通过私密渠道仅把下方文件传到自己的 Windows 电脑。');
      console.log(resolve(pair));
      console.log('\n在 Windows 双击 2-Mac.cmd，按提示输入本机校验码  ' + code);
      console.log('配对到期时间  ' + new Date(expires_at).toLocaleTimeString('zh-CN'));
      console.log('请保持本窗口打开，关闭窗口将结束配对。按 Control+C 可提前停止。');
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
  ssh: '未检测到已开启的 Mac 远程登录或 Ed25519 主机公钥。请在系统设置的“通用 → 共享 → 远程登录”中核对授权。仅使用 Windows CLI 无需开启它。',
  lan: '请选择本机有效的内网 IPv4 地址，并确认两台电脑在受信任的同一内网。',
  invalid_pair: '请检查 Mac 短用户名和本机 SSH 公钥。',
  private_directory: '请检查 .local 和 .local/acceptance 的目录所有权及访问权限。',
  EADDRINUSE: '本机 7821 端口已占用。请先结束上一次电脑端服务。',
};
main().catch((e) => {
  console.error(errors[e.code] ?? errors[e.message] ?? '配对未能启动。请检查本机环境和项目依赖。');
  process.exitCode = 1;
});
