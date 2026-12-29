"""Non-destructive preparation of stereo instrument takes, entirely in memory."""
import math
from numbers import Integral, Real
import subprocess

import imageio_ffmpeg
import numpy as np


def _frames(name, value, scale):
    if (isinstance(value, bool) or not isinstance(value, Real)
            or not math.isfinite(value) or value < 0):
        raise ValueError(f'{name} must be finite and nonnegative')
    frames = float(value) * scale
    if not math.isfinite(frames) or frames > np.iinfo(np.intp).max // 8:
        raise ValueError(f'{name} is too large for a stereo buffer')
    return round(frames)


def _stretch(take, rate, factor, count):
    # Keep each tempo stage inside WSOLA's useful 0.5..2 range. Both channels
    # pass through the same filter so a stereo recording stays synchronized.
    stages = max(1, math.ceil(abs(math.log2(factor))))
    tempo = factor ** (-1 / stages)
    filters = [f'atempo={tempo:.15g}'] * stages
    filters.append(f'atrim=end_sample={count}')
    # atempo needs look-ahead, even on a take shorter than one analysis window.
    # Mirror the end so a sustained note doesn't acquire a padded silent tail.
    guard = math.ceil(.15 * rate / min(factor, 1.))
    padded = np.pad(take, ((0, guard), (0, 0)), mode='reflect')
    result = subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error',
         '-f', 'f32le', '-ar', str(rate), '-ac', '2', '-i', 'pipe:0',
         '-filter_threads', '1', '-af', ','.join(filters), '-f', 'f32le', 'pipe:1'],
        input=padded.astype('<f4', copy=False).tobytes(), capture_output=True)
    if result.returncode:
        raise RuntimeError('FFmpeg stretch failed: ' + result.stderr.decode(errors='replace'))
    out = np.frombuffer(result.stdout, '<f4').reshape(-1, 2)
    if len(out) != count or not np.isfinite(out).all():
        raise RuntimeError(f'Invalid stretch output ({len(out)} of {count} frames)')
    return out.astype(np.float32, copy=True)


def _extend(take, start, end, extra, overlap):
    # One repeat contributes the loop length minus its overlap. The last
    # partial repeat crossfades into the equivalent suffix of the loop so
    # playback always runs straight into the original release.
    period = end - start - overlap
    repeats, remainder = divmod(extra, period)
    gain = (np.sin(np.linspace(0, np.pi/2, overlap)).astype(np.float32)[:, None]
            if overlap > 1 else np.array([[math.sqrt(.5)]], dtype=np.float32))
    seam = end - overlap
    outgoing = take[seam:end] * gain[::-1]
    out = np.empty((len(take) + extra, 2), dtype=np.float32)
    out[:seam] = take[:seam]
    pos = seam + repeats * period
    if repeats:
        cycles = out[seam:pos].reshape(repeats, period, 2)
        cycles[:, :overlap] = outgoing + take[start:start+overlap] * gain
        cycles[:, overlap:] = take[start+overlap:seam]
    if remainder:
        out[pos:pos+overlap] = outgoing + take[seam-remainder:end-remainder] * gain
        out[pos+overlap:] = take[end-remainder:]
    else:
        out[pos:] = take[seam:]
    return out


def prepare(audio, rate, *, start=0., stop=None, reverse=False, fade_in=0.,
            fade_out=0., stretch=1., sustain=None):
    """Return a new float32 stereo take. Times in seconds round to nearest frames.

    Trim to [start, stop), reverse if requested, then multiply the duration by
    stretch without transposing. Optional sustain is (loop_start, loop_end,
    extra_duration, crossfade), measured on that result. Pick a stable region
    with a positive overlap at most half its length. Equal-power overlaps can
    exceed the original peak. The original release follows the added frames.
    Linear edge fades run last and multiply where they overlap.
    """
    if (not isinstance(audio, np.ndarray) or audio.dtype != np.float32
            or audio.ndim != 2 or audio.shape[1] != 2 or not len(audio)
            or not np.isfinite(audio).all()):
        raise ValueError('Expected a nonempty, finite (frames, 2) float32 array')
    if isinstance(rate, bool) or not isinstance(rate, Integral) or rate <= 0:
        raise ValueError('Sample rate must be a positive integer')
    if not isinstance(reverse, (bool, np.bool_)):
        raise ValueError('reverse must be boolean')
    rate = int(rate)
    first = _frames('start', start, rate)
    last = len(audio) if stop is None else _frames('stop', stop, rate)
    if not first < last <= len(audio):
        raise ValueError('Trim must select at least one frame inside the recording')
    count = _frames('stretch', stretch, last - first)
    if not count:
        raise ValueError('stretch must leave at least one frame')
    extra = 0
    if sustain is not None:
        names = ('loop start', 'loop end', 'extra duration', 'crossfade')
        if not isinstance(sustain, (tuple, list)) or len(sustain) != 4:
            raise ValueError('sustain requires four times')
        lo, hi, extra, overlap = [_frames(k, v, rate) for k, v in zip(names, sustain)]
        if not lo < hi <= count or not 0 < 2 * overlap <= hi - lo:
            raise ValueError('Select a valid loop and a positive crossfade up to half its length')
    head = _frames('fade_in', fade_in, rate)
    tail = _frames('fade_out', fade_out, rate)
    if max(head, tail) > count + extra:
        raise ValueError('Fade exceeds the prepared take')

    take = audio[first:last]
    if reverse:
        take = take[::-1]
    if count != len(take):
        take = _stretch(take, rate, float(stretch), count)
    elif not extra:
        take = take.copy()
    if extra:
        take = _extend(take, lo, hi, extra, overlap)
    if head:
        take[:head] *= np.linspace(0, 1, head, dtype=np.float32)[:, None]
    if tail:
        take[-tail:] *= np.linspace(0, 1, tail, dtype=np.float32)[::-1, None]
    return take
