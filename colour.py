"""Non-destructive tone and performance controls for individual stereo takes.

Use colour(audio, rate, **settings) to process a take, or validate(rate, **settings)
to check a patch before rendering. Both accept the same keyword controls.
"""
from functools import lru_cache
import math
from numbers import Real

import numpy as np


def _check(name, value, lower, upper):
    # Comparing with e.g. np.float32 can otherwise round the upper bound
    # UP to Nyquist. Compare in native Python precision.
    if isinstance(value, np.generic):
        value = value.item()
    if (not isinstance(value, Real) or isinstance(value, bool)
            or not lower <= value <= upper):
        raise ValueError(f'{name} must be a finite number in [{lower}, {upper}]')


def validate(rate, *, highpass=None, lowpass=None, eq=(), width=1., warmth=0.,
             compression=0., transient=0., vibrato_cents=0., vibrato_hz=5.,
             vibrato_delay=.25):
    """Raise ValueError for invalid controls. Unknown keywords raise TypeError."""
    _check('rate', rate, 8000, 384000)
    upper = math.nextafter(float(rate) / 2, 0)
    if highpass is not None:
        _check('highpass', highpass, 10, upper)
    if lowpass is not None:
        _check('lowpass', lowpass, 10, upper)
    if highpass is not None and lowpass is not None and highpass >= lowpass:
        raise ValueError('highpass must be lower than lowpass')
    if not isinstance(eq, (tuple, list)) or len(eq) > 8:
        raise ValueError('eq must be a sequence of up to eight bell filters')
    for band in eq:
        if not isinstance(band, (tuple, list)) or len(band) != 3:
            raise ValueError('each eq band must contain (Hz, dB, Q)')
        _check('eq frequency', band[0], 10, upper)
        _check('eq gain', band[1], -12, 12)
        _check('eq Q', band[2], .25, 8)
    _check('width', width, 0, 2)
    _check('warmth', warmth, 0, 1)
    _check('compression', compression, 0, 1)
    _check('transient', transient, -1, 1)
    _check('vibrato_cents', vibrato_cents, 0, 40)
    _check('vibrato_hz', vibrato_hz, 2, 10)
    _check('vibrato_delay', vibrato_delay, 0, 60)


@lru_cache(maxsize=8)
def _response(size, radius, rate, highpass, lowpass, bands):
    """One zero-phase FIR for the combined filter bank, shared across notes."""
    f = np.fft.rfftfreq(size, 1 / rate)
    power = np.ones_like(f)
    if highpass:
        power *= f**4 / (f**4 + highpass**4)
    if lowpass:
        power /= 1 + (f / lowpass)**4
    for center, db, q in bands:
        # Analog peaking EQ magnitude squared. Boost and cut are reciprocal.
        gain = 10**(db / 20)
        detune = (f**2 - center**2)**2
        bandwidth = (f * center / q)**2
        power *= (detune + gain * bandwidth) / (detune + bandwidth / gain)
    impulse = np.fft.irfft(np.sqrt(power))
    # Truncate the symmetric impulse to the zero padding reserved by _filter.
    # This makes the convolution linear even on very short clips.
    impulse[radius:size - radius + 1] = 0
    return np.fft.rfft(impulse.astype('f')).real.copy()


def _filter(y, rate, highpass, lowpass, bands):
    # Allow the narrowest band to ring down. Padding on a circular FFT grid
    # separates the last real frame from the first by at least this distance.
    decay = [4 / cutoff for cutoff in (highpass, lowpass) if cutoff]
    decay.extend(6 * q / center for center, _, q in bands)
    radius = math.ceil(rate * max(decay))
    size = 1 << (max(len(y) + radius, 2 * radius) - 1).bit_length()
    response = _response(size, radius, rate, highpass, lowpass, bands)
    spectrum = np.fft.rfft(y.T, size)
    spectrum *= response
    y[:] = np.fft.irfft(spectrum)[:, :len(y)].T


def _dynamics(y, rate, compression, transient):
    """Drive both channels with a single smoothly interpolated gain envelope."""
    step = round(.004 * rate)
    start = np.arange(0, len(y), step)
    energy = np.einsum('ij,ij->i', y, y, dtype='d')
    power = np.add.reduceat(energy, start) / (2 * np.minimum(step, len(y) - start))
    # Energy measured over roughly 12 and 80 ms distinguishes a new attack
    # from sustained playing. A soft knee leaves quiet notes largely alone.
    slow = np.convolve(power, np.arange(20, 0, -1) / 210)[:len(start)]
    gain = (1 + slow / .2**2)**(-.375 * compression)
    if transient:
        fast = np.convolve(power, np.ones(3) / 3)[:len(start)]
        onset = np.maximum(0, fast - slow) / (fast + slow + 1e-6)
        gain *= 2**(transient * onset)
    y *= np.interp(np.arange(len(y)), start + .5 * step, gain)[:, None]


def _vibrato(y, rate, cents, hz, delay):
    """Cubic interpolation with one common, gently tapered pitch curve."""
    start = math.ceil(delay * rate)
    if len(y) - start < 4:
        return
    t = np.arange(len(y) - start) * (hz / rate)
    ramp = np.minimum(t, 1)
    ramp = ramp**2 * (3 - 2 * ramp)
    # For a sinusoidal read offset, its derivative sets pitch excursion.
    excursion = rate * math.log(2) * cents / (1200 * math.tau * hz)
    offset = excursion * np.sin(math.tau * t) * ramp * ramp[::-1]
    position = np.arange(start, len(y)) + offset
    i = np.floor(position).astype(np.intp)
    u = (position - i).astype('f')[:, None]
    a, b, c, d = (y.take(i + k, axis=0, mode='clip') for k in (-1, 0, 1, 2))
    y[start:] = b + .5 * u * (c - a + u * (2*a - 5*b + 4*c - d
                                             + u * (3*(b-c) + d-a)))


def colour(audio, rate, *, highpass=None, lowpass=None, eq=(), width=1., warmth=0.,
           compression=0., transient=0., vibrato_cents=0., vibrato_hz=5.,
           vibrato_delay=.25):
    """Return a new float32 stereo array of the same length, without clipping.

    audio must be finite floating point (frames, 2), rate 8000–384000 Hz.
    All controls are optional. Defaults give an unchanged float32 copy.

    * vibrato_cents (0–40) sets approximate peak pitch excursion at
      vibrato_hz (2–10 Hz). Wait vibrato_delay (0–60 seconds) before easing
      in over one cycle. The final cycle eases out to preserve the ending.
    * highpass and lowpass are 12 dB/octave cuts, disabled with None.
      eq holds up to eight (center Hz, gain dB ±12, Q 0.25–8) bells.
      Use 10 Hz to below half the sample rate for all filter frequencies.
    * width (0–2) scales the side signal. 0 is mono and 1 is unchanged.
    * compression (0–1) progressively tames loud notes above ~0.2 RMS,
      up to 4:1 without makeup gain. transient (−1 to 1) softens or
      emphasizes attacks by up to about 6 dB. Both use linked stereo gain.
    * warmth (0–1) blends in gentle tanh saturation at unity small-signal gain.

    Controls run in the order above. Allow headroom at the mix bus for boosts.
    """
    validate(rate, highpass=highpass, lowpass=lowpass, eq=eq, width=width,
             warmth=warmth, compression=compression, transient=transient,
             vibrato_cents=vibrato_cents, vibrato_hz=vibrato_hz, vibrato_delay=vibrato_delay)
    source = np.asarray(audio)
    if source.ndim != 2 or source.shape[1] != 2 or source.dtype.kind != 'f':
        raise ValueError('audio must be a floating-point stereo array (frames, 2)')
    y = source.astype('f', copy=True)
    if not np.isfinite(y).all():
        raise ValueError('audio must contain only finite float32 samples')
    if not len(y):
        return y
    # Use Python scalars in coefficient calculations. In particular integer
    # NumPy cutoffs can overflow when raised to the fourth power.
    rate = float(rate)
    if vibrato_cents:
        _vibrato(y, rate, float(vibrato_cents), float(vibrato_hz), float(vibrato_delay))
    bands = tuple(tuple(map(float, band)) for band in eq if band[1])
    if highpass or lowpass or bands:
        _filter(y, rate, float(highpass or 0), float(lowpass or 0), bands)
    if width != 1:
        mid = .5 * (y[:, 0] + y[:, 1])
        side = (.5 * float(width)) * (y[:, 0] - y[:, 1])
        y[:, 0] = mid + side
        y[:, 1] = mid - side
    if compression or transient:
        _dynamics(y, rate, float(compression), float(transient))
    if warmth:
        y += float(warmth) * (np.tanh(1.5 * y) / 1.5 - y)
    return y
