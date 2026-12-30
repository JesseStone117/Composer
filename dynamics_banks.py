"""Build the optional Studio dynamics families from attributed single-note recordings.

The cache is offline input. Never extract a tar path, follow archive links, or
accept arbitrary file names from an index. All new banks are additive.
"""
import argparse
from collections import defaultdict
import csv
import hashlib
import io
import json
import math
from pathlib import Path
import re
import struct
import tarfile
import wave

import numpy as np

from studio_banks import DEST, RATE, pack
from collect_dynamics import require

VOWELS = {'a': 'Ah', 'o': 'Oh', 'u': 'Oo', 'e': 'Eh', 'i': 'Ee'}
TONES = ('pp', 'mf', 'ff')
SOURCE = Path(__file__).with_name('players') / 'dynamics.json'
INDEX = DEST / 'dynamic-index.js'
BATCHES = {'voices': ('choirflow', 'choirrise'), 'iowa': ('iowaviolin', 'iowacello')}
SOL = {'Vn': 'solviolin', 'Va': 'solviola', 'Vc': 'solcello', 'Cb': 'solbass',
       'Hn': 'solhorn', 'Tbn': 'soltrombone', 'TpC': 'soltrumpet', 'BTb': 'soltuba',
       'Bn': 'solbassoon', 'Fl': 'solflute', 'Ob': 'soloboe', 'ClBb': 'solclarinet',
       'ASax': 'solsax', 'Acc': 'solaccordion'}
BATCHES['sol'] = tuple(SOL.values())


def pin(cache, batch, initial=False):
    paths = {'voices': sorted(cache.glob('*_long_*.wav')),
             'iowa': sorted(cache.glob('*.mono.aif')),
             'bridges': sorted(cache.glob('MTG-*.mp3')),
             'sol': [cache/'TinySOL.tar.gz', cache/'TinySOL_metadata.csv']}[batch]
    require(len(paths) == {'voices': 299, 'iowa': 33, 'sol': 2, 'bridges': 6}[batch], 'Incomplete '+batch)
    record = {}
    for path in paths:
        require(path.resolve() == path, 'Unexpected file in cache')
        with path.open('rb') as f:
            record[path.name] = hashlib.file_digest(f, 'sha256').hexdigest()
    pins = json.loads(SOURCE.read_bytes()) if SOURCE.exists() else {}
    if initial and batch not in pins:
        pins[batch] = record
        SOURCE.write_text(json.dumps(pins, indent=2, sort_keys=True)+'\n', encoding='ascii')
    require(pins.get(batch) == record, 'Verify input checksums for '+batch)


def pcm(b):
    with wave.open(io.BytesIO(b), 'rb') as w:
        require(w.getsampwidth() == 2 and w.getframerate() == RATE, 'Expected 16-bit 44.1 kHz')
        x = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(float)/32768.
        return x.reshape(-1, w.getnchannels()).mean(axis=1)


def aiff(path):
    data = path.read_bytes()
    require(data[:4] == b'FORM' and data[8:12] == b'AIFF', 'Expected AIFF')
    pos, frames = 12, None
    while pos+8 <= len(data):
        key, size = struct.unpack_from('>4sI', data, pos)
        pos += 8
        if key == b'COMM':
            channels, frames, width = struct.unpack_from('>HIH', data, pos)
            require(channels == 1 and width == 16 and data[pos+8:pos+12] == b'\x40\x0e\xac\x44',
                    'Expected 16-bit mono 44.1 kHz AIFF')
        if key == b'SSND' and frames is not None:
            offset = struct.unpack_from('>I', data, pos)[0]
            require(frames*2+offset+8 <= size, 'Truncated sample')
            return np.frombuffer(data, dtype='>i2', count=frames, offset=pos+8+offset).astype(float)/32768.
        pos += size+(size & 1)
    raise ValueError('No AIFF data')


def highpass(x, hz):
    # Flat from the lowest fundamental up. Iowa files can have more subsonic
    # energy than bowed sound. Remove it before measuring dynamics and pitch.
    n = len(x)
    y = np.fft.rfft(x)
    k = int(hz*n/RATE)
    y[:k] *= np.sin(np.clip(np.arange(k)/max(k, 1)*2-1, 0, 1)*np.pi/2)**2
    return np.fft.irfft(y, n)


def note_hz(p):
    return 440*2**((p-69)/12)


def smooth(a, n):
    win = np.hanning(n)
    m = n//2
    return np.convolve(np.pad(a, (m, m), mode='edge'), win/win.sum(), 'valid')[:len(a)]


def spans(mask):
    edges = np.diff(np.r_[False, mask, False].astype('i'))
    return zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1))


def level(x):
    a = x[:len(x)//441*441].reshape(-1, 441)
    return 10*np.log10(np.mean(a*a, axis=1)+1e-16)


def periodic(x, low, high, hop=441):
    # Normalized difference at the expected period. A local parabolic peak
    # avoids quantizing high strings to integer sample periods.
    size = 2048 if low >= 42 else 4096
    pad = np.pad(x, (size//2, size//2), mode='reflect')
    frames = np.lib.stride_tricks.sliding_window_view(pad, size)[::hop]
    first = max(3, int(RATE/note_hz(high)))
    last = math.ceil(RATE/note_hz(low))
    norm = []
    for i in range(0, len(frames), 100):
        f = frames[i:i+100]
        fourier = np.fft.rfft(f, 2*size)
        corr = np.fft.irfft(abs(fourier)**2)[:, first-1:last+2]
        power = np.cumsum(f*f, axis=1)
        d = np.arange(first-1, last+2)
        denom = power[:, -1:] - power[:, d-1] + power[:, size-d-1]
        norm.append(2*corr / (denom+1e-14))
    y = np.concatenate(norm)
    mid = y[:, 1:-1]
    peak = (mid > y[:, :-2]) & (mid >= y[:, 2:])
    # Prefer the shortest near-optimal cycle, avoiding octave drops in vowels.
    candidates = np.where(peak, mid, -2.)
    k = 1+np.argmax(candidates >= (np.max(candidates, axis=1, keepdims=True)-.035), axis=1)
    ix = np.arange(len(y))
    a, b, c = y[ix, k-1], y[ix, k], y[ix, k+1]
    shift = np.clip((a-c)*.5/np.minimum(-1e-10, a+c-2*b), -.5, .5)
    midi = 69+12*np.log2(RATE/(440*(first-1+k+shift)))
    return midi, candidates[ix, k-1]


def describe(x, p, source, *, tier=None, pair=None, singer=None, swell=False, attack=0):
    if len(x) < .64*RATE:
        return
    x = x[:7*RATE].copy()
    x[:256] *= np.linspace(0, 1, 256)
    x[-512:] *= np.linspace(1, 0, 512)
    freq, confidence = periodic(x, p-2.5, p+2.5)
    loud = level(x)
    k = len(loud)
    freq, confidence = freq[:k], confidence[:k]
    reliable = (confidence > .46) & (abs(freq-p) < 2.0) & (loud > max(loud)-30)
    if reliable.sum() < k*.38:
        return
    median = np.median(freq[reliable])
    if abs(median-p) > .64:
        return
    dev = 100*(np.interp(np.arange(k), np.flatnonzero(reliable), freq[reliable])-median)
    dev = smooth(np.clip(dev, -140, 140), 5)
    spread = (np.percentile(dev, 90)-np.percentile(dev, 10))/2
    spectrum = abs(np.fft.rfft(x*np.hanning(len(x))))**2
    f = np.fft.rfftfreq(len(x), 1/RATE)
    fundamental = np.sqrt(spectrum[abs(f-note_hz(median)) < .085*note_hz(median)].sum()/spectrum.sum())
    treble = 10*np.log10(spectrum[f > 2600].sum()/spectrum.sum()+1e-10)
    meta = dict(root=int(p), source=source, onset=0, attack=attack,
                level=round(float(10*np.log10(np.mean(x*x))), 3),
                cents=round(float((median-p)*100), 2), spread=round(float(spread), 2),
                fundamental=round(float(fundamental), 3), treble=round(float(treble), 2),
                trace=np.rint(dev).astype(int).tolist())
    if tier is not None:
        meta.update(tier=tier, pair=pair)
    if singer:
        meta.update(singer=singer)
    if swell:
        body = smooth(loud, 47)
        crest = int(body.argmax())
        left = float(body[crest]-np.percentile(body[:max(1, k//4)], 35))
        right = float(body[crest]-np.percentile(body[-max(1, k//4):], 35))
        if not .14*k <= crest <= .87*k or min(left, right) < 3.25:
            return
        meta.update(apex=round(crest/k, 5), rise=round(left, 2), fall=round(right, 2))
    quality = (np.mean(reliable) + np.median(confidence[reliable])*.6
               - .0038*spread - .0015*abs(meta['cents']) + .035*min(k/100, 3))
    return x[:, None], meta, float(quality)


def voice_files(cache):
    for path in sorted(cache.glob('*_long_*.wav')):
        who, _, style, vowel = path.stem.split('_')
        x = padded_filter(pcm(path.read_bytes()), 84)
        f, conf = periodic(x, 43, 82)
        loud = level(x)
        f, conf = f[:len(loud)], conf[:len(loud)]
        swell = style == 'messa'
        for p in ([48, 60, 65] if who[0] == 'm' else [60, 72, 77]):
            voiced = (abs(f-p) < 2.2) & (conf > .53)
            if voiced.sum() < 82:
                continue
            peak = np.percentile(loud[voiced], 95)
            keep = voiced & (loud > peak-(32 if swell else 19))
            intervals = list(spans(smooth(keep.astype(float), 31) > .39))
            if not intervals:
                continue
            a, b = max(intervals, key=lambda edge: edge[1]-edge[0])
            if b-a < (136 if swell else 120):
                continue
            if swell:
                a, b = max(0, a-3), min(len(loud), b+4)
            else:
                a += 5
                b = min(a+254, b-6)
            key = f'{who}_{vowel}_{p}'
            take = describe(x[a*441:b*441], p, path.stem+'_'+str(p), singer=who,
                            pair=key, tier=None if swell else int(style == 'forte'), swell=swell)
            if take:
                yield (who, vowel, p), style, take


def voices(cache):
    pool = defaultdict(dict)
    for key, style, take in voice_files(cache):
        pool[key][style] = take
    # Auditionable groups, rather than independently sorted loud and soft
    # samples. A singer may never be silently exchanged during a crescendo.
    for voice, types in [('choirflow', ('pp', 'forte')), ('choirrise', ('messa',))]:
        layers = []
        for vowel, name in VOWELS.items():
            rows = []
            for register, roots in [('m', [48, 60, 65]), ('f', [60, 72, 77])]:
                names = {w for w, v, p in pool if v == vowel and w.startswith(register)}
                def rank(singer):
                    scores = []
                    for pitch in roots:
                        v = pool.get((singer, vowel, pitch), {})
                        if all(k in v for k in types):
                            scores.append(min(v[k][2] for k in types))
                    return -sum(scores), singer
                order = sorted(names, key=rank)
                for pitch in roots:
                    choices = []
                    for i, singer in enumerate(order):
                        v = pool.get((singer, vowel, pitch), {})
                        if not all(k in v for k in types):
                            continue
                        quality = min(v[k][2] for k in types)
                        if types[0] == 'messa':
                            m = v['messa'][1]
                            quality += .009*min(20, m['rise'], m['fall'])
                        choices.append((quality-.065*i, singer, v))
                    for _, singer, v in sorted(choices, reverse=True)[:5]:
                        for k in types:
                            x, meta, _ = v[k]
                            rows.append((x, meta))
            require(len(rows) >= 5, 'Not enough independent singers for '+name)
            layers.append((name, rows))
        yield voice, layers


def padded_filter(x, hz):
    length = 1 << (len(x)-1).bit_length()
    return highpass(np.pad(x, (0, length-len(x))), hz)[:len(x)]


def held(x, pitch, name, key, tier, limit):
    # Retain the rosin or air at the very start and loop only in the body.
    levels = smooth(level(x), 13)
    a, b = max(spans(levels > np.percentile(levels, 85)-21),
               key=lambda pair: pair[1]-pair[0], default=(0, 0))
    if b-a < 78:
        return
    rise = np.flatnonzero(levels[a:b] >= np.percentile(levels[a:b], 60)-5)
    delay = min(215, int((rise[0] if len(rise) else 0)*10+20))
    start = max(0, a-2)*441
    take = x[start:min((b-3)*441, start+int(limit*RATE))]
    return describe(take, pitch, name, tier=tier, pair=key, attack=delay)


def complete(instrument, pool, step, double=False):
    by_root = defaultdict(list)
    for (p, string), rows in pool.items():
        if all(rows.get(t) for t in TONES):
            quality = min(rows[t][2] for t in TONES)
            by_root[p].append((quality, string, rows))
    pitches = sorted(by_root)
    require(len(pitches) >= 5, 'Insufficient range for '+instrument)
    desired = set(range(min(pitches), max(pitches)+1, step)) | {max(pitches)}
    selected = sorted({min(pitches, key=lambda p: abs(p-d)) for d in desired})
    output = []
    for p in selected:
        for _, _, rows in sorted(by_root[p], reverse=True)[:2 if double else 1]:
            for t in TONES:
                x, meta, _ = rows[t]
                output.append((x, meta))
    print(instrument, selected, len(output)//3, 'complete sets', flush=True)
    return [(('Arco' if double else 'Sustain')+' · pp / mf / ff', output)]


def iowa(cache):
    for instrument, key in [('Violin', 'iowaviolin'), ('Cello', 'iowacello')]:
        pool = defaultdict(dict)
        for path in sorted(cache.glob(instrument+'*.mono.aif')):
            _, _, t, string, interval, _, _ = path.name.split('.')
            start = 12*(1+int(interval[1]))+'C D EF G A B'.index(interval[0])
            x = padded_filter(aiff(path), note_hz(start)*.91)
            levels = smooth(level(x), 19)
            spans_in_file = [(a, b) for a, b in spans(levels > np.percentile(levels, 93)-27)
                             if b-a >= 66]
            for i, (a, b) in enumerate(spans_in_file):
                # Verify the sounding pitch independently of the file name.
                audio = x[max(0, a-5)*441:min(len(levels), b+5)*441]
                center = start+i
                midi, conf = periodic(audio, center-3.5, center+3.5, 882)
                if not (conf > .57).any():
                    continue
                p = int(round(np.median(midi[conf > .57])))
                if abs(p-center) > 2:
                    continue
                take = held(audio, p, f'Iowa_{instrument}_{string}_{p}_{t}',
                            f'{string}_{p}', TONES.index(t)/2, 3.55)
                if take:
                    pool[p, string][t] = take
        yield key, complete(key, pool, 2, True)


def sol(cache):
    groups = defaultdict(dict)
    with (cache/'TinySOL_metadata.csv').open(encoding='utf-8-sig') as f:
        for row in csv.DictReader(f):
            instrument = row['Instrument (abbr.)']
            pitch = int(row['Pitch ID'])
            if instrument in SOL and pitch <= 100 and row['Dynamics'] in TONES:
                groups[instrument, pitch, row['Instance ID']][row['Dynamics']] = row['Path']
    # Do not unpack a gigabyte to disk. Read bounded PCM members by exact
    # name from the independently verified, pinned 6.0 metadata table.
    names = {path: (k, p, instance, t) for (k, p, instance), g in groups.items()
             if len(g) == 3 for t, path in g.items()}
    pools = defaultdict(lambda: defaultdict(dict))
    with tarfile.open(cache/'TinySOL.tar.gz', 'r|gz') as tar:
        for entry in tar:
            path = entry.name.removeprefix('./')
            if path not in names:
                continue
            k, p, string, t = names[path]
            require(entry.isfile() and 0 < entry.size <= 6000000, 'Unexpected TinySOL file')
            step = 3 if k != 'Acc' else 5
            if p % step and p not in (55, 100, 28, 31, 34, 50, 58, 77, 91, 98):
                continue
            if k == 'Acc' and string not in ('0', '1'):
                continue
            x = padded_filter(pcm(tar.extractfile(entry).read()), note_hz(p)*.82)
            key = f'{k}_{p}_{string}'
            take = held(x, p, 'SOL_'+key+'_'+t, key, TONES.index(t)/2, 4.15)
            if take:
                pools[k][p, string][t] = take
    for k, bank in SOL.items():
        yield bank, complete(bank, pools[k], 3 if k != 'Acc' else 5, k in ('Vn', 'Va', 'Vc', 'Cb'))


def write_banks(batches):
    files = json.loads((DEST/'banks.json').read_bytes())
    header = '// Generated by dynamics_banks.py from isolated notes.\nexport const dynamicLayers='
    labels = json.loads(INDEX.read_text('utf-8').split(header)[1]) if INDEX.exists() else {}
    for voice, groups in batches:
        art, rows = [], []
        for i, (name, items) in enumerate(groups):
            names = [m['source'] for _, m in items]
            require(0 < len(set(names)) == len(names) <= 256, voice+' sample count')
            art.append(dict(name=name, roots=sorted({m['root'] for _, m in items}), shot=False, takes=names))
            rows.extend((x, dict(m, layer=i, art=name)) for x, m in items)
        require(sum(x.size*2 for x, m in rows) < 94*1024**2, 'Split '+voice)
        labels[voice] = art
        files[voice] = pack(voice, rows)
    (DEST/'banks.json').write_text(json.dumps(files, indent=2)+'\n', encoding='ascii')
    INDEX.write_text(header+json.dumps(labels, sort_keys=True, indent=1)+'\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('batch', choices=BATCHES)
    parser.add_argument('--pin-new-sources', action='store_true')
    args = parser.parse_args()
    cache = args.cache.absolute()
    require(cache.resolve() == cache, 'Use a physical cache folder')
    pin(cache, args.batch, args.pin_new_sources)
    write_banks(globals()[args.batch](cache))


if __name__ == '__main__':
    main()
