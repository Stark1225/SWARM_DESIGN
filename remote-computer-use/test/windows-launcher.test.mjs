import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dirname, resolve } from 'node:path';
import { choosePairing } from '../scripts/windows-host.mjs';

test('Finder guidance retains the exact file and gives a separate pasteable hidden folder', async () => {
  const { formatFileLocation } = await import('../scripts/windows-host.mjs');
  for (const name of ['Auto-Check', 'Codex-Chat', 'Mac-Window-Read', 'Mac-Window-Confirm']) {
    const path = resolve('联调 Mac', '.local', 'acceptance', name + '-this-round.pair.json');
    const lines = formatFileLocation(path).split('\n');
    assert(lines.includes(path));
    assert.match(lines.at(-2), /访达.*Command.*Shift.*G/);
    assert.equal(lines.at(-1), dirname(path));
    assert.equal(lines.filter((line) => line.includes('.pair.json')).length, 1);
  }
});

test('saved document guidance resolves the document directory separately from pairing data', async () => {
  const { formatFileLocation } = await import('../scripts/windows-host.mjs');
  const path = '.local/textedit/sample.txt';
  const lines = formatFileLocation(path).split('\n');
  assert(lines.includes(resolve(path)));
  assert.equal(lines.at(-1), resolve('.local/textedit'));
  assert.doesNotMatch(lines.join('\n'), /acceptance|\.pair\.json|Windows/);
});

async function select(replies, addresses = ['192.168.1.28'], mode) {
  const prompts = [];
  const answer = async (text) => {
    prompts.push(text);
    assert(replies.length > 0, 'unexpected prompt');
    return replies.shift();
  };
  const selected = await choosePairing({ answer, addresses, user: 'operator', mode });
  return { selected, prompts };
}

test('on a one-address Mac the very first 2 selects Codex chat, then Enter uses the current user', async () => {
  const { selected, prompts } = await select(['2', '']);
  assert.match(prompts[0], /1.*自动验收/);
  assert.match(prompts[0], /2.*Codex 中文对话/);
  assert(!prompts[0].includes('192.168.'));
  assert.match(prompts[1], /Codex 中文对话/);
  assert.match(prompts[1], /短用户名/);
  assert.equal(prompts.length, 2);
  assert.deepEqual(selected, { mode: 'chat', host: '192.168.1.28', user: 'operator' });
});

test('the direct chat shortcut cannot fall back to automatic acceptance', async () => {
  const { selected, prompts } = await select([''], undefined, 'chat');
  assert.equal(selected.mode, 'chat');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Codex 中文对话/);
  assert.doesNotMatch(prompts[0], /自动验收/);
  await assert.rejects(select([], undefined, 'other'), /configuration/);
});

test('mode and network choice are independent and invalid choices are retried', async () => {
  const { selected, prompts } = await select(
    ['', '9', '1', 'bad', '2', 'mac-test'],
    ['10.0.0.8', '192.168.0.8'],
  );
  assert.deepEqual(selected, { mode: 'accept', host: '192.168.0.8', user: 'mac-test' });
  assert.match(prompts[3], /内网地址/);
  assert.match(prompts[5], /自动验收/);
  assert.equal((await select(['0'])).selected, undefined);
  assert.equal((await select(['２', ''])).selected.mode, 'chat');
});

test('the first 3 and direct window shortcut select a separate real Mac window flow', async () => {
  const menu = await select(['3', '']);
  assert.equal(menu.selected.mode, 'window');
  assert.match(menu.prompts[0], /3.*单窗口/);
  const direct = await select([''], undefined, 'window');
  assert.deepEqual(menu.selected, direct.selected);
  assert.equal(direct.prompts.length, 1);
  assert.match(direct.prompts[0], /单窗口/);
  assert.doesNotMatch(direct.prompts[0], /隔离计数器/);
});

test('sharing starts only with explicit local consent, defaults to a read-only practice app and never falls back on cancellation', async () => {
  const { chooseWindow } = await import('../scripts/windows-host.mjs');
  const target = { bundleId: 'local.swarm.WindowTest', pid: 111, windowId: 42 };
  const run = async (
    replies,
    permissions = { screen_recording: true, accessibility: true },
    selection = target,
  ) => {
    const prompts = [];
    const result = await chooseWindow({
      permissions,
      pick: async () => selection,
      answer: async (text) => {
        prompts.push(text);
        assert(replies.length, 'unexpected question');
        return replies.shift();
      },
    });
    return { result, prompts };
  };
  assert.equal((await run(['', '', ''])).result, undefined);
  const basic = await run(['', '', 'y'], { screen_recording: true, accessibility: false });
  assert.deepEqual(basic.result, { source: 'practice', policy: 'read_only' });
  assert.match(basic.prompts.at(-1), /截图/);
  assert.match(basic.prompts.at(-1), /只读/);
  const input = await run(['2', '2', 'Y']);
  assert.deepEqual(input.result, { source: 'selected', target, policy: 'confirm_each' });
  assert.match(input.prompts.at(-1), /local.swarm.WindowTest:111:42/);
  assert.match(input.prompts.at(-1), /逐次确认/);
  assert.equal((await run(['2'], undefined, null)).result, undefined);
  assert.equal((await run(['0'])).result, undefined);
  assert.equal((await run(['1', '0'])).result, undefined);
  await assert.rejects(
    run([], { screen_recording: false, accessibility: true }),
    /screen_recording_required/,
  );
  await assert.rejects(
    run(['1', '2'], { screen_recording: true, accessibility: false }),
    /accessibility_required/,
  );
  await assert.rejects(run(['2'], undefined, { ...target, windowId: 0 }), /target_unavailable/);
  await assert.rejects(
    run(['2'], undefined, {
      ...target,
      bundleId: 'com.apple.TextEdit',
      document: 'SWARM-' + 'A'.repeat(12) + '.txt',
    }),
    /target_unavailable/,
  );
});

test('the Mac summary reports unique queries without claiming to verify the screen or leaking inputs', async () => {
  const { formatWindowSummary } = await import('../scripts/windows-host.mjs');
  const totals = {
    observations: 4,
    writes: 1,
    clicks: 1,
    queriedApplied: 2,
    rejected: 0,
    unknown: 0,
    processing: 0,
    target: 'private-target',
    text: 'private-text',
    action_id: 'private-action',
    token: 'private-token',
  };
  assert.equal(
    formatWindowSummary(totals),
    '单窗口汇总  返回画面 4 次 · 写入 1 次 · 点击 1 次 · 成功回执已查询 2/2 份',
  );
  assert.match(formatWindowSummary({ ...totals, queriedApplied: 1 }), /已查询 1\/2 份/);
  const idle = { ...totals, writes: 0, clicks: 0, queriedApplied: 0 };
  assert.equal(formatWindowSummary(idle), '单窗口汇总  返回画面 4 次 · 写入 0 次 · 点击 0 次');
  const interrupted = formatWindowSummary({ ...idle, rejected: 1, unknown: 1, processing: 1 });
  assert.match(interrupted, /拒绝回执 1 份/);
  assert.match(interrupted, /结果未知 1 次/);
  assert.match(interrupted, /处理中 1 次/);
  assert.match(interrupted, /不要补发/);
  assert.doesNotMatch(interrupted, /private|0\/0|验收通过/);
});

test('TextEdit shortcut pins a fresh file only with Mac consent and never calls the generic picker', async () => {
  const menu = await select(['４', '']);
  const direct = await select([''], undefined, 'textedit');
  assert.equal(menu.selected.mode, 'textedit');
  assert.match(menu.prompts[0], /4.*文本编辑/);
  assert.deepEqual(direct.selected, menu.selected);
  const { chooseWindow } = await import('../scripts/windows-host.mjs');
  async function choose(replies, accessibility = true) {
    const prompts = [];
    const choice = await chooseWindow({
      textEdit: true,
      permissions: { screen_recording: true, accessibility },
      pick: () => assert.fail('must not list existing documents'),
      answer: async (sentence) => {
        prompts.push(sentence);
        assert(replies.length, 'unexpected prompt');
        return replies.shift();
      },
    });
    return { choice, prompts };
  }
  assert.equal((await choose(['0'])).choice, undefined);
  assert.equal((await choose(['2', ''])).choice, undefined);
  const read = await choose(['', 'Y']);
  assert.deepEqual(read.choice, { source: 'textedit', policy: 'read_only' });
  assert.match(read.prompts.at(-1), /只读/);
  const confirm = await choose(['2', 'y']);
  assert.deepEqual(confirm.choice, { source: 'textedit', policy: 'confirm_each' });
  assert.match(confirm.prompts.at(-1), /SWARM 文档测试/);
  assert.match(confirm.prompts.at(-1), /空白/);
  assert.match(confirm.prompts.at(-1), /保存/);
  await assert.rejects(choose([], false), /textedit_accessibility/);
});

test('mode 5 and its shortcut require a new local decision for the bounded task before creating any sample', async () => {
  const menu = await select(['５', '']);
  const direct = await select([''], undefined, 'task');
  assert.equal(menu.selected.mode, 'task');
  assert.match(menu.prompts[0], /5.*SWARM 文档任务/);
  assert.deepEqual(menu.selected, direct.selected);
  const { chooseTask } = await import('../scripts/windows-host.mjs');
  const permissions = { screen_recording: true, accessibility: true };
  const answer = async (question) => {
    assert.match(question, /SWARM 文档测试/);
    assert.match(question, /不.*截图/);
    assert.match(question, /一次/);
    return 'y';
  };
  assert.deepEqual(await chooseTask({ answer, permissions }), {
    source: 'task',
    policy: 'confirm_each',
  });
  for (const refusal of ['', '0', '1', 'yes', 'N'])
    assert.equal(await chooseTask({ answer: async () => refusal, permissions }), undefined);
  for (const key of Object.keys(permissions))
    await assert.rejects(
      chooseTask({ answer, permissions: { ...permissions, [key]: false } }),
      new RegExp(key + '_required'),
    );
});

test('a locked Mac cannot enter either document mode or create a sample', async () => {
  const { chooseTask, chooseWindow } = await import('../scripts/windows-host.mjs');
  const permissions = { screen_recording: true, accessibility: true, desktop_locked: true };
  const answer = async () => assert.fail('must stop before asking for approval');
  await assert.rejects(chooseTask({ answer, permissions }), /desktop_locked/);
  await assert.rejects(chooseWindow({ answer, permissions, textEdit: true }), /desktop_locked/);
});

test('the Mac distinguishes result collection from an unacknowledged timeout and omits binding data', async () => {
  const { formatTaskSummary } = await import('../scripts/windows-host.mjs');
  const result = {
    status: 'passed',
    initial: 'empty',
    receipt: 'applied',
    body: 'matched',
    release: 'released',
    save: 'saved',
    thread_id: 'private-thread',
    target: 'private-target',
    token: 'private-value',
  };
  const acknowledged = formatTaskSummary('finished', result);
  const timedOut = formatTaskSummary('unacknowledged', result);
  assert.match(acknowledged, /对话端已确认收取/);
  assert.match(timedOut, /未收到.*确认/);
  for (const summary of [acknowledged, timedOut]) {
    assert.match(summary, /passed.*empty.*applied.*matched.*released.*saved/s);
    assert.doesNotMatch(summary, /private/);
  }
});
