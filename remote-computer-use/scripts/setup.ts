import { mkdir, open, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const folder = new URL('../.local/', import.meta.url);
const path = new URL('host.env', folder);
await mkdir(folder, { recursive: true, mode: 0o700 });
try {
  const file = await open(path, 'wx', 0o600);
  try {
    const id = 'mac-' + randomBytes(6).toString('hex');
    const token = randomBytes(32).toString('base64url');
    await file.writeFile('RCU_ENV_ID=' + id + '\nRCU_TOKEN=' + token + '\n');
    console.log('已创建 .local/host.env。环境别名 ' + id + '。请保密保存访问凭据。');
  } finally {
    await file.close();
  }
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  const current = await stat(path);
  if (!current.isFile() || (current.mode & 0o077) !== 0)
    throw Error('请检查 .local/host.env 的文件类型和权限。');
  console.log('沿用现有 .local/host.env，未修改凭据。');
}
