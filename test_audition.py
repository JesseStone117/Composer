"""Exercise the preview CLI with local players and in-memory outputs."""
from contextlib import redirect_stderr, redirect_stdout
import errno
from io import StringIO
from pathlib import Path
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import mock_open, patch

import numpy as np

import audition


class AuditionTests(unittest.TestCase):
    def run_cli(self, *args, exists=False, links=1):
        self.out, self.err = StringIO(), StringIO()
        self.file = mock_open()
        target = Path('test-preview.mp3').absolute()
        original_stat = Path.stat

        def check(path, **kwargs):
            if path != target:
                return original_stat(path, **kwargs)
            if not exists:
                raise FileNotFoundError(errno.ENOENT, 'No such file', str(path))
            return SimpleNamespace(st_mode=stat.S_IFREG, st_nlink=links)

        with (patch.object(Path, 'stat', check), patch.object(Path, 'open', self.file),
              patch.object(audition, '_encode', return_value=b'mp3') as encode,
              redirect_stdout(self.out), redirect_stderr(self.err)):
            audition.main([*args, '-o', str(target)])
        if encode.called:
            return encode.call_args.args

    def test_inventory_has_roots_indices_and_filenames_without_export(self):
        self.assertIsNone(self.run_cli('--list', exists=True))
        self.file.assert_not_called()
        listing = self.out.getvalue()
        self.assertIn('MOHorn_sus', listing)
        self.assertIn('F2+49c', listing)
        self.assertIn('41.49', listing)
        self.assertIn('bdrum', listing)
        self.run_cli('--list', 'drums')
        self.assertIn('index', self.out.getvalue())
        self.assertNotIn('MOHorn', self.out.getvalue())

    def test_index_zero_is_a_hit_and_default_for_unpitched_players(self):
        one, credits = self.run_cli('drums', '0', '--duration', '.35', '--dry')
        default, _ = self.run_cli('drums', '--duration', '.35')
        np.testing.assert_array_equal(one, default)
        self.assertTrue(one.any())
        self.assertIn('Sonatina', credits)
        self.file.assert_called_once_with('xb')
        self.file().write.assert_called_once_with(b'mp3')

    def test_pitched_player_gain_and_room(self):
        dry, _ = self.run_cli('horn', 'Bb2', '--duration', '.55', '--gain', '.1')
        louder, _ = self.run_cli('horn', '46', '--duration', '.55', '--gain', '.2')
        wet, _ = self.run_cli('horn', 'Bb2', '--duration', '.55', '--mix')
        self.assertGreater(dry.std(), .001)
        np.testing.assert_allclose(louder, 2 * dry, atol=1e-6)
        self.assertGreater(len(wet), len(dry))
        self.assertGreater(wet[len(dry):].std(), 1e-7)

    def test_ab_is_same_performance_with_only_patch_changes(self):
        preset = '{"format":"composer-rack-1","rules":[{"players":"horn","db":-6}]}'
        args = ('horn', 'Bb2', 'D3', '--duration', '.4', '--patch', 'warm.json')
        with patch.object(Path, 'read_text', return_value=preset):
            both, _ = self.run_cli(*args, '--ab')
            patched, _ = self.run_cli(*args)
        n = len(patched)
        self.assertEqual(len(both), 2 * n + round(.4 * audition.RATE))
        self.assertFalse(both[n:-n].any())
        np.testing.assert_array_equal(both[-n:], patched)
        np.testing.assert_allclose(both[:n] * 10**(-6/20), patched, atol=1e-6)

    def test_existing_output_requires_opt_in(self):
        with self.assertRaises(SystemExit):
            self.run_cli('drums', '0', exists=True)
        self.file.assert_not_called()
        self.assertIn('--overwrite', self.err.getvalue())
        self.run_cli('drums', '0', '--overwrite', exists=True)
        self.file.assert_called_once_with('wb')
        with self.assertRaises(SystemExit):
            self.run_cli('drums', '0', '--overwrite', exists=True, links=2)
        self.file.assert_not_called()

    def test_bad_choices_leave_output_untouched(self):
        for args in (('missing',), ('horn', '0'), ('drums', '5'), ('horn', '--ab'),
                     ('v', '--duration', 'nan'), ('v', '--gain', '-1'), ('v', 'H5')):
            with self.subTest(args=args), self.assertRaises(SystemExit):
                self.run_cli(*args)
            self.file.assert_not_called()

    def test_mp3_encoding_includes_credits_and_preserves_input(self):
        x = np.ones((4410, 2), dtype=np.float32)
        x.flags.writeable = False
        data = audition._encode(x, 'Sample credit test')
        self.assertTrue(data.startswith(b'ID3'))
        self.assertIn(b'Sample credit test', data)


if __name__ == '__main__':
    unittest.main()
