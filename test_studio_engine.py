"""Small independent calibration and Python-to-Studio integration tests."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
import wave
import zipfile

import numpy as np

from library_ssh import validate_score
from studio import RATE, linked_maps, mix_stems, render
from studio_banks import profile


def recipe():
    return dict(format='composer-studio-score-1', title='Test', duration=1,
                parts=[dict(voice='flute', focus=1, notes=[dict(t=.01, d=.7, p=69)]),
                       dict(voice='harp', focus=0, notes=[dict(t=.1, d=.7, p=69)])],
                master=dict(space=0, clarity=1))


class Engine(unittest.TestCase):
    def test_tuning_estimate_and_vibrato(self):
        t = np.arange(RATE*3)/RATE
        f = 440*2**((19+8*np.sin(2*np.pi*5*t))/1200)
        phase = 2*np.pi*np.cumsum(f)/RATE
        y = .15*(np.sin(phase)+.6*np.sin(2*phase))
        point = profile(np.column_stack((y, y)), 69)
        self.assertLess(abs(point['cents']-19), 2)
        self.assertGreater(point['spread'], 3)
        self.assertLess(point['spread'], 12)
        with self.assertRaises(ValueError):
            profile(np.zeros((2*RATE, 2)), 69)

    def test_stems_and_linked_automation(self):
        s = recipe()
        x = np.sin(2*np.pi*440*np.arange(RATE)/RATE)*.1
        a = np.column_stack((x, x)).astype('f')
        y, report = mix_stems(s, [a, a.copy()], maps=True)
        self.assertEqual(a.shape, y.shape)
        self.assertTrue(np.isfinite(y).all())
        self.assertGreater(np.max(abs(y)), .01)
        self.assertFalse(report['parts'][0]['notes'])
        self.assertIsNone(report['parts'][0]['mask'])
        self.assertEqual(report['parts'][1]['mask']['lead'], 0)
        curves = dict(linked_maps(report))
        self.assertLess(curves[1].gains_db.min(), -.2)
        self.assertTrue(np.all(curves[1].gains_db[:, :, 2] == 0))
        self.assertTrue(np.array_equal(a[:, 0], x.astype('f')))
        with self.assertRaises(ValueError):
            mix_stems(s, [a])
        with self.assertRaises(ValueError):
            mix_stems(s, [a, a[1:]])

    def test_portable_render_has_no_reference_input(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            score = folder/'production.json'
            score.write_text(json.dumps(recipe()))
            report = render(score, folder/'Test', compare=True, bundle=True, encode=False)
            self.assertEqual(report['frames'], RATE)
            for name in ['Test', 'Test-Dry', 'Test-Room']:
                with wave.open(str(folder/(name+'.wav'))) as w:
                    self.assertEqual((w.getnframes(), w.getnchannels(), w.getsampwidth()), (RATE, 2, 3))
            with zipfile.ZipFile(folder/'Test.composer') as bundle:
                self.assertEqual(bundle.read('mix.wav'), (folder/'Test.wav').read_bytes())
                self.assertIn('studio.bin', bundle.namelist())
            doc = json.loads((folder/'Test-Score.json').read_bytes())
            payload = dict(doc, format='composer-piece-1', description='', mix='test')
            validate_score(payload)
            bad = deepcopy(payload)
            bad['production']['parts'][0]['path'] = 'a private filename'
            with self.assertRaises(SystemExit):
                validate_score(bad)
            bad = deepcopy(payload)
            bad['production']['parts'][0]['notes'][0]['p'] += 1
            with self.assertRaises(SystemExit):
                validate_score(bad)
            written = render(folder/'Test-Score.json', folder/'Again', encode=False)
            self.assertEqual(report, written)
            self.assertEqual((folder/'Test.wav').read_bytes(), (folder/'Again.wav').read_bytes())


if __name__ == '__main__':
    unittest.main()
