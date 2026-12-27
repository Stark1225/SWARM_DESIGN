import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const required = [
  'runtime/node.exe',
  'runtime/codex/bin/codex.exe',
  'runtime/codex/bin/codex-code-mode-host.exe',
  'runtime/codex/codex-path/rg.exe',
  'runtime/codex/codex-resources/codex-windows-sandbox-setup.exe',
  'runtime/codex/codex-resources/codex-command-runner.exe',
  'windows/start.mjs',
];

export async function verifyBundle(root) {
  try {
    const bundle = JSON.parse(await readFile(join(root, 'bundle.json'), 'utf8'));
    if (!required.every((file) => Object.hasOwn(bundle.files, file))) throw Error();
    for (const [name, digest] of Object.entries(bundle.files)) {
      if (
        !/^[a-zA-Z0-9_./-]+$/.test(name) ||
        name.split('/').some((x) => ['', '.', '..'].includes(x))
      )
        throw Error();
      const path = join(root, name);
      if (!(await lstat(path)).isFile()) throw Error();
      const hash = createHash('sha256');
      for await (const part of createReadStream(path)) hash.update(part);
      if (hash.digest('hex') !== digest) throw Error();
    }
    return bundle;
  } catch {
    throw Error('incomplete_bundle');
  }
}
