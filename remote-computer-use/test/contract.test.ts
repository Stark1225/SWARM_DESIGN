import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { setup, binding } from './support.ts';

test(
  'the published OpenAPI contract accepts a complete HTTP run and rejects an unlisted action',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const spec = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'));
    assert.equal(spec.openapi, '3.1.0');
    assert.equal(spec.components.securitySchemes.bearer.scheme, 'bearer');
    assert.deepEqual(spec.security, [{ bearer: [] }]);
    const validator = new Ajv2020({ validateFormats: false });
    const { request } = await setup(t);
    const json = 'application/json';
    async function valid(op: string, params: object) {
      const operation = spec.paths['/v1/' + op].post;
      assert.equal(operation['x-mcp-tool'], 'rcu_' + op);
      const inputs = validator.compile(operation.requestBody.content[json].schema);
      assert(inputs(params), op + ' request ' + validator.errorsText(inputs.errors));
      const { status, body } = await request(op, params);
      const check = validator.compile<Record<string, unknown>>(
        (operation.responses[status] ?? operation.responses.default).content[json].schema,
      );
      assert(check(body), op + ' response ' + validator.errorsText(check.errors));
      return body;
    }
    const info = await valid('identify', {});
    const identity = { ...binding, target: info.target };
    const { lease_id } = await valid('acquire', { ...identity, observe_first: true });
    await valid('observe', { lease_id });
    assert.equal((await valid('resume', { ...identity, lease_id })).remaining_actions, 1);
    const { frame_id } = await valid('observe', { lease_id });
    const key = { lease_id, action_id: 'contract' };
    const rejected = await valid('receipt', key);
    assert.equal(rejected.error, 'receipt_missing');
    const input = { ...key, frame_id, action: { type: 'click', x: 540, y: 152 } };
    const validateAction = validator.compile(
      spec.paths['/v1/act'].post.requestBody.content[json].schema,
    );
    assert(!validateAction({ ...input, action: { type: 'keypress', key: 'a' } }));
    assert(!validateAction({ ...input, action: { ...input.action, window_id: 7000 } }));
    assert.equal((await valid('act', input)).status, 'applied');
    assert.equal((await valid('receipt', key)).status, 'applied');
    assert.equal((await valid('release', { lease_id })).status, 'released');
  },
);
