import { isDeepStrictEqual } from 'node:util';
import { lstat, readFile } from 'node:fs/promises';
import { z } from 'zod';

const code = z.string().regex(/^[0-9A-F]{8}$/);
const round = z.strictObject({
  challenge: code,
  initial: z.literal(0),
  final: z.literal(1),
  receipt: code,
});
const common = {
  format: z.literal('rcu-acceptance-v1'),
  status: z.literal('passed'),
  session: z.uuidv4(),
  rounds: z.array(round).length(3),
};
const callerSchema = z
  .strictObject({
    ...common,
    role: z.literal('caller'),
    reconnects: z.int(),
    recoveries: z.int().min(0).max(3),
  })
  .refine((c) => c.reconnects === 3 + c.recoveries);
const hostSchema = z.strictObject({ ...common, role: z.literal('host') });

async function load(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 4096) throw Error();
  return JSON.parse(await readFile(path, 'utf8'));
}

let failure = 'expected_session_required';
try {
  if (process.argv.length !== 4) throw Error();
  // Choose the run independently of the submitted report, even if older reports still exist.
  const expected = common.session.parse(process.argv[2]);
  failure = 'invalid_caller_report';
  const caller = callerSchema.parse(await load(process.argv[3]!));
  failure = 'missing_or_invalid_host_report';
  const host = hostSchema.parse(await load('.local/acceptance/' + expected + '.host.json'));
  failure = 'evidence_mismatch';
  if (
    host.session !== expected ||
    caller.session !== expected ||
    !isDeepStrictEqual(caller.rounds, host.rounds) ||
    new Set(host.rounds.map((r) => r.challenge)).size !== 3 ||
    new Set(host.rounds.map((r) => r.receipt)).size !== 3
  )
    throw Error();
  console.log(JSON.stringify({ status: 'matched', rounds: 3, reconnects: caller.reconnects }));
} catch {
  // Keep untrusted report data, file paths and validation details out of logs.
  console.error(failure);
  process.exitCode = 1;
}
