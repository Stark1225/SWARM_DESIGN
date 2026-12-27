import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, copyFile, readFile, writeFile, chmod, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { temporaryHost } from './accept-support.ts';
import { sshFixture } from './ssh.ts';

test(
  'a standalone kit reconnects HTTP to MCP for three rounds, then closes the host and matches both reports',
  { timeout: 30000 },
  async (t) => {
    const host = await temporaryHost(t);
    const caller = await sshFixture(t, host);
    await mkdir(join(caller.dir, '.local'), { mode: 0o700 });
    await copyFile(host.path, join(caller.dir, '.local', 'accept.json'));
    const privateSession = join(caller.dir, '.local', 'counter-session.json');
    await writeFile(privateSession, 'unrelated session', { mode: 0o600 });
    const result = await caller.run('accept', ['--ssh', 'rcu-test']);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.data.status, 'passed');
    assert.equal(result.data.passed, 3);
    const { report, code } = await host.finished();
    assert.equal(code, 0);
    assert.equal(report.status, 'passed');
    const file = join(caller.dir, result.data.report);
    const contents = await readFile(file, 'utf8');
    assert(!contents.includes(host.token));
    assert(
      !/rcu-test|lease_id|thread_id|frame_id|png_base64|env_id|127\.0\.0\.1|\/Users\/|Bearer/.test(
        contents,
      ),
    );
    const remote = JSON.parse(contents);
    assert.equal(remote.role, 'caller');
    assert.equal(remote.session, host.pair.session);
    assert.equal(remote.reconnects, 3);
    assert.equal(remote.status, 'passed');
    assert.deepEqual(remote.rounds, report.rounds);
    for (const key of ['challenge', 'receipt'])
      assert.equal(new Set(remote.rounds.map((r: Record<string, string>) => r[key])).size, 3);
    for (const r of remote.rounds) {
      assert.equal(r.initial, 0);
      assert.equal(r.final, 1);
      assert.match(r.receipt, /^[A-F0-9]{8}$/);
    }
    assert.equal(await readFile(privateSession, 'utf8'), 'unrelated session');
    await assert.rejects(fetch(caller.url));
    const verify = () =>
      spawnSync(
        process.execPath,
        [resolve('scripts/verify-acceptance.ts'), host.pair.session, file],
        {
          cwd: host.cwd,
          encoding: 'utf8',
          timeout: 3000,
        },
      );
    const matched = verify();
    assert.equal(matched.status, 0, matched.stderr);
    assert.deepEqual(JSON.parse(matched.stdout), { status: 'matched', rounds: 3, reconnects: 3 });
    // Even a complete older pair of reports cannot stand in for the operator's current run.
    const old = '23275283-dd48-46e8-9819-e8ba1aeb345d';
    await writeFile(
      join(host.cwd, '.local', 'acceptance', old + '.host.json'),
      JSON.stringify({ ...report, session: old }),
      { mode: 0o600 },
    );
    for (const changed of [
      { ...remote, session: old },
      { ...remote, status: 'failed' },
      { ...remote, role: 'host' },
      { ...remote, rounds: remote.rounds.slice(0, 2) },
      { ...remote, rounds: remote.rounds.toReversed() },
      { ...remote, reconnects: 0 },
      { ...remote, session: '../untrusted' },
      { ...remote, token: host.token },
    ]) {
      await writeFile(file, JSON.stringify(changed));
      const denied = verify();
      assert.equal(denied.status, 1);
      assert(!denied.stdout);
      assert(!(denied.stderr + denied.stdout).includes(host.token));
    }
  },
);

async function runThroughRelay(
  t: TestContext,
  intercept: (name: string, text: string) => string | null,
) {
  const host = await temporaryHost(t);
  const actions: string[] = [];
  const events: string[] = [];
  const relay = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const call = JSON.parse(body.toString());
    const name = call.params?.name ?? call.method ?? req.url;
    events.push(name);
    if (name === 'rcu_act') actions.push(call.params.arguments.action_id);
    const response = await fetch(host.url + req.url, {
      method: 'POST',
      body,
      headers: {
        authorization: req.headers.authorization!,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-11-25',
      },
    });
    const text = intercept(name, await response.text());
    if (text === null) {
      res.destroy();
      return;
    }
    res.writeHead(response.status, { 'content-type': 'application/json' }).end(text);
  });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  t.after(() => {
    relay.close();
    relay.closeAllConnections();
  });
  const addr = relay.address();
  assert(addr && typeof addr !== 'string');
  const caller = await sshFixture(t, { url: 'http://127.0.0.1:' + addr.port, token: host.token });
  await mkdir(join(caller.dir, '.local'), { mode: 0o700 });
  await writeFile(
    join(caller.dir, '.local', 'accept.json'),
    JSON.stringify({ ...host.pair, port: addr.port }),
    { mode: 0o600 },
  );

  const result = await caller.run('accept', ['--ssh', 'rcu-test']);
  return { host, caller, result, actions, events };
}

test(
  'a different environment after SSH reconnect receives neither the lease nor an action',
  { timeout: 10000 },
  async (t) => {
    const { host, caller, result, events } = await runThroughRelay(t, (name, text) => {
      if (name !== 'rcu_identify') return text;
      const reply = JSON.parse(text);
      reply.result.structuredContent.env_id = 'different-machine';
      return JSON.stringify(reply);
    });
    assert.equal(result.code, 1);
    assert.equal(result.data.error, 'wrong_environment');
    assert.equal(result.data.stage, 'reconnect');
    assert.equal(events.at(-1), 'rcu_identify');
    assert(!events.includes('rcu_resume'));
    assert(!events.includes('rcu_act'));
    await assert.rejects(fetch(caller.url));
    host.child.kill('SIGINT');
    assert.deepEqual((await host.finished()).report.rounds, []);
  },
);

test(
  'a lost reply over SSH is reconciled from the original receipt without submitting another click',
  { timeout: 30000 },
  async (t) => {
    const dropped: string[] = [];
    let count = 0;
    const { host, caller, result, actions } = await runThroughRelay(t, (name, text) => {
      if (name === 'rcu_act') count++;
      if (
        (name === 'rcu_act' && count === 1) ||
        (name === 'rcu_receipt' && count === 2 && !dropped.includes(name))
      ) {
        dropped.push(name);
        return null;
      }
      return text;
    });
    assert.equal(result.code, 0, result.err + JSON.stringify(result.data));
    assert.equal(result.data.passed, 3);
    assert.deepEqual(dropped, ['rcu_act', 'rcu_receipt']);
    assert.equal(actions.length, 3);
    assert.equal(new Set(actions).size, 3);
    const remote = JSON.parse(await readFile(join(caller.dir, result.data.report), 'utf8'));
    assert.equal(remote.recoveries, 2);
    assert.equal(remote.reconnects, 5);
    const { report } = await host.finished();
    assert.deepEqual(remote.rounds, report.rounds);
    assert.equal(report.status, 'passed');
  },
);

test(
  'offline initialization preserves existing config and invalid requests never acquire a lease',
  { timeout: 20000 },
  async (t) => {
    const host = await temporaryHost(t);
    const caller = await sshFixture(t, host);
    const initialized = await caller.run('accept', ['--init']);
    assert.equal(initialized.code, 0, initialized.err);
    const config = join(caller.dir, '.local', 'ssh_config');
    assert.equal((await lstat(config)).mode & 0o777, 0o600);
    const original = await readFile(config, 'utf8');
    assert.match(original, /Host swarm-mac/);
    await writeFile(config, original + '# existing config\n');
    await caller.run('accept', ['--init']);
    assert.equal(await readFile(config, 'utf8'), original + '# existing config\n');
    const path = join(caller.dir, '.local', 'accept.json');
    const run = (alias = 'rcu-test') => caller.run('accept', ['--ssh', alias]);
    assert.match((await run()).err, /private_pair_required/);
    await copyFile(host.path, path);
    await chmod(path, 0o644);
    assert.match((await run()).err, /private_pair_required/);
    await chmod(path, 0o600);
    await writeFile(path, JSON.stringify({ ...host.pair, expires_at: 1 }));
    assert.match((await run()).err, /pair_expired/);
    await writeFile(path, JSON.stringify({ ...host.pair, session: '../another-file' }));
    assert.match((await run()).err, /invalid_pair/);
    await copyFile(host.path, path);
    assert.equal((await run('wrong-key')).data.error, 'ssh_host_key');
    await writeFile(
      path,
      JSON.stringify({ ...host.pair, session: '79526310-3c50-46b7-8310-3a046fb4f769' }),
    );
    const wrong = await run();
    assert.equal(wrong.code, 1);
    assert.equal(wrong.data.error, 'wrong_environment');
    assert.equal(wrong.data.passed, 0);
    assert.equal(wrong.data.stage, 'identify');
    const bind = {
      env_id: 'demo-' + host.pair.session,
      target: 'demo-counter',
      run_id: 'round-1',
      thread_id: 'test-client',
      observe_first: true,
    };
    const acquired = await host.request('acquire', bind);
    assert.equal(acquired.status, 200);
    await host.request('release', { lease_id: acquired.body.lease_id });
    assert.equal((await host.finished()).report.status, 'cancelled');
    await assert.rejects(fetch(caller.url));
  },
);
