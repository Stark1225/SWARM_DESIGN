import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, lstat, writeFile, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { Acceptance, type End } from '../src/acceptance.ts';
import { serve } from '../src/http.ts';

async function main() {
  const { values } = parseArgs({
    options: { port: { type: 'string', default: '7821' }, ttl: { type: 'string', default: '600' } },
  });
  if (
    !/^\d{1,5}$/.test(values.port) ||
    Number(values.port) > 65535 ||
    !/^\d{1,3}$/.test(values.ttl) ||
    Number(values.ttl) < 1 ||
    Number(values.ttl) > 600
  )
    throw Error('configuration');
  const session = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const dir = '.local/acceptance';
  for (const path of ['.local', dir]) {
    await mkdir(path, { mode: 0o700, recursive: true });
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw Error('private_directory');
  }
  const pair = dir + '/' + session + '.pair.json';
  const report = dir + '/' + session + '.host.json';
  const expires_at = Date.now() + Number(values.ttl) * 1000;
  const end = Promise.withResolvers<End>();
  const trial = new Acceptance(session, expires_at, end.resolve);
  const host = await serve({ port: Number(values.port), token }, trial);
  const cancel = () => end.resolve('cancelled');
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const timer = setTimeout(() => end.resolve('expired'), expires_at - Date.now());
  let status: End = 'failed';
  let created = false;
  try {
    const port = Number(new URL(host.url).port);
    await writeFile(
      pair,
      JSON.stringify({ format: 'rcu-pair-v1', session, token, port, expires_at }) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    created = true;
    console.log(JSON.stringify({ status: 'ready', port, pair, expires_at }));
    status = await end.promise;
  } finally {
    clearTimeout(timer);
    await host.close(status === 'passed' || status === 'cancelled');
    if (created)
      await unlink(pair).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      });
  }
  const summary = {
    format: 'rcu-acceptance-v1',
    session,
    role: 'host',
    status,
    rounds: trial.rounds,
  };
  await writeFile(report, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const verify =
    status === 'passed'
      ? 'npm run accept:verify -- ' + session + ' ./received.caller.json'
      : undefined;
  console.log(JSON.stringify({ status, passed: trial.rounds.length, report, verify }));
  if (status !== 'passed') process.exitCode = 1;
}
main().catch((e: unknown) => {
  const reason =
    (e as NodeJS.ErrnoException)?.code === 'EADDRINUSE'
      ? 'port_in_use'
      : e instanceof Error && ['configuration', 'private_directory'].includes(e.message)
        ? e.message
        : 'acceptance_host_failed';
  console.error(reason);
  process.exitCode = 1;
});
