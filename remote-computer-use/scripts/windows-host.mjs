// macOS operator helper. Uses an existing system SSH login and only the local operator’s chosen target.
import { networkInterfaces, userInfo } from 'node:os';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import component from '../package.json' with { type: 'json' };
import { targetSchema } from '../src/native.ts';
import { runHost } from './accept-host.ts';
import { approveWindow, operatorCommand, prepareWindow } from './operator.mjs';
import { startTextEdit, inspectTextEdit, sampleText, waitForDocumentSave } from './textedit.mjs';
import { startPractice } from './practice-window.mjs';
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

const labels = {
  accept: '1 · 自动验收',
  chat: '2 · Codex 中文对话',
  window: '3 · Mac 单窗口',
  textedit: '4 · 文本编辑空白文档',
  task: '5 · SWARM 文档任务',
};

export async function choosePairing({ answer, addresses, user, mode }) {
  if (mode !== undefined && !Object.hasOwn(labels, mode)) throw Error('configuration');
  while (!mode) {
    const choice = (
      await answer(
        '\n  1   自动验收       三轮测试，无需登录 Codex\n' +
          '  2   Codex 中文对话  在 Windows 上用中文操作隔离计数器\n' +
          '  3   Mac 单窗口     选择独立测试窗口或已有应用，默认只读\n' +
          '  4   文本编辑       新建空白测试文档，默认只读\n' +
          '  5   SWARM 文档任务  对话提交，Mac 批准后写入一次并自动验收，Windows 需 v0.8.0\n' +
          '  0   退出\n\n选择模式，输入 1 至 5 再回车 > ',
      )
    )
      .trim()
      .normalize('NFKC');
    if (choice === '0') return;
    if (choice === '1') mode = 'accept';
    if (choice === '2') mode = 'chat';
    if (choice === '3') mode = 'window';
    if (choice === '4') mode = 'textedit';
    if (choice === '5') mode = 'task';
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

export async function chooseWindow({ answer, permissions, pick, textEdit = false }) {
  if (permissions.desktop_locked) throw Error('desktop_locked');
  if (permissions.screen_recording !== true) throw Error('screen_recording_required');
  async function menu(question) {
    while (true) {
      const value = (await answer(question)).trim().normalize('NFKC') || '1';
      if (['0', '1', '2'].includes(value)) return value;
    }
  }
  if (textEdit && permissions.accessibility !== true) throw Error('textedit_accessibility');
  const source = textEdit
    ? 'textedit'
    : await menu(
        '\n  1   打开独立测试窗口（推荐）    用按钮和输入框练习\n' +
          '  2   从 Mac 已打开的窗口中选择    只选可分享内容的应用\n' +
          '  0   退出\n\n选择窗口，回车用 1 > ',
      );
  if (source === '0') return;
  const target = source === '2' ? await pick() : undefined;
  if (source === '2' && !target) return;
  if (target && (target.document !== undefined || !targetSchema.safeParse(target).success))
    throw Error('target_unavailable');
  const access = await menu(
    '\n  1   只读观察（默认）\n' +
      (textEdit
        ? '  2   逐次确认，只向新建的空白正文写入一次测试文字\n'
        : '  2   逐次确认，最多两次输入。每次都需在本机批准\n') +
      '  0   退出\n\n选择权限，回车用 1 > ',
  );
  if (access === '0') return;
  if (access === '2' && permissions.accessibility !== true) throw Error('accessibility_required');
  const policy = access === '2' ? 'confirm_each' : 'read_only';
  const label = target
    ? [target.bundleId, target.pid, target.windowId].join(':')
    : textEdit
      ? '文本编辑 · 新建空白纯文本文档（.local/textedit/）'
      : 'SWARM 独立测试窗口';
  const consent = await answer(
    '\n授权目标  ' +
      label +
      '\n授权范围  ' +
      (access === '2'
        ? textEdit
          ? '逐次确认，仅写入“' + sampleText + '”一次，不允许点击。共享关闭后显示本机保存进度'
          : '逐次确认（最多两次）'
        : '只读观察') +
      (textEdit ? '\n文档由“文本编辑”打开，可自动保存到本机。共享结束后文档保留。' : '') +
      '\n截图将发给 Windows 和当前 Codex 会话处理。请勿选择含隐私、密码或支付信息的窗口。' +
      '\n只允许本次任务。换标签页也会改变共享内容。输入 Y 同意并生成配对，其他输入取消 > ',
  );
  if (consent.trim().toUpperCase() !== 'Y') return;
  if (textEdit) return { source: 'textedit', policy };
  return target ? { source: 'selected', target, policy } : { source: 'practice', policy };
}

export async function chooseTask({ answer, permissions }) {
  if (permissions.desktop_locked) throw Error('desktop_locked');
  if (permissions.screen_recording !== true) throw Error('screen_recording_required');
  if (permissions.accessibility !== true) throw Error('accessibility_required');
  const response = await answer(
    '\n将用文本编辑新建一个空白测试文档。Windows 只收到任务状态，不会收到截图或文档路径。' +
      '\n第一轮检查空白。第二轮需要在 Mac 单独批准，最多写入一次“' +
      sampleText +
      '”，释放后会显示本机进度窗口并核对自动保存。' +
      '\n允许本次 SWARM 文档任务请输入 Y，直接回车取消 > ',
  );
  if (response.trim().toUpperCase() === 'Y') return { source: 'task', policy: 'confirm_each' };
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
    console.log(
      '\nSWARM_DESIGN · Windows 配对  |  Mac v' +
        component.version +
        '  |  仅限本次授权，最长 10 分钟',
    );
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
    const options = { mode: selected.mode, ssh: { host, user, port: 22, key } };
    if (selected.mode === 'task') {
      const selection = await chooseTask({
        answer: (text) => term.question(text),
        permissions: operatorCommand('doctor'),
      });
      if (selection) return { ...options, selection };
      return;
    }
    const textEdit = selected.mode === 'textedit';
    if (selected.mode !== 'window' && !textEdit) return options;
    const selection = await chooseWindow({
      textEdit,
      answer: (text) => term.question(text),
      permissions: operatorCommand('doctor'),
      pick: () => {
        const chosen = operatorCommand('pick-window');
        return chosen.cancelled ? undefined : chosen;
      },
    });
    if (selection) return { ...options, mode: 'window', selection };
  } finally {
    term.close();
    process.stdin.pause();
  }
}

function showTaskStep(status) {
  const messages = {
    preparing: '已收到文档任务，正在核对新文档。',
    awaiting_confirmation: '已确认正文为空。请在 Windows 原对话中确认是否继续，最长三分钟。',
    running: '正在核对窗口。请切回新文档，核对 Mac 上的输入请求再决定是否批准。',
    saving: '回执与正文一致，已释放操作权限。正在核对自动保存，最多等 3 分 30 秒。',
    passed: '文档任务验收通过。结果已可查询，等待对方确认收取。',
    rejected: '本次操作已被拒绝。',
    unknown: '写入结果不确定。请在 Mac 核对原文档，切勿补发。',
    unverified: '已收到写入回执，验收未完成。请核对原文档，切勿补发。',
    expired: '任务已到期。',
    failed: '任务未完成，已停止操作。',
    cancelled: '文档任务已取消。',
  };
  if (messages[status]) console.log(messages[status]);
}

export function formatTaskSummary(reason, report) {
  const closing = {
    finished: '对话端已确认收取结果。',
    unacknowledged: '60 秒内未收到对话端确认，已停止提供结果查询。',
    expired: '配对时间已到。',
    cancelled: '机主已停止本次配对。',
  };
  const lines = ['文档任务配对已关闭。' + (closing[reason] ?? '')];
  if (report.status === 'preparing') lines.push('没有收到文档任务。');
  else {
    lines.push(
      [
        '任务  ' + report.status,
        '初始  ' + report.initial,
        '回执  ' + report.receipt,
        '正文  ' + report.body,
        '释放  ' + report.release,
        '保存  ' + report.save,
      ].join('    '),
    );
    if (report.error) lines.push('未通过原因  ' + report.error);
  }
  return lines.join('\n');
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

function showWindowStep(operation) {
  const messages = {
    identify: 'Windows 已连接。请切回选中的 Mac 窗口，保持可见。',
    acquire: '单窗口任务已开始，有效期最多三分钟。',
    resume: '已接续原窗口任务。',
    observe: '已返回所选窗口的截图。',
    act: '已返回输入请求状态。请查回执并核对新画面。',
    receipt: '已返回操作回执。',
    release: '任务已释放，正在关闭本次共享。',
  };
  console.log(messages[operation]);
}

// Count only finalized, distinct actions. The machine receiving the picture verifies its content.
export function formatWindowSummary({
  observations,
  writes,
  clicks,
  queriedApplied,
  rejected,
  unknown,
  processing,
}) {
  const applied = writes + clicks;
  const parts = [`返回画面 ${observations} 次`, `写入 ${writes} 次`, `点击 ${clicks} 次`];
  if (applied) parts.push(`成功回执已查询 ${queriedApplied}/${applied} 份`);
  if (rejected) parts.push(`拒绝回执 ${rejected} 份`);
  if (unknown) parts.push(`结果未知 ${unknown} 次`);
  if (processing) parts.push(`处理中 ${processing} 次`);
  if (unknown || processing) parts.push('请在 Mac 核对实际结果，不要补发');
  return '单窗口汇总  ' + parts.join(' · ');
}

function showWindowError(code) {
  const notices = {
    resume_required: '已阻止输入。请接续刚才的任务，重新观察后再操作。',
    desktop_locked: 'Mac 已锁屏，已阻止访问。请在本机解锁并核对当前任务，勿补发输入。',
    observation_required: '接续前请先观察授权窗口。',
    read_only: '这是只读共享，未执行输入。',
    not_foreground: '未执行输入。请切回授权窗口，重新观察后再决定。不要补点。',
    focus_changed: '焦点发生变化，操作已停止。',
    stale_frame: '画面已变化，旧截图失效。请重新观察。',
    window_mismatch: '检测到窗口不匹配。请检查遮挡或重叠，必要时重新配对。',
    target_obstructed: '控件被遮挡，请检查目标窗口。',
    target_unavailable: '目标窗口已不可用。请重新选择窗口和配对。',
    approval_denied: '未获批准或确认超时。没有执行该次输入。',
    document_scope: '已拦截。本轮只可向新建的空白正文写入指定文字一次，禁止点击或更换内容。',
    document_changed: '文件、窗口或正文与本次测试不符。请停止操作，核对原文档后结束本轮。',
    unsupported_control: '目标位置不支持这项操作。仅支持标准按钮及可写的普通文本框。',
    action_limit: '已达到本次操作上限，请核对画面并结束任务。',
    outcome_unknown: '无法确定操作是否已生效。请先在 Mac 核对结果，不要重复操作。',
  };
  console.error(
    Object.hasOwn(notices, code) ? notices[code] : '本次请求未完成。请在 Windows 查看错误类型。',
  );
}

// Keep the existing full path and give Finder a separate, copyable directory.
export function formatFileLocation(path) {
  const file = resolve(path);
  return [
    file,
    '在访达按 Command + Shift + G，粘贴下一行文件夹路径即可打开所在目录。',
    dirname(file),
  ].join('\n');
}

async function main() {
  const { values } = parseArgs({ options: { mode: { type: 'string' } } });
  const options = await choose(values.mode);
  if (!options) return;
  const { mode, ssh, selection } = options;
  const practice = selection?.source === 'practice' ? await startPractice() : undefined;
  const scheduled = mode === 'task';
  const document =
    scheduled || selection?.source === 'textedit' ? await startTextEdit() : undefined;
  try {
    const target = document?.target ?? practice?.target ?? selection?.target;
    if (mode === 'window' || scheduled) {
      if (!target) throw Error('target_unavailable');
      const current = operatorCommand('windows', target.bundleId);
      if (!current.windows.some((w) => w.pid === target.pid && w.window_id === target.windowId))
        throw Error('target_unavailable');
    }
    const task = scheduled
      ? {
          target,
          prepareInput: prepareWindow,
          approve: approveWindow,
          inspect: inspectTextEdit,
          saved: waitForDocumentSave,
          onUpdate: showTaskStep,
        }
      : undefined;
    const window =
      target && !scheduled
        ? {
            target,
            policy: selection.policy,
            prepareInput: selection.policy === 'confirm_each' ? prepareWindow : undefined,
            approve: selection.policy === 'confirm_each' ? approveWindow : undefined,
          }
        : undefined;
    const result = await runHost(
      {
        mode,
        ssh,
        window,
        task,
        signal: practice?.signal,
        ttl: 600,
        port: 7821,
        onChatStep: window ? showWindowStep : showChatStep,
        onWindowError: showWindowError,
      },
      async ({ pair, expires_at }) => {
        const raw = await readFile(pair, 'utf8');
        const scope = parsePair(raw);
        const code = pairCode(raw).match(/.{4}/g).join('-');
        console.log(
          '\n配对已就绪    ' + labels[scheduled ? 'task' : document ? 'textedit' : options.mode],
        );
        if (scheduled) {
          console.log('授权目标  ' + scope.target + '    空白文档  ' + document.target.document);
          console.log('请使用 Windows v0.8.0 或更新版本。传好文件后请切回这个新文档。');
          console.log('如有提示，请在 25 秒内切回新文档。仅切回不会批准写入。');
        }
        if (window) {
          console.log(
            '授权窗口  ' +
              scope.target +
              '    ' +
              (scope.input_policy === 'read_only' ? '只读' : '逐次确认'),
          );
          if (document) {
            console.log('测试文件  ' + document.target.document + '    已核实正文为空。');
            console.log('Windows 端仍显示“Mac 单窗口”。只共享新文档，不要在此窗口打开其他文件。');
            if (scope.input_policy === 'confirm_each')
              console.log('本机限制更严。只允许把“' + sampleText + '”写入空白正文一次，不能点击。');
          }
          console.log('Windows 端需 v0.6.0 或更新版本。传好文件后请切回所选窗口，保持在前台。');
          if (scope.input_policy === 'confirm_each')
            console.log(
              '接续后如有提示，请在 25 秒内切回授权窗口。切回只刷新截图，输入仍需单独批准。',
            );
        }
        console.log(
          '请通过私密渠道将本次配对文件传到自己的 Windows。核对完整文件名，勿传旧文件或整个文件夹。',
        );
        console.log(formatFileLocation(pair));
        console.log('\n在 Windows 双击 2-Mac.cmd，按提示输入本机校验码  ' + code);
        console.log(
          scheduled
            ? 'Windows 应显示“SWARM 文档任务”。核对目标后按两轮提示操作。'
            : window
              ? 'Windows 应显示“Mac 单窗口”。请核对目标与权限后确认。'
              : options.mode === 'chat'
                ? 'Windows 应显示“Codex 中文对话”。确认后在 Windows 的 Codex 中提问。'
                : 'Windows 应显示“三轮自动验收”。确认后自动执行三轮。',
        );
        console.log('配对到期时间  ' + new Date(expires_at).toLocaleTimeString('zh-CN'));
        console.log('请保持本窗口打开，关闭窗口将结束配对。按 Control+C 可提前停止。');
        console.log(scheduled ? '请在 Windows 的对话中提交文档任务。' : '正在等待 Windows 连接…');
        const reveal = spawnSync('/usr/bin/open', ['-R', resolve(pair)], {
          stdio: 'ignore',
          timeout: 3000,
        });
        if (reveal.status !== 0)
          console.log('访达未能自动选中文件。按上方路径手动查找即可，无需重新配对。');
      },
    );
    if (scheduled) {
      const report = result.taskResult;
      console.log(formatTaskSummary(result.status, report));
      if (report.status === 'passed')
        console.log('已保存的测试文档\n' + formatFileLocation(document.path));
    } else if (window) {
      console.log(
        result.status === 'released'
          ? '本次单窗口任务已结束，配对已撤销。'
          : result.status === 'expired'
            ? '本次单窗口共享已到期。'
            : '已取消单窗口共享。',
      );
      console.log(formatWindowSummary(result.windowSummary));
      if (document && result.windowSummary.writes === 1) {
        console.log('本机已回读正文。共享已关闭，正在核对文本编辑的自动保存，最多等 45 秒。');
        const state = await waitForDocumentSave(target, undefined, 45000);
        console.log(
          state === 'saved'
            ? '磁盘核对通过。测试文档已保存在 Mac。\n' + formatFileLocation(document.path)
            : '界面已写入，未确认文件保存。请核对原文档，不要补发。',
        );
      }
    } else if (options.mode === 'chat') {
      console.log('对话配对已关闭。');
    } else if (result.status === 'passed') {
      console.log('Mac 端已完成 3/3 轮。收到 Windows 端的 .caller.json 后可运行以下核对命令。');
      console.log(result.verify);
    } else console.log('验收已结束  ' + result.status);
  } finally {
    await practice?.close();
  }
}
const errors = {
  desktop_locked: 'Mac 已锁屏或当前账户不在前台。请在本机解锁后再打开启动器。',
  screen_recording_required:
    '请在 Mac 的“系统设置 → 隐私与安全性 → 屏幕与系统音频录制”中核对运行启动器的终端权限。授权后重新启动终端。',
  accessibility_required:
    '逐次确认输入需要终端的“辅助功能”权限。请核对“系统设置 → 隐私与安全性 → 辅助功能”，也可选择只读观察。',
  target_unavailable: '没有可用的目标窗口。请确保目标应用已打开且窗口未最小化，再重新选择。',
  practice_failed: '独立测试窗口启动失败。请检查 Swift 编译环境，重新运行启动器。',
  driver_unavailable: '无法启动 Mac 窗口选择器，请检查电脑端构建及图形登录。',
  capture_failed: '无法读取可选窗口列表，请核对终端的屏幕录制权限。',
  configuration: '请在配对菜单中选择 1 至 5。',
  ssh: '未检测到已开启的 Mac 远程登录或 Ed25519 主机公钥。请在系统设置的“通用 → 共享 → 远程登录”中核对授权。仅使用 Windows CLI 无需开启它。',
  textedit_accessibility:
    '核对文档和正文需要终端的“辅助功能”权限，只读模式也需要。请在“系统设置 → 隐私与安全性 → 辅助功能”中核对。',
  document_changed: '无法核实新建的空白文档，已停止共享。请检查文本编辑是否已正常打开。',
  lan: '请选择本机有效的内网 IPv4 地址，并确认两台电脑在受信任的同一内网。',
  invalid_pair: '请检查 Mac 短用户名和本机 SSH 公钥。',
  private_directory: '请检查 .local、.local/acceptance 和 .local/textedit 的目录所有权及访问权限。',
  EADDRINUSE: '本机 7821 端口已占用。请先结束上一次电脑端服务。',
};
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(
      errors[e.code] ?? errors[e.message] ?? '配对未能启动。请检查本机环境和项目依赖。',
    );
    process.exitCode = 1;
  });
