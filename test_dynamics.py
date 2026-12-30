"""Studio's native dynamics must survive the public score and archive boundaries."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import unittest

from library_ssh import validate_production
from parts_midi import _STUDIO_PROGRAMS

ROOT = Path(__file__).resolve().parent


class Dynamics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cmd = """
            import {readFileSync} from 'node:fs'
            import {createHash} from 'node:crypto'
            import {dynamicLayers} from './web/public/studio/dynamic-index.js'
            import {readScore} from './web/public/studio/manuscript.js'
            import {toScore} from './web/public/studio/score.js'
            const raw=JSON.parse(readFileSync('scores/the-first-thaw.json'))
            const score=readScore(raw)
            const hash=createHash('sha256').update(JSON.stringify(score)).digest('hex')
            process.stdout.write(JSON.stringify([toScore(score),hash,Object.keys(dynamicLayers)]))
        """
        cls.doc, cls.digest, cls.voices = json.loads(subprocess.check_output(
            ['node', '--input-type=module', '-e', cmd], cwd=ROOT))

    def test_public_score_and_isolated_receipt_agree(self):
        validate_production(self.doc)
        receipt = json.loads((ROOT/'scores/the-first-thaw.proof.json').read_bytes())
        text = (ROOT/'scores/the-first-thaw.json').read_text('utf-8-sig')
        self.assertTrue(receipt['matchesMaster'])
        self.assertEqual(receipt['inputFormat'], self.doc['production']['format'])
        self.assertEqual(receipt['scoreSha256'], sha256(text.encode()).hexdigest())
        self.assertEqual(receipt['expandedScoreSha256'], self.digest)
        self.assertEqual(receipt['frames'], 15 * 44100)
        self.assertEqual(receipt['stagesProcessed'], 0)

    def test_instruments_can_publish_and_export(self):
        self.assertGreaterEqual(len(self.voices), 18)
        for voice in self.voices:
            with self.subTest(voice=voice):
                self.assertIn(voice, _STUDIO_PROGRAMS)
                doc = deepcopy(self.doc)
                part = doc['production']['parts'][1]
                part['voice'] = voice
                part['notes'][0]['intensity'] = [.2, 1, .1]
                validate_production(doc)

    def test_reject_impossible_dynamics_before_publication(self):
        for idx, note, values in [
            (0, False, {'intensity': [[0, 0], [3, 1.1]]}),
            (0, False, {'dynamicSpan': 37}),
            (0, False, {'variation': -.1}),
            (0, True, {'slur': 1.1}),
            (0, True, {'intensity': [.3]}),
            (0, True, {'intensity': [1, -.1]}),
            (0, True, {'crest': .45}),
            (0, False, {'breathCycle': 5}),
            (2, True, {'bowLink': .75}),
            (4, False, {'crest': .9}),
        ]:
            with self.subTest(values=values):
                doc = deepcopy(self.doc)
                part = doc['production']['parts'][idx]
                (part['notes'][0] if note else part).update(values)
                with self.assertRaises(SystemExit):
                    validate_production(doc)
