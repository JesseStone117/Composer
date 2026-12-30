"""Download only the selected notes. Existing samples must match the manifest."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import sys
import struct
import zlib
from urllib.parse import quote
from urllib.request import urlopen, Request

ROOT = Path(__file__).resolve().parent

def verify(item):
    relative, (repo, revision, path, expected) = item
    target = ROOT / relative
    if not target.resolve().is_relative_to(ROOT):
        raise ValueError(relative)
    if target.exists():
        data = target.read_bytes()
    else:
        if "--offline" in sys.argv:
            raise FileNotFoundError(relative)
        if repo == 'OpenAIR':
            if not path.startswith('https://webfiles.york.ac.uk/OPENAIR/IRs/'):
                raise ValueError(path)
            url = path
        else:
            url = f"https://raw.githubusercontent.com/{repo}/{revision}/{quote(path)}"
        with urlopen(url, timeout=90) as response:
            data = response.read()
    if sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected audio content in {relative}")
    if not target.exists():
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(data)

def vowel(relative, spec):
    """Verify or fetch one isolated long-tone exercise, never the full corpus."""
    name, start, size, raw_size, digest = spec
    target = ROOT / relative
    if (target.parent != ROOT/'players'/'vowels' or target.resolve() != target
            or Path(name).name != target.name or not target.name.endswith('.wav')
            or not name.startswith('FULL/') or '/long_tones/' not in name
            or not 0 < size < 5000000 or not 0 < raw_size < 5000000):
        raise ValueError(relative)
    if target.exists():
        data = target.read_bytes()
    else:
        if '--offline' in sys.argv:
            raise FileNotFoundError(relative)
        # A small margin covers the variable-length ZIP header. Refuse full
        # responses, a changed member, or data larger than the pinned take.
        req = Request('https://zenodo.org/records/1442513/files/VocalSet11.zip',
                      headers={'Range': f'bytes={start}-{start+size+511}'})
        with urlopen(req, timeout=90) as response:
            if response.status != 206 or not response.getheader('Content-Range','').startswith(f'bytes {start}-'):
                raise ValueError('Expected a single byte range for '+relative)
            chunk = response.read(size+513)
        if len(chunk) != size+512 or chunk[:4] != b'PK\x03\x04' or chunk[8:10] != b'\x08\x00':
            raise ValueError('Unexpected ZIP header for '+relative)
        length, extra = struct.unpack_from('<HH', chunk, 26)
        pos = 30+length+extra
        if chunk[30:30+length] != name.encode('ascii') or pos > 512:
            raise ValueError('Unexpected ZIP entry for '+relative)
        decoder = zlib.decompressobj(-15)
        data = decoder.decompress(chunk[pos:pos+size], raw_size+1)
        if not decoder.eof or decoder.unused_data:
            raise ValueError('Incomplete ZIP member for '+relative)
    if (len(data) != raw_size or sha256(data).hexdigest() != digest
            or data[:4] != b'RIFF' or data[8:12] != b'WAVE'):
        raise ValueError('Unexpected vocal recording in '+relative)
    if not target.exists():
        target.parent.mkdir(exist_ok=True)
        with target.open('xb') as output:
            output.write(data)

if __name__ == "__main__":
    samples = json.loads((ROOT / "samples.json").read_text())
    if '--hall' in sys.argv or '--studio' in sys.argv or '--orchestra' in sys.argv:
        samples.update(json.loads((ROOT / 'players' / 'manifest.json').read_text()))
    if '--studio' in sys.argv or '--orchestra' in sys.argv:
        samples.update(json.loads((ROOT / 'players' / 'studio.json').read_text()))
    if '--orchestra' in sys.argv:
        samples.update(json.loads((ROOT / 'players' / 'orchestra.json').read_text()))
        samples.update(json.loads((ROOT / 'players' / 'upper.json').read_text()))
        for manifest in ['rhythm.json', 'keys.json']:
            samples.update(json.loads((ROOT / 'players' / manifest).read_text()))
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(verify, samples.items()))
    count = len(samples)
    if '--orchestra' in sys.argv:
        vowels = json.loads((ROOT / 'players' / 'vowels.json').read_text())
        vowels.update(json.loads((ROOT / 'players' / 'entrances.json').read_text()))
        for path, entry in vowels.items():
            vowel(path, entry)
        count += len(vowels)
    print(f"Verified {count} samples.")
