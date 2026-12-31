import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, binding, submit } from './task-fixture.ts';

test('submitting one document task checks the pinned blank document without requesting input or returning an image', async (t) => {
  const { task, screen } = fixture(t);
  const state = await task.call('submit', submit);
  assert.equal(state.status, 'awaiting_confirmation');
  assert.equal(state.task_id, binding.task_id);
  assert.equal(state.initial, 'empty');
  assert(Number(state.expires_at) > Date.now());
  assert.equal(screen.proposals.length, 0);
  assert.equal(screen.body, '');
  assert.doesNotMatch(JSON.stringify(state), /png|\.txt|lease_id|frame_id|text\x22:/);
});

test('resuming returns verified delivery only after approval, a matching receipt, fresh body, release and exact autosave', async (t) => {
  const { task, screen } = fixture(t);
  await task.call('submit', submit);
  const result = await task.call('resume', binding);
  assert.equal(result.status, 'passed');
  assert.deepEqual(screen.inputs, [{ type: 'set_text', x: 350, y: 220, text: 'SWARM 文档测试' }]);
  assert.deepEqual(screen.proposals, screen.inputs);
  assert.equal(result.receipt, 'applied');
  assert.equal(result.body, 'matched');
  assert.equal(result.release, 'released');
  assert.equal(result.save, 'saved');
  assert.doesNotMatch(JSON.stringify(result), /\.txt|png|lease_id|frame_id|文档测试/);
});

test('unrelated sessions and custom actions cannot redirect a task, and edited documents fail closed before approval', async (t) => {
  const { task, screen } = fixture(t);
  for (const forbidden of [
    { path: 'personal.txt' },
    { text: 'other' },
    { action: { type: 'click' } },
    { kind: 'shell' },
  ])
    await assert.rejects(task.call('submit', { ...submit, ...forbidden }), /invalid_input/);
  await task.call('submit', submit);
  for (const [key, other] of Object.entries({
    ...binding,
    thread_id: 'another',
    task_id: 'second',
    target: 'com.apple.TextEdit:720:821',
    env_id: 'elsewhere',
  })) {
    await assert.rejects(
      task.call('resume', { ...binding, [key]: other }),
      /binding_mismatch|wrong_target|wrong_environment/,
    );
  }
  screen.body = 'changed by operator';
  const result = await task.call('resume', binding);
  assert.equal(result.status, 'failed');
  assert.equal(result.error, 'document_changed');
  assert.equal(result.release, 'released');
  assert.equal(screen.closed, true);
  assert.equal(screen.proposals.length, 0);
  assert.equal(screen.body, 'changed by operator');
});

test('a Mac refusal returns the original rejected receipt and closes the window lease without attempting autosave', async (t) => {
  const { task, screen } = fixture(t, { approve: async () => false });
  await task.call('submit', submit);
  const result = await task.call('resume', binding);
  assert.equal(result.status, 'rejected');
  assert.equal(result.receipt, 'rejected');
  assert.equal(result.error, 'approval_denied');
  assert.equal(result.save, 'unchecked');
  assert.equal(result.release, 'released');
  assert.equal(screen.body, '');
});

test('duplicate submissions, simultaneous resumes and lost responses never cause a second approval or edit', async (t) => {
  const decision = Promise.withResolvers<boolean>();
  const prompted = Promise.withResolvers<void>();
  let shown = 0;
  const { task, screen } = fixture(t, {
    approve: async () => {
      shown++;
      prompted.resolve();
      return decision.promise;
    },
  });
  const initial = await task.call('submit', submit);
  assert.deepEqual(await task.call('submit', submit), initial);
  const pending = task.call('resume', binding);
  await prompted.promise;
  try {
    const progress = await task.call('status', binding);
    assert.equal(progress.status, 'running');
    assert.deepEqual(await task.call('resume', binding), progress);
    await assert.rejects(
      task.call('submit', { ...submit, task_id: 'different' }),
      /binding_mismatch/,
    );
  } finally {
    decision.resolve(true);
  }
  const done = await pending;
  assert.equal(done.status, 'passed');
  assert.deepEqual(await task.call('resume', binding), done);
  assert.deepEqual(await task.call('status', binding), done);
  assert.equal(shown, 1);
  assert.equal(screen.inputs.length, 1);
});

test('cancellation interrupts a pending Mac approval and remains terminal through retries', async (t) => {
  const prompted = Promise.withResolvers<void>();
  const { task, screen } = fixture(t, {
    approve: async () => {
      prompted.resolve();
      return new Promise<boolean>(() => {});
    },
  });
  await task.call('submit', submit);
  const pending = task.call('resume', binding);
  await prompted.promise;
  const stopped = await task.call('cancel', binding);
  assert.equal(stopped.status, 'cancelled');
  assert.equal(stopped.release, 'released');
  assert.deepEqual(await pending, stopped);
  assert.deepEqual(await task.call('resume', binding), stopped);
  assert.equal(screen.body, '');
});

test('an ambiguous OS outcome is never replayed, even after reconnecting to request the original result', async (t) => {
  const { task, screen, desktop } = fixture(t);
  desktop.act = async (_id, action) => {
    screen.inputs.push(action);
    throw Error('private OS detail');
  };
  await task.call('submit', submit);
  const result = await task.call('resume', binding);
  assert.equal(result.status, 'unknown');
  assert.equal(result.receipt, 'unknown');
  assert.equal(result.error, 'outcome_unknown');
  assert.equal(result.release, 'revoked');
  assert.deepEqual(await task.call('resume', binding), result);
  assert.equal(screen.inputs.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /private OS detail/);
});

test('a missing autosave never becomes a pass, including while a result is being polled', async (t) => {
  const started = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<'pending'>();
  const { task, screen } = fixture(t, {
    saved: async () => {
      started.resolve();
      return complete.promise;
    },
  });
  await task.call('submit', submit);
  const run = task.call('resume', binding);
  await started.promise;
  assert(screen.closed);
  assert.equal((await task.call('status', binding)).status, 'saving');
  complete.resolve('pending');
  const result = await run;
  assert.equal(result.status, 'unverified');
  assert.equal(result.error, 'save_pending');
  assert.equal(result.receipt, 'applied');
  assert.equal(result.body, 'matched');
  assert.equal(result.save, 'pending');
  assert.deepEqual(await task.call('resume', binding), result);
  assert.equal(screen.inputs.length, 1);
});

test('an expired confirmation never opens another lease and its terminal result can be acknowledged once', async (t) => {
  const closed = Promise.withResolvers<string>();
  const { task, screen } = fixture(t, { ttlMs: 45, onFinish: () => closed.resolve('closed') });
  await task.call('submit', submit);
  await assert.rejects(task.call('finish', binding), /task_pending/);
  await new Promise((r) => setTimeout(r, 85));
  const expired = await task.call('status', binding);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.release, 'revoked');
  assert.deepEqual(await task.call('resume', binding), expired);
  assert.equal(screen.inputs.length, 0);
  assert.deepEqual(await task.call('finish', binding), { status: 'closed' });
  assert.equal(await closed.promise, 'closed');
});

test('the task endpoint shares one binding across HTTP and MCP and never publishes raw desktop tools', async (t) => {
  const { serve } = await import('../src/http.ts');
  const { httpClient } = await import('./support.ts');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import(
    '@modelcontextprotocol/sdk/client/streamableHttp.js'
  );
  const { task, screen } = fixture(t);
  const token = 't'.repeat(43);
  const host = await serve({ port: 0, token }, task);
  t.after(() => host.close());
  const { request } = httpClient(host.url, token);
  assert.equal((await request('act')).status, 404);
  assert.equal((await request('identify')).status, 404);
  const id = (await request('tasks/identify')).body;
  assert.equal(id.env_id, binding.env_id);
  assert.equal(id.kind, submit.kind);
  assert.equal(id.max_actions, 1);
  assert.deepEqual(id.actions, ['set_text']);
  assert.equal((await request('tasks/submit', { ...submit, path: 'redirect' })).status, 400);
  assert.equal((await request('tasks/submit', submit)).body.status, 'awaiting_confirmation');
  const client = new Client({ name: 'test-scheduler', version: '1' });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(host.url + '/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  );
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    'swarm_cancel',
    'swarm_finish',
    'swarm_identify',
    'swarm_resume',
    'swarm_status',
    'swarm_submit',
  ]);
  const { CallToolResultSchema } = await import('@modelcontextprotocol/sdk/types.js');
  const finished = CallToolResultSchema.parse(
    await client.callTool({ name: 'swarm_resume', arguments: binding }),
  );
  assert.equal(finished.structuredContent?.status, 'passed');
  assert.deepEqual((await request('tasks/status', binding)).body, finished.structuredContent);
  assert.equal(screen.inputs.length, 1);
  assert.deepEqual((await request('tasks/finish', binding)).body, { status: 'closed' });
});

test('the host receives only lifecycle states and an allowlisted result, with the original pairing deadline', async (t) => {
  const stages: string[] = [];
  const deadline = Date.now() + 60000;
  const { task } = fixture(t, { deadline, onUpdate: (stage) => stages.push(stage) });
  const first = await task.call('submit', submit);
  assert.equal(first.expires_at, deadline);
  await task.call('resume', binding);
  assert.deepEqual(stages, ['preparing', 'awaiting_confirmation', 'running', 'saving', 'passed']);
  assert.deepEqual(task.summary(), {
    status: 'passed',
    initial: 'empty',
    receipt: 'applied',
    body: 'matched',
    release: 'released',
    save: 'saved',
  });
});

test('ending a task during autosave cannot promote a stopped host to a successful result', async (t) => {
  const saving = Promise.withResolvers<void>();
  const result = Promise.withResolvers<'saved'>();
  const { task } = fixture(t, {
    saved: async () => {
      saving.resolve();
      return result.promise;
    },
  });
  await task.call('submit', submit);
  const pending = task.call('resume', binding);
  await saving.promise;
  task.revoke();
  result.resolve('saved');
  assert.equal((await pending).status, 'unverified');
  await assert.rejects(task.call('status', binding), /task_closed/);
});

test('the separate task contract validates the complete lifecycle and excludes desktop controls and private report fields', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { Ajv2020 } = await import('ajv/dist/2020.js');
  const spec = JSON.parse(await readFile(new URL('../task-openapi.json', import.meta.url), 'utf8'));
  assert.deepEqual(spec.security, [{ bearer: [] }]);
  assert.equal(spec.components.securitySchemes.bearer.scheme, 'bearer');
  const validator = new Ajv2020({ validateFormats: false });
  const prefix = '/v1/tasks/';
  assert.deepEqual(
    Object.keys(spec.paths).sort(),
    ['cancel', 'finish', 'identify', 'resume', 'status', 'submit'].map((x) => prefix + x),
  );
  const { task } = fixture(t);
  const resolve = (schema: any) =>
    schema.$ref ? spec.components.schemas[schema.$ref.split('/').pop()] : schema;
  for (const op of ['identify', 'submit', 'status', 'resume', 'cancel', 'finish'] as const) {
    const operation = spec.paths[prefix + op].post;
    assert.equal(operation['x-mcp-tool'], 'swarm_' + op);
    const input = op === 'identify' ? {} : op === 'submit' ? submit : binding;
    const request = validator.compile(
      resolve(operation.requestBody.content['application/json'].schema),
    );
    assert(request(input));
    assert(!request({ ...input, text: 'other' }));
    const result = await task.call(op, input);
    const validate = validator.compile(
      resolve(operation.responses['200'].content['application/json'].schema),
    );
    assert(validate(result), validator.errorsText(validate.errors));
    assert(!validate({ ...result, png_base64: 'raw' }));
    if (op === 'resume') assert(!validate({ ...result, save: 'pending' }));
  }
});

test('the standalone scheduler client runs separate turns and validates the final evidence without printing credentials or paths', async (t) => {
  const { serve } = await import('../src/http.ts');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { task, screen } = fixture(t);
  const token = 'r'.repeat(43);
  const host = await serve({ port: 0, token }, task);
  t.after(() => host.close());
  const run = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['examples/swarm-task.mjs', ...args],
      {
        env: {
          RCU_TOKEN: token,
          RCU_PORT: new URL(host.url).port,
          RCU_ENV_ID: binding.env_id,
          RCU_TARGET: binding.target,
          RCU_TASK_ID: binding.task_id,
          RCU_THREAD_ID: binding.thread_id,
        },
        timeout: 6000,
      },
    );
    assert(!stdout.includes(token));
    assert.doesNotMatch(stdout, /\.txt|png|lease_id|frame_id/);
    return JSON.parse(stdout);
  };
  assert.equal((await run('submit')).status, 'awaiting_confirmation');
  await assert.rejects(run('resume'), /confirmation_required/);
  assert.equal((await run('status')).initial, 'empty');
  assert.equal(screen.proposals.length, 0);
  const delivered = await run('resume', '--confirmed');
  assert.equal(delivered.status, 'passed');
  assert.equal(delivered.save, 'saved');
  assert.deepEqual(await run('status'), delivered);
  assert.equal(screen.inputs.length, 1);
  assert.deepEqual(await run('finish'), { status: 'closed' });
});

test('losing a caller during local approval stops action and releases the lease', async (t) => {
  const asking = Promise.withResolvers<void>();
  const { task, screen } = fixture(t, {
    approve: async () => {
      asking.resolve();
      return new Promise<boolean>(() => {});
    },
  });
  await task.call('submit', submit);
  const caller = new AbortController();
  const response = task.call('resume', binding, caller.signal);
  await asking.promise;
  caller.abort();
  const result = await response;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.receipt, 'rejected');
  assert.equal(result.release, 'released');
  assert.deepEqual(await task.call('status', binding), result);
  assert.equal(screen.inputs.length, 0);
});

test('a disconnect after OS dispatch cannot discard the receipt or send another input', async (t) => {
  const started = Promise.withResolvers<void>(),
    complete = Promise.withResolvers<void>();
  const { task, screen, desktop } = fixture(t);
  const act = desktop.act;
  desktop.act = async (...args) => {
    started.resolve();
    await complete.promise;
    return act(...args);
  };
  await task.call('submit', submit);
  const caller = new AbortController();
  const response = task.call('resume', binding, caller.signal);
  await started.promise;
  caller.abort();
  assert.equal((await task.call('resume', binding)).status, 'running');
  complete.resolve();
  const delivered = await response;
  assert.equal(delivered.status, 'passed');
  assert.deepEqual(await task.call('status', binding), delivered);
  assert.equal(screen.inputs.length, 1);
});

test('a failed body readback after applied releases immediately and cannot pass on disk alone', async (t) => {
  let observations = 0;
  const { task, screen } = fixture(t, {
    inspect: () => {
      if (++observations > 2) throw Error('document_changed');
      return 'empty';
    },
    saved: async () => assert.fail('cannot verify a document after the wrong readback'),
  });
  await task.call('submit', submit);
  const output = await task.call('resume', binding);
  assert.equal(output.status, 'unverified');
  assert.equal(output.error, 'document_changed');
  assert.equal(output.receipt, 'applied');
  assert.equal(output.release, 'released');
  assert.equal(output.save, 'unchecked');
  assert.deepEqual(await task.call('resume', binding), output);
  assert.equal(screen.inputs.length, 1);
});

test('a waiting task can be cancelled with no approval or input ever requested', async (t) => {
  const { task, screen } = fixture(t);
  await assert.rejects(task.call('status', binding), /task_missing/);
  await task.call('submit', submit);
  const cancelled = await task.call('cancel', binding);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.release, 'released');
  assert.equal(cancelled.receipt, 'none');
  assert.deepEqual(await task.call('resume', binding), cancelled);
  assert.deepEqual(await task.call('finish', binding), { status: 'closed' });
  assert(screen.closed);
  assert.equal(screen.proposals.length, 0);
});
