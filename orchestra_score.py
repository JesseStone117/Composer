"""Turn a Composer performance log into a public, path-free instrument timeline.

Run python -B orchestra_score.py TAKE-notes.tsv SECONDS to print the JSON array.
The times are the logged clip spans, including pickups, releases and overlaps.
The first-generation '#' logs record score cues before player timing variation.
Gain is the recorded event multiplier, which may exceed one, not mix loudness.
"""

import argparse
import csv
import json
import math
from pathlib import Path
import re


# Keep separate players and articulations visible. Alternate samples, dynamics
# and round robins of a single articulation share a lane, never a merged note.
# The fourth column supplies a marker for unpitched hits and old sample indices.
# It never overrides the real pitch of a tuned timpani ('ti') event.
_LANES = (
    ('solo', 'solo-violin', 'Solo violin', None),
    ('vn highV', 'violins-1', 'Violins I', None),
    ('v', 'violins-2', 'Violins II', None),
    ('V', 'violins-3', 'Violins III', None),
    ('deskV', 'violin-desk', 'Violin desk', None),
    ('J K pJ pK', 'violin-spiccato', 'Violins · spiccato', None),
    ('r', 'violin-tremolo', 'Violins · tremolo', None),
    ('a', 'violas-1', 'Violas I', None),
    ('va', 'violas-2', 'Violas II', None),
    ('deskA', 'viola-desk', 'Viola desk', None),
    ('principal', 'solo-cello', 'Solo cello', None),
    ('c softVc', 'cellos-1', 'Cellos I', None),
    ('vc', 'cellos-2', 'Cellos II', None),
    ('deskC', 'cello-desk', 'Cello desk', None),
    ('1 2 p1 p2', 'cello-spiccato', 'Cellos · spiccato', None),
    ('ct', 'cello-tremolo', 'Cellos · tremolo', None),
    ('pz', 'cello-pizzicato', 'Cellos · pizzicato', None),
    ('b', 'double-basses', 'Double basses', None),
    ('deskB', 'bass-desk', 'Double bass desk', None),
    ('p', 'harp', 'Harp', None),
    ('w alto', 'upper-choir', 'Sopranos and altos', None),
    ('sop1', 'upper-choir-1', 'Soprano I', None),
    ('sop2', 'upper-choir-2', 'Soprano II', None),
    ('sop3', 'upper-choir-3', 'Soprano III', None),
    ('sop4', 'upper-choir-4', 'Soprano IV', None),
    ('mezzo', 'upper-choir-mezzo', 'Mezzo-soprano', None),
    ('m tenor', 'lower-choir', 'Tenors and basses', None),
    ('chorTen', 'lower-choir-tenor', 'Tenor', None),
    ('chorBass', 'lower-choir-bass', 'Bass voice', None),
    ('l flute', 'flutes', 'Flutes', None),
    ('ob reed', 'oboes', 'Oboes', None),
    ('cor', 'english-horn', 'English horn', None),
    ('cl', 'clarinets', 'Clarinets', None),
    ('o', 'bassoons', 'Bassoons', None),
    ('H h horn', 'horns', 'Horns', None),
    ('L N pL pN', 'horn-staccato', 'Horns · staccato', None),
    ('tr trumpet', 'trumpets', 'Trumpets', None),
    ('Y Z', 'trumpet-staccato', 'Trumpets · staccato', None),
    ('t bone', 'trombones', 'Trombones', None),
    ('T U pT pU', 'trombone-staccato', 'Trombones · staccato', None),
    ('Q', 'glockenspiel', 'Glockenspiel', None),
    ('ti', 'timpani', 'Timpani', None),
    ('i', 'timpani-hits', 'Timpani · hits', 41),
    ('u', 'timpani-roll', 'Timpani · roll', 47),
    ('d drums', 'bass-drum', 'Bass drum', 36),
    ('!', 'bass-drum-roll', 'Bass drum · roll', 36),
    ('sn snares', 'snares', 'Snare drums', 38),
    ('x metal', 'crash', 'Crash cymbal', 49),
    ('edge', 'suspended', 'Suspended cymbal', 51),
    ('@', 'cymbal-roll', 'Suspended cymbal · roll', 51),
    ('%', 'cymbal-scrape', 'Suspended cymbal · scrape', 51),
    ('g', 'gong', 'Gong', 52),
    ('&', 'gong-scrape', 'Gong · scrape', 52),
)
_PARTS = {key: (slug, name, marker) for keys, slug, name, marker in _LANES
          for key in keys.split()}
_HEADERS = (
    ['cue', 'part', 'pitch_or_index', 'seconds', 'gain', 'source'],
    ['# seconds section midi_or_hit duration gain sample'],
)


def _event(row, duration):
    raw_time, key, value, raw_length, raw_gain, source = row
    start, pitch, length, gain = map(float, (raw_time, value, raw_length, raw_gain))
    end = start + length
    if not all(map(math.isfinite, (start, pitch, length, gain, end))) or length <= 0 or gain < 0:
        raise ValueError('invalid event timing, pitch or gain')
    # Resonances and sweeps carry playback offsets, not MIDI pitches.
    base = key.removeprefix('ring-').removeprefix('sweep-')
    if base not in _PARTS:
        raise ValueError('unmapped instrument')
    slug, name, marker = _PARTS[base]
    if marker is not None:
        pitch = marker
    elif key == 'sweep-solo':
        # The older bowed sweeps log only their initial transposition.
        match = re.search(r'_([A-G])(#?)(\d)_p\.wav$', source)
        if not match:
            raise ValueError('missing solo violin root')
        letter, sharp, octave = match.groups()
        pitch += 12 * (int(octave) + 1) + 'C D EF G A B'.index(letter) + bool(sharp)
    elif base != key:
        raise ValueError('unknown pitched gesture')
    if not 1 <= pitch <= 127 or pitch != int(pitch):
        raise ValueError('invalid MIDI pitch')
    start, end = max(0., start), min(end, duration)
    if end <= start:
        return None
    return slug, name, dict(t=start, d=length if start+length <= end else end-start,
                            p=int(pitch), g=gain)


def orchestra(path, duration):
    """Return instrument lanes in score order, retaining simultaneous events."""
    duration = float(duration)
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError('duration must be positive and finite')
    tracks = {}
    with Path(path).open(encoding='utf-8-sig', newline='') as stream:
        rows = csv.reader(stream, delimiter='\t')
        if next(rows, None) not in _HEADERS:
            raise ValueError('unrecognized Composer performance log header')
        for row in rows:
            if not row:
                continue
            try:
                event = _event(row, duration)
            except ValueError as exc:
                raise ValueError(f'performance log line {rows.line_num}: {exc}') from exc
            if event:
                slug, name, note = event
                tracks.setdefault(slug, dict(id=slug, name=name, notes=[]))['notes'].append(note)
    for lane in tracks.values():
        lane['notes'].sort(key=lambda n: (n['t'], n['p'], n['d']))
    # A single violin part in a duet shouldn't be labelled "Violins II".
    # The part IDs stay stable even when fewer desks play.
    for family in ('violins', 'violas', 'cellos'):
        players = [tracks[key] for key in (f'{family}-{i}' for i in range(1, 4)) if key in tracks]
        for lane, number in zip(players, ('I', 'II', 'III')):
            lane['name'] = family.title() + (' ' + number if len(players) > 1 else '')
    return [tracks[slug] for _, slug, _, _ in _LANES if slug in tracks]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('log', type=Path)
    parser.add_argument('seconds', type=float)
    args = parser.parse_args()
    print(json.dumps(orchestra(args.log, args.seconds), separators=(',', ':'), allow_nan=False))
