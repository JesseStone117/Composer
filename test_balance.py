"""Sample-free checks of pitch-dependent EQ and low stereo reflections."""
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from instrument_rack import InstrumentRack
import rooms


class HarmonicTests(unittest.TestCase):
    def setUp(self):
        self.rack = InstrumentRack(SimpleNamespace(library={'v': [], 'drums': []}), 16000)

    def resolve(self, pitch=69, player='v'):
        return self.rack.resolve(player, pitch, 0., None)

    def test_fundamental_tracks_final_tuning_and_skips_zero_gain(self):
        self.rack.set('*', harmonics_db=[4, 0, -3])
        self.rack.set('v', cents=50)
        bands = self.resolve()['_partials']
        hz = 440 * 2**(50/1200)
        np.testing.assert_allclose([band[:2] for band in bands], [(hz, 4), (3*hz, -3)])

    def test_filter_limits_and_unpitched_bypass(self):
        self.rack.set('*', harmonics_db=[12, -12]*4)
        # A7's third harmonic is above Nyquist at this sample rate.
        bands = self.resolve(105)['_partials']
        self.assertEqual([b[0] for b in bands], [3520, 7040])
        self.assertEqual(self.resolve(127), {})
        self.assertEqual(self.resolve(0), {})
        self.assertEqual(self.resolve(2, 'drums'), {})
        self.assertGreaterEqual(self.resolve(1)['_partials'][0][0], 10)
        self.rack.set('v', harmonics_db=[0, 0])
        self.assertEqual(self.resolve(), {})
        self.rack.set('v', harmonics_db=[])
        self.assertEqual(self.resolve(), {})

    def test_response_with_full_eight_band_eq(self):
        self.rack.set('v', harmonics_db=(6, -4), eq=[(3200, 0, 1)]*7+[(1760, 3, 6)])
        t = np.arange(self.rack.rate) / self.rack.rate
        bins = np.array([440, 880, 1760])
        wave = np.sin(2*np.pi*t[:, None]*bins).sum(axis=1)
        stereo = np.column_stack((wave, wave))
        _, out, _ = self.rack.apply(self.resolve(), 0, stereo, 1.)
        gains = 20*np.log10(abs(np.fft.rfft(out[:, 0])[bins])/(len(t)/2))
        np.testing.assert_allclose(gains, [6, -4, 3], atol=.25)
        np.testing.assert_array_equal(stereo[:, 0], wave)

    def test_invalid_gains_do_not_append_rules(self):
        for gains in (None, 3., '1', [1]*9, [True], [np.nan], [np.inf], [12.01], [-12.01]):
            with self.subTest(gains=gains), self.assertRaises(ValueError):
                self.rack.set('v', harmonics_db=gains)
        self.assertFalse(self.rack.rules)


class ReflectionTests(unittest.TestCase):
    def setUp(self):
        mock = patch.object(rooms, 'response')
        self.response = mock.start()
        self.addCleanup(mock.stop)

    def room_impulse(self):
        # Delayed opposite-polarity impulses leave a flat, nonzero side response.
        delay = 8192
        phase = np.exp(-2j*np.pi*rooms.F*delay/rooms.R)
        self.response.return_value = np.column_stack((phase, -phase))
        return delay

    def test_validation_and_bypass_do_not_load_room(self):
        x = np.ones((10, 2), dtype=np.float32)
        for bad in (x[:, 0], x[:, :1], x.astype(np.int16), x*np.nan):
            with self.assertRaises(ValueError):
                rooms.low_reflections(bad)
        for kw in (dict(amount=-.01), dict(amount=1.1), dict(amount=np.nan),
                   dict(low=24), dict(low=99, high=99), dict(high=501)):
            with self.subTest(kw=kw), self.assertRaises(ValueError):
                rooms.low_reflections(x, **kw)
        for data, amount in ((x, 0), (x[:0], 1)):
            y = rooms.low_reflections(data, amount)
            np.testing.assert_array_equal(y, data)
            self.assertIsNot(y, data)
        self.response.assert_not_called()

    def test_mono_unchanged_and_only_mid_drives_room(self):
        self.room_impulse()
        x = np.random.default_rng(22).normal(size=(24000, 2)).astype(np.float32)
        before = x.copy()
        y = rooms.low_reflections(x)
        self.assertEqual(y.dtype, x.dtype)
        np.testing.assert_array_equal(x, before)
        np.testing.assert_allclose(y.mean(axis=1), x.mean(axis=1), atol=3e-7)
        self.assertGreater(np.max(abs(y-x)), .01)
        x[:, 1] = -x[:, 0]
        np.testing.assert_array_equal(rooms.low_reflections(x), x)

    def test_band_and_gain(self):
        self.room_impulse()
        x = np.zeros((rooms.HOP, 2))
        x[0] = 1.
        y = rooms.low_reflections(x, .6, low=90, high=300)
        wet = y[:, 0]-x[:, 0]
        magnitude = abs(np.fft.rfft(wet, rooms.SIZE))
        def gain(hz):
            return magnitude[np.argmin(abs(rooms.F-hz))]
        self.assertAlmostEqual(gain(180), .6, delta=.02)
        self.assertLess(gain(30), .01)
        self.assertLess(gain(1000), .01)

    def test_overlap_add_across_last_partial_block(self):
        delay = self.room_impulse()
        hop = rooms.HOP
        x = np.zeros((hop+2*delay+1, 2))
        x[0] = 1
        kernel = rooms.low_reflections(x)-x
        self.assertEqual(np.argmax(abs(kernel[:, 0])), delay)
        x[:] = 0
        expected = np.zeros_like(x)
        for at, level in ((hop-30, 1.), (hop+24, .4)):
            x[at] = level
            expected[at:] += kernel[:-at]*level
        np.testing.assert_allclose(rooms.low_reflections(x)-x, expected, atol=1e-12)


if __name__ == '__main__':
    unittest.main()
