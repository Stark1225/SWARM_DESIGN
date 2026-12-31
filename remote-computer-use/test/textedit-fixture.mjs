import { spawnSync } from 'node:child_process';
import { startTextEdit } from '../scripts/textedit.mjs';

// Register this check last even on failure. A changed or unsaved document must
// never prevent disposal of our CLI processes, pairing file and SSH fixtures.
export function withNewTextEdit(run) {
  return async (t) => {
    const sample = await startTextEdit();
    let completed = false;
    try {
      await run(t, sample);
      completed = true;
    } finally {
      t.after(() => {
        const { target } = sample;
        const result = spawnSync(
          '/usr/bin/swift',
          [
            'test/fixture/CloseTextEdit.swift',
            String(target.pid),
            String(target.windowId),
            target.document,
          ],
          { timeout: 15000, stdio: 'ignore' },
        );
        if (result.status !== 0) {
          t.diagnostic(
            'The test window could not be safely closed. Check the original sample locally.',
          );
          if (completed) throw Error('sample_not_closed');
        }
      });
    }
  };
}
