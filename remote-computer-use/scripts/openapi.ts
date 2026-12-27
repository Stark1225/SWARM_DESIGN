import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { inputs, type Operation } from '../src/computer.ts';
import { frame } from '../src/native.ts';
import { descriptions } from '../src/mcp.ts';

const receipt = z.strictObject({
  action_id: inputs.act.shape.action_id,
  frame_id: inputs.act.shape.frame_id,
  status: z.enum(['processing', 'applied', 'rejected', 'unknown']),
  application_receipt: z.string().max(64).optional(),
  error: z.string().optional(),
});
const outputs: Record<Operation, z.ZodType> = {
  identify: z.strictObject({
    version: z.literal('1'),
    env_id: inputs.acquire.shape.env_id,
    target: frame.shape.target,
    backend: z.enum(['demo', 'macos']),
    ttl_ms: z.int().positive(),
    input_policy: z.enum(['read_only', 'demo_auto', 'confirm_each']),
    max_actions: z.int().min(0).max(100),
    actions: z.array(z.enum(['click', 'set_text'])),
  }),
  acquire: inputs.acquire.extend({
    target: frame.shape.target,
    lease_id: z.uuid(),
    expires_at: z.int().positive(),
  }),
  resume: inputs.resume.extend({
    expires_at: z.int().positive(),
    remaining_actions: z.int().min(0).max(100),
  }),
  observe: frame,
  act: receipt,
  receipt,
  release: z.strictObject({ status: z.literal('released') }),
};
function content(definition: z.ZodType) {
  const { $schema, ...schema } = z.toJSONSchema(definition);
  return { 'application/json': { schema } };
}
const paths = Object.fromEntries(
  (Object.keys(inputs) as Operation[]).map((op) => [
    '/v1/' + op,
    {
      post: {
        operationId: op,
        'x-mcp-tool': 'rcu_' + op,
        description: descriptions[op],
        requestBody: { required: true, content: content(inputs[op]) },
        responses: {
          '200': {
            description: 'Success. For actions check status before sending any further input.',
            content: content(outputs[op]),
          },
          default: {
            description: 'Request failed. See CONTRACT.md for recovery rules.',
            content: content(z.strictObject({ error: z.string() })),
          },
        },
      },
    },
  ]),
);
const document = {
  openapi: '3.1.0',
  info: { title: 'SWARM_DESIGN Remote Computer Use', version: '1.1.0' },
  servers: [{ url: 'http://127.0.0.1:7821' }],
  security: [{ bearer: [] }],
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  paths,
};
const output = new URL('../openapi.json', import.meta.url);
const serialized = JSON.stringify(document, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if ((await readFile(output, 'utf8')) !== serialized)
    throw Error('openapi.json 已过期，请执行 npm run schema。');
} else await writeFile(output, serialized);
