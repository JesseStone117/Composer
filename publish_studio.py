"""Attach public production data to a previously published Composer recording."""
import argparse
import os
from pathlib import Path
import re
import shlex
import shutil
import tempfile
import subprocess

from library_ssh import check, inspect_studio, receive_studio, studio_hash, studio_parameters


def publish_remote(host, source, args):
    check(re.fullmatch('[a-zA-Z0-9_][a-zA-Z0-9_.@-]*', host), 'Invalid SSH host')
    studio_parameters(*args)
    piece_id, _, checksum, _ = args
    script = Path(__file__).with_name('library_ssh.py').read_bytes()

    def send(action, stream):
        # Keep the command line short. The remote side reads exactly the trusted
        # receiver code, followed by the (separately validated) ZIP if requested.
        bootstrap = f'import sys;exec(compile(sys.stdin.buffer.read({len(script)}),"library_ssh.py","exec"))'
        command = shlex.join(['python3', '-B', '-c', bootstrap, action, *map(str, args)])
        with tempfile.TemporaryFile('w+b', buffering=0) as channel:
            channel.write(script)
            if stream != subprocess.DEVNULL:
                shutil.copyfileobj(stream, channel, 1024**2)
            channel.seek(0)
            result = subprocess.run(
                ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12', '-o',
                 'StrictHostKeyChecking=yes', host, command],
                stdin=channel, stdout=subprocess.PIPE, timeout=1800)
        check(result.returncode == 0, 'Studio transfer failed')
        return result.stdout.strip()

    expected = f'studio {piece_id} {checksum}'.encode()
    reply = send('studio-check', subprocess.DEVNULL)
    if reply == b'Ready ' + expected:
        source.seek(0)
        reply = send('studio-put', source)
    check(reply == b'Stored ' + expected, 'Unexpected SSH response')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('id', help='published track ID')
    parser.add_argument('archive', type=Path, help='reviewed, data-only studio ZIP')
    how = parser.add_mutually_exclusive_group(required=True)
    how.add_argument('--check', action='store_true', help='validate the ZIP offline without writing')
    how.add_argument('--local', type=Path, help='existing local public library directory')
    how.add_argument('--ssh', help='authorized Composer SSH target')
    opts = parser.parse_args(argv)
    check(opts.archive.is_file() and not opts.archive.is_symlink(), 'Expected a regular ZIP file')
    # SSH inherits the OS file position. Avoid a buffered reader's read-ahead.
    with opts.archive.open('rb', buffering=0) as source:
        mix = inspect_studio(source, opts.id)
        size = os.fstat(source.fileno()).st_size
        checksum = studio_hash(source)
        args = (opts.id, size, checksum, mix)
        if opts.check:
            print('Verified studio', *args)
            return
        if opts.local:
            check(opts.local.is_dir() and not opts.local.is_symlink(), 'Expected a library directory')
            previous = Path.cwd()
            os.chdir(opts.local)
            try:
                receive_studio(source, *args)
            finally:
                os.chdir(previous)
        else:
            publish_remote(opts.ssh, source, args)
        print('Stored studio', opts.id, checksum)


if __name__ == '__main__':
    try:
        main()
    except subprocess.TimeoutExpired:
        raise SystemExit('SSH timed out. Retry with the same file to verify its status.')
    except OSError as err:
        raise SystemExit(str(err))
