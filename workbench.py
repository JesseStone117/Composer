"""Manual scoring tools. The writer supplies both versions of every phrase."""
from copy import deepcopy
from dataclasses import dataclass
import re
import subprocess

import imageio_ffmpeg
import numpy as np

RATE = 44100


def pitch(name):
    """MIDI note number, scientific pitch notation with C4 = 60, or '-' for a rest."""
    if name == '-' or name == 0:
        return 0
    if isinstance(name, int) and 1 <= name <= 127:
        return name
    m = re.fullmatch(r'([A-G])([#b]?)(-?\d+)', str(name))
    if m:
        letter, accidental, octave = m.groups()
        n = 12 * (int(octave) + 1) + 'C D EF G A B'.index(letter) + {'':0, '#':1, 'b':-1}[accidental]
        if 1 <= n <= 127:
            return n
    raise ValueError(f'Invalid pitch {name!r}')


@dataclass(frozen=True)
class Phrase:
    """One handwritten melody with independent timing and accents for each statement."""
    notes: tuple

    def __init__(self, *notes):
        if not notes:
            raise ValueError('Supply at least one note')
        object.__setattr__(self, 'notes', tuple(pitch(n) for n in notes))

    def score(self, lengths, *, accents=None, transpose=0, span=None):
        if accents is None:
            accents = [1.] * len(self.notes)
        if not len(self.notes) == len(lengths) == len(accents):
            raise ValueError('Give each pitch one duration and one accent')
        if any(not np.isfinite(x) or x <= 0 for x in lengths):
            raise ValueError('Note lengths must be positive')
        if any(not np.isfinite(x) or x < 0 for x in accents):
            raise ValueError('Accents must be nonnegative')
        scale = 1 if span is None else span / sum(lengths)
        if not np.isfinite(scale) or scale <= 0:
            raise ValueError('Invalid phrase span')
        if not isinstance(transpose, int) or any(n and not 1 <= n+transpose <= 127 for n in self.notes):
            raise ValueError('Transposition outside MIDI range')
        return [(n+transpose if n else 0, d*scale, a) for n,d,a in zip(self.notes,lengths,accents)]


@dataclass
class Take:
    audio: list
    log: list


class Session:
    """Play unedited parts once. Hold alternate performances apart until print time.

    Each callback receives the same live orchestra and can play several instruments.
    The original performance advances the random sequence for the backing. A rewrite
    has its own copy so even a much longer melody cannot change unrelated players.
    """
    def __init__(self, orchestra):
        self.engine = orchestra
        self.pairs = {}
        self._ranges = []
        self._printed = False

    def _state(self):
        e = self.engine
        return deepcopy(e.rng.bit_generator.state), dict(e.counts)

    def _restore(self, state):
        self.engine.rng.bit_generator.state = state[0]
        self.engine.counts = dict(state[1])

    def _capture(self, write):
        e = self.engine
        source, length, audio = e.sink, len(e.log), []
        e.sink = lambda k, i, y, send: audio.append((k, i, y, send))
        try:
            write(e)
            return Take(audio, e.log[length:])
        finally:
            e.sink = source
            del e.log[length:]

    def compare(self, name, original, revision):
        if self._printed or name in self.pairs:
            raise ValueError(f'Session is closed or cue name already used: {name}')
        initial = self._state()
        try:
            a = self._capture(original)
            after = self._state()
            self._restore(initial)
            b = self._capture(revision)
        except Exception:
            self._restore(initial)
            raise
        self._restore(after)
        # Preserve take selection in legacy scores that alternate by event count.
        self._ranges.append((len(self.engine.log),name))
        self.engine.log.extend(a.log)
        self.pairs[name] = (a,b)

    def window(self, start, seconds, version='B', *, solo=False, cues=None):
        """Hear a selection pre-master, with room tails and an optional common backing."""
        import rooms
        if self._printed:
            raise ValueError('Audition before commit')
        if version not in ('A','B'):
            raise ValueError('Choose A or B')
        e = self.engine
        at, count = round(start*RATE), round(seconds*RATE)
        if at < 0 or count < 1 or at+count > len(e.dry):
            raise ValueError('Window outside the score')
        lo, hi = max(0, at-3*RATE), min(len(e.dry),at+count+4096)
        dry, hall, voices = (np.zeros_like(x[lo:hi]) if solo else x[lo:hi].copy()
                             for x in (e.dry,e.send,e.voices))
        names = self.pairs.keys() if cues is None else tuple(cues)
        if set(names)-self.pairs.keys():
            raise KeyError('Unknown cue')
        for name, pair in self.pairs.items():
            if solo and name not in names:
                continue
            take = pair[int(version=='B' and name in names)]
            for k, i, audio, send in take.audio:
                x, y = max(i, lo), min(i+len(audio), hi)
                if x >= y:
                    continue
                part = audio[x-i:y-i]
                dry[x-lo:y-lo] += part
                bus = voices if e.room_bus(k) is e.voices else hall
                bus[x-lo:y-lo] += part*send
        return rooms.mix(dry,hall,voices)[at-lo:at-lo+count].copy()

    def commit(self, choices=None):
        """Install one selected take per cue. Unspecified cues use the revision."""
        if self._printed:
            raise ValueError('Already committed')
        choices = choices or {}
        if set(choices)-self.pairs.keys() or any(v not in ('A','B') for v in choices.values()):
            raise ValueError('Select A or B on known cues only')
        for i, name in reversed(self._ranges):
            a,b = self.pairs[name]
            take = a if choices.get(name)=='A' else b
            for args in take.audio:
                self.engine.place(*args)
            self.engine.log[i:i+len(a.log)] = take.log
        self._printed = True
        return self.engine


def audition(path, clips, credits):
    """Make a stereo MP3 with matched RMS, short edge fades and a gap between takes."""
    ready = []
    for clip in clips:
        y = clip.copy()
        if not y.size or not np.isfinite(y).all() or y.std() < 1e-8:
            raise ValueError('An audition clip is silent or invalid')
        head, tail = min(1400,len(y)), min(7700,len(y))
        y[:head] *= np.linspace(0,1,head)[:,None]
        y[-tail:] *= np.linspace(1,0,tail)[:,None]
        ready.extend([y/y.std(),np.zeros((round(.4*RATE),2),'f')])
    mix = np.concatenate(ready[:-1])
    mix *= min(.126,.81/abs(mix).max())
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y',
                    '-f','f32le','-ar',str(RATE),'-ac','2','-i','-',
                    '-metadata','comment='+credits,'-b:a','320k',str(path)],
                   input=mix.astype('<f4').tobytes(),check=True)


def compare_masters(path, first, second, passages, credits):
    """Alternate passages from two local masters. Each pair has its own loudness match."""
    clips=[]
    for start,seconds in passages:
        if start<0 or seconds<=0:
            raise ValueError('Invalid passage')
        for master in (first,second):
            data=subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(),'-loglevel','error',
                    '-ss',str(start),'-i',str(master),'-t',str(seconds),
                    '-ar',str(RATE),'-ac','2','-f','f32le','-'])
            clip=np.frombuffer(data,'<f4').reshape(-1,2)
            if abs(len(clip)-round(seconds*RATE))>4:
                raise ValueError(f'Passage extends past {master}')
            clips.append(clip)
    audition(path,clips,credits)
