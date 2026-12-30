"""Make short, directional violin transitions from individual MTG technical exercises.

Only neighbouring pitches are kept. There are no complete scales, melodies
or background audio in the bank. Source IDs and licence are in credits.txt.
"""
import argparse
import json
from pathlib import Path
import subprocess

import imageio_ffmpeg
import numpy as np

from collect_dynamics import EXERCISES, require
from dynamics_banks import DEST, RATE, level, padded_filter, periodic, pin, smooth
from studio_banks import pack


def transitions(cache):
    decoder = imageio_ffmpeg.get_ffmpeg_exe()
    takes = []
    for idx in EXERCISES:
        path = cache/f'MTG-{idx}.mp3'
        raw = subprocess.run([decoder, '-v', 'error', '-i', str(path), '-f', 'f32le',
                              '-ac', '1', '-ar', str(RATE), 'pipe:1'],
                             check=True, stdout=subprocess.PIPE).stdout
        x = padded_filter(np.frombuffer(raw, '<f4').astype(float), 163)
        loud = level(x)
        tracked, c = periodic(x, 52, 86)
        freq = tracked[:len(loud)]
        active = (c[:len(loud)] > .58) & (loud > np.percentile(loud, 85)-25)
        view = np.lib.stride_tricks.sliding_window_view(np.pad(np.where(active, freq, 0), (6, 6)), 13)
        pitch = np.rint(np.median(view, axis=1)).astype(int)
        edges = np.r_[0, np.flatnonzero(np.diff(pitch) != 0)+1, len(pitch)]
        runs = [(int(pitch[a]), int(a), int(b)) for a, b in zip(edges, edges[1:])
                if pitch[a] and b-a >= 19]
        require(len(runs) == 15, 'Check pitch boundaries for '+str(idx))
        for (p, start, end), (q, a, b) in zip(runs, runs[1:]):
            require(abs(p-q) in (1, 2), 'Unexpected interval')
            if a-end > 4:
                continue
            midpoint = (end+a)//2
            radius = min(17, midpoint-start-1, b-midpoint-1)
            if radius < 14:
                continue
            l = slice(midpoint-radius+1, midpoint-5)
            r = slice(midpoint+5, midpoint+radius-1)
            ca = float(np.median(freq[l])-p)*100
            cb = float(np.median(freq[r])-q)*100
            if max(abs(ca), abs(cb)) > 43 or min(active[l].mean(), active[r].mean()) < .85:
                continue
            body = float((np.median(loud[l])+np.median(loud[r]))*.5)
            drop = body-float(min(smooth(loud[midpoint-9:midpoint+9], 7)))
            if drop > 13:
                continue
            clip = x[(midpoint-radius)*441:(midpoint+radius)*441].copy()
            clip[:160] *= np.linspace(0, 1, 160)
            clip[-160:] *= np.linspace(1, 0, 160)
            takes.append((clip[:, None], dict(root=p, to=q, centre=radius*441,
                          cents=round(ca, 3), endCents=round(cb, 3), dip=round(drop, 2),
                          level=round(body, 2), source=f'MTG_{idx}_{p}_{q}')))
    require({t['to']-t['root'] for x, t in takes} == {-2, -1, 1, 2}, 'Incomplete interval bank')
    print(len(takes), 'directional transitions')
    return takes


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--pin-new-sources', action='store_true')
    args = parser.parse_args()
    cache = args.cache.absolute()
    require(cache.resolve() == cache, 'Use a physical cache directory')
    pin(cache, 'bridges', args.pin_new_sources)
    files = json.loads((DEST/'banks.json').read_bytes())
    files['bowlinks'] = pack('bowlinks', transitions(cache))
    (DEST/'banks.json').write_text(json.dumps(files, indent=2)+'\n', encoding='ascii')
