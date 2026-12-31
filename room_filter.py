"""Overlap-add for a direct signal and a send through a hall, then zero-phase EQ."""

import numpy as np


def filtered_channel(dry, send, room, equalizer, *, guard=8192):
    """Convolve a mono send and sum it with dry before equalization.

    room is the real FFT of a causal response up to half the FFT size.
    equalizer is a frequency response with at most guard samples on either
    side of zero. Keep space for both sides. Negative lags occupy the last
    guard samples of an inverse FFT and belong *before* the input block.
    """
    size = 2 * (len(room) - 1)
    if not isinstance(guard, int) or not 0 < guard < size // 4:
        raise ValueError('Choose an overlap smaller than a quarter transform.')
    if dry.ndim != 1 or dry.shape != send.shape or np.shape(room) != np.shape(equalizer):
        raise ValueError('Match mono input lengths and frequency grids.')
    hop = size // 2 - 2 * guard
    out = np.zeros(len(dry), dtype=np.result_type(dry, send, np.float32))
    for start in range(0, len(dry), hop):
        span = slice(start, start + hop)
        direct, wet = dry[span], send[span]
        if not np.any(direct) and not np.any(wet):
            continue
        mix = np.fft.rfft(direct, size) + np.fft.rfft(wet, size) * room
        block = np.fft.irfft(mix * equalizer, size)
        count = min(size - guard, len(out) - start)
        out[start:start + count] += block[:count]
        before = min(start, guard)
        if before:
            out[start - before:start] += block[-before:]
    return out
