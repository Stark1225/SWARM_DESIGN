"""Build the Windows ZIP without installing or executing any downloaded packages."""
import argparse
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import re
import struct
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.local' / 'windows-cache'
CODEX = '0.180.0'
NODE = '24.24.0'
TARGET = 'x86_64-pc-windows-msvc'
CODEX_ARCHIVE = f'codex-{CODEX}-win32-x64.tgz'
NODE_ARCHIVE = f'node-v{NODE}-win-x64.zip'
RAW = 'https://raw.githubusercontent.com'
# SHA-256 pins. The platform tarball was also checked against npm's SHA-512 integrity.
SOURCES = {
    CODEX_ARCHIVE: (
        f'https://registry.npmjs.org/@openai/codex/-/{CODEX_ARCHIVE}',
        'a268036769577a16341c3adfa83671ad659d18e955f8293ef803ef8ada7774ed'),
    NODE_ARCHIVE: (
        f'https://nodejs.org/dist/v{NODE}/{NODE_ARCHIVE}',
        '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'),
    'codex-LICENSE': (
        f'{RAW}/openai/codex/rust-v{CODEX}/LICENSE',
        'd17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc'),
    'codex-NOTICE': (
        f'{RAW}/openai/codex/rust-v{CODEX}/NOTICE',
        '9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915'),
    'LICENSE-ripgrep': (
        f'{RAW}/BurntSushi/ripgrep/16.0.0/LICENSE-MIT',
        '0f96a83840e146e43c0ec96a22ec1f392e0680e6c1226e6f3ba87e0740af850f'),
    'LICENSE-ratatui': (
        f'{RAW}/ratatui/ratatui/ratatui-v0.30.2/LICENSE',
        '50eb43e8d742c9c61a9391e42b2184fce54dbd1893a1bb1c85b8c9ee217ab1f5'),
}
SCRIPTS = [
    'windows/start.mjs', 'windows/connection.mjs', 'windows/portable.mjs',
    'windows/verify.mjs', 'examples/accept.mjs', 'examples/accept-link.mjs',
]
LAUNCHERS = ['1-Codex.cmd', '2-Mac.cmd', '3-Check.cmd', '4-Terminal.cmd', 'codex.cmd']


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(data)
    return h.hexdigest()


def fetch(name, offline):
    url, expected = SOURCES[name]
    path = CACHE / name
    if not path.exists():
        if offline:
            raise SystemExit('Missing offline input: ' + name)
        with tempfile.TemporaryDirectory(dir=CACHE) as temp:
            new = Path(temp) / name
            subprocess.run(['curl', '--disable', '--fail', '--location', '--proto', '=https',
                            '--proto-redir', '=https', '--max-time', '600', '--retry', '2',
                            '--silent', '--show-error', '--output', str(new), url], check=True)
            if digest(new) != expected:
                raise SystemExit('Download checksum mismatch: ' + name)
            new.replace(path)
    if path.is_symlink() or digest(path) != expected:
        raise SystemExit('Cache checksum mismatch: ' + name)
    return path


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def check_program(header, name):
    offset = int.from_bytes(header[60:64], 'little')
    if header[:2] != b'MZ' or header[offset:offset+6] != b'PE\0\0' + struct.pack('<H', 0x8664):
        raise SystemExit('Not a Windows x64 PE file: ' + name)


def build_patch(archive, files, out, version, mtime):
    # v0.5.0 through v0.7.1 share precisely this set of remaining files.
    # Never ship a delta that would silently keep different runtimes or code.
    changed = ['0-README.txt', 'bundle.json', 'windows/start.mjs',
               'windows/connection.mjs', 'windows/portable.mjs', 'examples/accept.mjs',
               'examples/accept-link.mjs']
    retained = {k: v for k, v in files.items() if k not in changed}
    digest_list = hashlib.sha256(json.dumps(retained, sort_keys=True).encode()).hexdigest()
    if digest_list != '79e19fe5951fadde56b275613f417d123bf0ba4067e3fd506679c1f21bf347a1':
        raise SystemExit('The patch would leave files inconsistent with v0.5.0 through v0.7.1')
    patch = archive.parent / f'SWARM_DESIGN-Windows-Update-v0.5-v0.7-to-{version}.zip'
    with zipfile.ZipFile(archive) as source, zipfile.ZipFile(patch, 'w') as delta:
        for name in changed:
            info = zipfile.ZipInfo(name, mtime)
            info.create_system = 0
            info.external_attr = 0x20
            info.compress_type = zipfile.ZIP_DEFLATED
            delta.writestr(info, source.read('SWARM-CLI/' + name))
    with zipfile.ZipFile(patch) as check:
        if check.testzip() or any(hashlib.sha256(check.read(k)).hexdigest() != files[k]
                                  for k in changed):
            raise SystemExit('Patch verification failed')
    line = digest(patch) + '  ' + patch.name + '\n'
    patch.replace(out / patch.name)
    (out / patch.with_suffix('.sha256').name).write_text(line, encoding='ascii')
    print(line, end='')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preview', action='store_true', help='test local files outside the release directory')
    parser.add_argument('--offline', action='store_true', help='only use previously verified downloads')
    args = parser.parse_args()
    commit = git('rev-parse', '--verify', 'HEAD').decode().strip()
    if not args.preview and git('status', '--porcelain', '--', '.'):
        raise SystemExit('Commit the release changes first or use --preview.')
    stamp = int(git('show', '-s', '--format=%ct', commit))
    mtime = datetime.fromtimestamp(stamp, timezone.utc).timetuple()[:6]

    def source(name):
        if args.preview:
            return (ROOT / name).read_bytes()
        return git('show', commit + ':remote-computer-use/' + name)

    version = 'v' + json.loads(source('package.json'))['version']
    out = ROOT / ('dist/.preview' if args.preview else 'dist')
    out.mkdir(exist_ok=True, parents=True)
    CACHE.mkdir(exist_ok=True, parents=True, mode=0o700)
    assets = {key: fetch(key, args.offline) for key in SOURCES}
    filename = f'SWARM_DESIGN-Codex-CLI-Windows-x64-{version}.zip'
    archive = out / filename
    files = {}
    with tempfile.TemporaryDirectory(dir=out) as temp:
        build = Path(temp) / filename
        with zipfile.ZipFile(build, 'w', compression=zipfile.ZIP_DEFLATED) as z:
            def add(name, stream):
                if (not re.fullmatch(r'[A-Za-z0-9._/-]+', name) or
                        any(p in ('', '.', '..') for p in name.split('/')) or
                        name.casefold() in (k.casefold() for k in files)):
                    raise SystemExit('Invalid or duplicate member: ' + name)
                info = zipfile.ZipInfo('SWARM-CLI/' + name, mtime)
                info.create_system = 0
                info.external_attr = 0x20
                info.compress_type = zipfile.ZIP_DEFLATED
                h = hashlib.sha256()
                with z.open(info, 'w') as sink:
                    first = stream.read(8192)
                    if name.lower().endswith(('.exe', '.dll')):
                        check_program(first, name)
                    sink.write(first)
                    h.update(first)
                    for block in iter(lambda: stream.read(1024 * 1024), b''):
                        sink.write(block)
                        h.update(block)
                files[name] = h.hexdigest()

            def put(name, data):
                add(name, io.BytesIO(data))

            for script in SCRIPTS:
                put(script, source(script))
            for launcher in LAUNCHERS:
                data = source('windows/' + launcher).replace(b'\r\n', b'\n')
                put(launcher, data.replace(b'\n', b'\r\n'))
            guide = source('windows/README.txt').decode('utf8').replace('\r\n', '\n')
            put('0-README.txt', guide.replace('\n', '\r\n').encode('utf-8-sig'))
            for name in SOURCES:
                if name not in (NODE_ARCHIVE, CODEX_ARCHIVE):
                    put('licenses/' + name + '.txt', assets[name].read_bytes())
            with zipfile.ZipFile(assets[NODE_ARCHIVE]) as node:
                prefix = f'node-v{NODE}-win-x64/'
                with node.open(prefix + 'node.exe') as exe:
                    add('runtime/node.exe', exe)
                put('licenses/Node-LICENSE.txt', node.read(prefix + 'LICENSE'))
            prefix = f'package/vendor/{TARGET}/'
            with tarfile.open(assets[CODEX_ARCHIVE], 'r|gz') as platform:
                for item in platform:
                    if not item.isfile():
                        raise SystemExit('Non-regular vendor file')
                    with platform.extractfile(item) as stream:
                        if item.name.startswith(prefix):
                            add('runtime/codex/' + item.name[len(prefix):], stream)
                        elif item.name in ('package/package.json', 'package/README.md'):
                            add('licenses/codex-' + item.name.split('/')[1], stream)
                        else:
                            raise SystemExit('Unexpected vendor layout')
            manifest = dict(version=version, commit='preview' if args.preview else commit,
                            codex=CODEX, node=NODE, target=TARGET, files=files,
                            sources={k: dict(url=url, sha256=sha) for k, (url, sha) in SOURCES.items()})
            put('bundle.json', (json.dumps(manifest, sort_keys=True, indent=2) + '\n').encode())
        with zipfile.ZipFile(build) as check:
            if check.testzip() is not None or len(check.namelist()) != len(files):
                raise SystemExit('ZIP verification failed')
            layout = json.loads(check.read('SWARM-CLI/runtime/codex/codex-package.json'))
            if layout['target'] != TARGET or layout['version'] != CODEX or layout['entrypoint'] != 'bin/codex.exe':
                raise SystemExit('Unexpected platform or version')
        if version == 'v0.8.0':
            build_patch(build, files, out, version, mtime)
        line = digest(build) + '  ' + filename + '\n'
        build.replace(archive)
        archive.with_suffix('.sha256').write_text(line, encoding='ascii')
        print(line, end='')


if __name__ == '__main__':
    main()
