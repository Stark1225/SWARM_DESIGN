import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { temporaryHost } from './accept-support.ts';
import { sshFixture } from './ssh.ts';
import { runAcceptance } from '../examples/accept.mjs';
import { runHost } from '../scripts/accept-host.ts';
import { prepare, cliOptions, pairCode, readPair } from '../windows/portable.mjs';
import { connectCodex } from './codex-client.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { openMac, checkChat } from '../windows/connection.mjs';

async function setup(t, host) {
  const caller = await sshFixture(t, host);
  const pub = async (name) =>
    (await readFile(join(caller.dir, name + '.pub'), 'utf8')).trim().split(' ')[1];
  const port = Number(
    (await readFile(join(caller.dir, 'sshd_config'), 'utf8')).match(/^Port (\d+)/m)[1],
  );
  const ssh = { host: '127.0.0.1', user: userInfo().username, port, key: await pub('host') };
  const options = {
    file: '/usr/bin/ssh',
    env: { PATH: '/usr/bin:/bin', HOME: caller.dir, LC_ALL: 'C' },
    data: caller.dir,
    identity: join(caller.dir, 'caller'),
  };
  return { caller, ssh, options, pub };
}

test(
  'native OpenSSH launch rejects a wrong pin, then completes three HTTP/MCP rounds without a shell',
  { timeout: 30000 },
  async (t) => {
    const host = await temporaryHost(t);
    const { caller, ssh, options, pub } = await setup(t, host);
    const pair = { ...host.pair, ssh, mode: 'accept' };
    const abort = new AbortController();
    const bad = { ...pair, ssh: { ...ssh, key: await pub('caller') } };
    await assert.rejects(openMac(bad, options, abort.signal), /ssh_host_key/);
    const result = await runAcceptance({
      pair,
      signal: abort.signal,
      dir: caller.dir,
      openLink: () => openMac(pair, options, abort.signal),
    });
    assert.equal(result.status, 'passed', JSON.stringify(result));
    const report = await readFile(result.report, 'utf8');
    assert(!report.includes(pair.token));
    assert.equal(JSON.parse(report).reconnects, 3);
    assert.deepEqual(JSON.parse(report).rounds, (await host.finished()).report.rounds);
    assert(!(await readdir(caller.dir)).some((f) => f.startsWith('link-')));
  },
);

test(
  'a temporary chat pair gives the real offline Codex client seven MCP tools via SSH and expires independently',
  { timeout: 30000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'SWARM CLI 中文 '));
    t.after(() => rm(root, { recursive: true, force: true }));
    const ready = Promise.withResolvers();
    const stop = new AbortController();
    t.after(() => stop.abort());
    const ssh = {
      host: '192.168.1.20',
      user: 'operator',
      port: 22,
      key: 'AAAAC3NzaC1lZDI1NTE5AAAAI' + 'A'.repeat(43),
    };
    const steps = [];
    const host = runHost(
      {
        dir: root,
        port: 0,
        ttl: 25,
        mode: 'chat',
        ssh,
        signal: stop.signal,
        onChatStep: (name, count) => steps.push([name, count]),
      },
      ready.resolve,
    );
    const event = await Promise.race([
      ready.promise,
      host.then(() => {
        throw Error('no pair');
      }),
    ]);
    const raw = await readFile(event.pair, 'utf8');
    const pair = await readPair(event.pair, pairCode(raw));
    assert.equal(pair.mode, 'chat');
    assert.match(event.pair, /Codex-Chat-[a-f0-9-]+\.pair\.json$/);
    assert.equal(pair.format, 'swarm-windows-v1');
    assert(!JSON.stringify(event).includes(pair.token));
    const f = await setup(t, { url: 'http://127.0.0.1:' + pair.port, token: pair.token });
    const link = await openMac({ ...pair, ssh: f.ssh }, f.options, stop.signal);
    try {
      await checkChat(link, pair);
      await assert.rejects(checkChat(link, { ...pair, session: 'wrong' }), /wrong_environment/);
      const options = await prepare(root, { LOCALAPPDATA: root, PATH: process.env.PATH });
      const cli = cliOptions(options, { pair, port: link.port });
      const client = await connectCodex(
        t,
        { url: 'http://127.0.0.1:' + link.port, token: pair.token },
        cli.args,
      );
      const info = await client.invoke('identify');
      assert.equal(info.env_id, 'demo-' + pair.session);
      assert.equal(info.target, 'demo-counter');
      const binding = {
        env_id: info.env_id,
        target: info.target,
        run_id: 'portable-check',
        thread_id: client.threadId,
      };
      const { lease_id } = await client.invoke('acquire', { ...binding, observe_first: true });
      const first = await client.invoke('observe', { lease_id });
      assert.equal(first.demo.count, 0);
      assert.equal((await client.invoke('resume', { ...binding, lease_id })).remaining_actions, 1);
      const again = await client.invoke('observe', { lease_id });
      assert.equal(again.demo.challenge, first.demo.challenge);
      const action_id = 'single-click';
      const action = await client.invoke('act', {
        lease_id,
        frame_id: again.frame_id,
        action_id,
        action: { type: 'click', x: 540, y: 150 },
      });
      const proof = await client.invoke('receipt', { lease_id, action_id });
      assert.deepEqual(proof, action);
      const after = await client.invoke('observe', { lease_id });
      assert.equal(after.demo.count, 1);
      assert.equal(after.demo.receipt, proof.application_receipt);
      assert.equal((await client.invoke('release', { lease_id })).status, 'released');
      assert.deepEqual(
        steps.map(([name]) => name),
        [
          'identify',
          'acquire',
          'observe',
          'resume',
          'observe',
          'act',
          'receipt',
          'observe',
          'release',
        ],
      );
      assert.deepEqual(
        steps.filter(([name]) => name === 'observe').map(([, count]) => count),
        [0, 0, 1],
      );
      assert(!JSON.stringify(steps).includes(pair.token));
      stop.abort();
      assert.equal((await host).status, 'cancelled');
      await assert.rejects(readFile(event.pair), { code: 'ENOENT' });
      await assert.rejects(link.http('identify'));
    } finally {
      await link.close();
    }
  },
);

test(
  'an authenticated OpenSSH listener works even if its private debug file cannot be read',
  { timeout: 20000 },
  async (t) => {
    const host = await temporaryHost(t);
    const { caller, ssh, options } = await setup(t, host);
    // Preserve the SSH process ID and all forwarding arguments. Only remove
    // access to the diagnostic stream, as can happen while the log is open.
    const shim = join(caller.dir, 'ssh-no-trace');
    await writeFile(
      shim,
      [
        '#!/usr/bin/python3',
        'import sys, os',
        'args = sys.argv[1:]',
        'if "-E" in args: args[args.index("-E") + 1] = os.devnull',
        'os.execv("/usr/bin/ssh", ["ssh"] + args)',
        '',
      ].join('\n'),
      { mode: 0o700 },
    );
    const pair = { ...host.pair, ssh, mode: 'accept', expires_at: Date.now() + 6500 };
    const signal = AbortSignal.timeout(10000);
    const rounds = [];
    const result = await runAcceptance({
      pair,
      signal,
      dir: caller.dir,
      onRound: (n) => rounds.push(n),
      openLink: () => openMac(pair, { ...options, file: shim }, signal),
    });
    assert.equal(
      result.passed,
      3,
      JSON.stringify({
        status: result.status,
        passed: result.passed,
        stage: result.stage,
        error: result.error,
      }),
    );
    assert.deepEqual(rounds, [1, 2, 3]);
    assert.equal((await host.finished()).report.status, 'passed');
    const report = await readFile(result.report, 'utf8');
    assert.equal(JSON.parse(report).reconnects, 3);
    assert(!report.includes(pair.token));
  },
);

test(
  'a forwarding denial is distinguished from a failed SSH login before a lease is requested',
  { timeout: 16000 },
  async (t) => {
    const host = await temporaryHost(t);
    const { caller, ssh, options } = await setup(t, host);
    const pair = { ...host.pair, ssh, mode: 'accept', port: host.pair.port === 7821 ? 7822 : 7821 };
    const signal = AbortSignal.timeout(8000);
    const result = await runAcceptance({
      pair,
      signal,
      dir: caller.dir,
      openLink: () => openMac(pair, options, signal),
    });
    assert.equal(result.stage, 'connect');
    assert.equal(result.error, 'forward_unavailable');
    assert.equal(result.passed, 0);
    assert(!(await readFile(result.report, 'utf8')).includes(pair.token));
    assert(!(await readdir(caller.dir)).some((f) => f.startsWith('link-')));
  },
);
