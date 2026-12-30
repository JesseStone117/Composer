"""Prepare the general orchestra from individually licensed, checksum-pinned samples.

There is deliberately no composition or reference input. Only run to rebuild
the distributed Studio banks. Normal rendering reads the packed banks directly.
"""
from pathlib import Path
from collections import defaultdict
from hashlib import sha256
import sys
import json
import re
import wave
import numpy as np

from studio_banks import RATE, DEST, pack, profile

# Each physical articulation has one layer. Repetitions at the same dynamic
# are separate takes. Only the single-shot layers are allowed to ring out.
SOURCES = {
    'Violin Section': ('violins', 'susvib trem spic pizz'),
    'Viola Section': ('violas', 'susvib trem spic pizz'),
    'Cello Section': ('celli', 'susvib trem spic pizzt'),
    'Solo Contrabass': ('bass', 'susnv pizz'),
    'F Horn': ('horns', 'sus stac mute'),
    'Trumpet': ('trumpet', 'sus stac'),
    'Tenor Trombone': ('trombone', 'sus stac'),
    'Tuba': ('tuba', 'sus'),
    'Bassoon': ('bassoon', 'sus vib'),
    'Clarinet': ('clarinet', 'suslong'),
    'Piccolo': ('piccolo', 'sus'),
    'Flute': ('transverse', 'susvib expvib'),
    'Oboe': ('oboes', 'sus vib'),
}
LONG = {'susvib': 'Arco', 'susnv': 'Arco', 'sus': 'Sustain', 'trem': 'Tremolo',
        'vib': 'Vibrato', 'expvib': 'Expressive', 'suslong': 'Sustain', 'mute': 'Muted'}
SHORT = {'spic': 'Spiccato', 'pizz': 'Pizzicato', 'pizzt': 'Pizzicato', 'stac': 'Staccato'}
DRUMS = {'bdrum': ('bassdrum', 36), 'snare': ('snare', 38),
         'gong': ('gong', 52), 'crash': ('cymbal', 49), 'susp': ('cymbal', 49)}

def load(path, digest):
    file = Path(path)
    if not file.resolve().is_relative_to(Path.cwd()) or sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError('Missing or changed individual sample '+path)
    with wave.open(str(file), 'rb') as w:
        assert w.getframerate() == RATE and w.getsampwidth() in (2,3)
        raw = w.readframes(w.getnframes())
        if w.getsampwidth() == 2:
            x = np.frombuffer(raw, '<i2').astype('f')/32768
        else:
            v = np.frombuffer(raw,'u1').reshape(-1,3) @ np.array([1,256,65536],np.int32)
            x = ((v+8388608)%16777216-8388608).astype('f')/8388608
        return x.reshape(-1,w.getnchannels())

def pitch(name):
    v = re.search(r'_([A-G])(#?)([0-7])_', name+'_')
    if not v:
        raise ValueError(name)
    return (int(v[3])+2)*12+'C D EF G A B'.index(v[1])+len(v[2])

def classify(raw):
    name = Path(raw).stem
    family, art = raw.split('/')[1:3]
    if family=='Solo Violin' and art=='Arco Vib':
        layer='Arco · strong' if name.endswith('_f') else 'Arco · soft'
        return 'principal',layer,pitch(name)-12,False,False
    if family in SOURCES:
        voice, arts = SOURCES[family]
        art = art.lower()
        if art not in arts.split():
            return
        root = pitch(name)
        dynamic = re.search('_v([1-4])',name)
        layer = (SHORT|LONG)[art]
        if family.endswith('Section') and art=='susvib':
            layer = 'Arco · soft' if dynamic[1]=='1' else 'Arco · strong'
        if family in ('F Horn','Trumpet','Tenor Trombone') and art=='sus':
            layer = 'Sustain · strong' if int(dynamic[1])>=3 else 'Sustain · soft'
        if family in ('Flute','Oboe') and layer=='Arco':
            layer='Sustain'
        return voice,layer,root,art in SHORT,False
    if family == 'Timpani':
        root = [0,41.49,46.55,49.18,52.4,54.1][int(name[7])]
        return 'timpani','Roll' if 'Roll' in name else 'Mallet',root,True,True
    if family == 'Glock':
        return 'glock','Mallet',pitch(name),True,False
    for prefix,(voice,root) in DRUMS.items():
        if name.startswith(prefix):
            loud = any(v in name.split('_') for v in ('fff','f','ff'))
            layer = 'Strong' if loud else 'Soft'
            if 'roll' in name: layer = 'Crescendo'
            elif 'scrape' in name: layer = 'Scrape'
            elif 'nosnare' in name: layer = 'Snares off'
            elif prefix=='susp': layer = 'Suspended'
            return voice,layer,root,True,True

def taper(x):
    # Keep the attack, remove a cut at the end of the sample.
    n = min(len(x)//7, round(.13*RATE))
    x[-n:]*=np.linspace(1.,0,n,dtype='f')[:,None]
    return x

def transient(x,root,marker):
    mono = x.mean(axis=1)
    v = mono[:len(x)//220*220].reshape(-1,220)
    rms = np.sqrt(np.mean(v**2,axis=1))
    peak = max(rms)
    pos = max(0,int(np.argmax(rms>.025*peak))-2)
    top = max(peak*.25,np.percentile(rms,95))
    return dict(root=int(round(root)),cents=round((root-round(root))*100,2),
                onset=pos*220,attack=0,level=round(float(20*np.log10(top)),2),
                spread=0,treble=-20,fundamental=0,oneShot=True,unpitched=marker)

# Separate banks keep the earlier checksums and exported projects valid.
EXTRA = {
    'tenor_': ('toms', 'Low tenor', 41),
    'tenorH_': ('toms', 'High tenor', 48),
    'EthnicLargeMallet_': ('toms', 'Large drum · mallet', 43),
    'EthnicLargeSticks_': ('toms', 'Large drum · sticks', 45),
    'ethnicLowOpen_': ('toms', 'Open hand drum', 64),
    'crash_hit_ff_': ('metals', 'Tight clash', 49),
    'susp_hit_hardmall_': ('metals', 'Hard mallet', 57),
    'tambourine_': ('metals', 'Tambourine', 54),
}
NEW_BANKS = ('shortbass', 'harpsichord', 'toms', 'metals')

def extra_samples(only=None):
    entries = {}
    for manifest in ['players/rhythm.json', 'players/keys.json']:
        entries.update(json.loads(Path(manifest).read_bytes()))
    result = defaultdict(list)
    for path, (repo, _, raw, digest) in sorted(entries.items()):
        name = Path(raw).stem
        pitched = False
        if repo == 'sgossner/VCSL' and name.startswith('ZuckermannKitHarpsi_'):
            voice, art, root, pitched = 'harpsichord', 'Pluck', pitch(name), True
        elif repo == 'sgossner/VSCO-2-CE' and name.startswith('BKCtbss_Spic_'):
            voice, art, root, pitched = 'shortbass', 'Spiccato', pitch(name), True
        else:
            if repo != 'sgossner/VSCO-2-CE':
                raise ValueError('Unrecognized sample source')
            voice, art, root = next(spec for prefix, spec in EXTRA.items() if name.startswith(prefix))
        if only and only != voice:
            continue
        length = dict(shortbass=1.65, harpsichord=4, toms=2, metals=5)[voice]
        x = load(path,digest)[:round(RATE*length)].copy()
        meta = transient(x,root,not pitched)
        meta.update(art=art,source=Path(path).stem)
        result[voice].append((taper(x),meta))
    return result

def orchestra(only=None):
    if only in NEW_BANKS:
        return extra_samples(only)
    entries={}
    for path in ['samples.json','players/manifest.json','players/studio.json','players/orchestra.json','players/upper.json']:
        entries.update(json.loads(Path(path).read_bytes()))
    result=defaultdict(list)
    for path,(repo,_,raw,digest) in sorted(entries.items()):
        if repo!='sgossner/VSCO-2-CE':continue
        spec=classify(raw)
        if not spec:continue
        voice,layer,root,short,marker=spec
        if only and voice!=only:continue
        if 'studio-' in path and voice!='principal':continue
        x=load(path,digest)
        x=x[:int(RATE*(7.5 if voice in ('gong','cymbal','glock','timpani','bassdrum') else 5.1))].copy()
        if short:
            meta=transient(x,root,marker and voice!='timpani')
        else:
            try:
                meta=profile(x,root)
            except ValueError:
                print('Check pitch',raw,flush=True)
                continue
        meta.update(art=layer,source=Path(path).stem)
        result[voice].append((taper(x),meta))
    if not only:
        result.update(extra_samples())
    return result

ORDER=['Arco','Arco · soft','Arco · strong','Sustain','Sustain · soft','Sustain · strong',
       'Soft','Strong','Ah','Open ah','Oh','Oo','Eh','Tremolo','Spiccato','Pizzicato',
       'Staccato','Muted','Vibrato','Expressive','Mallet','Roll','Snares off','Suspended','Crescendo','Scrape',
       'Pluck',*(art for _,art,_ in EXTRA.values())]

def save(entries):
    banks=json.loads((DEST/'banks.json').read_bytes())
    catalogue=DEST/'takes.js'
    const='// Generated from the packed banks by orchestra_banks.py.\nexport const layers='
    data=json.loads(catalogue.read_text('utf8').split(const)[-1]) if catalogue.exists() else {}
    for voice,takes in sorted(entries.items()):
        arts=sorted({m['art'] for x,m in takes},key=ORDER.index)
        labels=[]
        for i,name in enumerate(arts):
            subset=[m for _,m in takes if m['art']==name]
            for meta in subset:meta['layer']=i
            labels.append(dict(name=name,roots=sorted({m['root'] for m in subset}),
                               shot=bool(subset[0].get('oneShot')),takes=[m['source'] for m in
                               sorted(subset,key=lambda m:(m['root'],m['source']))]))
        takes.sort(key=lambda row:(row[1]['root'],row[1]['layer'],row[1]['source']))
        data[voice]=labels
        banks[voice]=pack(voice,takes)
    (DEST/'banks.json').write_text(json.dumps(banks,indent=2)+'\n',encoding='ascii')
    catalogue.write_text(const+json.dumps(data,ensure_ascii=False,indent=1,sort_keys=True)+'\n',encoding='utf8')

if __name__=='__main__':
    if '--rhythm' in sys.argv:
        save(extra_samples())
        sys.exit(0)
    if '--vocals' not in sys.argv:
        save(orchestra())
    if '--instruments' not in sys.argv:
        from choir_banks import choir
        from short_vowels import short_vowels
        save({**choir(), **short_vowels()})
