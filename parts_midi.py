"""Export a Composer score to Standard MIDI files with millisecond timing.

Run python parts_midi.py Take-Score.json Take to create Take-Lead.mid
and Take-Parts.mid. The parts include all pickups, releases and overlapping
notes in the orchestra view. MIDI timbres are General MIDI suggestions.
"""
import argparse
import json
import math
from pathlib import Path
from statistics import median
import struct

# Zero-based general MIDI program numbers. Timpani with scores keep their pitches.
_PROGRAMS = {
    'solo-violin': 40, 'violin-tremolo': 44, 'cello-tremolo': 44, 'cello-pizzicato': 45,
    'violin': 40, 'viola': 41, 'solo-cello': 42, 'cello': 42, 'double-bass': 43,
    'bass-desk': 43, 'harp': 46, 'upper-choir': 52, 'lower-choir': 52,
    'flutes': 73, 'clarinets': 71, 'oboes': 68, 'english-horn': 69, 'bassoons': 70,
    'horn': 60, 'trumpet': 56, 'trombone': 57, 'glockenspiel': 9, 'timpani': 47,
}
# Studio lanes have stable IDs ('part-4'), independent of editable names.
# Map their native instrument instead of guessing from a display name.
_STUDIO_PROGRAMS = {
    'principal': 40, 'violin': 40, 'violins': 48, 'viola': 41, 'violas': 41,
    'choirflow': 52, 'choirrise': 52, 'choirbelt': 52, 'tubular': 14,
    'iowaviolin': 40, 'iowacello': 42,
    'solviolin': 40, 'solviola': 41, 'solcello': 42, 'solbass': 43,
    'solhorn': 60, 'soltrumpet': 56, 'soltrombone': 57, 'soltuba': 58,
    'solflute': 73, 'soloboe': 68, 'solclarinet': 71, 'solbassoon': 70,
    'solsax': 65, 'solaccordion': 21,
    'cello': 42, 'celli': 42, 'bass': 43, 'harp': 46, 'glock': 9, 'choir': 52, 'choirshort': 52,
    'flute': 73, 'transverse': 73, 'piccolo': 72, 'clarinet': 71, 'bassoon': 70,
    'oboe': 68, 'oboes': 68, 'horn': 60, 'horns': 60, 'trumpet': 56,
    'trombone': 57, 'tuba': 58, 'timpani': 47, 'harpsichord': 6, 'shortbass': 43,
}
_STUDIO_DRUMS = {'bassdrum', 'snare', 'cymbal', 'gong', 'toms', 'metals'}
_DRUMS = ('bass-drum', 'snares', 'timpani-', 'crash', 'suspended', 'cymbal-', 'gong')
_CHANNELS = tuple(ch for ch in range(16) if ch != 9)
_TEMPO = (0, 0, b'\xff\x51\x03\x07\xa1\x20')  # 500,000 us per quarter, 500 ticks per quarter


def _vlq(value):
    if not 0 <= value <= 0x0fffffff:
        raise ValueError('Tick difference outside MIDI range')
    result = [value & 127]
    while value > 127:
        value >>= 7
        result.append((value & 127) | 128)
    return bytes(reversed(result))


def _text(kind, label):
    data = label.replace('·', '-').encode('ascii', 'replace')
    return bytes([255, kind]) + _vlq(len(data)) + data


def _port(number):
    if not 0 <= number <= 127:
        raise ValueError('Part layout exceeds 128 MIDI ports')
    return bytes([255, 33, 1, number])


def _track(name, events, duration):
    content = bytearray(b'\0' + _text(3, name))
    last = 0
    for tick, priority, message in sorted(events, key=lambda item: item[:2]):
        content += _vlq(tick - last) + message
        last = tick
    content += _vlq(duration - last) + b'\xff\x2f\0'
    return b'MTrk' + struct.pack('>I', len(content)) + content


def _knots(notes, duration):
    """Route simultaneous copies of one pitch to independent note-off targets."""
    free = {}
    for note in sorted(notes, key=lambda n: (n['t'], n['p'], n['d'])):
        t, d, p = note['t'], note['d'], note['p']
        if (not math.isfinite(t) or not math.isfinite(d) or not 0 <= t < duration / 1000
                or d <= 0 or type(p) is not int or not 0 <= p <= 127):
            raise ValueError('Illegal note start, duration or MIDI pitch')
        start = min(duration-1, round(t * 1000))
        end = min(duration, max(start + 1, round((t + d) * 1000)))
        voice = 0
        while free.get((p, voice), 0) > start:
            voice += 1
        free[p, voice] = end
        yield start, end, p, voice, note


def _velocity(note, reference):
    if 'g' in note:
        gain = note['g']
        if not math.isfinite(gain) or gain < 0:
            raise ValueError('Gain must be finite and nonnegative')
        if gain == 0:
            return 1
        # Fader gains can be calibrated to very different recording levels.
        value = 72 + 14 * (math.log2(gain) - math.log2(reference))
    else:
        value = 81 * max(note.get('dynamics') or [1.])
    return max(1, min(127, round(value)))


def _render(score, lead):
    duration = round(score['duration'] * 1000)
    if not 1 <= duration <= 0x0fffffff:
        raise ValueError('Invalid score duration')
    clock = [_TEMPO]
    for marker in score.get('sections', []):
        if not 0 <= marker['t'] <= score['duration']:
            raise ValueError('Marker outside the score')
        clock.append((round(1000 * marker['t']), 1, _text(6, marker['name'])))
    title = score.get('title') or 'Composer'
    if lead:
        lanes = [dict(id='lead', name=title + ' - Lead', notes=score['notes'])]
        tracks = []
    else:
        lanes = score['orchestra']
        if not lanes:
            raise ValueError('The score has no orchestra lanes')
        tracks = [_track(title, clock, duration)]
    gains = [n['g'] for lane in lanes for n in lane['notes'] if n.get('g', 0) > 0]
    reference = median(gains) if gains else 1.
    port, used, drum_port = 0, 0, 0
    studio = {'part-'+str(i+1): part['voice']
              for i,part in enumerate(score.get('production',{}).get('parts',[]))}
    for lane in lanes:
        events = clock.copy() if lead else []
        slug = lane['id']
        family = studio.get(slug)
        drums = family in _STUDIO_DRUMS if family else slug.startswith(_DRUMS)
        notes = list(_knots(lane['notes'], duration))
        voices = 1 + max((row[3] for row in notes), default=0)
        if drums:
            destinations = [(drum_port+i, 9) for i in range(voices)]
            drum_port += voices
        else:
            if used + voices > len(_CHANNELS) and used:
                port, used = port+1, 0
            destinations = []
            fallback = next((v for k, v in _PROGRAMS.items() if slug.startswith(k)), 48)
            program = 0 if lead else _STUDIO_PROGRAMS.get(family, fallback)
            for _ in range(voices):
                if used == len(_CHANNELS):
                    port, used = port+1, 0
                ch = _CHANNELS[used]
                used += 1
                destinations.append((port, ch))
                events.append((0, 2, _port(port) + bytes([0, 192+ch, program])))
        # A MIDI Port meta event applies to subsequent messages in this track.
        multi = destinations[0][0] != destinations[-1][0]
        if drums and not multi:
            events.append((0, 2, _port(destinations[0][0])))
        for start, end, pitch, voice, note in notes:
            port_id, ch = destinations[voice]
            address = _port(port_id) + b'\0' if multi else b''
            events.append((start, 4, address + bytes([144+ch, pitch, _velocity(note, reference)])))
            events.append((end, 3, address + bytes([128+ch, pitch, 0])))
        tracks.append(_track(lane['name'], events, duration))
    return b'MThd' + struct.pack('>IHHH', 6, int(not lead), len(tracks), 500) + b''.join(tracks)


def export_parts(score, base):
    """Write both files after validating both representations."""
    lead, parts = _render(score, True), _render(score, False)
    files = Path(str(base)+'-Lead.mid'), Path(str(base)+'-Parts.mid')
    files[0].write_bytes(lead)
    files[1].write_bytes(parts)
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('score', type=Path)
    parser.add_argument('base', type=Path)
    args = parser.parse_args()
    for output in export_parts(json.loads(args.score.read_bytes()), args.base):
        print(output)
