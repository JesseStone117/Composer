"""Offline tests for Composer's editable melody exchange, without a sample bank."""
import json
import unittest

import roll_score as roll


class RollTests(unittest.TestCase):
    def test_crown_geometry(self):
        score = json.loads(roll.CROWN_ROLL.read_text(encoding='utf-8'))
        end = 0
        for item in score['notes']:
            self.assertTrue(36 <= item['p'] <= 93)
            self.assertGreaterEqual(item['t'], end)
            self.assertGreaterEqual(item['d'], .08)
            end = item['t'] + item['d']
        self.assertLessEqual(end, score['duration'])
        self.assertGreater(end, score['duration'] - 2)
        self.assertEqual(score['sections'][0]['t'], 0)
        markers = [s['t'] for s in score['sections']] + [score['duration']]
        for start, stop in zip(markers, markers[1:]):
            self.assertTrue(any(start <= n['t'] < stop for n in score['notes']))

    def test_import_preserves_notes_and_rests(self):
        score = json.loads(roll.CROWN_ROLL.read_text(encoding='utf-8'))
        time = 0
        notes = iter(score['notes'])
        for pitch, length in roll.lead_line(roll.CROWN_ROLL):
            if pitch:
                expected = next(notes)
                self.assertEqual(expected['p'], pitch)
                self.assertAlmostEqual(expected['t'], time, places=6)
                self.assertAlmostEqual(expected['d'], length, places=3)
            time += length
        self.assertIsNone(next(notes, None))

    def test_handoffs(self):
        notes = roll.reduce_lead([(0, 'p', 71, 4), (1, 'v', 72, 1.4),
                                  (1.3, 'p', 48, 3), (2, 'v', 67, 3)],
                                 [(0, 'p'), (1, 'v')], 4)
        self.assertEqual([n['p'] for n in notes], [71, 72, 67])
        self.assertEqual(notes[2]['t'], 2.2)
        self.assertEqual(notes[2]['t'] + notes[2]['d'], 4)
        with self.assertRaises(ValueError):
            roll.reduce_lead([], [(0, 'v')], 4)

    @unittest.skipUnless(roll.CROWN_LOG.exists(), 'Render Crown VII to check the event log')
    def test_saved_roll_matches_latest_render(self):
        self.assertEqual(roll.crown(), json.loads(roll.CROWN_ROLL.read_text(encoding='utf-8')))


if __name__ == '__main__':
    unittest.main()
