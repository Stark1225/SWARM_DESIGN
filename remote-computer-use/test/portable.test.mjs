import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkChat, hasWindowsListener } from '../windows/connection.mjs';
import { verifyBundle } from '../windows/verify.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { cliOptions, prepare, readPair, pairCode, parsePair } from '../windows/portable.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'SWARM 中文 & CLI '));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function sample() {
  const key = Buffer.concat([
    Buffer.from('0000000b7373682d6564323535313900000020', 'hex'),
    randomBytes(32),
  ]);
  return {
    format: 'swarm-windows-v1',
    mode: 'accept',
    ssh: { host: '192.168.1.30', user: 'test-user', port: 22, key: key.toString('base64') },
    session: randomUUID(),
    token: randomBytes(32).toString('base64url'),
    port: 7821,
    expires_at: Date.now() + 590000,
  };
}

test('the portable CLI has an independent home and no ambient model key, MCP or computer token', async (t) => {
  const root = await fixture(t);
  const prior = join(root, 'desktop.toml');
  await writeFile(prior, 'leave the desktop alone');
  const options = await prepare(root, {
    LOCALAPPDATA: root,
    PATH: 'system',
    CODEX_HOME: prior,
    RCU_TOKEN: 'must-not-inherit-secret',
    OPENAI_API_KEY: 'must-not-inherit-secret',
    CODEX_API_KEY: 'must-not-inherit-secret',
    OPENAI_BASE_URL: 'https://invalid.local',
    NODE_OPTIONS: '--inspect',
  });
  assert.equal(options.env.CODEX_HOME, join(root, 'SWARM_DESIGN', 'codex'));
  assert.equal(options.cwd, join(root, 'SWARM_DESIGN', 'workspace'));
  assert.equal(await readFile(prior, 'utf8'), 'leave the desktop alone');
  assert(!JSON.stringify(options).includes('must-not-inherit-secret'));
  assert.equal(options.env.OPENAI_BASE_URL, undefined);
  assert.equal(options.env.NODE_OPTIONS, undefined);
  const plain = cliOptions(options);
  assert(!plain.args.join(' ').includes('swarm_rcu'));
  assert(plain.args.includes('forced_login_method="chatgpt"'));
  const pair = sample();
  assert.throws(() => cliOptions(options, { pair, port: 17821 }), /wrong_mode/);
  pair.mode = 'chat';
  const chat = cliOptions(options, { pair, port: 17821 });
  assert.equal(chat.env.RCU_TOKEN, pair.token);
  assert(!JSON.stringify(chat.args).includes(pair.token));
  assert.equal(plain.env.RCU_TOKEN, undefined);
  assert(chat.args.includes('mcp_servers.swarm_rcu.url="http://127.0.0.1:17821/mcp"'));
  assert(chat.args.includes('sandbox_mode="read-only"'));
});

test('pairing requires a fresh, private-LAN, strictly typed host and an independent code', async (t) => {
  const root = await fixture(t);
  const file = join(root, 'session.pair.json');
  const p = sample();
  const raw = JSON.stringify(p) + '\n';
  await writeFile(file, raw);
  const code = pairCode(raw);
  assert.match(code, /^[A-F0-9]{12}$/);
  assert.deepEqual(parsePair(raw), p);
  assert.deepEqual(await readPair(file, code), p);
  await assert.rejects(readPair(file, '000'), /pair_code/);
  await writeFile(file, JSON.stringify({ ...p, mode: 'chat' }));
  await assert.rejects(readPair(file, code), /pair_code/);
  for (const change of [
    { mode: 'shell' },
    { expires_at: Date.now() - 1 },
    { expires_at: Date.now() + 1200000 },
    { session: '../escape' },
    { port: 0 },
    { port: '22' },
    { token: 'x' },
    { command: 'no' },
  ]) {
    assert.throws(
      () => parsePair(JSON.stringify({ ...p, ...change })),
      /invalid_pair|pair_expired/,
    );
  }
  for (const change of [
    { host: '127.0.0.1' },
    { host: '8.8.8.8' },
    { host: '10.0.0.999' },
    { user: '-oProxyCommand' },
    { user: 'root' },
    { port: 65536 },
    { key: 'host\nother' },
    { command: 'no' },
  ]) {
    assert.throws(
      () => parsePair(JSON.stringify({ ...p, ssh: { ...p.ssh, ...change } })),
      /invalid_pair/,
    );
  }
  await writeFile(file, 'x'.repeat(3000));
  await assert.rejects(readPair(file, code), /invalid_pair/);
});

test('a changed executable or untrusted path fails offline integrity checks', async (t) => {
  const root = await fixture(t);
  const files = {};
  for (const path of [
    'runtime/node.exe',
    'runtime/codex/bin/codex.exe',
    'runtime/codex/bin/codex-code-mode-host.exe',
    'runtime/codex/codex-path/rg.exe',
    'runtime/codex/codex-resources/codex-windows-sandbox-setup.exe',
    'runtime/codex/codex-resources/codex-command-runner.exe',
    'windows/start.mjs',
  ]) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), 'test asset');
    files[path] = createHash('sha256').update('test asset').digest('hex');
  }
  const write = () =>
    writeFile(
      join(root, 'bundle.json'),
      JSON.stringify({ files, codex: '0.180.0', node: '24.24.0' }),
    );
  await write();
  assert.equal((await verifyBundle(root)).codex, '0.180.0');
  await writeFile(join(root, 'runtime/node.exe'), 'tampered');
  await assert.rejects(verifyBundle(root), /incomplete_bundle/);
  await writeFile(join(root, 'runtime/node.exe'), 'test asset');
  files['../outside'] = files['runtime/node.exe'];
  await write();
  await assert.rejects(verifyBundle(root), /incomplete_bundle/);
  delete files['../outside'];
  delete files['runtime/codex/bin/codex.exe'];
  await write();
  await assert.rejects(verifyBundle(root), /incomplete_bundle/);
});

test('only an exact loopback TCP listener owned by this SSH PID is trusted on Windows', () => {
  const rows = [
    '  TCP    127.0.0.1:17821        0.0.0.0:0          LISTENING       8032',
    '  TCP    127.0.0.1:17822        0.0.0.0:0          侦听             8032',
    '  TCP    [::1]:17823            [::]:0             LISTENING       8032',
    '  TCP    127.0.0.1:17824        127.0.0.1:17825    ESTABLISHED     8032',
    '  TCP    0.0.0.0:17826          0.0.0.0:0          LISTENING       8032',
    '  TCP    127.0.0.1:17827        0.0.0.0:0          LISTENING       18032',
    '  UDP    127.0.0.1:17828        0.0.0.0:0          LISTENING       8032',
  ].join('\r\n');
  assert(hasWindowsListener(rows, 8032, 17821));
  assert(hasWindowsListener(rows, 8032, 17822));
  for (const port of [7821, 17823, 17824, 17825, 17826, 17827, 17828])
    assert.equal(hasWindowsListener(rows, 8032, port), false);
  assert.equal(hasWindowsListener(rows, 803, 17821), false);
});

function windowSample(input = false) {
  return {
    ...sample(),
    format: 'swarm-windows-v2',
    mode: 'window',
    target: 'local.swarm.WindowTest:401:592',
    input_policy: input ? 'confirm_each' : 'read_only',
    max_actions: input ? 2 : 0,
  };
}

test('a Windows window pair binds exactly one app, PID, window and approval policy', async (t) => {
  const path = join(await fixture(t), 'Mac-Window-test.pair.json');
  const p = windowSample();
  const raw = JSON.stringify(p);
  await writeFile(path, raw);
  assert.deepEqual(await readPair(path, pairCode(raw)), p);
  const approved = JSON.stringify(windowSample(true));
  await writeFile(path, approved);
  await assert.rejects(readPair(path, pairCode(raw)), /pair_code/);
  assert.deepEqual(await readPair(path, pairCode(approved)), JSON.parse(approved));
  for (const change of [
    { format: 'swarm-windows-v1' },
    { mode: 'chat' },
    { mode: 'accept' },
    { title: 'private' },
    { target: 'demo-counter' },
    { target: 'local.app:0:2' },
    { target: 'local.app:5:0' },
    { target: 'local.app:01:03' },
    { target: 'local.app:2147483648:2' },
    { target: 'local.app:22:4294967296' },
    { target: 'local.app:22:4\nextra' },
    { target: 'local.app:1:2:3' },
    { target: [] },
    { max_actions: 1 },
    { max_actions: '0' },
    { input_policy: 'demo_auto' },
    { input_policy: 'confirm_each' },
    { input_policy: 'confirm_each', max_actions: 3 },
  ])
    assert.throws(() => parsePair(JSON.stringify({ ...p, ...change })), /invalid_pair/);
});

test('both HTTP and MCP must attest the pinned window, environment and exact action policy', async () => {
  for (const input of [false, true]) {
    const pair = windowSample(input);
    const id = {
      version: '1',
      env_id: 'window-' + pair.session,
      backend: 'macos',
      target: pair.target,
      input_policy: pair.input_policy,
      max_actions: pair.max_actions,
      actions: input ? ['click', 'set_text'] : [],
    };
    const transport = (first, second) => ({
      http: async (op) => {
        assert.equal(op, 'identify');
        return first;
      },
      initialize: async () => {},
      tool: async (op) => {
        assert.equal(op, 'identify');
        return second;
      },
    });
    await checkChat(transport(id, id), pair);
    for (const [change, err] of [
      [{ env_id: 'window-other' }, /wrong_environment/],
      [{ target: 'local.swarm.WindowTest:401:593' }, /wrong_target/],
      [{ backend: 'demo' }, /wrong_target/],
      [{ input_policy: 'demo_auto' }, /wrong_policy/],
      [{ max_actions: 1 }, /wrong_policy/],
      [{ actions: ['click', 'set_text', 'shell'] }, /wrong_policy/],
    ]) {
      const wrong = { ...id, ...change };
      await assert.rejects(checkChat(transport(wrong, id), pair), err);
      await assert.rejects(checkChat(transport(id, wrong), pair), err);
    }
  }
});

test('window CLI options and Windows confirmation describe the actual target without exposing secrets', async (t) => {
  const options = await prepare(await fixture(t), { LOCALAPPDATA: await fixture(t) });
  const { connectionPrompt } = await import('../windows/portable.mjs');
  for (const input of [false, true]) {
    const pair = windowSample(input);
    const cli = cliOptions(options, { pair, port: 38215 });
    const prompt = connectionPrompt(pair);
    const args = cli.args.join(' ');
    for (const value of [args, prompt]) {
      assert(value.includes(pair.target));
      assert(!value.includes(pair.token));
      assert(!value.includes('计数器') && !value.includes('demo-counter'));
      assert.match(value, input ? /逐次确认/ : /只读/);
    }
    assert.match(prompt, /截图/);
    assert(args.includes('window-' + pair.session));
    assert(args.includes('observe_first=true'));
    assert(args.includes('release'));
    assert(args.includes('features.shell_tool=false'));
    assert.equal(cli.env.RCU_TOKEN, pair.token);
  }
});
