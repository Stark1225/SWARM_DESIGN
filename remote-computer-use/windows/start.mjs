import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, cliOptions, readPair, connectionPrompt } from './portable.mjs';
import { verifyBundle } from './verify.mjs';
import { openMac, checkChat } from './connection.mjs';
import { runAcceptance } from '../examples/accept.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const errors = {
  incomplete_bundle: '文件缺失或校验失败。请从原始压缩包重新全部解压，保留目录结构。',
  profile_missing: '无法使用当前 Windows 用户的本地数据目录。',
  login: '尚未完成 ChatGPT 登录。请重新打开 1-Codex.cmd，按官方提示在浏览器中登录。',
  cli: '未能正常启动 Codex CLI。请先运行 3-Check.cmd 并查看上方的系统提示。',
  ssh_missing: '请在 Windows 的“设置 → 可选功能”中添加 OpenSSH 客户端。仅用 CLI 时无需安装。',
  ssh_failed: 'SSH 未能建立。请确认网络、Mac 远程登录与授权账户。',
  ssh_timeout: '等待 SSH 建立转发超时。请核对系统登录提示和 Mac 配对剩余时间。',
  listener_check_failed: '无法核对本机 SSH 进程。请检查系统 netstat.exe 是否可用。',
  listener_owner_mismatch: '本地端口不属于本次 SSH 进程，已停止且未发送凭据。',
  forward_unavailable:
    'SSH 通道未到达 Mac 验收服务。请保持 Mac 配对窗口打开，核对其剩余时间与 SSH 转发权限。',
  unexpected_service: '转发目标没有返回预期的服务响应。已停止且未发送凭据。',
  connection_lost:
    '通道中断。请检查 Mac 配对窗口是否仍在运行。如果刚才已有操作，请在 Mac 上核对结果。',
  ssh_network: '无法连接。请检查两台电脑是否在同一受信任内网，Mac 是否开启了远程登录。',
  ssh_authentication: 'Mac 拒绝了登录。请核实账户、SSH 密钥或系统密码。',
  ssh_host_key: 'Mac 的 SSH 主机密钥不匹配。已停止，请回到 Mac 重新核实。',
  local_port_in_use: '本机转发端口已被占用。请重新运行。',
  pair_expired: '配对已到期。请检查两端时间，在 Mac 重新配对。',
  invalid_pair: '请在 Mac 运行 Pair-Windows.command，使用它刚生成的 .pair.json 文件。',
  pair_code: '校验码不符。请在 Mac 屏幕核对同一份文件的校验码。',
  wrong_environment: '对端环境与本次配对不符。已停止。',
  mcp_tools: '工具列表与当前配对不一致。请核对两端的版本和配对模式。',
  wrong_policy: '对端输入策略不符。已停止。',
  wrong_target: '对端目标不符。已停止。',
  unauthorized: '配对已失效。请从 Mac 重新生成配对文件。',
  cancelled: '已取消。',
};
async function prompt(label) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(label)).trim();
  } finally {
    rl.close();
    process.stdin.pause();
  }
}
function inspect(cli, args) {
  const r = spawnSync(cli.file, [...cli.args, ...args], {
    env: cli.env,
    cwd: cli.cwd,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  if (r.error) throw Error('cli');
  return { ok: r.status === 0, text: (r.stdout + r.stderr).trim() };
}
async function run(cli, args = [], signal) {
  const child = spawn(cli.file, [...cli.args, ...args], {
    env: cli.env,
    cwd: cli.cwd,
    stdio: 'inherit',
    shell: false,
  });
  return await new Promise((done, fail) => {
    const stop = () => child.kill();
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    child.on('error', () => fail(Error('cli')));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      done(code ?? 1);
    });
  });
}
async function signIn(cli) {
  const signedIn = () => {
    const status = inspect(cli, ['login', 'status']);
    return status.ok && /Logged in using ChatGPT/i.test(status.text);
  };
  if (signedIn()) return;
  console.log('\n便携 CLI 使用独立的配置。请在浏览器里用自己的 ChatGPT 账号登录。');
  if ((await run(cli, ['login'])) !== 0 || !signedIn()) throw Error('login');
}
async function remote(options, ssh) {
  if (!existsSync(ssh)) throw Error('ssh_missing');
  console.log(
    '\n请先在 Mac 双击 Pair-Windows.command，也可以直接打开 3-Mac-Window.command、4-TextEdit.command 或 5-Swarm-Task.command。请勿向聊天窗口发送配对文件或密码。',
  );
  const path = (await prompt('把刚收到的 .pair.json 文件拖到此窗口，按回车 > ')).replace(
    /^"(.*)"$/,
    '$1',
  );
  if (!isAbsolute(path) || !path.endsWith('.pair.json') || path.startsWith('\\\\'))
    throw Error('invalid_pair');
  const pair = await readPair(path, await prompt('输入 Mac 窗口显示的 12 位校验码 > '));
  const chat = ['chat', 'window', 'task'].includes(pair.mode);
  console.log(
    '\n目标  ' + pair.ssh.user + ' @ ' + pair.ssh.host + '  |  ' + connectionPrompt(pair),
  );
  console.log('SSH 如需验证，请在 OpenSSH 自己的提示下输入。');
  if (!chat) console.log('本次将建立四次连接。未配置 SSH 密钥时，可能需要多次输入 Mac 账户密码。');
  if ((await prompt('确认目标正确并连接，输入 Y > ')).toUpperCase() !== 'Y')
    throw Error('cancelled');
  if (chat) await signIn(cliOptions(options));
  const abort = new AbortController();
  const stop = () => abort.abort();
  const deadline = setTimeout(stop, Math.max(0, pair.expires_at - Date.now()));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  let connections = 0;
  const openLink = async () => {
    console.log('\n正在建立第 ' + ++connections + ' 次 SSH 连接。请留意系统登录提示。');
    const link = await openMac(
      pair,
      { file: ssh, env: options.env, data: options.data },
      abort.signal,
    );
    console.log('已通过 SSH 连接到 Mac 服务。');
    return link;
  };
  try {
    if (!chat) {
      const result = await runAcceptance({
        pair,
        signal: abort.signal,
        dir: options.data,
        openLink,
        onRound: (n) => console.log(`第 ${n}/3 轮通过，计数 0 → 1，已核对回执。`),
      });
      console.log('完成 ' + result.passed + '/3 轮。仅将此报告交给 Mac 机主核对。');
      console.log(resolve(result.report));
      if (result.status !== 'passed') {
        console.error('故障位置  ' + result.stage + ' / ' + result.error);
        throw Error(
          Date.now() >= pair.expires_at ? 'pair_expired' : (result.error ?? 'accept_failed'),
        );
      }
      console.log('三轮全部通过。');
      return;
    }
    const link = await openLink();
    try {
      await checkChat(link, pair);
      console.log(
        pair.mode === 'task'
          ? '已核对 Mac 和 6 个任务工具。请在同一对话中分两轮操作。'
          : '已核对 Mac 和 7 个工具。到期将关闭本次对话连接。',
      );
      console.log(
        pair.mode === 'task'
          ? '第一轮说“提交 SWARM 文档任务，只检查空白，等我确认。”\n确认空白后说“继续原任务，写入指定文字，验收并关闭。” 然后到 Mac 批准一次。'
          : pair.mode === 'window'
            ? pair.input_policy === 'read_only'
              ? '可以问“只观察授权窗口，描述画面和可用控件，然后释放。”'
              : '先问“只观察授权窗口，告诉我画面和可用控件，等我确认。” 再明确指示输入或点击。每次都需在 Mac 批准。'
            : '先问“请只观察计数器，告诉我数字和标识”。再说“继续原会话，点一次加号并核对结果，然后释放”。',
      );
      link.exit.then(stop);
      const code = await run(cliOptions(options, { pair, port: link.port }), [], abort.signal);
      if (abort.signal.aborted) console.log('本次配对已结束。');
      else if (code !== 0) throw Error('cli');
    } finally {
      await link.close();
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    clearTimeout(deadline);
    console.log('请删除 Windows 上此次收到的 .pair.json 副本。');
  }
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('cli');
  const bundle = await verifyBundle(root);
  const options = await prepare(root);
  const cli = cliOptions(options);
  if (action === 'command') {
    process.exitCode = await run({ ...cli, cwd: process.cwd() }, args);
    return;
  }
  console.log('\nSWARM_DESIGN   ' + bundle.version + '     Windows x64');
  const ssh = join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe');
  const version = inspect(cli, ['--version']);
  if (
    !version.ok ||
    !version.text.includes('codex-cli ' + bundle.codex) ||
    bundle.node !== process.versions.node
  )
    throw Error('incomplete_bundle');
  console.log('已验证  Codex CLI ' + bundle.codex + '   /   Node.js ' + bundle.node);
  if (action === 'check') {
    console.log('文件完整性通过。未调用模型，未连接 Mac。');
    console.log(existsSync(ssh) ? '已找到系统 OpenSSH 客户端。' : errors.ssh_missing);
    console.log('下一步请双击 1-Codex.cmd。');
  } else if (action === 'mac') await remote(options, ssh);
  else if (action === 'chat') {
    await signIn(cli);
    console.log('可直接用中文提问。输入 /exit 退出。');
    if ((await run(cli)) !== 0) throw Error('cli');
  } else throw Error('cli');
}
main().catch((e) => {
  console.error(
    '\n' +
      (errors[e.message] ?? '操作未完成。请检查配对有效期、Mac 状态和网络，再运行 3-Check.cmd。'),
  );
  process.exitCode = 1;
});
