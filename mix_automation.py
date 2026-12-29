"""Time-varying, stereo-linked mastering EQ. Controls carry no audio or phase."""
from dataclasses import dataclass
from pathlib import Path
import numpy as np


def _validate_audio(x, rate):
    if (not isinstance(x, np.ndarray) or x.ndim != 2 or x.shape[1] != 2 or
            x.dtype.kind != 'f' or not np.isfinite(x).all() or
            not isinstance(rate, int) or not 8000 <= rate <= 384000):
        raise ValueError('Expected finite stereo floating point audio and an integer sample rate')


def _coordinates(axis, x):
    idx = np.interp(x, axis, np.arange(len(axis)))
    left = np.floor(idx).astype(np.intp)
    right = np.minimum(left + 1, len(axis)-1)
    return left, right, (idx-left).astype('f')


@dataclass(frozen=True)
class MixCurve:
    """Equalizer positions indexed by seconds and Hz.

    gains_db[t, f, 0:3] sets the mid gain, side gain and L/R difference.
    A positive third gain favors the right. Use identical mid and side
    gains for ordinary stereo EQ. All three may vary across the score.
    """
    times: np.ndarray
    hz: np.ndarray
    gains_db: np.ndarray

    def __post_init__(self):
        for attr in ('times', 'hz', 'gains_db'):
            a = np.array(getattr(self, attr), dtype='f' if attr=='gains_db' else 'd', copy=True)
            if not a.size or not np.isfinite(a).all():
                raise ValueError('Automation needs finite nonempty arrays')
            a.flags.writeable = False
            object.__setattr__(self, attr, a)
        for axis in [self.times, self.hz]:
            if axis.ndim != 1 or axis[0]<0 or np.any(np.diff(axis) <= 0):
                raise ValueError('Seconds and frequencies must be nonnegative and strictly increasing')
        g = self.gains_db
        if g.shape != (len(self.times), len(self.hz), 3):
            raise ValueError('Expected mid, side and balance values for each time and frequency')
        if np.any(g[:,:,:2] > 24) or np.any(g[:,:,:2] < -80) or np.any(abs(g[:,:,2]) > 24):
            raise ValueError('Use -80 to +24 dB per channel and at most 24 dB L/R difference')

    def save(self, path, *, compact=False):
        """Store controls only. Compact saves require an exact 0.01 dB grid."""
        if compact:
            units = np.rint(self.gains_db * 100).astype('<i2')
            if not np.array_equal(units.astype('f')/100, self.gains_db):
                raise ValueError('Round the mix to hundredths of a dB before compact export')
            # Each series of changes is independent. Keep low and high bytes
            # contiguous to make small, slow movements compress efficiently.
            units[1:] = np.diff(units, axis=0)
            packed = units.transpose(2, 0, 1).copy().view('u1')
            packed = packed.reshape(3, len(self.times), len(self.hz), 2)
            data = dict(centidb_deltas=packed.transpose(3, 0, 1, 2).copy())
        else:
            data = dict(gains_db=self.gains_db)
        with Path(path).open('wb') as f:
            np.savez_compressed(f, times=self.times, hz=self.hz, **data)

    @classmethod
    def load(cls, path):
        with np.load(path, allow_pickle=False) as data:
            keys = set(data.files)
            if keys == {'times','hz','gains_db'}:
                return cls(**data)
            if keys != {'times','hz','centidb_deltas'}:
                raise ValueError('Unrecognized mix automation format')
            times, hz, packed = data['times'], data['hz'], data['centidb_deltas']
            if packed.dtype != 'u1' or packed.shape != (2, 3, times.size, hz.size):
                raise ValueError('Invalid automation dimensions or encoding')
            deltas = packed.transpose(2, 3, 1, 0).copy().view('<i2')[...,0]
            units = np.cumsum(deltas, axis=0, dtype=np.int32)
            return cls(times, hz, units.astype('f')/100)

    def apply(self, audio, rate, *, window=8192, strength=1.):
        """Return an independent float32 mix, preserving duration and stereo timing.

        Controls interpolate in dB. The phase of each mid/side component
        stays with the performance. The output is not limited or normalized.
        """
        _validate_audio(audio, rate)
        if (type(window) is not int or not 256<=window<=65536 or window%8 or
                not isinstance(strength,(int,float)) or not 0 <= strength <= 1):
            raise ValueError('Use a window of 256–65536 frames divisible by 8 and strength 0–1')
        if self.hz[-1] > rate/2:
            raise ValueError('The last EQ frequency exceeds Nyquist')
        if not strength or not audio.size or not np.any(self.gains_db):
            return audio.astype('f', copy=True)

        half = window//2
        hop = window//8
        taper = np.hanning(window).astype('f')
        full = np.pad(audio.astype('f',copy=False), ((half, half+hop),(0,0)))
        y = np.zeros_like(full)
        normalization = np.zeros(len(full), 'f')
        squares = taper*taper
        positions = np.arange(0, len(audio)+hop, hop)
        ti,tj,tw = _coordinates(self.times, positions/rate)
        fi,fj,fw = _coordinates(self.hz, np.fft.rfftfreq(window, 1/rate))
        fw = fw[:,None]
        gain = self.gains_db
        for k in range(0,len(positions),32):
            sl = slice(k,k+32)
            at = positions[sl]
            frames = np.stack([full[i:i+window].T for i in at])
            spec = np.fft.rfft(frames*taper, axis=2)
            del frames
            a = gain[ti[sl]]
            v = a + (gain[tj[sl]]-a) * tw[sl,None,None]
            left = v[:,fi,:]
            settings = (left + (v[:,fj,:]-left)*fw) * (strength*np.log(10.)/20.)
            mid = .5*(spec[:,0]+spec[:,1]) * np.exp(settings[:,:,0])
            side = .5*(spec[:,0]-spec[:,1]) * np.exp(settings[:,:,1])
            balance = np.exp(settings[:,:,2]*.5)
            spec[:,0] = (mid+side)/balance
            spec[:,1] = (mid-side)*balance
            block = np.fft.irfft(spec, n=window, axis=2) * taper
            for i, chunk in zip(at,block):
                y[i:i+window] += chunk.T
                normalization[i:i+window] += squares

        sl = slice(half,half+len(audio))
        out = y[sl]/normalization[sl,None]
        if not np.isfinite(out).all():
            raise ValueError('Mix exceeded the available floating-point range')
        return out
