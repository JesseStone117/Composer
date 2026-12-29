"""Expression controls tested against synthetic takes, without external samples."""
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from instrument_rack import InstrumentRack
from performance import Performance, R
from phrasing import Musicians


class Steady:
    """Remove scheduling and tuning jitter from the measurements."""
    def normal(self, mean, std, size=None):
        return np.zeros(size) if size is not None else 0.

    def uniform(self, low, high):
        return (low + high) / 2


class Fixture(Musicians):
    def __init__(self):
        # Skip the on-disk samples used by Ensemble.__init__.
        Performance.__init__(self, 2)
        self.clock = float
        self.rng = Steady()
        self.library = {'v': [(67, Path('low.wav')), (69, Path('main.wav'))],
                        'a': [(69, Path('other.wav'))]}
        self.voices = np.zeros_like(self.send)


class ExpressionTests(unittest.TestCase):
    def setUp(self):
        self.player = Fixture()
        self.rack = self.player.instruments

    def test_take_choice_uses_score_time_and_selected_source(self):
        low, main = self.player.library['v']
        self.rack.set('v', pitches=[69], during=(.1, .4), take_from=67)
        self.rack.set('v', source=low[1].name, db=-2)
        for pitch, at, expected in [(69, .1, low), (69, .4, main), (70, .2, main)]:
            chosen = self.rack.select('v', pitch, at, main)
            self.assertEqual(chosen, expected)
            self.assertEqual(self.rack.resolve('v', pitch, at, chosen[1]),
                             {'db': -2} if expected == low else {})
        with self.rack.use('v', take_from=69):
            self.assertEqual(self.rack.select('v', 69, .2, main), main)
        self.assertEqual(self.rack.select('v', 69, .2, main), low)
        self.assertEqual(self.player.library['v'], [low, main])

    def test_invalid_take(self):
        for player, take, source in [('v', 68, None), ('*', 67, None),
                                     ('v a', 67, None), ('v', 67, 'low.wav'),
                                     ('v', True, None), ('v', np.nan, None)]:
            with self.subTest(player=player, take=take, source=source), self.assertRaises(ValueError):
                self.rack.set(player, take_from=take, source=source)
        self.assertFalse(self.rack.rules)

    def test_invalid_paths_do_not_append_rules(self):
        for name, neutral in [('pitch_path', 0), ('tone_path', [])]:
            for points in [None, [(0, neutral)], [(0, neutral), (.5, neutral), (.5, neutral)],
                           [(1, neutral), (0, neutral)], [(0, neutral), (1.01, neutral)],
                           [(0, neutral), (np.nan, neutral)], [(0, neutral), (1,)],
                           [(i / 16, neutral) for i in range(17)]]:
                with self.subTest(name=name, points=points), self.assertRaises(ValueError):
                    self.rack.set('v', **{name: points})
        for value in [101, -101, True, np.inf, np.nan]:
            with self.assertRaises(ValueError):
                self.rack.set('v', pitch_path=[(0, 0), (1, value)])
        for band in [(440, 15, 1), (R/2, 1, 1), (440, 1, 0)]:
            with self.assertRaises(ValueError):
                self.rack.set('v', tone_path=[(0, []), (1, [band])])
        self.assertFalse(self.rack.rules)

    def test_pitch_integrates_speed_without_reset_and_stops_before_end(self):
        settings = {'pitch_path': [(.2, -100), (.4, 100), (.8, 0)]}
        pos = InstrumentRack.positions(settings, 101, 1.25, 20., 200)
        cents = 1200 * np.log2(np.diff(pos) / 1.25)
        self.assertEqual(pos[0], 20.)
        np.testing.assert_allclose(cents[[0, 20, 30, 40, 60, 80, 99]],
                                   [-100, -100, 0, 100, 50, 0, 0], atol=1e-8)
        limited = InstrumentRack.positions(settings, 101, 1.25, 20., 81)
        np.testing.assert_array_equal(limited, pos[pos < 80])

    def test_tone_path_independent_keys_smooth_joins_and_held_edges(self):
        # A stereo sine in quadrature has a constant vector norm. The norm
        # therefore gives the time-varying EQ amplitude directly.
        phase = np.arange(R + 1) * (2 * np.pi * 440 / R)
        wave = np.column_stack((np.sin(phase), np.cos(phase)))
        before = wave.copy()
        self.rack.set('v', tone_path=[(.15, [(440, -6, 2)]), (.35, []),
                                      (.6, [(440, 6, 2)]), (.85, [])])
        settings = self.rack.resolve('v', 69, 0, Path('main.wav'))
        _, y, _ = self.rack.apply(settings, 0, wave, .5)
        gain = np.linalg.norm(y, axis=1)
        marks = np.rint(np.array([.08, .15, .35, .6, .85, .95]) * R).astype(int)
        np.testing.assert_allclose(20*np.log10(gain[marks]), [-6, -6, 0, 6, 0, 0], atol=.02)
        self.assertLess(abs(np.diff(gain[R//20:-R//20])).max(), .0003)
        np.testing.assert_array_equal(wave, before)

    @staticmethod
    def render(kind, **settings):
        player = Fixture()
        if settings:
            player.instruments.set('v', **settings)

        def take(key, path):
            hz = 440 * 2**(-2/12) if path.name == 'low.wav' else 440
            x = np.sin(np.arange(2*R) * (2*np.pi*hz/R)).astype('f')
            return np.column_stack((x, x)), .7, 0.

        with patch('performance.take', side_effect=take), patch('phrasing.take', side_effect=take):
            if kind == 'play':
                player.play('v', 69, .2, 1., .5, attack=.02, release=.02)
            else:
                player.phrase('v', float, .2, 'A4:1', .5, attack=.02, release=.02)
        return player.log[0], player.dry

    def test_play_and_phrase_select_and_transpose_without_changing_written_pitch(self):
        for kind in ['play', 'phrase']:
            with self.subTest(kind=kind):
                log, y = self.render(kind, take_from=67, pitch_path=[(0, -100), (.4, -100),
                                                                    (.6, 100), (1, 100)],
                                     tone_path=[(0, []), (.5, [(440, 1, 2)]), (1, [])])
                self.assertEqual((log[2], log[-1]), (69, 'low.wav'))
                for start, cents in [(.25, -100), (.9, 100)]:
                    x = y[round(start*R):round((start+.25)*R), 0]
                    cycles = np.flatnonzero((x[:-1] < 0) & (x[1:] >= 0))
                    hz = R / np.diff(cycles).mean()
                    self.assertAlmostEqual(hz, 440*2**(cents/1200), delta=.1)

    def test_neutral_paths_match_unpatched_performance(self):
        for kind in ['play', 'phrase']:
            with self.subTest(kind=kind):
                log, reference = self.render(kind)
                same, y = self.render(kind, pitch_path=[(0, 0), (1, 0)],
                                      tone_path=[(0, []), (.3, []), (1, [])])
                self.assertEqual(log, same)
                self.assertEqual(log[-1], 'main.wav')
                np.testing.assert_allclose(y, reference, atol=2e-6)


if __name__ == '__main__':
    unittest.main()
