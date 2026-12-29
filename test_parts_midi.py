"""Read the exported packets back independently, checking every MIDI address and gate."""
import json
from pathlib import Path
from struct import unpack
import tempfile
import unittest
from parts_midi import export_parts


def read_tracks(stream):
    tag, size, mode, count, resolution = unpack('>4sIHHH', stream[:14])
    assert (tag, size, resolution) == (b'MThd', 6, 500)
    assert mode == int(count > 1)
    ptr = 14
    tracks, active = [], {}
    def take(size):
        nonlocal ptr
        data = stream[ptr:ptr+size]
        ptr += size
        assert len(data) == size
        return data
    def length():
        n = 0
        for _ in range(4):
            b = take(1)[0]
            n = n * 128 + (b & 127)
            if b < 128:
                return n
        raise ValueError('Invalid VLQ')
    for index in range(count):
        assert take(4) == b'MTrk'
        size = int.from_bytes(take(4), 'big')
        limit = ptr + size
        tick, port = 0, 0
        marks, notes, programs = [], [], []
        while ptr < limit:
            tick += length()
            status = take(1)[0]
            if status == 255:
                op = take(1)[0]
                data = take(length())
                if op == 33:
                    port, = data
                elif op == 6:
                    marks.append(tick)
                elif op == 81:
                    assert int.from_bytes(data, 'big') == 500000
                elif op == 47:
                    assert ptr == limit and not data and not active
                    break
            elif status >> 4 == 12:
                programs.append((port, status & 15, take(1)[0]))
            else:
                pitch, velocity = take(2)
                uid = port, status & 15, pitch
                if status >> 4 == 9:
                    assert uid not in active and 1 <= velocity <= 127
                    active[uid] = tick, velocity
                else:
                    assert status >> 4 == 8
                    start, velocity = active.pop(uid)
                    assert start < tick
                    notes.append((start, tick, pitch, velocity, uid))
        else:
            raise ValueError('Missing end of track')
        tracks.append((tick, marks, sorted(notes), programs))
    assert ptr == len(stream)
    return tracks


def verify(score, paths):
    lead, full = (read_tracks(path.read_bytes()) for path in paths)
    assert len(lead) == 1
    assert len(full) == len(score['orchestra']) + 1
    duration = round(score['duration'] * 1000)
    marks = [round(s['t']*1000) for s in score['sections']]
    assert lead[0][1] == full[0][1] == marks
    assert all(track[0] == duration for track in lead + full)
    # No pair of tracks can send note-offs to the same port and channel.
    addresses = set()
    for lane, track in zip([score]+score['orchestra'], lead+full[1:]):
        notes = track[2]
        if lane is not score:
            used = {n[-1][:2] for n in notes}
            assert addresses.isdisjoint(used)
            addresses.update(used)
        expected = []
        for n in lane['notes']:
            a = min(duration-1, round(n['t']*1000))
            b = min(duration, max(a+1, round((n['t']+n['d'])*1000)))
            expected.append((a, b, n['p']))
        assert sorted(expected) == [n[:3] for n in notes]
    return lead, full


class PartsMidiTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)/'Session'
        self.notes = [dict(t=0, d=.6, p=53, g=.01), dict(t=.3, d=.3, p=53, g=.04),
                      dict(t=.6, d=.12, p=53, g=.14)]
        self.score = dict(title='Study', duration=3, notes=[dict(p=62, t=2., d=.9)],
                          sections=[dict(name='B',t=1.55)], orchestra=[
                              dict(id='timpani', name='Timpani', notes=self.notes),
                              dict(id='bass-drum', name='Bass drums', notes=self.notes),
                              dict(id='upper-choir',name='Choir',notes=self.notes)])

    def test_voices(self):
        lead, full = verify(self.score, export_parts(self.score, self.base))
        self.assertEqual(full[1][3], [(0,0,47),(0,1,47)])
        self.assertEqual(full[2][3], [])
        self.assertEqual(full[3][3], [(0,2,52),(0,3,52)])
        self.assertEqual([n[-1][:2] for n in full[2][2]], [(0,9),(1,9),(0,9)])
        self.assertLess(full[1][2][0][3], full[1][2][1][3])
        self.assertLess(full[1][2][1][3], full[1][2][2][3])

    def test_large_divisi_and_short_notes(self):
        self.notes[:] = [dict(t=0., d=1.1, p=63)]*17 + [dict(t=2.9999,d=.00001,p=65)]
        verify(self.score, export_parts(self.score, self.base))

    def test_rejects_bad_score_before_writing(self):
        for patch in [dict(p=128), dict(d=0), dict(t=-.7), dict(g=float('inf'))]:
            score = json.loads(json.dumps(self.score))
            score['orchestra'][-1]['notes'][0].update(patch)
            with self.assertRaises(ValueError):
                export_parts(score, self.base)
        self.assertFalse(list(self.base.parent.iterdir()))
