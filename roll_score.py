"""Build a browser melody from a Composer performance log or read back an edit.

Run `python roll_score.py` after rendering Crown VII. For a new score:
    python roll_score.py Piece-notes.tsv --part flute --duration 38 -o piece.json

To rehearse a saved edit on a Composer Ensemble with its default clock:
    from roll_score import lead_line
    players.line('v', 0, .48, lead_line('edit.json'))
"""
import argparse
import csv
import json
from math import isfinite
from pathlib import Path


ROOT = Path(__file__).resolve().parent
CROWN_LOG = ROOT / 'Hollow-Crown-VII-notes.tsv'
CROWN_ROLL = ROOT / 'web/public/crown.json'

# These are handoffs between existing lines. Each point selects attacks of
# the indicated instrument up to the next point, including its pickups.
# Preserve held notes until the next player actually enters.
CROWN_HANDOFFS = [
    (0, 'p'), (7.6, 'flute'), (11, 'c'), (16, 'h'), (18.5, 'r'),
    (22, 'v'), (48, 'va'), (51, 'v'), (59, 'vn'), (63, 'w'),
    (70, 'c'), (77.5, 'flute'), (84.4, 'v'), (91, 'w'),
    (97, 'c'), (99, 'p'), (102, 'a'), (108, 'm'),
    (113, 'w'), (122, 'v'), (124.5, 'vn'), (136, 'a'),
    (140, 'm'), (141, 'w'), (146, 'vn'),
    (163, 'p'), (164, 'c'), (174, 'flute'), (181, 'v'), (200, 'vn'),
]
CROWN_SECTIONS = [
    (0, 'Opening'), (22.81, 'The duet'), (48.1, 'Ascent'),
    (70.5, 'Shadow'), (97, 'Undercurrent'), (111.9, 'Procession'),
    (136.25, 'The fall'), (163, 'Return'), (187.85, 'Last answer'),
]
PARTS = {
    'v': 'Violins', 'vn': 'Violins', 'r': 'Violins', 'solo': 'Violin',
    'a': 'Violas', 'va': 'Violas', 'c': 'Cellos', 'vc': 'Cello',
    'h': 'Horn', 'horn': 'Horn', 'flute': 'Flute', 'l': 'Flute',
    'p': 'Harp', 'Q': 'Glockenspiel', 'm': 'Low choir', 'w': 'High choir',
}


def read_events(path):
    with Path(path).open(encoding='utf-8-sig', newline='') as f:
        rows = csv.DictReader(f, delimiter='\t')
        return sorted((float(r['cue']), r['part'], float(r['pitch_or_index']),
                       float(r['seconds'])) for r in rows)


def reduce_lead(events, handoffs, duration):
    """Trim sample tails, measuring legato changes at the middle of a crossfade."""
    if not isfinite(duration) or duration <= 0:
        raise ValueError('Expected a positive piece duration')
    selected = []
    for (start, key), (end, _) in zip(handoffs, handoffs[1:] + [(duration, '')]):
        entries = [row for row in events if row[1] == key and start <= row[0] < end]
        if not entries:
            raise ValueError(f'No {key} attacks from {start} to {end} seconds')
        selected.extend(entries)

    spans = []
    for cue, key, pitch, seconds in selected:
        if not 36 <= pitch <= 93 or int(pitch) != pitch:
            raise ValueError(f'{key} at {cue}s needs a MIDI pitch in 36–93')
        if not isfinite(seconds) or seconds <= 0:
            raise ValueError(f'Invalid duration at {cue}s')
        # A log begins with the recording's pickup before the audible pitch.
        attack = min(.02 if key in ('p', 'Q') else .09, seconds * .2)
        t = cue + attack
        if spans:
            prev = spans[-1]
            overlap = prev[1] - cue
            if prev[2] == key and key not in ('p', 'Q') and 0 < overlap < .65:
                t = cue + overlap / 2
            prev[1] = min(prev[1], t)
        spans.append([t, min(duration, cue + seconds), key, int(pitch)])

    result = []
    for t, end, key, pitch in spans:
        t, end = round(t, 3), round(end, 3)
        length = round(end - t, 3)
        if length < .08:
            raise ValueError(f'Crowded attacks near {t}s. Select one lead at a time.')
        # A sub-millisecond margin avoids binary rounding across a shared edge.
        if t + length > end:
            length = round(length - .0001, 4)
        result.append(dict(t=t, d=length, p=pitch, part=PARTS.get(key, key)))
    return result


def crown():
    from orchestra_score import orchestra
    return dict(id='crown', title='The Hollow Crown VII', duration=216.6,
                orchestra=orchestra(CROWN_LOG,216.6),
                notes=reduce_lead(read_events(CROWN_LOG), CROWN_HANDOFFS, 216.6),
                sections=[dict(t=t, name=name) for t, name in CROWN_SECTIONS])


def lead_line(path):
    """Read timed notes into Ensemble.line, retaining pickups and interior rests."""
    data = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    result = []
    last = 0
    for event in data['notes']:
        t, d, pitch = event['t'], event['d'], event['p']
        if not (isfinite(t) and isfinite(d) and d > 0 and t >= 0 and
                t >= last - .0001 and isinstance(pitch, int) and 1 <= pitch <= 127):
            raise ValueError('Choose ordered, non-overlapping notes with valid pitches')
        if t - last > .0005:
            result.append((0, t - last))
        elif result:
            # Restore any margin introduced solely for the browser's edge test.
            result[-1] = (result[-1][0], result[-1][1] + t - last)
        result.append((pitch, d))
        last = t + d
    if not result:
        raise ValueError('The melody is empty')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('log', type=Path, nargs='?')
    parser.add_argument('--part', help='Composer part code, for example v or flute')
    parser.add_argument('--duration', type=float, help='Full mix duration in seconds')
    parser.add_argument('--title')
    parser.add_argument('-o', '--out', type=Path)
    args = parser.parse_args()
    if args.log:
        if not args.part or not args.duration or not args.out:
            parser.error('Supply --part, --duration and -o when selecting another score')
        notes = reduce_lead(read_events(args.log), [(0, args.part)], args.duration)
        title = args.title or args.log.stem.removesuffix('-notes')
        data = dict(id=args.out.stem, title=title, duration=args.duration, notes=notes,
                    sections=[dict(t=0, name='Opening')])
    else:
        if args.part or args.duration or args.title:
            parser.error('Custom options require an event log')
        data = crown()
    out = args.out or CROWN_ROLL
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    print(f"{len(data['notes'])} notes written to {out}")


if __name__ == '__main__':
    main()
