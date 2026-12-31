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

    def test_orchestral_score_can_be_published_without_a_plugin_or_stem(self):
        import subprocess
        from test_parts_midi import read_tracks
        from parts_midi import export_parts
        native = recipe()
        voices = ['choir','harp','violas','bass','bassdrum','tuba','glock','oboes','timpani']*7
        native['parts'] = [dict(voice=voice, seed=i, notes=[dict(t=.1,d=.7,p=60)],
                                shift=5, attackMatch=.75) for i,voice in enumerate(voices)]
        native['parts'][0].update(roster=1, support=.75, register=2, singer='f4')
        native['master']['ride']=[[0,0],[native['duration'],-96]]
        for offset,voice in enumerate(['shortbass','harpsichord','toms','metals','choirshort'],10):
            p=native['parts'][offset]
            p.update(voice=voice,align=.86)
            p['notes'][0].update(align=.5,bend=[-1200,0,1200])
        native['parts'][14].update(register=1,singer='m2',roster=1)
        native['parts'][15].update(voice='choirbelt', choirRows=3, rowDepth=.7, diction=.6, unison=.84)
        native['parts'][15]['notes'][0].update(onset='st', coda='s', unison=.54)
        native['parts'][16].update(voice='tubular')
        native['parts'][0]['notes'][0].update(second=1, blend=[0,.5,1], fader=[[0,-1],[.4,1]], support=0)
        native['master'].update(buses={'brass':{'db':1,'ride':[[0,-1]]}},
                                chain=[dict(scope='choir',window=65536,mode='grid',
                                            map=dict(times=[0,1],hz=[0],values=[0,-3]))])
        js = ("import {toScore} from './web/public/studio/score.js';"
              "import {readFileSync} from 'node:fs';"
              "process.stdout.write(JSON.stringify(toScore(JSON.parse(readFileSync(0,'utf8')))))")
        data = subprocess.check_output(['node', '--input-type=module', '-e', js],
                                       input=json.dumps(native).encode(), cwd=Path(__file__).resolve().parent)
        payload = dict(json.loads(data), format='composer-piece-1', description='', mix='test')
        validate_score(payload)
        with tempfile.TemporaryDirectory() as d:
            _,parts = export_parts(payload,Path(d)/'Test')
            tracks=read_tracks(parts.read_bytes())
        self.assertEqual(len(tracks),64)
        self.assertEqual(tracks[1][3][0][-1],52)
        self.assertEqual(tracks[2][3][0][-1],46)
        self.assertEqual(tracks[5][2][0][-1][1],9)
        self.assertEqual(tracks[6][3][0][-1],58)
        self.assertEqual(tracks[16][3][0][-1],52)
        self.assertEqual(tracks[17][3][0][-1],14)
        bad = deepcopy(payload)
        for index, setting in [(0, dict(roster=.5)), (1, dict(roster=1)), (0, dict(support=1.1)),
                               (0, dict(align=-.1)), (1, dict(register=2)), (0, dict(register=1)),
                               (0, dict(singer='invalid')), (14, dict(register=.5)),
                               (15, dict(choirRows=5)), (15, dict(choirRows=2.2)), (15, dict(breathCycle=5)),
                               (15, dict(rowDepth=1.1)), (15, dict(unison=-.1)), (16, dict(unison=.5))]:
            invalid = deepcopy(payload)
            invalid['production']['parts'][index].update(setting)
            with self.assertRaises(SystemExit):
                validate_score(invalid)
        for setting in (dict(onset='unknown'), dict(coda=''), dict(unison=1.1), dict(diction=-.1)):
            invalid = deepcopy(payload)
            invalid['production']['parts'][15]['notes'][0].update(setting)
            with self.assertRaises(SystemExit):
                validate_score(invalid)
        bad['production']['parts'][0]['notes'][0]['support'] = -1
        with self.assertRaises(SystemExit):
            validate_score(bad)
        bad = deepcopy(payload)
        bad['production']['master']['chain'][0]['map']['uri']='external'
        with self.assertRaises(SystemExit):
            validate_score(bad)
        bad = deepcopy(payload)
        bad['production']['parts'][0]['notes'][0]['fader'][1][0]=.8
        with self.assertRaises(SystemExit):
            validate_score(bad)

    def test_stage_comparison_is_bound_to_one_public_render(self):
        import subprocess
        from library_ssh import public_upload
        from studio import encode_comparison
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)/'Trial'
            src = base.with_suffix('.json')
            data = recipe()
            data['master']['chain'] = [dict(mode='follow', follow=dict(kind='attack'))]
            src.write_text(json.dumps(data))
            report = render(src, base, ab=True)
            ident = '12'*16
            dest = Path(folder)/'library'
            args = ['node', 'publish.mjs', str(Path(folder)/'Trial-Score.json'), str(base)+'.mp3',
                    '--id', ident, '--local', str(dest), '--public', '--ab']
            root = Path(__file__).resolve().parent
            subprocess.run(args, cwd=root, check=True, capture_output=True)
            piece = (dest/(ident+'.json')).read_bytes()
            index = (dest/'public.json').read_bytes()
            audio = (dest/(ident+'.stages.mp3')).read_bytes()
            self.assertEqual(public_upload(ident, piece, index, audio)[0]['id'], ident)
            self.assertNotIn('comparison', json.loads(piece)['production'])
            self.assertEqual((Path(folder)/'Trial-Stages-off.mp3').read_bytes(), audio)
            for missing in [None, audio[:-1], bytes(len(audio))]:
                with self.assertRaises(SystemExit):
                    public_upload(ident, piece, index, missing)
            bad = json.loads(piece)
            bad['comparison']['masterGain'] = 100
            with self.assertRaises(SystemExit):
                validate_score(bad)
            (Path(folder)/'Trial-Stages-off.wav').write_bytes(b'wrong')
            with self.assertRaises(ValueError):
                encode_comparison(base, 'Trial', report)
            base.with_suffix('.mp3').write_bytes(b'ID3'+bytes(1024))
            self.assertIn(b'Mismatched listening comparison', subprocess.run(
                args, cwd=root, capture_output=True).stderr)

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
