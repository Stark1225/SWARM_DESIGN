import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { binding, setup } from './support.ts';

const native = { skip: process.platform !== 'darwin' };

test('the macOS demo returns only a private test surface in 1:1 PNG pixels', native, async (t) => {
  const { request } = await setup(t);
  const {
    body: { lease_id },
  } = await request('acquire', binding);
  const { status, body } = await request('observe', { lease_id });
  assert.equal(status, 200, JSON.stringify(body.error));
  assert.equal(body.target, 'demo-counter');
  assert.equal(body.demo.count, 0);
  assert.match(body.demo.challenge, /^[0-9A-F]{8}$/);
  assert.equal(body.demo.receipt, null);
  assert.ok(body.frame_id);
  const image = Buffer.from(body.png_base64, 'base64');
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(image.readUInt32BE(16), body.width);
  assert.equal(image.readUInt32BE(20), body.height);
  assert(image.length > 3000);
  const again = await request('observe', { lease_id });
  assert.notEqual(again.body.frame_id, body.frame_id);
  assert.equal(again.body.demo.challenge, body.demo.challenge);
});

test(
  'a coordinate click triggers the native button and returns its independently displayed receipt',
  native,
  async (t) => {
    const { request } = await setup(t);
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    const before = (await request('observe', { lease_id })).body;
    const action_id = 'counter-increment';
    const result = await request('act', {
      lease_id,
      frame_id: before.frame_id,
      action_id,
      action: { type: 'click', x: 550, y: 151 },
    });
    assert.equal(result.status, 200, JSON.stringify(result.body.error));
    assert.equal(result.body.status, 'applied');
    const after = (await request('observe', { lease_id })).body;
    assert.equal(after.demo.count, 1);
    assert.equal(after.demo.challenge, null);
    assert.match(after.demo.receipt, /^[A-F0-9]{8}$/);
    assert.equal(result.body.application_receipt, after.demo.receipt);
    assert.ok(after.png_base64 !== before.png_base64);
    const receipt = (await request('receipt', { lease_id, action_id })).body;
    assert.deepEqual(receipt, result.body);
  },
);

test(
  'two callers retrying the same click share an outcome without a second input',
  native,
  async (t) => {
    const { request } = await setup(t);
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    const frame_id = (await request('observe', { lease_id })).body.frame_id;
    const id = { lease_id, action_id: 'click-1' };
    const submit = { ...id, frame_id, action: { type: 'click', x: 500, y: 156 } };
    const outcomes = await Promise.all([request('act', submit), request('act', submit)]);
    assert(outcomes.every((r) => r.body.status === 'processing' || r.body.status === 'applied'));
    const replay = await request('act', submit);
    const after = (await request('observe', { lease_id })).body;
    assert.equal(after.demo.count, 1);
    assert.equal(replay.body.application_receipt, after.demo.receipt);
    const conflict = await request('act', { ...submit, action: { ...submit.action, x: 501 } });
    assert.equal(conflict.body.error, 'action_id_conflict');
    await request('release', { lease_id });
    assert.deepEqual((await request('receipt', id)).body, replay.body);
    assert.equal((await request('act', submit)).body.error, 'lease_gone');
  },
);

test(
  'set_text targets the hit-tested input only and does not echo the text in receipts',
  native,
  async (t) => {
    const { request } = await setup(t, { maxActions: 2 });
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    const first = (await request('observe', { lease_id })).body;
    const text = '测试 / Swift → SWARM';
    const id = { lease_id, action_id: 'fill-note' };
    const typed = await request('act', {
      ...id,
      frame_id: first.frame_id,
      action: { type: 'set_text', x: 200, y: 320, text },
    });
    assert.equal(typed.body.status, 'applied');
    assert(!JSON.stringify((await request('receipt', id)).body).includes(text));
    const frame = (await request('observe', { lease_id })).body;
    assert.equal(frame.demo.text, text);
    assert.equal(frame.demo.count, 0);
    assert.notEqual(frame.demo.challenge, null);
    assert.ok(first.png_base64 !== frame.png_base64);
    const wrong = await request('act', {
      lease_id,
      action_id: 'miss',
      frame_id: frame.frame_id,
      action: { type: 'set_text', x: 500, y: 150, text: 'another' },
    });
    assert.equal(wrong.body.error, 'unsupported_control');
    const observed = (await request('observe', { lease_id })).body;
    assert.equal(observed.demo.text, text);
    assert.equal(observed.demo.count, 0);
  },
);

test('read-only and click limits are host policy, not caller parameters', native, async (t) => {
  for (const maxActions of [0, 1]) {
    const { request } = await setup(t, { maxActions });
    const info = await request('identify');
    assert.equal(info.body.max_actions, maxActions);
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    for (let i = 0; i <= maxActions; i++) {
      const {
        body: { frame_id },
      } = await request('observe', { lease_id });
      const data = {
        lease_id,
        frame_id,
        action_id: 'test-' + i,
        action: { type: 'click', x: 560, y: 137 },
      };
      const injected = await request('act', { ...data, maxActions: 5 });
      assert.equal(injected.status, 400);
      const attempt = await request('act', data);
      if (i === maxActions)
        assert.equal(attempt.body.error, maxActions ? 'action_limit' : 'read_only');
      else assert.equal(attempt.body.status, 'applied');
    }
    assert.equal((await request('observe', { lease_id })).body.demo.count, maxActions);
  }
});

test(
  'host revocation during approval cannot be undone by a late affirmative answer',
  { ...native, timeout: 4000 },
  async (t) => {
    const shown = Promise.withResolvers<AbortSignal>();
    const consent = Promise.withResolvers<boolean>();
    const { request, revoke } = await setup(t, {
      approve: async (_intent, signal) => {
        shown.resolve(signal);
        return consent.promise;
      },
    });
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    const {
      body: { frame_id },
    } = await request('observe', { lease_id });
    const action_id = 'pending';
    const pending = request('act', {
      lease_id,
      frame_id,
      action_id,
      action: { type: 'click', x: 553, y: 150 },
    });
    const signal = await shown.promise;
    assert.equal((await request('receipt', { lease_id, action_id })).body.status, 'processing');
    revoke();
    assert(signal.aborted);
    consent.resolve(true);
    assert.equal((await pending).body.error, 'lease_gone');
    assert.equal((await request('receipt', { lease_id, action_id })).body.status, 'rejected');
    const next = (await request('acquire', binding)).body;
    assert.equal((await request('observe', { lease_id: next.lease_id })).body.demo.count, 0);
  },
);

test(
  'a missing pinned macOS window cannot fall back to the current desktop or demo',
  native,
  async (t) => {
    const { request } = await setup(t, {
      backend: 'macos',
      target: {
        bundleId: 'test.swarm.noapp',
        pid: 2147483647,
        windowId: 4294967295,
      },
    });
    const info = (await request('identify')).body;
    assert.equal(info.backend, 'macos');
    assert.equal(info.target, 'test.swarm.noapp:2147483647:4294967295');
    assert.equal(info.input_policy, 'read_only');
    assert.equal((await request('acquire', binding)).body.error, 'wrong_target');
    assert.equal(
      (await request('acquire', { ...binding, target: 'demo-counter' })).body.error,
      'wrong_target',
    );
    const {
      body: { lease_id },
    } = await request('acquire', { ...binding, target: info.target });
    const capture = await request('observe', { lease_id });
    assert.equal(capture.body.error, 'target_unavailable');
    assert.equal(capture.body.png_base64, undefined);
  },
);

test(
  'out-of-bounds, unknown actions and superseded frames cannot send input',
  native,
  async (t) => {
    const { request } = await setup(t);
    const {
      body: { lease_id },
    } = await request('acquire', binding);
    const old = (await request('observe', { lease_id })).body;
    const current = (await request('observe', { lease_id })).body;
    const input = { lease_id, action_id: 'blocked', frame_id: current.frame_id };
    const action = { type: 'click', x: 490, y: 140 };
    assert.equal(
      (await request('act', { ...input, action, frame_id: old.frame_id })).body.error,
      'stale_frame',
    );
    assert.equal(
      (await request('act', { ...input, action: { ...action, x: current.width } })).body.error,
      'out_of_bounds',
    );
    assert.equal(
      (await request('act', { ...input, action: { ...action, type: 'shell' } })).body.error,
      'invalid_input',
    );
    assert.equal(
      (await request('act', { ...input, action: { ...action, window: 'other' } })).body.error,
      'invalid_input',
    );
    assert.equal(
      (
        await request('act', {
          ...input,
          action: { ...action, type: 'set_text', text: 'line\nbreak' },
        })
      ).status,
      400,
    );
    assert.equal((await request('observe', { lease_id })).body.demo.count, 0);
  },
);

test('a host refusal is final for the action id, even on repeated requests', native, async (t) => {
  const { request } = await setup(t, { approve: async () => false });
  const {
    body: { lease_id },
  } = await request('acquire', binding);
  const shot = (await request('observe', { lease_id })).body;
  const id = { lease_id, action_id: 'refused' };
  const input = { ...id, frame_id: shot.frame_id, action: { type: 'click', x: 530, y: 150 } };
  for (let i = 0; i < 2; i++)
    assert.equal((await request('act', input)).body.error, 'approval_denied');
  const r = await request('receipt', id);
  assert.equal(r.body.status, 'rejected');
  assert.equal((await request('observe', { lease_id })).body.demo.count, 0);
});

for (const protocol of ['HTTP', 'MCP'])
  test(
    protocol +
      ' disconnect during local confirmation cancels input, even before the operator replies',
    { ...native, timeout: 5000 },
    async (t) => {
      const shown = Promise.withResolvers<AbortSignal>();
      const answer = Promise.withResolvers<boolean>();
      const { request, url, token } = await setup(t, {
        approve: async (_request, signal) => {
          shown.resolve(signal);
          return answer.promise;
        },
      });
      const {
        body: { lease_id },
      } = await request('acquire', binding);
      const {
        body: { frame_id },
      } = await request('observe', { lease_id });
      const id = { lease_id, action_id: 'unplugged' };
      const client = new AbortController();
      const args = { ...id, frame_id, action: { type: 'click', x: 561, y: 159 } };
      const waiting =
        protocol === 'HTTP'
          ? request('act', args, client.signal)
          : fetch(url + '/mcp', {
              method: 'POST',
              headers: {
                authorization: 'Bearer ' + token,
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'rcu_act', arguments: args },
              }),
              signal: client.signal,
            });
      const hostSignal = await shown.promise;
      client.abort();
      await assert.rejects(waiting, { name: 'AbortError' });
      for (let i = 0; i < 100 && !hostSignal.aborted; i++) await delay(10);
      assert(hostSignal.aborted);
      const receipt = (await request('receipt', id)).body;
      assert.equal(receipt.status, 'rejected');
      assert.equal(receipt.error, 'request_cancelled');
      answer.resolve(true);
      assert.equal((await request('observe', { lease_id })).body.demo.count, 0);
    },
  );

test(
  'local approval sees the exact observed PNG once, with no image in the operation receipt',
  native,
  async (t) => {
    const previews: unknown[] = [];
    const { request } = await setup(t, {
      approve: async (_request, _signal, image) => {
        previews.push(image);
        return false;
      },
    });
    const { lease_id } = (await request('acquire', binding)).body;
    const frame = (await request('observe', { lease_id })).body;
    const id = { lease_id, action_id: 'preview-denied' };
    const input = { ...id, frame_id: frame.frame_id, action: { type: 'click', x: 530, y: 150 } };
    for (let i = 0; i < 2; i++)
      assert.equal((await request('act', input)).body.error, 'approval_denied');
    assert.equal(previews.length, 1);
    assert.equal(typeof previews[0], 'string');
    assert(previews[0] === frame.png_base64);
    const receipt = (await request('receipt', id)).body;
    assert.equal(receipt.status, 'rejected');
    assert(!JSON.stringify(receipt).includes(frame.png_base64));
  },
);
