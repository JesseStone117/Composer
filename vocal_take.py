"""Play a short syllable from one singer's recorded vowel.

Coordinates into the take are seconds. The portamento and level paths are
evenly spaced over the requested note. A pitch trace is optional. It records
the take's *own* deviation from its named root, in cents at source times.
"""

import math
import numpy as np


def _path(points, low, high, name):
    v = np.asarray(points, dtype=float)
    if (v.ndim != 1 or not 1 <= len(v) <= 4096 or not np.isfinite(v).all()
            or v.min() < low or v.max() > high):
        raise ValueError(f"Invalid {name} curve")
    return v


def _read(samples, positions):
    """Windowed sinc with a low pass for upward transposition."""
    speed = np.diff(positions)
    limit = min(1., .955 / float(np.max(speed)))
    half = 16
    offsets = np.arange(1-half, half+1)
    out = np.empty(len(positions), dtype=float)
    for first in range(0, len(out), 4096):
        sl = slice(first, first+4096)
        t = positions[sl, None]
        i = np.floor(t).astype(np.intp) + offsets
        d = t - i
        w = np.sinc(d*limit) * (.5 + .5*np.cos(np.pi/half*d))
        values = samples[np.clip(i, 0, len(samples)-1)]
        out[sl] = np.sum(values*w, axis=1) / np.sum(w, axis=1)
    return out


def _blend(front, tail, overlap, reach):
    """Find the closest matching cycles, allowing a short release-time offset."""
    first = len(front)-overlap
    piece = front[first:]
    window = np.hanning(overlap)
    # Normalized correlation avoids a preference for a louder splice.
    dots = np.correlate(tail[:overlap+2*reach], window*piece, 'valid')
    p = np.correlate(tail[:overlap+2*reach]**2, window, 'valid')
    rho = np.clip(dots / np.sqrt(np.maximum(1.e-26, p*np.dot(window, piece**2))), -1, 1)
    index = int(np.argmax(rho - .015*(np.arange(-reach, reach+1)/max(1, reach))**2))
    b = .5 - .5*np.cos(np.linspace(0., np.pi, overlap))
    a = 1.-b
    # Equal power for different periods, equal amplitude for aligned ones.
    norm = np.sqrt(a*a+b*b+2*a*b*max(0., rho[index]))
    other = tail[index:index+overlap]
    return np.concatenate((front[:first], (a*piece+b*other)/norm,
                           tail[index+overlap:len(tail)-(2*reach-index)]))


def sing(samples, rate, root, pitch, duration, *, start, release=None, join=.62,
         blend=.031, trace=(), retain=1., cents=(0.,), pressure=(1.,),
         fade_in=.004, fade_out=.012):
    """Render a mono float32 vowel. The return length is round(duration * rate).

    Set start at the singer's intake and release at the end of the original
    vowel. The middle can be shortened without trimming away the articulation.
    With no release, play continuously from start. Root and pitch are MIDI
    numbers. For a measured take, retain=1 preserves all its original motion.
    A smaller value relaxes that movement while preserving changes in color.
    """
    y = np.asarray(samples)
    if (y.ndim != 1 or y.dtype.kind != 'f' or not len(y) or not np.isfinite(y).all()
            or type(rate) is not int or not 8000 <= rate <= 192000):
        raise ValueError("Expected a mono floating point recording and an integer sample rate")
    if (not 0 <= pitch <= 127 or not 0 <= root <= 127 or abs(pitch-root) > 14
            or not .025 <= duration <= 60 or not 0 <= start < len(y)/rate
            or not 0 <= retain <= 1 or not 0 <= fade_in <= duration
            or not 0 <= fade_out <= duration or fade_in + fade_out > duration):
        raise ValueError("Invalid pitch, duration, start, vibrato retention or fades")
    bend = _path(cents, -300, 300, 'pitch')
    level = _path(pressure, 0, 8, 'pressure')
    n = round(rate * duration)
    scale = 2**((pitch-root)/12)
    t = np.linspace(0., 1., n)
    speed = scale * np.exp2(np.interp(t, np.linspace(0., 1., len(bend)), bend)/1200.)
    # Integrate speed on both clocks. This avoids cumulative timing error
    # from looking up the singer's vibrato on the output clock.
    cycle = np.r_[0., np.cumsum(speed[:-1])]
    trace = np.asarray(trace, dtype=float)
    if trace.size:
        if (trace.ndim != 2 or trace.shape[1] != 2 or not np.isfinite(trace).all()
                or np.any(np.diff(trace[:, 0]) <= 0) or trace[0, 0] < 0
                or trace[-1, 0] > len(y)/rate or np.max(np.abs(trace[:, 1])) > 400):
            raise ValueError("Pitch trace needs increasing take times and offsets in cents")

    def read_at(anchor, target):
        if not trace.size or retain == 1.:
            pos = anchor*rate + target
        else:
            lo = max(0, math.floor(anchor*rate + min(0., target[0]*1.27))-4)
            hi = min(len(y), math.ceil(anchor*rate + max(0., target[-1]*1.27))+5)
            ix = np.arange(lo, hi)
            src = np.interp(ix/rate, trace[:, 0], trace[:, 1])
            grid = np.r_[0., np.cumsum(np.exp2(src[:-1]*(1.-retain)/1200.))]
            grid -= np.interp(anchor*rate, ix, grid)
            pos = np.interp(target, grid, ix, left=-1., right=len(y))
        if pos[0] < 0 or pos[-1] >= len(y):
            raise ValueError("The requested syllable falls outside the recording")
        return _read(y, pos)

    if release is None:
        result = read_at(start, cycle)
    else:
        if (not start < release <= len(y)/rate or not .1 <= join <= .9
                or not .002 <= blend <= .15):
            raise ValueError("Invalid release, join point or crossfade")
        reach = max(1, round(rate*min(.008, 1./(440*2**((pitch-69)/12)))))
        # A take ending exactly at release has no trailing air to search.
        reach = min(reach, int(max(0., len(y)-rate*release)/(1.27*speed[-1])))
        overlap = round(rate*blend)
        left = round(join*n) - overlap//2
        right = left+overlap
        if left <= reach or right+reach >= n:
            raise ValueError("Not enough sound on either side of the join")
        front = read_at(start, cycle[:right])
        end = np.r_[cycle[left-reach:], cycle[-1]+speed[-1]*np.arange(1, reach+1)]
        tail = read_at(release, end-cycle[-1]-speed[-1])
        result = _blend(front, tail, overlap, reach)
    result *= np.interp(t, np.linspace(0., 1., len(level)), level)
    for dest, length in ((result, fade_in), (result[::-1], fade_out)):
        m = round(rate*length)
        if m:
            dest[:m] *= .5 - .5*np.cos(np.linspace(0., np.pi, m))
    if not np.isfinite(result).all():
        raise ValueError("Non-finite sample after vocal processing")
    return result.astype('f')
