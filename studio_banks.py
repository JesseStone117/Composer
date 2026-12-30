"""Pack verified individual VSCO notes and measured rooms for the shared Studio renderer."""
from hashlib import sha256
import json
from pathlib import Path
import struct
import numpy as np

RATE = 44100
DEST = Path('web/public/studio')
# Only CC0 orchestral notes. The hall is distributed with its attribution.
VOICES = {'violin': 'solo', 'harp': 'p', 'flute': 'flute', 'cello': 'c',
          'oboe': 'reed', 'horn': 'horn'}


def profile(x, pitch, plucked=False):
    """Estimate sustained pitch from partials, preserving within-note movement.

    Return cents *above* the intended note. Check against the score pitch so
    an erroneous root in a library never becomes an octave-sized correction.
    """
    mono = x.mean(axis=1, dtype=np.float64)
    block = 441
    rms = np.sqrt(np.mean(mono[:len(mono)//block*block].reshape(-1, block)**2, axis=1))
    top = np.percentile(rms[:160], 94)
    if top < 1e-6:
        raise ValueError('Inaudible sample')
    onset = max(0, int(np.argmax(rms > .06*top))-1)
    attack = max(0, int(np.argmax(rms > .55*top))-onset)
    # Several periods per frame for low notes. A short window follows vibrato.
    root = 440 * 2**((pitch-69)/12)
    n = 8192 if root < 170 else 4096
    cents = np.arange(-72., 73.)
    harmonics = np.arange(1, 9)
    freqs = root * 2**(cents[:, None]/1200) * harmonics
    grid = np.fft.rfftfreq(32768, 1/RATE)
    t = np.hanning(n)
    offsets, ratios, colours = [], [], []
    start = (onset+attack+5)*block
    for i in range(start, min(len(mono)-n, start+(85 if plucked else 300)*block), block*5):
        y = mono[i:i+n]
        if np.std(y) < .065*top:
            continue
        mag = np.abs(np.fft.rfft(t*y, n=32768))
        bands = np.interp(freqs, grid, mag)
        strength = np.sum(bands**1.5 / harmonics**.6, axis=1)
        idx = int(np.argmax(strength))
        offsets.append(cents[idx])
        b = bands[idx]
        ratios.append(b[0] / (np.linalg.norm(b)+1e-10))
        colours.append(10*np.log10(1e-12+np.sum(mag[grid > 2600]**2) / np.sum(mag**2)))
    if not offsets or abs(np.median(offsets)) >= 66:
        raise ValueError(f'Check root or recording for pitch {pitch}')
    spread = np.subtract(*np.percentile(offsets, [90, 10]))/2
    return dict(root=pitch, cents=round(float(np.median(offsets)), 2),
                spread=round(float(spread), 2), attack=attack*10,
                onset=onset*block, level=round(float(20*np.log10(top)), 3),
                fundamental=round(float(np.median(ratios)), 3),
                treble=round(float(np.median(colours)), 2))


def pack(name, takes):
    header = {'format': 1, 'voice': name, 'rate': RATE, 'takes': []}
    pcm = bytearray()
    for x, meta in takes:
        scale = np.max(abs(x)) / 32760
        if not (0 < scale < 1 and x.ndim == 2 and x.shape[1] in (1,2)):
            raise ValueError('Bad bank entry')
        if x.shape[1]==1:
            meta=dict(meta,channels=1)
        header['takes'].append(dict(meta, frames=len(x), scale=float(scale)))
        pcm.extend(np.rint(x/scale).astype('<i2').tobytes())
    info = json.dumps(header, separators=(',', ':')).encode('ascii')
    path = DEST / (name+'.bin')
    data = struct.pack('<I', len(info))+info+pcm
    path.write_bytes(data)
    print(name, len(data), sha256(data).hexdigest()[:16], flush=True)
    return {'bytes': len(data), 'sha256': sha256(data).hexdigest()}


def main():
    from ensemble import Ensemble
    import rooms
    from stage import sample
    library = Ensemble(1).library
    extra = json.loads(Path('players/studio.json').read_bytes())
    manifest = {**json.loads(Path('samples.json').read_bytes()),
                **json.loads(Path('players/manifest.json').read_bytes()), **extra}
    for item in extra:
        path = Path(item)
        if 'LLVln' in item:
            key, pitch, octave = 'solo', path.stem.split('_')[2], 1
        elif 'KSHarp' in item:
            key, pitch, octave = 'p', path.stem.split('_')[1], 1
        else:
            key, pitch, octave = 'flute', path.stem.split('_')[2], 2
        midi = 12*(int(pitch[-1])+octave)+'C D EF G A B'.index(pitch[0])
        library[key].append((midi, path))

    def verify(file, repo):
        source, _, _, digest = manifest[file.as_posix()]
        if source != repo or sha256(file.read_bytes()).hexdigest() != digest:
            raise ValueError(f'Verify source and checksum for {file}')

    DEST.mkdir(exist_ok=True)
    index = json.loads((DEST/'banks.json').read_bytes()) if (DEST/'banks.json').exists() else {}
    for voice, key in VOICES.items():
        takes = []
        for root, path in sorted(library[key]):
            verify(path, 'sgossner/VSCO-2-CE')
            x = sample(path)[:RATE*6].copy()
            meta = profile(x, root, voice=='harp')
            if voice == 'violin' and path.stem.endswith('_f'):
                meta['layer'] = 1
            x[-4410:] *= np.linspace(1, 0, 4410)[:, None]
            takes.append((x, meta))
        index[voice] = pack(voice, takes)
    responses = []
    for ir, delay in [('usina_main_s1_p2', .010), ('usina_main_s2_p3', .014)]:
        verify(Path('players', ir+'.wav'), 'OpenAIR')
        spectrum = rooms.response(ir, delay, 110, 11400, 1.)
        y = np.fft.irfft(spectrum, rooms.SIZE, axis=0)[:RATE*2]
        # Magnitude correction in the frequency domain can ring before
        # the measured arrival. Restore the direct-to-reflection delay.
        first = round(delay*RATE)
        y[:first] = 0
        y[first:first+88] *= np.linspace(0, 1, 88)[:, None]
        y[-8000:] *= np.linspace(1, 0, 8000)[:, None]
        responses.append((y, {'root': len(responses)}))
    index['hall'] = pack('hall', responses)
    (DEST/'banks.json').write_text(json.dumps(index, indent=2)+'\n', encoding='ascii')


if __name__ == '__main__':
    main()
