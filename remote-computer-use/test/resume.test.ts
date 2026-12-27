import assert from 'node:assert/strict';
import { test } from 'node:test';
import { binding, setup } from './support.ts';

const expected = { ...binding, target: 'demo-counter' };
const press = { type: 'click', x: 540, y: 150 };
const mac = { skip: process.platform !== 'darwin' };

test(
  'a two-turn lease holds input until an observed session resumes with the original binding',
  mac,
  async (t) => {
    const { request } = await setup(t);
    const start = await request('acquire', { ...expected, observe_first: true });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const { lease_id, expires_at } = start.body;
    const resume = { ...expected, lease_id };
    assert.equal((await request('resume', resume)).body.error, 'observation_required');
    const shot = (await request('observe', { lease_id })).body;
    assert.equal(shot.demo.count, 0);
    const pending = { lease_id, frame_id: shot.frame_id, action_id: 'first', action: press };
    assert.equal((await request('act', pending)).body.error, 'resume_required');
    for (const [field, other] of Object.entries({
      thread_id: 'new-thread',
      run_id: 'other-run',
      target: 'other-target',
      env_id: 'another-mac',
    })) {
      const mismatch = await request('resume', { ...resume, [field]: other });
      assert.equal(mismatch.status, 409);
      assert.deepEqual(mismatch.body, { error: 'binding_mismatch' });
    }
    assert.equal((await request('act', pending)).body.error, 'resume_required');
    const accepted = await request('resume', resume);
    assert.deepEqual(accepted.body, { ...resume, expires_at, remaining_actions: 1 });
    assert.equal((await request('act', pending)).body.error, 'stale_frame');
    const next = (await request('observe', { lease_id })).body;
    assert.equal(next.demo.count, 0);
    assert.equal(next.demo.challenge, shot.demo.challenge);
    assert.notEqual(next.frame_id, shot.frame_id);
    const result = await request('act', {
      ...pending,
      frame_id: next.frame_id,
      action_id: 'turn-2',
    });
    assert.equal(result.body.status, 'applied');
    const again = await request('resume', resume);
    assert.equal(again.body.expires_at, expires_at);
    assert.equal(again.body.remaining_actions, 0);
    const after = (await request('observe', { lease_id })).body;
    assert.equal(after.demo.receipt, result.body.application_receipt);
    assert.equal(after.demo.count, 1);
    assert.equal(
      (await request('act', { ...pending, frame_id: after.frame_id, action_id: 'again' })).body
        .error,
      'action_limit',
    );
    await request('release', { lease_id });
    assert.equal((await request('resume', resume)).body.error, 'lease_gone');
  },
);

test(
  'resuming cannot elevate a read-only host, bypass an in-flight approval or resuscitate a lease',
  mac,
  async (t) => {
    const readOnly = await setup(t, { maxActions: 0 });
    const grant = (await readOnly.request('acquire', { ...expected, observe_first: true })).body;
    const key = { lease_id: grant.lease_id };
    await readOnly.request('observe', key);
    const info = await readOnly.request('resume', { ...expected, ...key });
    assert.equal(info.body.remaining_actions, 0);
    const shot = (await readOnly.request('observe', key)).body;
    assert.equal(
      (
        await readOnly.request('act', {
          ...key,
          frame_id: shot.frame_id,
          action_id: 'closed',
          action: press,
        })
      ).body.error,
      'read_only',
    );
    const shown = Promise.withResolvers<void>();
    const hold = Promise.withResolvers<boolean>();
    const { request } = await setup(t, {
      approve: async () => {
        shown.resolve();
        return hold.promise;
      },
    });
    const { lease_id } = (await request('acquire', expected)).body;
    const view = (await request('observe', { lease_id })).body;
    const waiting = request('act', {
      lease_id,
      frame_id: view.frame_id,
      action_id: 'pending',
      action: press,
    });
    await shown.promise;
    assert.equal((await request('resume', { ...expected, lease_id })).body.error, 'busy');
    assert.equal((await request('release', { lease_id })).body.status, 'released');
    hold.resolve(true);
    assert.equal((await waiting).body.error, 'lease_gone');
    assert.equal((await request('resume', { ...expected, lease_id })).body.error, 'lease_gone');
  },
);
