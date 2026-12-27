import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choosePairing } from '../scripts/windows-host.mjs';

async function select(replies, addresses = ['192.168.1.28'], mode) {
  const prompts = [];
  const answer = async (text) => {
    prompts.push(text);
    assert(replies.length > 0, 'unexpected prompt');
    return replies.shift();
  };
  const selected = await choosePairing({ answer, addresses, user: 'operator', mode });
  return { selected, prompts };
}

test('on a one-address Mac the very first 2 selects Codex chat, then Enter uses the current user', async () => {
  const { selected, prompts } = await select(['2', '']);
  assert.match(prompts[0], /1.*自动验收/);
  assert.match(prompts[0], /2.*Codex 中文对话/);
  assert(!prompts[0].includes('192.168.'));
  assert.match(prompts[1], /Codex 中文对话/);
  assert.match(prompts[1], /短用户名/);
  assert.equal(prompts.length, 2);
  assert.deepEqual(selected, { mode: 'chat', host: '192.168.1.28', user: 'operator' });
});

test('the direct chat shortcut cannot fall back to automatic acceptance', async () => {
  const { selected, prompts } = await select([''], undefined, 'chat');
  assert.equal(selected.mode, 'chat');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Codex 中文对话/);
  assert.doesNotMatch(prompts[0], /自动验收/);
  await assert.rejects(select([], undefined, 'other'), /configuration/);
});

test('mode and network choice are independent and invalid choices are retried', async () => {
  const { selected, prompts } = await select(
    ['', '9', '1', 'bad', '2', 'mac-test'],
    ['10.0.0.8', '192.168.0.8'],
  );
  assert.deepEqual(selected, { mode: 'accept', host: '192.168.0.8', user: 'mac-test' });
  assert.match(prompts[3], /内网地址/);
  assert.match(prompts[5], /自动验收/);
  assert.equal((await select(['0'])).selected, undefined);
  assert.equal((await select(['２', ''])).selected.mode, 'chat');
});
