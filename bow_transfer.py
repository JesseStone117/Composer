"""Connect the ends of two already articulated, overlapping string takes."""
import numpy as np


_LIMITS = {'center': (.18, .82), 'settle': (0., 1.), 'lift_db': (-5., 5.),
           'reach_cents': (0., 64.), 'contact': (-1., 1.)}


def check_transfer(settings):
    if not isinstance(settings, dict) or set(settings) - _LIMITS.keys():
        raise ValueError('Use a dictionary of bow transfer settings')
    for key, value in settings.items():
        low, high = _LIMITS[key]
        if type(value) not in (float, int) or not low <= value <= high:
            raise ValueError(f'Invalid bow transfer {key}')


def _power(y, half):
    # Linked ears and light emphasis on the upper part of the sound.
    difference = np.diff(y, axis=0, prepend=y[:1])
    x = np.mean(y*y+3.2*difference*difference, axis=1)
    prefix = np.r_[0., np.cumsum(np.pad(x, half, mode='reflect'), dtype=float)]
    width = 2*half+1
    return np.maximum(0., (prefix[width:]-prefix[:-width])/width)


def _reach(y, cents, pickup):
    # Anchor the phase on the outside. The shift only occupies the overlap.
    delta = np.exp2(cents/1200.)-1.
    move = -np.cumsum(delta[::-1])[::-1] if pickup else np.cumsum(delta)
    i = np.arange(len(y))
    pos = i + move
    shifted = np.column_stack([np.interp(pos, i, ch, left=0., right=0.) for ch in y.T])
    # Return to the original take at its silent edge even if the position
    # runs out of the recording. Both unaltered endpoints stay exact.
    mask = np.clip(np.minimum(i, i[::-1])/(len(y)*.115), 0., 1.)
    return y + (shifted-y)*(.5-.5*np.cos(np.pi*mask[:, None]))


def transfer(left, right, rate, interval, *, center=.5, settle=.67, lift_db=0.,
             reach_cents=12., contact=0.):
    """Return the two modified stereo overlap slices, preserving frame count.

    Pass the last N frames of the previous stroke and the first N frames
    of the next one. Both should already have fades. interval is the
    signed change in semitones. center sets when the incoming bow takes
    the weight, settle controls the correction of a bump or hole, contact
    brightens or softens the change. Repeated pitches do not slide.
    """
    check_transfer(dict(center=center, settle=settle, lift_db=lift_db,
                        reach_cents=reach_cents, contact=contact))
    if (type(rate) is not int or not 8000 <= rate <= 192000
            or not isinstance(interval, (float, int)) or not -96 <= interval <= 96):
        raise ValueError('Invalid sample rate or interval')
    x, y = np.asarray(left), np.asarray(right)
    if (x.shape != y.shape or x.ndim != 2 or x.shape[1] != 2 or len(x) < 8
            or x.dtype.kind != 'f' or y.dtype.kind != 'f'
            or not np.isfinite(x).all() or not np.isfinite(y).all()):
        raise ValueError('Expected two finite, equally long stereo overlaps')
    a = x.astype(float)
    b = y.astype(float)
    n = len(x)
    t = np.linspace(0., 1., n)
    bell = np.sin(np.pi*t)**2
    if interval and reach_cents:
        # Briefly ease the stopped string towards its neighbour. Very long
        # blends do not turn into a continuous portamento.
        w = min(.253, .039*rate/n)
        shift = np.sign(interval)*min(abs(interval)*36., reach_cents)
        a = _reach(a, shift*np.exp(-.5*((t-center-.52*w)/w)**2), False)
        b = _reach(b, -.82*shift*np.exp(-.5*((t-center+.68*w)/w)**2), True)
    if center != .5:
        # A paired gain tilt shifts the exchange without moving either cue.
        bias = np.exp((center-.5)*3.3*bell[:,None])
        a *= bias
        b /= bias
    if contact:
        for desk in (a, b):
            # Symmetric FIR for bow hair. Avoid a delayed copy at the seam.
            radius = max(1, round(rate/16000))
            low = np.pad(desk, ((radius,radius),(0,0)), mode='edge')
            value = np.cumsum(np.vstack((np.zeros((1,2)),low)), axis=0)
            low = (value[2*radius+1:]-value[:-2*radius-1])/(2*radius+1)
            desk += contact*.48*bell[:,None]*(desk-low)
    half = min(n//4, max(2, round(.0135*rate)))
    correction = np.zeros(n)
    if settle:
        # Track the power of the *sum*, including partial cancellation
        # on a repeated note. Keep the slow dynamic arc between both edges.
        p = _power(a+b, half)
        k = max(1,min(round(.022*rate), n//6))
        ends = np.array([p[:k].mean(), p[-k:].mean()])
        if min(ends)>1.e-14:
            target = np.exp(np.interp(t,[0.,1.],np.log(ends)))
            delta = 10*np.log10(target/np.maximum(1.e-15,p))
            correction = np.clip(delta, -4.25, 4.25)*settle
    gain = np.exp((np.log(10.)/20.)*bell*(correction+lift_db))[:,None]
    a *= gain
    b *= gain
    a[[0,-1]] = x[[0,-1]]
    b[[0,-1]] = y[[0,-1]]
    return a.astype(x.dtype), b.astype(y.dtype)
