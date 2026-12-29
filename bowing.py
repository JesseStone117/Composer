"""Give a recorded bow stroke pattern a controllable pulse without retriggering it."""
import numpy as np
from colour import colour

_RANGES = {'hz': (1, 24), 'end_hz': (1, 24), 'depth_db': (0, 12),
           'body': (0, 1), 'jitter': (0, .35), 'alternate': (0, .75),
           'split_hz': (40, 16000)}

def validate_bowing(options, rate):
    """Validate the serializable instrument rack options before a session starts."""
    if not isinstance(options, dict) or set(options) - set(_RANGES) - {'seed'}:
        raise ValueError('Expected bowing controls as a dictionary with known names')
    for name, (lower, upper) in _RANGES.items():
        if name not in options:
            continue
        v = options[name]
        if (isinstance(v, bool) or not isinstance(v, (float, int)) or
                not lower <= v <= upper or (name == 'split_hz' and v >= rate / 2)):
            raise ValueError(f'Invalid bowing control {name}')
    seed = options.get('seed', 0)
    if type(seed) is not int or not 0 <= seed < 2**32:
        raise ValueError('Expected a 32-bit nonnegative integer bowing seed')

def bowing(audio, rate, **options):
    """Shape recorded tremolo or sustain, preserving timing, stereo image and pitch.

    hz and end_hz count strokes, including up-bows. depth_db governs motion
    above split_hz. body is the fraction applied to the lower register.
    jitter perturbs intervals and strength, alternate softens every other stroke.
    Each desk can use a separate local seed without disturbing the orchestra.
    """
    validate_bowing(options, rate)
    depth = options.get('depth_db', 3.)
    body = options.get('body', .24)
    hz = options.get('hz', 11.)
    end = options.get('end_hz', hz)
    jitter = options.get('jitter', .08)
    alt = options.get('alternate', .12)
    low = colour(audio, rate, lowpass=options.get('split_hz', 920.))
    if not depth or len(low) < 2:
        return np.array(audio, dtype='f', copy=True)
    rng = np.random.default_rng(options.get('seed', 0))
    # Only per-stroke gesture parameters are random. No noise is added to the take.
    n = len(low)
    beats = .5 * (hz + end) * (n - 1) / rate
    count = int(np.ceil(beats / (1 - jitter))) + 3
    edges = np.r_[0., np.cumsum(rng.uniform(1-jitter, 1+jitter, count))]
    strength = rng.uniform(1-jitter, 1+jitter, count)
    strength[1::2] *= 1-alt
    t = np.linspace(0., 1., n)
    elapsed = t * (hz + .5*(end-hz)*t) * (n - 1) / rate
    phase = np.interp(elapsed, edges, np.arange(count+1))
    i = phase.astype(np.intp)
    u = phase - i
    # Round the bow reversals. No gain jumps at the irregular stroke boundaries.
    profile = np.sin(np.pi * u)**2 * strength[i]
    fade = np.minimum(1., np.minimum(elapsed, beats-elapsed)*2).clip(0, 1)
    curve = (profile - .5*(1.-.5*alt)) * depth * 2
    def motion(amount):
        gain = np.exp(curve * (amount * np.log(10.) / 20.))
        gain /= np.sqrt(np.mean(gain*gain))
        return ((gain-1.)*fade).astype('f')[:, None]
    # Keep the mixed-band transfer linked across channels. Leave endpoints alone.
    y = np.array(audio, dtype='f', copy=True)
    change = motion(1.)
    y += (y-low) * change + low * (motion(body) if body != 1 else change)
    return y
