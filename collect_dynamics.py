"""Cache isolated dynamics for the Studio banks. No music, stems or repository audio inputs."""
import argparse
import concurrent.futures as futures
import hashlib
import io
import re
import struct
import time
import zipfile
import zlib
from pathlib import Path
from urllib.request import Request, urlopen

SOL = 'https://zenodo.org/records/3685367/files/'
VOCAL = 'https://zenodo.org/records/1442513/files/VocalSet11.zip'
IOWA = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Strings/'
BLOCK = 16 * 1024 * 1024
# Individual MTG violin technique exercises released on Freesound under
# CC BY 3.0. This list does not refer to the separately licensed corpus.
EXERCISES = (356437, 356434, 356431, 356430, 356426, 356410)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def request(url, start=None, count=BLOCK):
    headers = {'User-Agent': 'Composer-SampleBuilder/1.0 (limited, attributed sample import)'}
    if start is not None:
        end = start + count - 1
        headers['Range'] = f'bytes={start}-{end}'
    for attempt in range(7):
        try:
            with urlopen(Request(url, headers=headers), timeout=90) as response:
                if start is not None:
                    span = response.getheader('Content-Range', '')
                    require(response.status == 206 and span.startswith(f'bytes {start}-{end}/'),
                            f'Expected byte range for {url}, received {span}')
                result = response.read(count + 1)
                require(len(result) <= count and (start is None or len(result) == count),
                        f'Unexpected size {len(result)} of {count} for {url}')
                return result
        except Exception as error:
            if attempt == 6 or getattr(error, 'code', None) == 404:
                raise
            wait = max(2**attempt, 15 if getattr(error, 'code', None) == 429 else 0)
            print('Retry in', wait, str(error)[:100], flush=True)
            time.sleep(wait)


def target(root, name):
    path = root / name
    require(path.resolve() == path and path.parent == root, f'Unexpected cache path {path}')
    return path


def tiny(root):
    for name, size, md5 in [
            ('TinySOL_metadata.csv', 317576, 'a86c9bb115f69e61f2f25872e397fc4a'),
            ('TinySOL.tar.gz', 1026917185, '36030a7fe389da86c3419e5ee48e3b7f')]:
        path = target(root, name)
        if not path.exists():
            part = target(root, name+'.partial')
            with part.open('ab') as out:
                while out.tell() < size:
                    out.write(request(SOL + name, out.tell(), min(size-out.tell(), BLOCK)))
                    if out.tell() % (BLOCK*5) == 0:
                        print(name, out.tell(), '/', size, flush=True)
            with part.open('rb') as f:
                require(hashlib.file_digest(f, 'md5').hexdigest() == md5, name+' download mismatch')
            part.rename(path)
        with path.open('rb') as f:
            require(hashlib.file_digest(f, 'md5').hexdigest() == md5, name+' checksum mismatch')
        print(name, 'verified', flush=True)


def directory():
    # Read the published central directory, then only the isolated long tones.
    tail = request(VOCAL, 2077243557, 22)
    require(tail[:4] == b'PK\x05\x06', 'VocalSet archive changed')
    length, pos = struct.unpack_from('<II', tail, 12)
    require(0 < length < 4000000 and length+pos == 2077243557, 'ZIP directory changed')
    d = request(VOCAL, pos, length)
    with zipfile.ZipFile(io.BytesIO(d + tail[:16] + b'\x00'*4 + tail[20:])) as archive:
        entries = [m for m in archive.infolist() if re.fullmatch(
            r'FULL/(?:fe)?male\d+/long_tones/(pp|messa|forte)/[fm]\d+_long_\1_[aeiou]\.wav',
            m.filename)]
    require(len(entries) == 299, f'Expected 299 long tones, found {len(entries)}')
    return entries


def singers(root):
    def fetch(m):
        name = m.filename.rsplit('/', 1)[-1]
        path = target(root, name)
        require(0 < m.file_size < 4000000 and 0 < m.compress_size < 4000000, name)
        if path.exists():
            data = path.read_bytes()
        else:
            data = request(VOCAL, m.header_offset, m.compress_size + 512)
            length, extra = struct.unpack_from('<HH', data, 26)
            pos = 30+length+extra
            require(data[:4] == b'PK\x03\x04' and data[8:10] == b'\x08\x00' and
                    data[30:30+length] == m.filename.encode('ascii') and pos < 512, name)
            d = zlib.decompressobj(-15)
            data = d.decompress(data[pos:pos+m.compress_size], m.file_size + 1)
            require(d.eof and not d.unused_data and not d.unconsumed_tail, name)
        require(len(data) == m.file_size and data[:4] == b'RIFF' and data[8:12] == b'WAVE'
                and zlib.crc32(data) == m.CRC, 'Vowel mismatch '+name)
        if not path.exists():
            with path.open('xb') as f:
                f.write(data)
    pending = sorted(directory(), key=lambda e: ('aoiue'.index(e.filename[-5]), e.header_offset))
    with futures.ThreadPoolExecutor(2) as pool:
        for i, _ in enumerate(pool.map(fetch, pending), 1):
            if i % 20 == 0 or i == len(pending):
                print('VocalSet', i, '/', len(pending), flush=True)


def bridges(root):
    for number in EXERCISES:
        path = target(root, f'MTG-{number}.mp3')
        if not path.exists():
            page = request(f'https://freesound.org/people/MTG/sounds/{number}/').decode('utf-8')
            require('creativecommons.org/licenses/by/3.0/' in page and
                    'instrument::violin' in page and 'Violin scales' in page and
                    re.search(r'mode::(major|natural minor)', page), 'Check exercise license')
            url = f'https://cdn.freesound.org/previews/356/{number}_6552981-hq.mp3'
            require('data-static-file-url="'+url+'"' in page, 'Check public sample address')
            data = request(url, count=1800000)
            require(data.startswith((b'ID3', b'\xff')), 'Expected a public MP3 sample')
            with path.open('xb') as f:
                f.write(data)
        print('Bow change source', number, flush=True)


def iowa(root):
    # Use defined strings throughout a register, including overlapping positions.
    for instrument, strings in [('Violin', ['G.G3B3','G.C4B4','D.D4B4','D.C5B5','E.E5B5','E.C6B6']),
                                ('Cello', ['C.C2B2','G.G2Gb3','D.D3Db4','A.A3Ab4','A.A4A5'])]:
        for interval in strings:
            for intensity in ('pp','mf','ff'):
                name = f'{instrument}.arco.{intensity}.sul{interval}.mono.aif'
                # The middle take is indexed as C4B5 in the 2012 catalogue.
                if name == 'Violin.arco.mf.sulG.C4B4.mono.aif':
                    name = 'Violin.arco.mf.sulG.C4B5.mono.aif'
                path = target(root, name)
                if not path.exists():
                    data = request(IOWA + instrument.lower()+'2012/'+name, count=20*1024*1024)
                    require(data[:4] == b'FORM' and data[8:12] == b'AIFF'
                            and int.from_bytes(data[4:8], 'big')+8 == len(data), name)
                    with path.open('xb') as f:
                        f.write(data)
            print('Iowa', instrument, interval, flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('cache', type=Path)
    ap.add_argument('library', choices=['singers','tiny','iowa','bridges'])
    args = ap.parse_args()
    folder = args.cache.absolute()
    require(folder.resolve() == folder, 'Use a physical cache directory')
    folder.mkdir(exist_ok=True)
    {'singers': singers, 'tiny': tiny, 'iowa': iowa, 'bridges': bridges}[args.library](folder)
