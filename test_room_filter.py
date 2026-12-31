import unittest
import numpy as np

from room_filter import filtered_channel


class RoomFilterTest(unittest.TestCase):
    def test_linear_convolution_including_block_boundaries_and_partial_tail(self):
        rng = np.random.default_rng(954)
        n, guard = 256, 17
        hop = n // 2 - 2 * guard
        taps = rng.normal(size=n // 2)
        eq = np.hanning(2 * guard + 1)
        filt = np.fft.rfft(eq, n) * np.exp(2j * np.pi * np.arange(n // 2 + 1) * guard / n)
        for length in (3, hop, hop + 1, 9 * hop + 11):
            x = rng.normal(size=length)
            y = rng.normal(size=length)
            direct = np.pad(x, (0, len(taps) - 1))
            expected = np.convolve(direct + np.convolve(y, taps), eq)[guard:guard+length]
            result = filtered_channel(x, y, np.fft.rfft(taps, n), filt, guard=guard)
            np.testing.assert_allclose(result, expected, atol=1e-10)

    def test_no_delayed_copy_of_dry_attack_in_the_rest(self):
        n, guard = 4096, 128
        x = np.zeros(4 * n, 'f')
        at = n // 2 - 2 * guard
        x[at] = 1
        f = np.fft.rfftfreq(n)
        y = filtered_channel(x, x * 0, f * 0, .75 + .25 * np.cos(2 * np.pi * f), guard=guard)
        expected = np.zeros_like(x)
        expected[at - 1:at + 2] = [.125, .75, .125]
        np.testing.assert_allclose(y, expected, atol=1e-6)

    def test_wet_only_and_guard_validation(self):
        x = np.zeros(100)
        send = x.copy()
        send[47] = .5
        room = np.fft.rfft([0, 1], 64)
        with self.assertRaises(ValueError):
            filtered_channel(x, send, room, room, guard=16)
        out = filtered_channel(x, send, room, np.ones_like(room), guard=6)
        np.testing.assert_allclose(out, np.roll(send, 1), atol=1e-10)
