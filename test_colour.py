"""Offline numerical checks for per-take processing. No sample bank required."""
import unittest

import numpy as np

from colour import colour, validate


RATE = 44100
PATCH = dict(highpass=30, lowpass=13000, eq=((450, -2, 1), (2300, 1, .8)),
             width=.8, warmth=.2, compression=.25, transient=.2,
             vibrato_cents=12, vibrato_hz=5, vibrato_delay=.1)


def tone(hz, level=.5):
    wave = level * np.sin(np.arange(RATE) * (2 * np.pi * hz / RATE))
    return np.column_stack((wave, .4 * wave)).astype('f')


class ColourTests(unittest.TestCase):
    def test_bypass_and_ownership(self):
        original = tone(330)
        x = original.copy()
        x.flags.writeable = False
        for settings in ({}, {'eq': ((440, 0, 1),)}, {'vibrato_cents': 10, 'vibrato_delay': 1}):
            y = colour(x, RATE, **settings)
            np.testing.assert_array_equal(x, y)
            self.assertFalse(np.shares_memory(x, y))
        wet = colour(x, RATE, **PATCH)
        self.assertFalse(np.shares_memory(x, wet))
        np.testing.assert_array_equal(original, x)
        self.assertGreater((x - wet).std(), .01)
        np.testing.assert_array_equal(colour(x, RATE, **PATCH), wet)

    def test_short_buffers_and_silence(self):
        for n in (0, 1, 2, 3, 4, 13, 177, 352, 5000):
            for level in (0., .2):
                x = np.full((n, 2), level)
                y = colour(x, RATE, **dict(PATCH, vibrato_delay=0))
                self.assertEqual(y.shape, x.shape)
                self.assertEqual(y.dtype, np.float32)
                self.assertTrue(np.isfinite(y).all())
                if not level:
                    np.testing.assert_array_equal(x, y)

    def test_filters(self):
        def db(hz, **settings):
            x = tone(hz)
            y = colour(x, RATE, **settings)
            # Exclude edges to measure the steady-state transfer.
            return 20 * np.log10(y[4410:-4410].std() / x[4410:-4410].std())
        self.assertLess(db(50, highpass=400), -30)
        self.assertLess(db(4000, lowpass=500), -30)
        self.assertAlmostEqual(db(440, highpass=440), -3.01, places=2)
        self.assertAlmostEqual(db(440, lowpass=440), -3.01, places=2)
        self.assertAlmostEqual(db(440, eq=[[440, 6, 2]]), 6, places=2)
        self.assertAlmostEqual(db(440, eq=((440, -6, 2),)), -6, places=2)
        self.assertGreater(db(660, eq=((440, 6, .5),)), db(660, eq=((440, 6, 4),)) + 3)

    def test_no_filter_wraparound(self):
        x = np.zeros((64000, 2), dtype='f')
        x[-1, 0] = 1
        y = colour(x, RATE, highpass=120, lowpass=8000, eq=((600, 6, 1.2),))
        self.assertGreater(abs(y[-1, 0]), .1)
        self.assertLess(abs(y[:1000]).max(), 1e-6)
        np.testing.assert_array_equal(y[:, 1], 0)

    def test_numpy_scalars(self):
        x = tone(440)
        settings = dict(highpass=3000, width=0, vibrato_cents=15)
        scalars = dict(highpass=np.int32(3000), width=np.uint8(0), vibrato_cents=np.int8(15))
        np.testing.assert_array_equal(colour(x, RATE, **settings),
                                      colour(x, np.int32(RATE), **scalars))
        with self.assertRaises(ValueError):
            validate(RATE, lowpass=np.float32(RATE / 2))

    def test_width_and_saturation(self):
        x = tone(440)
        mono = colour(x, RATE, width=0)
        np.testing.assert_allclose(mono[:, 0], mono[:, 1], atol=1e-7)
        wide = colour(x, RATE, width=2)
        np.testing.assert_allclose(wide.mean(axis=1), x.mean(axis=1), atol=1e-7)
        np.testing.assert_allclose(wide[:, 0] - wide[:, 1], 2*(x[:, 0] - x[:, 1]), atol=1e-7)
        warm = colour(x, RATE, warmth=1)
        self.assertLess(warm.max(), .95 * x.max())
        self.assertGreater(abs(np.fft.rfft(warm[:, 0])[1320]), 1)

    def test_stereo_linked_dynamics(self):
        x = np.ones((RATE, 2), 'f')
        x[:, 1] *= .25
        x[:RATE // 2] *= .01
        compressed = colour(x, RATE, compression=1)
        self.assertGreater(compressed[10000, 0], .0099)
        self.assertLess(compressed[-1, 0], .5)
        for amount in (-1, 1):
            y = colour(x, RATE, transient=amount)
            self.assertGreater(amount * (y[RATE // 2 + 350, 0] - 1), .15)
            self.assertAlmostEqual(y[-1, 0], 1)
            np.testing.assert_allclose(y[:, 0], 4 * y[:, 1])

    def test_delayed_vibrato(self):
        # On a linear ramp the output measures the fractional read position.
        x = np.repeat(np.arange(RATE, dtype='f')[:, None], 2, axis=1)
        y = colour(x, RATE, vibrato_cents=20, vibrato_hz=5, vibrato_delay=.2)
        np.testing.assert_array_equal(x[:8821], y[:8821])
        np.testing.assert_array_equal(x[-1], y[-1])
        np.testing.assert_array_equal(y[:, 0], y[:, 1])
        step = (y[20:, 0] - y[:-20, 0]) / 20
        self.assertTrue((step > 0).all())
        self.assertAlmostEqual(1200 * np.log2(step.max()), 20, delta=.5)
        self.assertAlmostEqual(1200 * np.log2(step.min()), -20, delta=.5)

    def test_validation(self):
        self.assertIsNone(validate(RATE, **PATCH))
        for rate in (0, 7999, 384001, True, float('nan'), '44100'):
            with self.assertRaises(ValueError):
                validate(rate)
        for key in PATCH:
            for value in (float('nan'), float('inf'), False, '3'):
                with self.assertRaises(ValueError):
                    validate(RATE, **{key: value})
        for settings in (dict(highpass=9), dict(lowpass=RATE / 2), dict(highpass=500, lowpass=400),
                         dict(eq=[[123, 2]]), dict(eq=[(120, 13, 1)]), dict(eq=[(220, 5, 0)]),
                         dict(eq=[(220, 5, 1)] * 9), dict(width=2.1), dict(warmth=-1),
                         dict(compression=1.1), dict(transient=-1.2), dict(vibrato_cents=41),
                         dict(vibrato_hz=0), dict(vibrato_delay=-1)):
            with self.assertRaises(ValueError):
                colour(np.zeros((0, 2)), RATE, **settings)
        with self.assertRaises(TypeError):
            validate(RATE, highpas=440)
        for x in (np.zeros(8), np.zeros((4, 1)), np.zeros((1, 2), 'i'), [[np.nan, 0]]):
            with self.assertRaises(ValueError):
                colour(x, RATE)


if __name__ == '__main__':
    unittest.main()
