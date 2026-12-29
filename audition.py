"""Browse Composer's sample library and hear one player at a time."""
import argparse
from contextlib import chdir
import math
from pathlib import Path
import subprocess
import sys

if __name__ == '__main__':
    sys.dont_write_bytecode = True

import imageio_ffmpeg
import numpy as np
from workbench import RATE, pitch


def _note(root):
    n = round(root)
    name = 'C C# D Eb E F F# G Ab A Bb B'.split()[n % 12] + str(n // 12 - 1)
    cents = round(100 * (root - n))
    return name + (f'{cents:+d}c' if cents else '')


def _inventory(library, player, short):
    print(f'{"Player":10} {"Type":10} {"Root":9} {"MIDI":7} Recording')
    for key in [player] if player else sorted(library):
        indexed = any(n == 0 for n, _ in library[key])
        kind = 'index' if indexed else 'short' if key in short else 'sustained'
        for n, path in sorted(library[key]):
            root = str(n) if indexed else _note(n)
            midi = '-' if indexed else f'{n:g}'
            print(f'{key:10} {kind:10} {root:9} {midi:7} {path.as_posix()}')


def _sequence(entries, tokens):
    roots = sorted({n for n, _ in entries})
    if not tokens:
        return [0 if 0 in roots else roots[len(roots)//2]]
    result = []
    for token in tokens:
        if 0 in roots:
            if token not in {str(n) for n in roots}:
                raise ValueError(f'Choose a recording index from {roots}')
            n = int(token)
        else:
            try:
                n = float(token)
            except ValueError:
                n = pitch(token[:1].upper() + token[1:])
            if not 1 <= n <= 127:
                raise ValueError(f'Expected a note name or MIDI pitch 1 to 127, got {token!r}')
        result.append(n)
    return result


def _render(engine, args, sequence, patch):
    if patch:
        engine.instruments.load(patch)
    # Allow for recorded pickups, timing jitter and up to 250 ms of patch delay.
    for i, note in enumerate(sequence):
        engine.play(args.player, note, .65 + i * (args.duration + .4),
                    args.duration, args.gain)
    audio = engine.mixdown(engine.dry, engine.send) if args.mix else engine.dry
    if not np.isfinite(audio).all() or not audio.any():
        raise ValueError('This preview has no usable audio. Check the pitch, gain and patch.')
    if args.mix:
        audio[-RATE//4:] *= np.linspace(1, 0, RATE//4)[:, None]
    return audio


def _encode(audio, credits):
    # workbench.audition matches RMS per clip. Here a single peak ceiling
    # preserves the player's gain and volume differences between A and B.
    peak = np.max(np.abs(audio))
    if peak > .85:
        audio = audio * (.85 / peak)
    return subprocess.check_output([
        imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error',
        '-f', 'f32le', '-ar', str(RATE), '-ac', '2', '-i', 'pipe:0',
        '-metadata', 'comment=' + credits, '-b:a', '320k', '-f', 'mp3', 'pipe:1',
    ], input=audio.astype('<f4', copy=False).tobytes())


def _run(args):
    from phrasing import Musicians, short

    if not args.list:
        if not args.player:
            raise ValueError('Choose a player or use --list')
        if args.ab and not args.patch:
            raise ValueError('--ab requires --patch FILE')
        if not math.isfinite(args.duration) or args.duration < 1/RATE:
            raise ValueError('Duration must be positive and at least one frame')
        if not math.isfinite(args.gain) or args.gain <= 0:
            raise ValueError('Gain must be positive and finite')
        if args.output.suffix.lower() != '.mp3':
            raise ValueError('Choose an .mp3 output file')
        if args.output.is_symlink() or args.output == args.patch:
            raise ValueError('Choose an output separate from the patch and any symbolic link')
        if args.output.exists():
            if not args.overwrite:
                raise ValueError(f'{args.output} already exists. Choose another name or use --overwrite')
            if not args.output.is_file() or args.output.stat().st_nlink > 1:
                raise ValueError('Choose a regular output file without hard links')
            if args.patch and args.output.samefile(args.patch):
                raise ValueError('The output must be separate from the patch')
    count = max(1, len(args.pitches))
    seconds = .65 + count * (args.duration + .4) + (2.6 if args.mix else 0)
    engine = Musicians(.1 if args.list else seconds, seed=729)
    if args.player and args.player not in engine.library:
        raise ValueError(f'Unknown player {args.player!r}. Use --list for available keys')
    if args.list:
        _inventory(engine.library, args.player, short)
        return

    sequence = _sequence(engine.library[args.player], args.pitches)
    audio = _render(engine, args, sequence, None if args.ab else args.patch)
    if args.ab:
        revision = _render(Musicians(seconds, seed=729), args, sequence, args.patch)
        if np.array_equal(audio, revision):
            print('No audible change. Check the patch targets and room settings.', file=sys.stderr)
        gap = np.zeros((round(.4 * RATE), 2), dtype=np.float32)
        print(f'A original at 0 s, B patched at {(len(audio) + len(gap))/RATE:.2f} s')
        audio = np.concatenate((audio, gap, revision))
    data = _encode(audio, engine.credits)
    # Encode fully before opening the destination. Exclusive creation also
    # protects a file created by another process during the render.
    with args.output.open('wb' if args.overwrite else 'xb') as dest:
        dest.write(data)
    print(f'Wrote {args.output} ({len(audio)/RATE:.2f} s)')


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""Examples
  python audition.py --list horn
  python audition.py horn Bb2 D3 F3 --duration 2 --mix -o horns.mp3
  python audition.py drums 0 1 2 --duration .6 -o hits.mp3
  python audition.py v C4 G4 --patch warm.json --ab -o compare.mp3""")
    parser.add_argument('player', nargs='?', help='case-sensitive player key')
    parser.add_argument('pitches', nargs='*', metavar='PITCH',
                        help='note names, MIDI numbers or hit indices (default middle root or index 0)')
    parser.add_argument('--list', action='store_true', help='list all recordings or just PLAYER, then exit')
    parser.add_argument('--duration', type=float, default=1.5, help='seconds per note (default 1.5)')
    parser.add_argument('--gain', type=float, default=.15, help='linear player gain (default 0.15)')
    room = parser.add_mutually_exclusive_group()
    room.add_argument('--dry', dest='mix', action='store_false', help='direct sound (default)')
    room.add_argument('--mix', action='store_true', help='include the concert hall and choir room')
    parser.set_defaults(mix=False)
    parser.add_argument('--patch', type=Path, metavar='FILE', help='load an instrument rack JSON preset')
    parser.add_argument('--ab', action='store_true', help='play original then patched in a single MP3')
    parser.add_argument('-o', '--output', type=Path, default=Path('audition.mp3'), help='default audition.mp3')
    parser.add_argument('--overwrite', action='store_true', help='allow replacing the output MP3')
    args = parser.parse_intermixed_args(argv)
    args.output = args.output.absolute()
    if args.patch:
        args.patch = args.patch.absolute()
    try:
        # The sample bank uses paths relative to Composer, even when the caller
        # launches this script from a different folder.
        with chdir(Path(__file__).resolve().parent):
            _run(args)
    except (ValueError, TypeError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
