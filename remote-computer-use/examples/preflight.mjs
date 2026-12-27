// Identity check only. No lease, capture or action. The caller supplies the expected values.
import { request } from 'node:http';
import { once } from 'node:events';

const { RCU_ENV_ID, RCU_TOKEN, RCU_PORT = '7821', RCU_TARGET = 'demo-counter' } = process.env;
const demo = RCU_TARGET === 'demo-counter';
const policy = process.env.RCU_INPUT_POLICY ?? (demo ? 'demo_auto' : 'read_only');

async function identify() {
  const req = request({
    hostname: '127.0.0.1',
    port: Number(RCU_PORT),
    path: '/v1/identify',
    method: 'POST',
    agent: false,
    signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + RCU_TOKEN, 'content-type': 'application/json' },
  });
  const response = once(req, 'response');
  req.end('{}');
  const [res] = await response;
  if (res.statusCode !== 200) {
    res.destroy();
    return { failure: res.statusCode === 401 ? 'unauthorized' : 'unexpected_response' };
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res) {
    bytes += chunk.length;
    if (bytes > 4096) return { failure: 'unexpected_response' };
    chunks.push(chunk);
  }
  try {
    return { info: JSON.parse(Buffer.concat(chunks).toString()) };
  } catch {
    return { failure: 'unexpected_response' };
  }
}

async function main() {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(RCU_ENV_ID ?? '') ||
    !/^[A-Za-z0-9_-]{32,128}$/.test(RCU_TOKEN ?? '') ||
    !/^[1-9][0-9]{0,4}$/.test(RCU_PORT) ||
    Number(RCU_PORT) > 65535 ||
    (!demo && !/^[A-Za-z0-9][A-Za-z0-9.-]{1,179}:[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(RCU_TARGET)) ||
    !['read_only', 'confirm_each', ...(demo ? ['demo_auto'] : [])].includes(policy)
  )
    return 'invalid_configuration';
  const { info, failure } = await identify();
  if (failure) return failure;
  if (info?.version !== '1') return 'unexpected_response';
  if (info.env_id !== RCU_ENV_ID) return 'wrong_environment';
  if (info.target !== RCU_TARGET || info.backend !== (demo ? 'demo' : 'macos'))
    return 'wrong_target';
  if (info.input_policy !== policy) return 'wrong_policy';
  const { backend, input_policy, max_actions, ttl_ms, actions } = info;
  if (
    !Number.isInteger(ttl_ms) ||
    ttl_ms < 1 ||
    ttl_ms > 600000 ||
    !Number.isInteger(max_actions) ||
    max_actions < 0 ||
    max_actions > 100 ||
    (policy === 'read_only') !== (max_actions === 0) ||
    !Array.isArray(actions) ||
    actions.some((action) => !['click', 'set_text'].includes(action)) ||
    (max_actions === 0 ? actions.length !== 0 : !actions.includes('click'))
  )
    return 'unexpected_response';
  console.log(JSON.stringify({ status: 'ready', backend, input_policy, max_actions, ttl_ms }));
}

function fail(reason) {
  console.error(reason);
  process.exitCode = 1;
}
main().then(
  (reason) => {
    if (reason) fail(reason);
  },
  () => fail('unreachable'),
);
