"""Build projected choir attacks and pitched tubular bells from verified single exercises.

Run python -B projected_voices.py CACHE. The directory contains the VocalSet11
arpeggios/belt WAVs for a, e and o, and VCSL Tubular Bells 1. Source paths
and hashes are in players/calls.json. See web/public/studio/credits.txt.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import wave

import numpy as np

from choir_banks import track
from orchestra_banks import pitch, RATE, save

VOWELS = {'a': 'Open ah', 'o': 'Oh', 'e': 'Eh'}


def samples(path, digest):
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f'Unexpected recording {path.name}')
    with wave.open(str(path), 'rb') as w:
        if w.getframerate() != RATE or w.getnchannels() not in (1, 2):
            raise ValueError(f'Unexpected format in {path.name}')
        raw = w.readframes(w.getnframes())
        if w.getsampwidth() == 2:
            x = np.frombuffer(raw, '<i2').astype('f') / 32768
        elif w.getsampwidth() == 3:
            x = np.frombuffer(raw, 'u1').reshape(-1, 3) @ np.array([1, 256, 65536], np.int32)
            x = ((x + 8388608) % 16777216 - 8388608).astype('f') / 8388608
        else:
            raise ValueError(f'Unexpected PCM width in {path.name}')
        return x.reshape(-1, w.getnchannels())


def single_vowels(x, name):
    """One detached sound per singer, vowel and register. Drop transitions."""
    singer = name.split('_')[0]
    art = VOWELS[name[-1]]
    times, notes, power, purity = track(x, hop=220)
    # Voices travel through a note on the way to the next one. Admit a
    # sample only with a sustained pitch centre and a single stable core.
    for root in (48, 52, 55, 60, 64, 67, 72):
        good = (abs(notes-root) < 1.48) & (purity > .54) & (power > max(power)*.006)
        mask = np.convolve(good.astype(int), np.ones(11), 'same') >= 7
        edges = np.diff(np.r_[False, mask, False].astype(int))
        regions = zip(np.flatnonzero(edges > 0), np.flatnonzero(edges < 0))
        best = None
        for a, b in regions:
            if b-a < 58:
                continue
            # Keep the sung onset if it follows silence. Trim connected
            # notes inside their pitch boundaries to exclude portamento.
            quiet = np.min(power[max(0, a-18):a+1]) < .009 * np.median(power[a:b])
            a += 0 if quiet else 4
            b = min(b-4, a+149)
            if b-a < 71 or np.mean(good[a:b]) < .91:
                continue
            keep = np.flatnonzero(good[a:b]) + a
            centre = np.median(notes[keep])
            median = np.median(power[keep])
            if abs(centre-root) > .84 or np.std(notes[keep]) > .68:
                continue
            if np.percentile(power[keep], 12) < median*.13:
                continue
            score = (b-a)*.006 + .24*quiet + .21*np.mean(purity[keep]) - .23*np.std(notes[keep])
            if best is None or score > best[0]:
                best = score, a, b, keep, centre, quiet
        if best is None:
            continue
        _, a, b, keep, centre, quiet = best
        lo = max(0, round((times[a]-(.034 if quiet else 0))*RATE))
        hi = round(times[b]*RATE)
        raw = x[lo:hi].copy()
        # Retain the irregular voice attack. Only taper the edges of a cut.
        fade = 180 if quiet else 560
        raw[:fade] *= np.sin(np.linspace(0, np.pi/2, fade))[:, None]**2
        tail = min(3900, len(raw)//5)
        raw[-tail:] *= np.sin(np.linspace(np.pi/2, 0, tail))[:, None]**2
        level = np.std(raw[:round(.32*RATE)])
        if level < .0008:
            continue
        trace = np.interp(np.linspace(lo, hi-1, 129)/RATE, times[keep], notes[keep])
        dev = (trace-centre)*100
        # A belted exercise may be nearer the adjacent semitone. Label the
        # actual pitch so Auto can choose the least transposed recording.
        natural = int(round(centre))
        yield raw, dict(root=natural, singer=singer, source=f'{name}_{root}', art=art,
                        onset=0, attack=0, level=round(float(20*np.log10(level)), 3),
                        cents=round(float(centre-natural)*100, 2),
                        spread=round(float(np.ptp(np.percentile(dev, [10, 90]))*.5), 2),
                        trace=np.clip(np.rint(dev), -155, 155).astype(int).tolist(),
                        treble=-20, fundamental=0, oneShot=True)


def bell(x, name):
    # Strike pitch is defined by the bell, not the loudest inharmonic partial.
    # Preserve the stereo field, mechanical sound and free decay.
    loud = np.max(abs(x), axis=1)
    start = max(0, int(np.argmax(loud > loud.max()*.016))-round(.012*RATE))
    raw = x[start:start+8*RATE].copy()
    if len(raw) < RATE//2:
        raise ValueError(f'Short bell sample {name}')
    raw[:66] *= np.linspace(0, 1, 66)[:, None]
    tail = min(round(.87*RATE), len(raw)//4)
    raw[-tail:] *= np.linspace(1, 0, tail)[:, None]**2
    level = np.std(raw[:round(.52*RATE)])
    art = 'Soft' if name.split('_')[2].startswith('p') else 'Strong'
    return raw, dict(root=pitch(name), source=name, art=art,
                     onset=0, attack=0, level=round(float(20*np.log10(level)), 3),
                     cents=0, spread=0, treble=-12, fundamental=0, oneShot=True)


def build(cache):
    sources = json.loads(Path(__file__).with_name('players').joinpath('calls.json').read_bytes())
    voices, bells = {}, []
    for source, checksum in sorted(sources.items()):
        p = cache/Path(source).name
        x = samples(p, checksum)
        if p.name.startswith('chimes_'):
            bells.append(bell(x, p.stem))
        else:
            for audio, meta in single_vowels(x, p.stem):
                key = meta['singer'], meta['root'], meta['art']
                if key not in voices or len(audio) > len(voices[key][0]):
                    voices[key] = audio, meta
    if len(bells) != 18 or len(voices) < 100:
        raise ValueError('Incomplete bank')
    save({'choirbelt': list(voices.values()), 'tubular': bells})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    build(parser.parse_args().cache)
