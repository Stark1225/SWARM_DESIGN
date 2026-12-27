import { join } from 'node:path';
import { userInfo } from 'node:os';
import { readFile } from 'node:fs/promises';
import { sshFixture } from './ssh.ts';

// Same transport as the portable client, pointed at our private loopback sshd.
export async function windowsSSH(t, host) {
  const caller = await sshFixture(t, host);
  const pub = async (name) =>
    (await readFile(join(caller.dir, name + '.pub'), 'utf8')).trim().split(' ')[1];
  const port = Number(
    (await readFile(join(caller.dir, 'sshd_config'), 'utf8')).match(/^Port (\d+)/m)[1],
  );
  const ssh = { host: '127.0.0.1', user: userInfo().username, port, key: await pub('host') };
  const options = {
    file: '/usr/bin/ssh',
    env: { PATH: '/usr/bin:/bin', HOME: caller.dir, LC_ALL: 'C' },
    data: caller.dir,
    identity: join(caller.dir, 'caller'),
  };
  return { caller, ssh, options, pub };
}
