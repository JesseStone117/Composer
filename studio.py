"""Render a Studio score, or use its mixer on Composer's own isolated players."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile
from hashlib import sha256

import imageio_ffmpeg
import numpy as np

from mastering import measure_file
from mix_automation import MixCurve
from parts_midi import export_parts

ROOT = Path(__file__).resolve().parent
RATE = 44100


def _run(score, base, flags):
    subprocess.run(['node', str(ROOT/'render_studio.mjs'), str(score), str(base), *flags], check=True)


def render(score, base, *, compare=False, maps=False, bundle=False, encode=True, ab=False):
    """Render the same 24-bit print as the web editor. No second mastering step."""
    dest = Path(base)
    dest.parent.mkdir(parents=True, exist_ok=True)
    flags = [key for key, active in [('--compare', compare), ('--ab', ab), ('--maps', maps),
                                    ('--bundle', bundle)] if active]
    _run(score, dest, flags)
    doc = json.loads(Path(str(dest)+'-Score.json').read_bytes())
    if doc.get('orchestra'):
        export_parts(doc, dest)
    wav = Path(str(dest)+'.wav')
    report = json.loads(Path(str(dest)+'-Report.json').read_bytes())
    if encode:
        mp3 = Path(str(dest)+'.mp3')
        encode_print(wav, mp3, doc['title'])
        for path in (wav, mp3):
            print(path.name, measure_file(path))
        if ab and doc.get('production'):
            print('Listening comparison', encode_comparison(dest, doc['title'], report))
    return report


def encode_print(wav, mp3, title):
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-y', '-i', str(wav),
                    '-map', '0:a:0', '-map_metadata', '0', '-metadata', 'title='+title,
                    '-b:a', '320k', str(mp3)], check=True)


def encode_comparison(base, title, report):
    """Prepare a separate listening copy. No alternate audio enters the production score."""
    file = lambda suffix: Path(str(base)+suffix)
    digest = lambda suffix: sha256(file(suffix).read_bytes()).hexdigest()
    levels = report['comparison']
    if any(digest(suffix) != levels[key] for key, suffix in
           [('master', '.wav'), ('on', '-Stages-on.wav'), ('off', '-Stages-off.wav')]):
        raise ValueError('The matched WAVs must come from the same render')
    encode_print(file('-Stages-off.wav'), file('-Stages-off.mp3'), title+' · Stages off')
    info = dict(format='composer-comparison-1', score=levels['score'],
                master=digest('.mp3'), sha256=digest('-Stages-off.mp3'),
                bytes=file('-Stages-off.mp3').stat().st_size,
                masterGain=levels['masterGain'], lufs=levels['lufs'])
    path = file('-Comparison.json')
    path.write_text(json.dumps(info, allow_nan=False, indent=2), encoding='utf-8')
    return path


def linked_maps(report):
    """Expose the per-player dB moves as ordinary, editable Composer MixCurves."""
    grid = report['automation']
    freqs = grid['hz']
    for item in grid['parts']:
        g = np.asarray(item['gains'], dtype='f').reshape(-1, len(freqs))
        t = (np.arange(len(g))*grid['hop']+grid['firstFrame'])/report['rate']
        yield item['index'], MixCurve.linked(t[t >= 0], freqs, g[t >= 0])


def mix_stems(score, stems, *, maps=False):
    """Mix unmastered Composer parts in score order. Return stereo float32 and diagnostics.

    Here the oscillation, take selection and articulation are already in each
    performance. Supply the events for harmonic protection and use the nearest
    instrument family for the high-pass corner. No guide mix is accepted.
    """
    import wave
    n = round(score['duration']*RATE)
    if len(stems) != len(score['parts']):
        raise ValueError('Supply one stereo stem per part')
    with tempfile.TemporaryDirectory() as directory:
        tmp = Path(directory)
        path = tmp/'session.json'
        path.write_text(json.dumps(score, allow_nan=False), encoding='utf-8')
        for i, x in enumerate(stems):
            if (not isinstance(x, np.ndarray) or x.shape != (n, 2) or x.dtype.kind != 'f'
                    or not np.isfinite(x).all()):
                raise ValueError('Expected aligned 44.1 kHz floating point stereo stems')
            x.T.astype('<f4').tofile(tmp/f'print-{i}.f32')
        _run(path, tmp/'print', ['--stems']+(['--maps'] if maps else []))
        with wave.open(str(tmp/'print.wav')) as w:
            pcm = np.frombuffer(w.readframes(n), 'u1').reshape(n, 2, 3)
        integers = pcm.astype(np.int32) @ np.array([1, 256, 65536], np.int32)
        data = (((integers+8388608) % 16777216)-8388608).astype('f')/8388608.
        return data, json.loads((tmp/'print-Report.json').read_bytes())


def archive(base, piece_id, *, manuscript=None, proof=None):
    """Create the data-only companion to a published Studio performance."""
    import re
    if not re.fullmatch('[0-9a-f]{32}', piece_id):
        raise ValueError('Use the published 32-character track ID')
    file = lambda suffix: Path(str(base)+suffix)
    manifest = dict(format='composer-studio-1', public=True, id=piece_id,
                    mixSha256=sha256(file('.mp3').read_bytes()).hexdigest())
    score = json.loads(file('-Score.json').read_bytes())
    project = score['production']
    extras = {}
    if manuscript is not None:
        # Expand again using the same data-only reader. Packing a stale
        # manuscript would make the listening example impossible to reproduce.
        text = Path(manuscript).read_text(encoding='utf-8-sig')
        data = json.loads(text)
        names = {'composer-manuscript-1': 'Manuscript.json', 'composer-studio-score-1': 'StudioScore.json'}
        source_name = names.get(data.get('format'))
        if source_name is None:
            raise ValueError('Use a Composer manuscript or native Studio score')
        expand = ("import {readScore} from './web/public/studio/manuscript.js';"
                  "import {readFileSync} from 'node:fs';"
                  "process.stdout.write(JSON.stringify(readScore(JSON.parse(readFileSync(0,'utf8')))))")
        expanded = subprocess.check_output(['node', '--input-type=module', '-e', expand],
                                           input=text.encode('utf-8'), cwd=ROOT)
        if json.loads(expanded) != project:
            raise ValueError('The submitted score and the published performance differ')
        extras[source_name] = text.encode('utf-8')
    if proof is not None:
        receipt = json.loads(Path(proof).read_bytes())
        if (receipt.get('format') != 'composer-render-check-1' or not receipt.get('matchesMaster')
                or receipt.get('wavSha256') != sha256(file('.wav').read_bytes()).hexdigest()
                or receipt.get('source') != 'score and instrument banks'
                or manuscript is None or receipt.get('inputFormat') != data['format']
                or receipt['scoreSha256'] != sha256(extras[source_name]).hexdigest()
                or receipt['expandedScoreSha256'] != sha256(expanded).hexdigest()):
            raise ValueError('The receipt must match the master and the submitted score')
        extras['Verification.json'] = json.dumps(receipt, indent=2).encode()
    target = file('-Studio.zip')
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=7) as z:
        z.writestr('studio.json', json.dumps(manifest))
        for name, contents in extras.items():
            z.writestr(name, contents)
        z.writestr('Performance.json', json.dumps(project, ensure_ascii=False, indent=2))
        for suffix in ['Score.json', 'Report.json', 'Lead.mid', 'Parts.mid']:
            z.write(file('-'+suffix), suffix)
        z.write(ROOT/'web/public/studio/banks.json', 'BankChecksums.json')
        z.write(ROOT/'web/public/studio/credits.txt', 'Credits.txt')
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('score', type=Path)
    parser.add_argument('base', type=Path)
    parser.add_argument('--ab', action='store_true', help='Print two loudness-matched WAVs with the stages on and off')
    for name in ('compare', 'maps', 'bundle'):
        parser.add_argument('--'+name, action='store_true')
    parser.add_argument('--archive', metavar='PIECE_ID')
    args = parser.parse_args()
    render(args.score, args.base, compare=args.compare, maps=args.maps, bundle=args.bundle, ab=args.ab)
    if args.archive:
        print(archive(args.base, args.archive))
