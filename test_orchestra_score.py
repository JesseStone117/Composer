import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

from orchestra_score import orchestra


HEADER = 'cue\tpart\tpitch_or_index\tseconds\tgain\tsource\n'
LEGACY = '# seconds section midi_or_hit duration gain sample\n'


def read(rows, duration=10, header=HEADER):
    lines = ''.join('\t'.join(map(str, row)) + '\n' for row in rows)
    with patch.object(Path, 'open', return_value=io.StringIO(header + lines)):
        return orchestra('take.tsv', duration)


class OrchestraScoreTests(unittest.TestCase):
    def test_performed_spans_preserve_overlap_and_omit_paths(self):
        source = 'C:/private/studio/recording.wav'
        lanes = read([(3.8, 'vn', 68, 2, 4.1943, source),
                      (3.4, 'vn', 67, 1, .3, source),
                      (-.3, 'vn', 63, 1.3, .31, source),
                      (-4, 'vn', 59, 2, .74, source),
                      (5, 'm', 55, 1, .8, source)], duration=5)
        self.assertEqual(len(lanes), 1)
        self.assertEqual(set(lanes[0]), {'id', 'name', 'notes'})
        self.assertNotIn('private', json.dumps(lanes))
        notes = lanes[0]['notes']
        self.assertEqual(notes[:2], [dict(t=0, p=63, d=1, g=.31),
                                     dict(t=3.4, p=67, d=1, g=.3)])
        self.assertAlmostEqual(notes[2]['d'], 1.2)
        self.assertEqual(notes[2]['g'], 4.1943)
        self.assertTrue(all(type(note['p']) is int for note in notes))

    def test_legacy_hit_indices_and_percussion_sweeps(self):
        rows = [(1, 'd', 0, 1, 1, 'hit.wav'),
                (1, 'ring-!', -14, 2, .5, 'roll.wav'),
                (2, 'sweep-g', -6, 1, .3, 'gong.wav'),
                (4, 'ti', 53, 1, .5, 'tuned.wav'),
                (5, 'sweep-solo', -1, 1, .3, 'pit/LLVln_ArcoVib_G5_p.wav')]
        lanes = read(rows, header=LEGACY)
        self.assertEqual({lane['id']: lane['notes'][0]['p'] for lane in lanes},
                         {'bass-drum': 36, 'bass-drum-roll': 36, 'gong': 52,
                          'timpani': 53, 'solo-violin': 78})

    def test_aliases_merge_round_robins_but_keep_every_event_and_desk(self):
        rows = [(0, key, 60, .16, 1, 'x.wav') for key in
                ('J', 'pK', 'pJ', 'K', 'K', 'vn', 'v', 'deskV')]
        lanes = read(rows)
        self.assertEqual(len({lane['id'] for lane in lanes}), 4)
        self.assertEqual([len(lane['notes']) for lane in lanes], [1, 1, 1, 5])
        self.assertEqual(read([rows[6]])[0]['name'], 'Violins')

    def test_malformed_or_unmapped_events_do_not_disappear_silently(self):
        for row in [(0, 'newPart', 55, 1, .5, 'x'), (0, 'vn', 0, 1, .5, 'x'),
                    (0, 'vn', 128, 1, .5, 'x'), (0, 'vn', 64.3, 1, .5, 'x'),
                    (0, 'vn', 70, 1, float('nan'), 'x'), (0, 'c', 50, -1, 1, 'x'),
                    (float('inf'), 'm', 55, 1, 1, 'x'), (1, 'm')]:
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, 'line 2'):
                read([row])
        for duration in (0, -1, float('inf'), float('nan')):
            with self.assertRaises(ValueError):
                read([], duration)
        with self.assertRaises(ValueError):
            read([], header='other file\n')


if __name__ == '__main__':
    unittest.main()
