"""Compile local VSCO 2 CE recordings into the browser's compact stereo bank.

Run from the Composer directory after fetch_samples.py. This offline step
uses the same playback EQ and onset detector as Composer's Python engine.
"""
from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess
import tempfile

import imageio_ffmpeg
import numpy as np

from performance import R, bank, take


DEST = Path('web/public/tones/ensemble.bin')
# (bank, root, extra lead-in to trim, measured tuning offset in cents)
STRINGS = [
    ('c', 36, .58, 0), ('c', 40, .13, -2), ('c', 43, .10, 0),
    ('c', 47, .05, 0), ('c', 50, .74, 1), ('c', 53, .32, 0),
    ('va', 55, .02, -2), ('va', 59, .01, -1), ('va', 62, .02, -3),
    ('v', 66, .45, 0), ('vn', 69, .19, -2), ('vn', 72, .14, -1),
    ('vn', 76, .08, 0), ('vn', 79, .28, -2), ('vn', 83, .17, 4),
    ('vn', 86, .04, -3)
]
HARP = [(38,-7), (45,-3), (48,-2), (52,-5), (55,-6),
        (59,-11), (62,-12), (69,-10), (72,-11), (76,-12)]


def condition(x, pluck):
    # Tame harsh bow harmonics and smooth changes in level on long holds.
    # Keep the irregularities of a section and the harp's natural decay.
    kernel = np.hanning(15)
    filtered = np.stack([np.convolve(ch, kernel/kernel.sum(), 'same') for ch in x.T], 1)
    y = x + (.24 if pluck else .43)*(filtered-x)
    if pluck:
        level = np.max([part.std() for part in np.array_split(y, 30)])
        y *= .177/level
    else:
        # Level ride in 1/2 second windows. Include a little extra weight
        # for brilliant attacks but avoid normalizing the bow out of the note.
        blocks = y.reshape(-1, R//20, 2)
        power = np.mean(blocks**2, (1,2)) + 4*np.mean(np.diff(blocks,axis=1)**2, (1,2))
        window = np.hanning(13)
        slow = np.sqrt(np.convolve(np.pad(power, 6, mode='edge'), window/window.sum(), 'valid'))
        scale = .149/(np.median(slow)**.24 * slow**.76)
        y *= np.interp(np.arange(len(y)), (np.arange(len(scale))+.5)*(R//20), scale)[:,None]
    for end in (y, y[::-1]):
        count = round(R*.004)
        end[:count] *= np.linspace(0, 1, count)[:,None]
    return .96*np.tanh(y/.96)


def build():
    manifest = json.loads(Path('samples.json').read_text())
    clips, info = [], []
    frames = 0
    for k,root,trim,cents in STRINGS + [('p',n,0,c) for n,c in HARP]:
        path = dict(bank[k])[root]
        repo,_,_,digest = manifest[path.as_posix()]
        if repo != 'sgossner/VSCO-2-CE' or sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'Expected the verified CC0 recording for {path}')
        audio,_,lead = take(k,path)
        pluck = k == 'p'
        pos = round((max(0, lead-.034) if pluck else lead+trim)*R)
        length = round((3.25 if pluck else 4.5)*R)
        y = condition(audio[pos:pos+length], pluck)
        if len(y) != length or not np.isfinite(y).all():
            raise ValueError(path)
        info.append(['harp' if pluck else 'strings', root, cents, frames/R, length/R])
        clips.append(y.astype('<f4').tobytes())
        frames += length

    # Seekable output lets the encoder include exact gapless trim metadata.
    # A single MP3 keeps the cost of decoding and mobile network requests low.
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp)/'bank.mp3'
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v','error',
                        '-f','f32le','-ar',str(R),'-ac','2','-i','-','-b:a','128k',
                        '-map_metadata','-1',str(output)],input=b''.join(clips),check=True)
        mp3 = output.read_bytes()
    meta = json.dumps(info,separators=(',',':')).encode()
    DEST.parent.mkdir(parents=True, exist_ok=True)
    DEST.write_bytes(struct.pack('<I',len(meta)) + meta + mp3)
    print(f'{len(info)} notes in {DEST} ({DEST.stat().st_size:,} bytes)')


if __name__ == '__main__':
    build()
