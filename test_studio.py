"""Offline end-to-end tests. All files and servers are local to this checkout."""
import base64
from contextlib import redirect_stdout
import http.client
import io
import json
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

import library_ssh as library
import publish_studio as publisher


ROOT = Path(__file__).resolve().parent
ID = 'a8' * 16
AUDIO = b'ID3' + bytes(512)
MIX = library.sha(AUDIO)
MANIFEST = dict(format='composer-studio-1', public=True, id=ID, mixSha256=MIX)
SCORE = 'Composer/Score/violin 1.tsv'


def zipped(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
        for key, value in entries.items():
            archive.writestr(key, value)
    return stream.getvalue()


def package(files=None, **changes):
    manifest = json.dumps({**MANIFEST, **changes})
    return zipped({'studio.json': manifest, **(files if files is not None else {SCORE: '1\t2'})})


def curve(deltas, channels=3):
    # NPY 1.0 header and numeric bytes, independent of a NumPy installation.
    def array(dtype, shape, count):
        header = repr(dict(descr=dtype, fortran_order=False, shape=shape)).encode()
        return b'\x93NUMPY\x01\x00\x76\x00' + header.ljust(117) + b'\n' + bytes(count)

    axes = {'times.npy': array('<f8', (3,), 24), 'hz.npy': array('<f8', (4,), 32)}
    if deltas:
        axes['centidb_deltas.npy'] = array('|u1', (2, channels, 3, 4), 24*channels)
    else:
        axes['gains_db.npy'] = array('<f4', (3, 4, 3), 144)
    return zipped(axes)


class Studio(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='.studio-test-', dir=ROOT)
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.archive = self.folder / 'source.zip'
        self.archive.write_bytes(package())
        self.catalog = self.folder / 'public.json'
        self.score = self.folder / (ID + '.json')
        self.zip = self.folder / (ID + '.studio.zip')
        self.descriptor = self.folder / (ID + '.studio.json')
        item = dict(title='Strings', duration=25, description='Example')
        piece = dict(format='composer-piece-1', notes=[], sections=[], **item,
                     mix=base64.b64encode(AUDIO).decode())
        self.score.write_text(json.dumps(piece))
        self.catalog.write_text(json.dumps(dict(format='composer-library-1', pieces=[dict(id=ID, **item)])))

    def command(self, *flags):
        with redirect_stdout(io.StringIO()) as out:
            publisher.main([ID, str(self.archive), *flags])
        return out.getvalue()

    def attach(self):
        self.command('--local', str(self.folder))
        self.assertEqual(self.zip.read_bytes(), self.archive.read_bytes())
        data = self.zip.read_bytes()
        self.assertEqual(json.loads(self.descriptor.read_bytes()), dict(size=len(data), sha256=library.sha(data)))

    def test_local_round_trip_and_idempotent_recovery(self):
        originals = {f: f.read_bytes() for f in (self.catalog, self.score)}
        self.assertIn(MIX, self.command('--check'))
        self.assertFalse(self.zip.exists())
        self.attach()
        inode = self.zip.stat().st_ino
        self.attach()
        self.descriptor.unlink()
        self.attach()
        self.assertEqual(self.zip.stat().st_ino, inode)
        self.zip.unlink()
        self.attach()
        for f, contents in originals.items():
            self.assertEqual(f.read_bytes(), contents)
        self.assertFalse(list(self.folder.glob('.upload-*')))

    def test_data_only(self):
        midi = b'MThd\0\0\0\x06\0\0\0\x01\0\x60MTrk\0\0\0\x04\0\xff\x2f\0'
        self.archive.write_bytes(package({SCORE: '0\t0.5', 'Score/parts.mid': midi,
            'Performance/Console.json': '{"gains":[0.2,0.5]}', 'Mix/a.npz': curve(True),
            'Mix/b.npz': curve(False), 'read me.md': 'Mélodie', 'timing.csv': '1,2', 'credit.txt': 'A'}))
        self.attach()

    def test_linked_stereo_automation(self):
        self.archive.write_bytes(package({'Mix/linked.npz': curve(True,1)}))
        self.attach()
        for channels in (2,4):
            with self.assertRaisesRegex(SystemExit, 'Expected a Composer MixCurve'):
                library.studio_curve(curve(True,channels))

    def test_reject_unsafe_archives(self):
        bad_files = [{name: 'x'} for name in ('../x.txt', 'x//y.txt', 'c:/x.txt', '/x.txt',
            'a/.env', 'a.py', 'NUL.txt', 'private key.json', 'raw.wav', 'reference.mp3',
            'bad.json', 'track.mid', 'noise.npz', 'a.txt ', 'a/./b.txt')]
        bad_files += [{}, {'a.txt': 'a', 'A.TXT': 'b'}, {'auth.json': '{"token":"a-private-value"}'},
                      {'a.txt': 'x', 'a.txt/sub.txt': 'x'}, {'A.TXT/b.txt': 'x', 'a.txt': 'x'},
                      {'voice.txt': 'data:audio/wav;base64,xxx'}, {'a.tsv': 'C:/Users/Alice/private'},
                      {'score.txt': 'A'*4100}, {'raw.npz': zipped({'samples.npy': bytes(120)})}]
        link = zipfile.ZipInfo('link.txt')
        link.external_attr = 0o120777 << 16
        bad = [package(x) for x in bad_files + [{link: 'other.txt'}]]
        # zipfile.writestr normalizes backslashes on Windows, so modify the wire bytes.
        bad += [package({'x/y.txt': 'x'}).replace(b'x/y.txt', b'x\\y.txt'),
                zipped({'studio.json': '{"public": false,'+json.dumps(MANIFEST)[1:], SCORE: '1'}),
                package(public=False), package(id='b'*32), package(format='unknown'),
                package(mixSha256='bad'), package(extra='x'), package() + b'unexpected',
                zipped({'mix.json': '{}', SCORE: '1'})]
        for n, data in enumerate(bad):
            with self.subTest(case=n), self.assertRaises(SystemExit):
                library.inspect_studio(io.BytesIO(data), ID)
        with self.assertRaises(SystemExit):
            library.studio_parameters(ID, library.STUDIO_LIMIT+1, MIX, MIX)

    def test_reject_wrong_track(self):
        self.archive.write_bytes(package(mixSha256='0'*64))
        with self.assertRaisesRegex(SystemExit, 'published MP3'):
            self.attach()
        self.archive.write_bytes(package())
        self.catalog.write_text(json.dumps(dict(format='composer-library-1', pieces=[])))
        with self.assertRaisesRegex(SystemExit, 'absent'):
            self.attach()
        self.assertFalse(self.zip.exists() or self.descriptor.exists())

    def test_non_destructive(self):
        self.attach()
        old = self.zip.read_bytes()
        self.archive.write_bytes(package({'events.tsv': 'other'}))
        with self.assertRaisesRegex(SystemExit, 'different'):
            self.attach()
        self.assertEqual(self.zip.read_bytes(), old)
        self.descriptor.unlink()
        self.zip.write_bytes(b'unrelated')
        with self.assertRaisesRegex(SystemExit, 'different'):
            self.attach()
        self.assertEqual(self.zip.read_bytes(), b'unrelated')
        self.assertFalse(self.descriptor.exists())

    def test_transport_integrity(self):
        data = self.archive.read_bytes()
        previous = Path.cwd()
        os.chdir(self.folder)
        try:
            for stream in (data[:-1], data+b'x', b'x'+data[1:]):
                with self.assertRaises(SystemExit):
                    library.receive_studio(io.BytesIO(stream), ID, len(data), library.sha(data), MIX)
            self.assertFalse(list(self.folder.glob('.upload-*')))
            self.assertFalse(self.zip.exists() or self.descriptor.exists())
        finally:
            os.chdir(previous)

    def test_ssh_protocol_without_network(self):
        sequence = []
        def remote(argv, stdin, **kwargs):
            self.assertLess(len(subprocess.list2cmdline(argv)), 32767)
            self.assertIn('StrictHostKeyChecking=yes', argv)
            args = shlex.split(argv[-1])
            action = args[-5]
            self.assertEqual(args[-4], ID)
            self.assertEqual(args[-1], MIX)
            script = (ROOT/'library_ssh.py').read_bytes()
            self.assertIn(f'sys.stdin.buffer.read({len(script)})', args[3])
            self.assertEqual(stdin.tell(), 0)
            self.assertEqual(stdin.read(len(script)), script)
            if action == 'studio-check':
                self.assertEqual(stdin.read(), b'')
            sequence.append(action)
            # Run the real receiving command, replacing only host discovery
            # and process I/O. No remote access, service or SSH executable.
            cwd = Path.cwd()
            os.chdir(self.folder)
            try:
                with patch.object(library, 'volume'), \
                     patch.object(library.sys, 'argv', ['-c', *args[-5:]]), \
                     patch.object(library.sys, 'stdin', SimpleNamespace(buffer=stdin)), \
                     redirect_stdout(io.StringIO()) as out:
                    library.main()
            finally:
                os.chdir(cwd)
            return subprocess.CompletedProcess(argv, 0, stdout=out.getvalue().encode())

        with patch.object(publisher.subprocess, 'run', side_effect=remote):
            self.command('--ssh', 'studio@example.invalid')
            self.command('--ssh', 'studio@example.invalid')
        self.assertEqual(sequence, ['studio-check', 'studio-put', 'studio-check'])
        self.assertEqual(self.zip.read_bytes(), self.archive.read_bytes())

    def test_live_server(self):
        env = dict(os.environ, PORT='0', COMPOSER_LIBRARY=str(self.folder))
        server = subprocess.Popen(['node', str(ROOT/'web/server.js')], env=env,
                                  stdout=subprocess.PIPE, text=True)
        self.addCleanup(server.stdout.close)
        self.addCleanup(server.wait, 10)
        self.addCleanup(server.terminate)
        port = int(server.stdout.readline().split()[-1])

        def read(file, status, method='GET', expected=b''):
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
            try:
                conn.request(method, '/library/'+file)
                response = conn.getresponse()
                self.assertEqual(response.status, status)
                if status == 200:
                    self.assertEqual(int(response.getheader('Content-Length')), len(expected))
                    mime = 'application/zip' if file.endswith('.zip') else 'application/json'
                    self.assertTrue(response.getheader('Content-Type').startswith(mime))
                    self.assertIn('no-store', response.getheader('Cache-Control'))
                self.assertEqual(response.read(), b'' if method=='HEAD' else expected)
            finally:
                conn.close()

        for file in (self.descriptor, self.zip):
            read(file.name, 404)
        self.attach()
        for file in (self.descriptor, self.zip, self.catalog, self.score):
            for method in ('GET', 'HEAD'):
                read(file.name, 200, method, file.read_bytes())
            read(file.name, 405, 'POST')
        for name in ('../'+self.zip.name, self.zip.name.upper(), 'public.studio.json', 'source.zip'):
            read(name, 404)
        self.descriptor.write_text('x'*1025)
        read(self.zip.name, 404)
        self.descriptor.unlink()
        read(self.zip.name, 404)
        self.attach()
        self.zip.write_bytes(bytes(110))
        read(self.descriptor.name, 404)
        read(self.zip.name, 404)


if __name__ == '__main__':
    unittest.main()
