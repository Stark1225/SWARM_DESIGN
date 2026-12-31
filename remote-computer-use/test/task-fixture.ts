import type { TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DocumentTask, type TaskOptions } from '../src/task.ts';
import type { Desktop, Action } from '../src/native.ts';

const target = {
  bundleId: 'com.apple.TextEdit',
  pid: 720,
  windowId: 820,
  document: 'SWARM-' + 'F'.repeat(12) + '.txt',
};
export const binding = {
  task_id: 'doc-1',
  thread_id: 'dialogue-1',
  target: 'com.apple.TextEdit:720:820',
  env_id: 'task-' + randomUUID(),
};
export const submit = { ...binding, kind: 'textedit_sample' as const };

// Substitute only the OS. The task, lease, approval and receipt logic are real.
export function fixture(t: TestContext, overrides: Partial<TaskOptions> = {}) {
  const screen = { body: '', closed: false, proposals: [] as Action[], inputs: [] as Action[] };
  const desktop: Desktop = {
    async observe() {
      return {
        target: binding.target,
        frame_id: randomUUID(),
        width: 701,
        height: 441,
        png_base64: screen.body ? 'after' : 'empty',
      };
    },
    async preflight() {},
    async act(_id, action) {
      screen.inputs.push(action);
      if (action.type === 'set_text') screen.body = action.text;
      return {};
    },
    close() {
      screen.closed = true;
    },
  };
  const task = new DocumentTask(
    {
      envId: binding.env_id,
      target,
      approve: async (request) => {
        screen.proposals.push(request.action);
        return true;
      },
      inspect: () => (screen.body === '' ? 'empty' : 'matched'),
      saved: async () => (screen.closed ? 'saved' : 'pending'),
      ...overrides,
    },
    () => desktop,
  );
  t.after(() => task.revoke());
  return { task, screen, desktop };
}
