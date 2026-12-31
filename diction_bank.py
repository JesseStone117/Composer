"""Build the optional Studio consonant bank from isolated, unpitched sounds.

Use python diction_bank.py mini_speech_commands.zip VOCALSET_CACHE
See web/public/studio/credits.txt for sources, attributions and licences.
The speech input can also be a directory with speech-<label>.zip subsets
of the same archive, retaining the paths from mini_speech_commands.
"""
from argparse import ArgumentParser
from contextlib import ExitStack
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import struct
import wave
from zipfile import ZipFile

import numpy as np

RATE = 44100
DEST = Path(__file__).resolve().parent / 'web/public/studio'
# Gesture, source, cut start/end and anchor in ms, digest of the isolated audio.
CUTS = """
t right/90b0b91a_nohash_0.wav 517 587 547 195d0f8d3d4d6dd3
t right/d90b4138_nohash_4.wav 537 617 567 07b260658a098761
t right/7fd25f7c_nohash_3.wav 635 697 657 e3ba1cce0681fded
t left/a9abc695_nohash_0.wav 847 909 873 52c3b2f1f053f1fe
t left/712e4d58_nohash_0.wav 769 839 781 d9996984fd45bfbe
t left/9d8ac38b_nohash_0.wav 741 827 759 47ff62cc157f7f32
t left/7fd25f7c_nohash_3.wav 515 575 537 26b0c8c39ab4a85a
t right/686d030b_nohash_0.wav 735 813 753 d10328d4c78a6036
st stop/df1d5024_nohash_3.wav 97 302 295 cd87a56b0d1295e7
st stop/712e4d58_nohash_0.wav 253 466 457 9f7be85c7912bb5a
st stop/1b755c65_nohash_1.wav 299 504 493 363728c66b5f83f3
st stop/d90b4138_nohash_4.wav 77 214 207 5687135fa4ba936c
st stop/8012c69d_nohash_0.wav 129 328 319 f870690b15fcdaee
st stop/5c8af87a_nohash_0.wav 285 422 403 b6c2d0b142fcf99b
st stop/742d6431_nohash_3.wav 583 716 707 ea8b8806c8250cb0
st stop/563aa4e6_nohash_1.wav 151 306 287 c2f360d60824260d
s yes/d430b3cc_nohash_0.wav 552 701 613 4d29eefd2ac3cc5c
s yes/df1d5024_nohash_2.wav 264 413 305 22d7cf0cf02cb051
s yes/7ff085e1_nohash_1.wav 574 723 687 c2c0f6792118df43
s yes/df1d5024_nohash_0.wav 476 625 533 6054bd3a76c54798
s yes/eb3f7d82_nohash_1.wav 598 747 705 670b91849f259548
s yes/3402e488_nohash_4.wav 586 735 659 548aed0f472ba2c3
s yes/7fd25f7c_nohash_2.wav 502 651 541 c337c483f4a571d5
s yes/acde7e73_nohash_0.wav 234 383 341 3d6febc468b3fa1a
f left/9d8ac38b_nohash_1.wav 602 727 603 64ab2206433015e3
f left/9d8ac38b_nohash_0.wav 566 691 585 93ca9257e14ed634
f left/eefd26f3_nohash_0.wav 428 553 459 218f5805a527b8b4
f left/ffd2ba2f_nohash_4.wav 386 481 427 b7d8b305ae9dad19
f left/712e4d58_nohash_3.wav 858 965 883 b2b4d9db225cf2a5
f left/712e4d58_nohash_1.wav 714 805 739 0e02fb347ad05d8e
p up/eb3f7d82_nohash_3.wav 605 635 615 c0eabf8dc82dace9
p up/b43c8f2f_nohash_0.wav 753 783 763 4b447443695f227b
p up/cab100c9_nohash_0.wav 783 815 793 7d1dc04360bf6f3e
p up/d9b50b8b_nohash_1.wav 647 675 655 6476dc85397186bf
p up/44f68a83_nohash_3.wav 911 955 925 ccfb81b887bb7174
p up/bf8d5617_nohash_0.wav 729 767 751 1b9def8997386406
d down/6f689791_nohash_2.wav 131 157 143 5f1b29fff78b2acd
d down/6b7d5101_nohash_0.wav 341 371 353 082a7d345652a305
d down/3477fab6_nohash_0.wav 157 181 169 85e4f40e9b2a54ff
d down/8d4cdc60_nohash_0.wav 235 261 247 d9874c65629b5b49
d down/d37e4bf1_nohash_2.wav 425 451 437 8ba59e8714514c2e
d down/acde7e73_nohash_0.wav 403 431 415 2c97ebc3fb260c20
d down/df1d5024_nohash_0.wav 201 229 213 0cd9f9fa6d9db8be
g go/a9b574b3_nohash_0.wav 509 533 521 5846861ea5a42109
g go/df1d5024_nohash_0.wav 175 201 187 2405d232aade0c84
g go/df1d5024_nohash_2.wav 177 211 189 c386689f9c605d10
g go/a9abc695_nohash_0.wav 501 525 513 999017114c2a9c47
g go/6b7d5101_nohash_0.wav 267 295 279 02450337ca15b263
g go/65ec06e5_nohash_0.wav 519 555 531 e1351a369b4535be
g go/988e2f9a_nohash_1.wav 373 395 385 14b191c091b86e91
g go/86402da1_nohash_0.wav 57 85 69 66ba65596e49f548
h f5_long_forte_e.wav 8802 9052 8940 5a786ad4924c77c0
h f8_long_forte_o.wav 9322 9572 9484 f64342998c88de84
h m11_long_forte_a.wav 4692 4932 4796 34eff89c5102c8d2
h f3_long_messa_a.wav 8354 8604 8492 0a2cd9875654d969
h f5_long_forte_o.wav 9156 9300 9220 028d777283900601
h f3_long_messa_u.wav 8724 8884 8780 48364605123b232a
"""


def isolate(data, start, end, digest):
    with wave.open(BytesIO(data)) as f:
        sr = f.getframerate()
        if f.getnchannels() != 1 or f.getsampwidth() != 2 or sr not in (16000, RATE):
            raise ValueError('Expected mono 16-bit PCM.')
        a, b = round(start * sr / 1000), round(end * sr / 1000)
        f.setpos(a)
        x = np.frombuffer(f.readframes(b - a), '<i2').astype('<f8') / 32768
    if sha256(x.astype('<f8').tobytes()).hexdigest()[:16] != digest:
        raise ValueError('Source audio changed.')
    return x, sr


def prepare(x, sr, sound):
    # Reject low-frequency room noise before bringing the quiet breaths up.
    freq = np.fft.rfftfreq(len(x), 1 / sr)
    cutoff = {'s': 2050, 'st': 1040, 'f': 1250, 'h': 350, 't': 950}.get(sound, 530)
    weight = 1 / np.sqrt(1 + (cutoff / np.maximum(1, freq)) ** 8)
    y = np.fft.irfft(np.fft.rfft(x) * weight, n=len(x))
    if sr != RATE:
        # Windowed sinc, with a small guard band below the source Nyquist.
        times = np.arange(round(len(y) * RATE / sr)) * (sr / RATE)
        taps = np.floor(times).astype(int)[:, None] + np.arange(-31, 33)
        d = times[:, None] - taps
        kernel = .934 * np.sinc(.934 * d) * (.5 + .5 * np.cos(np.pi * d / 32))
        y = (kernel * np.pad(y, 32)[taps + 32]).sum(axis=1)
    fade = {'h': 33, 's': 14, 'st': 7, 'f': 13}.get(sound, 2.6)
    edge = np.arange(len(y))
    out = 2.4 if sound == 'st' else fade
    y *= np.sin(np.clip(np.minimum(edge / fade, edge[::-1] / out) * 1000 / RATE, 0, 1) * np.pi / 2) ** 2
    y /= max(np.max(abs(y)) / 6, np.sqrt(np.mean(y ** 2)))
    return y


def build(speech, cache):
    samples = []
    audio = bytearray()
    with ExitStack() as stack:
        archives = {}
        for row in CUTS.strip().splitlines():
            sound, name, lo, hi, anchor, digest = row.split()
            lo, hi, anchor = int(lo), int(hi), int(anchor)
            if sound == 'h':
                data = (cache / name).read_bytes()
            else:
                path = speech / ('speech-' + name.split('/')[0] + '.zip') if speech.is_dir() else speech
                if path not in archives:
                    archives[path] = stack.enter_context(ZipFile(path))
                data = archives[path].read('mini_speech_commands/' + name)
            samples_in, sr = isolate(data, lo, hi, digest)
            y = prepare(samples_in, sr, sound)
            samples.append(dict(sound=sound, source=name, frames=len(y), channels=1,
                                anchor=round((anchor - lo) * RATE / 1000), scale=1 / 5000))
            audio.extend(np.round(y * 5000).astype('<i2').tobytes())
    meta = dict(format=1, voice='diction', rate=RATE, takes=samples)
    header = json.dumps(meta, separators=(',', ':')).encode('ascii')
    return struct.pack('<I', len(header)) + header + audio


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('speech', type=Path)
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    data = build(args.speech, args.cache)
    files = json.loads((DEST / 'banks.json').read_bytes())
    files['diction'] = dict(bytes=len(data), sha256=sha256(data).hexdigest())
    (DEST / 'diction.bin').write_bytes(data)
    (DEST / 'banks.json').write_text(json.dumps(files, indent=2) + '\n', encoding='ascii')
    print(files['diction'])
