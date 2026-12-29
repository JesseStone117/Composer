"""In-memory checks for sample editing, including FFmpeg's stereo tempo path."""
import unittest

import numpy as np

from takesmith import prepare


class PrepareTests(unittest.TestCase):
    def setUp(self):
        self.audio = np.arange(40, dtype=np.float32).reshape(-1, 2) / 40
        self.audio.flags.writeable = False

    def test_default_is_an_independent_exact_copy(self):
        copy = prepare(self.audio, 10)
        np.testing.assert_array_equal(copy, self.audio)
        self.assertEqual(copy.dtype, np.float32)
        self.assertFalse(np.shares_memory(self.audio, copy))
        copy[0] = 0

    def test_trim_reverse_then_fade(self):
        result = prepare(self.audio, 10, start=.2, stop=.8, reverse=True,
                         fade_in=.3, fade_out=.2)
        expected = self.audio[2:8][::-1] * np.array([0, .5, 1, 1, 1, 0])[:, None]
        np.testing.assert_array_equal(result, expected)
        one = prepare(self.audio, 10, start=1.9, fade_out=.1)
        np.testing.assert_array_equal(one, np.zeros((1, 2)))

    def test_stereo_equal_power_repeats_and_release(self):
        x = self.audio.copy()
        x[3:6] = (0, 1)
        x[8:11] = (1, 0)
        before = x.copy()
        y = prepare(x, 10, sustain=(.3, 1.1, 1., .3))
        self.assertEqual(y.shape, (30, 2))
        np.testing.assert_array_equal(x, before)
        np.testing.assert_array_equal(y[:8], x[:8])
        for i in (8, 13):
            np.testing.assert_allclose(y[i:i+3], [[1, 0], [.5**.5, .5**.5], [0, 1]])
            np.testing.assert_array_equal(y[i+3:i+5], x[6:8])
        np.testing.assert_array_equal(y[18:], x[8:])

    def test_short_and_partial_repeats_keep_the_release(self):
        for frames in (0, 1, 3, 4, 6, 17):
            with self.subTest(frames=frames):
                # Six frames with a three-frame crossfade, a three-frame period.
                y = prepare(self.audio, 10, sustain=(.4, 1., frames/10, .3))
                self.assertEqual(len(y), len(self.audio) + frames)
                np.testing.assert_array_equal(y[:7], self.audio[:7])
                np.testing.assert_array_equal(y[10+frames:], self.audio[10:])
                self.assertTrue(np.isfinite(y).all())
        y = prepare(self.audio, 10, sustain=(.4, 1., .4, .3), fade_out=.3)
        np.testing.assert_array_equal(y[-3:], self.audio[-3:] * np.array([1, .5, 0])[:, None])

    def test_stretch_length_pitch_and_stereo(self):
        rate = 16000
        tone = np.sin(2 * np.pi * 440 * np.arange(rate) / rate)
        x = np.column_stack([tone, -.5 * tone]).astype(np.float32)
        for factor in (.4, 1.3, 2.5):
            with self.subTest(factor=factor):
                y = prepare(x, rate, stretch=factor)
                self.assertEqual(y.shape, (round(len(x) * factor), 2))
                self.assertEqual(y.dtype, np.float32)
                self.assertGreater(y[-400:, 0].std(), .3)
                np.testing.assert_allclose(y[:, 1], -.5 * y[:, 0], atol=1e-6)
                spectrum = abs(np.fft.rfft(y[:, 0] * np.hanning(len(y))))
                self.assertAlmostEqual(spectrum.argmax() * rate / len(y), 440, delta=3)

    def test_very_short_stretch_and_post_stretch_loop(self):
        rate = 16000
        x = np.tile(self.audio, (32, 1))
        y = prepare(x, rate, start=.01, stop=.03, reverse=True, stretch=2)
        self.assertEqual(len(y), 640)
        self.assertGreater(np.max(abs(y)), .1)
        # 35 ms lies outside the 20 ms trim, but inside the stretched 40 ms.
        loop = (.01, .035, .03, .005)
        expected = prepare(y, rate, sustain=loop)
        actual = prepare(x, rate, start=.01, stop=.03, reverse=True,
                         stretch=2, sustain=loop)
        np.testing.assert_array_equal(actual, expected)

    def test_invalid_input(self):
        for x in (self.audio[:0], self.audio[:, 0], self.audio[:, :1],
                  self.audio.astype(np.float64), self.audio * np.nan):
            with self.assertRaises(ValueError):
                prepare(x, 10)
        for rate in (0, -4, True, 10.5):
            with self.assertRaises(ValueError):
                prepare(self.audio, rate)
        for options in (dict(start=-.01), dict(start=.8, stop=.8), dict(stop=2.2),
                        dict(reverse=1), dict(fade_in=2.5), dict(fade_out=np.nan),
                        dict(stretch=0), dict(stretch=.001), dict(stretch=np.inf),
                        dict(sustain=(0, 1)), dict(sustain=(.5, 1, .5, .3)),
                        dict(sustain=(0, 2.1, .5, .1)), dict(sustain=(0, 1, .5, 0)),
                        dict(sustain=(0, 1, -.5, .1))):
            with self.subTest(options=options), self.assertRaises(ValueError):
                prepare(self.audio, 10, **options)


if __name__ == '__main__':
    unittest.main()
