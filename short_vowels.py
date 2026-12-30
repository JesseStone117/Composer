"""Short, spoken-length vowel attacks cut from isolated VocalSet long tones.

The existing sustain bank stays intact. This bank keeps each recorded intake,
initial pitch inflection and vowel onset for detached or accented singing.
"""
from pathlib import Path
import json
import numpy as np

from orchestra_banks import RATE, load
from choir_banks import track

VOWELS = {'forte_a':'Open ah', 'forte_o':'Oh', 'forte_e':'Eh', 'straight_u':'Oo'}


def attacks(x, name):
    art = VOWELS[name.split('_long_')[1]]
    # Use a 5 ms pitch trace through the transient. Detect the broad
    # envelope at 10 ms, like the neighbouring sustained articulations.
    tf, pf, ef, cf = track(x, hop=220)
    t, pitch, power, clarity = (v[::2] for v in (tf, pf, ef, cf))
    # A fresh attack must follow a real break in vocal energy. Reject a
    # continuous slide between the registers of the same long tone.
    active = (power > power.max() * .00046) & (clarity > .49)
    voiced = np.convolve(active.astype(int), np.ones(7), 'same') >= 4
    edges = np.diff(np.r_[False, voiced, False].astype(int))
    taken = set()
    for a,b in zip(np.flatnonzero(edges > 0), np.flatnonzero(edges < 0)):
        if b-a < 65:
            continue
        centre = np.median(pitch[a+11:a+43])
        key = int(round(centre))
        if not 43 <= key <= 81 or key in taken:
            continue
        if np.percentile(np.abs(pitch[a+10:a+45]-centre), 90) > 1.9:
            continue
        # Reject the continuation of a different note, or a false low-energy
        # detection midway through a sustained vowel.
        pre = power[max(0, a-8):a]
        if len(pre) and pre.min() > .007 * np.max(power[a:a+27]):
            continue
        lo = max(0,round((t[a]-.045)*RATE))
        hi = min(len(x),round((t[a]+.594)*RATE))
        raw = x[lo:hi].copy()
        raw[:120] *= np.linspace(0,1,120)[:,None]
        raw[-5100:] *= np.linspace(1,0,5100)[:,None]**2
        # Only normalise the attack. A crescendo late in the recording
        # must not determine the strength of the first syllable.
        rms = np.std(raw[round(RATE*.055):round(RATE*.264)])
        if rms < .00045:
            continue
        valid = ((ef > ef.max() * .00046) & (cf > .49) & (abs(pf-centre) < 2.4)
                 & (tf >= t[a]) & (tf <= t[a]+.60))
        if np.count_nonzero(valid) < 50:
            continue
        positions = np.linspace(lo, hi-1, 129)/RATE
        trace = (np.interp(positions, tf[valid], pf[valid])-centre)*100
        spread = np.ptp(np.percentile(trace, [10,90]))*.5
        taken.add(key)
        yield raw, dict(root=key, source=f'{name}_onset_{key}', singer=name.split('_')[0],
                        art=art, onset=0, attack=0, level=round(float(20*np.log10(rms)),3),
                        cents=round(float(100*(centre-key)),2), spread=round(float(spread),2),
                        trace=np.clip(np.rint(trace),-195,195).astype(int).tolist(),
                        treble=-20, fundamental=0, oneShot=True)


def short_vowels():
    sources = {}
    for file in ['vowels.json', 'entrances.json']:
        sources.update(json.loads((Path('players')/file).read_bytes()))
    result = []
    for path,record in sorted(sources.items()):
        name = Path(path).stem
        if name.split('_long_')[1] in VOWELS:
            result.extend(attacks(load(path,record[-1]),name))
    return {'choirshort': result}


if __name__ == '__main__':
    from orchestra_banks import save
    save(short_vowels())
