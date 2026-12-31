"""Read and publish Composer library files. Sent over SSH, never installed."""
import ast
import base64
import binascii
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import re
import socket
import stat
import struct
import subprocess
import sys
import secrets
import zipfile
import zlib

STUDIO_LIMIT = 750 * 1024**2

def check(condition, msg):
    if not condition:
        raise SystemExit(msg)

def volume():
    import pwd
    check(socket.gethostname() == 'jessestone-dev-droplet', 'Unexpected Composer host')
    config = json.loads(Path('/etc/operations-dashboard/projects/composer/project.json').read_bytes())
    check(config['application']['id'] == 'composer' and
          config['domain']=='composer.jessestone.dev' and
          config['deployment']['service']=='project-composer.service', 'Unexpected project')
    raw=subprocess.check_output(['systemctl','show','project-composer.service',
                                 '-p','ActiveState','-p','MainPID','-p','User','-p','WorkingDirectory'],text=True)
    service=dict(x.split('=',1) for x in raw.splitlines())
    check(service['ActiveState']=='active' and service['WorkingDirectory']=='/app',
          'Composer service is not active')
    account=pwd.getpwnam(service['User'])
    pid=int(service['MainPID'])
    check(pid>1 and account.pw_uid>0 and Path(f'/proc/{pid}').stat().st_uid==account.pw_uid,
          'Unexpected Composer runtime identity')
    # Use only the managed library volume visible in this live service.
    mounts=Path(f'/proc/{pid}/mountinfo').read_text().splitlines()
    runtime=Path(f'/proc/{pid}/root')
    link=runtime/'app/library'
    # Absolute symlinks inside the service's isolated filesystem are relative
    # to its root, not to the SSH host. Resolve only managed volume names.
    check(link.is_symlink() and link.lstat().st_uid==0, 'Unexpected library link')
    target=os.readlink(link)
    check(re.fullmatch(r'/state/[0-9]+',target), 'Not a managed state volume')
    pattern=r'/etc/operations-dashboard/projects/\.isolation/composer/state/[a-f0-9]{32}'
    check(any(line.split()[4]==target and re.fullmatch(pattern,line.split()[3])
              for line in mounts), 'No persistent Composer library mount')
    root=runtime/target[1:]
    check(root.is_dir() and not root.is_symlink() and root.stat().st_uid==account.pw_uid,
          'Unexpected storage owner or mount')
    # Never accept a path or command from an upload. Work as the service user.
    os.chdir(root)
    os.setgroups([])
    os.setgid(account.pw_gid)
    os.setuid(account.pw_uid)
    os.umask(0o077)

def current(public=False):
    path=Path('public.json' if public else 'index.bin')
    check(not path.is_symlink(),'Invalid index')
    if not path.exists():return b''
    check(path.is_file() and 29<=path.stat().st_size<=2*1024**2,'Unexpected index')
    return path.read_bytes()

def sha(data):
    return hashlib.sha256(data).hexdigest()

def document(data, expected):
    try:
        value=json.loads(data.decode('utf-8'))
    except (ValueError, RecursionError):
        raise SystemExit('Invalid UTF-8 JSON')
    check(isinstance(value,dict) and value.get('format')==expected,'Invalid document format')
    return value

def number(n, low, high):
    return type(n) in (int,float) and low<=n<=high

def validate_orchestra(lanes,duration):
    check(isinstance(lanes,list) and 1<=len(lanes)<=128,'Invalid orchestra')
    ids=set()
    count=0
    for lane in lanes:
        check(isinstance(lane,dict) and set(lane)=={'id','name','notes'} and
              isinstance(lane['id'],str) and re.fullmatch('[a-z0-9-]{1,64}',lane['id']) and
              lane['id'] not in ids and isinstance(lane['name'],str) and
              lane['name'].strip() and len(lane['name'])<=64 and
              isinstance(lane['notes'],list) and lane['notes'],'Invalid orchestra part')
        ids.add(lane['id'])
        count+=len(lane['notes'])
        check(count<=50000,'Too many orchestra events')
        last=0
        for note in lane['notes']:
            check(isinstance(note,dict) and set(note)=={'t','d','p','g'} and
                  number(note['t'],last,duration) and number(note['d'],0,duration-note['t']+.00001)
                  and note['d']>0 and type(note['p']) is int and 1<=note['p']<=127
                  and number(note['g'],0,100),'Invalid orchestra event')
            last=note['t']

def validate_production(score):
    """Allow only a data-only Studio score, never sample paths or plugin state."""
    doc=score['production']
    duration=score['duration']
    check(isinstance(doc,dict) and set(doc)=={'format','title','duration','sections','parts','master'}
          and doc['format']=='composer-studio-score-1' and duration<=360
          and all(doc[k]==score[k] for k in ('title','duration','sections'))
          and isinstance(doc['parts'],list) and 1<=len(doc['parts'])<=64,'Invalid Studio score')
    groups={'strings','winds','brass','choir','percussion','harp','solo','other'}
    instruments=('violin harp cello flute oboe horn principal violins violas celli bass '
                 'clarinet bassoon piccolo transverse oboes horns trumpet trombone tuba choir choirshort choirbelt tubular '
                 'timpani bassdrum snare cymbal gong glock shortbass harpsichord toms metals '
                 'choirflow choirrise iowaviolin iowacello solviolin solviola solcello solbass '
                 'solhorn soltrumpet soltrombone soltuba soloboe solclarinet solbassoon solflute solsax solaccordion').split()
    def curve(path,limit,lo,hi):
        check(isinstance(path,list) and 1<=len(path)<=4096,'Invalid curve')
        last=-1
        for point in path:
            check(isinstance(point,list) and len(point)==2 and number(point[0],0,limit)
                  and point[0]>last and number(point[1],lo,hi),'Invalid automation')
            last=point[0]
    def controls(obj,fields,paths,extras=''):
        names=set(fields.split())
        keys=set(paths.split())
        check(isinstance(obj,dict) and set(obj)<=names|keys|set(extras.split()),'Unexpected Studio field')
        check(all(number(obj[k],-200,65536) for k in names.intersection(obj)),'Invalid setting')
        for key in keys.intersection(obj):
            if key in ('intensity','vibratoDepth','vibratoRate'):
                limits={'intensity':(0,1),'vibratoDepth':(0,38),'vibratoRate':(2,9)}
                curve(obj[key],duration,*limits[key])
            else:
                curve(obj[key],duration,-96 if key=='ride' and obj is master else -30,18)
    def vocal_controls(obj, vocal):
        if any(k in obj for k in ('diction','unison','choirRows','rowDepth','onset','coda')):
            check(vocal,'Choose a choir for vocal settings')
        check(type(obj.get('choirRows',1)) is int and 1<=obj.get('choirRows',1)<=4
              and all(number(obj.get(k,0),0,1) for k in ('diction','unison','rowDepth')),
              'Invalid choir setting')
        for k in ('onset','coda'):
            check(k not in obj or obj[k] in ('h','s','st','t','f','p','d','g'),'Invalid consonant')
    def dynamics(obj, voice):
        check(all(number(obj.get(k,0),0,1) for k in ('slur','variation','bowLink'))
              and number(obj.get('dynamicSpan',0),0,36)
              and number(obj.get('breathCycle',0),0,24)
              and number(obj.get('crest',.5),.12,.88),'Invalid performance dynamics')
        check('crest' not in obj or voice=='choirrise','Choose a recorded swell')
        check('breathCycle' not in obj or voice in ('choir','choirflow','choirrise'),'Choose a sustained choir')
        check('bowLink' not in obj or voice in ('violin','principal','violins','solviolin','iowaviolin'),
              'Choose a violin for recorded legato')
    master=doc['master']
    controls(master,'space decay preDelay clarity tame compression bassMono width tone ceiling drive target',
             'ride colour spread move','eq buses chain')
    buses=master.get('buses',{})
    check(isinstance(buses,dict) and set(buses)<=groups,'Invalid Studio buses')
    for bus in buses.values():
        controls(bus,'db pan width send air warmth','ride colour move depth spread','mute solo')
        check(all(type(bus.get(k,False)) is bool for k in ('mute','solo')),'Invalid bus switch')
    chain=master.get('chain',[])
    check(isinstance(chain,list) and len(chain)<=64,'Invalid Studio chain')
    total=0
    for stage in chain:
        controls(stage,'hz q window amount threshold start end fade','mid side balance',
                 'name mode scope linked bypass map precision follow goals')
        mode=stage.get('mode','tone')
        check(mode in ('tone','attack','body','loud','quiet','resonance','grid','follow')
              and isinstance(stage.get('scope','master'),str) and stage.get('scope','master') in groups|{'master','room'}
              and isinstance(stage.get('name',mode),str) and 1<=len(stage.get('name',mode))<=48
              and all(type(stage.get(k,False)) is bool for k in ('linked','bypass'))
              and (mode=='grid')==('map' in stage)
              and ('precision' not in stage or mode=='grid' and type(stage['precision']) is bool)
              and (mode=='follow')==('follow' in stage),'Invalid mix stage')
        if mode=='follow':
            follow=stage['follow']
            bounds={'depth':(-12,12),'memory':(8,1800),'floor':(-114,-24),
                    'sensitivity':(1,24),'width':(-36,6)}
            check(isinstance(follow,dict) and set(follow)==set(bounds)|{'kind','scale','full','bands'}
                  and follow['kind'] in ('partials','attack','sustain','tail','level','image')
                  and follow['scale'] in ('ear','linear') and type(follow['full']) is bool
                  and type(follow['bands']) is int and 1<=follow['bands']<=stage.get('window',4096)//2+1
                  and all(number(follow[k],lo,hi) for k,(lo,hi) in bounds.items())
                  and (follow['kind']!='image' or stage.get('linked') is False),'Invalid adaptive processor')
        goals='goals' in stage
        check(not goals or mode=='follow' and follow['kind']=='level','Invalid target map')
        if mode=='grid' or goals:
            data=stage['goals' if goals else 'map']
            check(isinstance(data,dict) and set(data)=={'times','hz','values'},'Invalid map fields')
            for key,limit,high in [('times',65536,360),('hz',8192,22050)]:
                axis=data[key]
                check(isinstance(axis,list) and 1<=len(axis)<=limit
                      and all(number(v,0,high) and (not i or v>axis[i-1]) for i,v in enumerate(axis)),
                      'Invalid map axis')
            size=len(data['times'])*len(data['hz'])
            values=data['values']
            check(isinstance(values,list) and len(values) in (size,size*3) and len(values)<=2000000
                  and (not goals or len(values)==size)
                  and all(number(v,-110 if goals else -80,0 if goals else 36) for v in values),'Invalid map gains')
            total+=len(values)
            check(total<=4000000,'Too many map values')
    bands=master.get('eq',[])
    check(isinstance(bands,list) and len(bands)<=32,'Invalid EQ')
    for band in bands:
        controls(band,'hz q','mid side balance')
    rows=[]
    count=0
    seconds=0
    for i,p in enumerate(doc['parts']):
        controls(p,'db pan width send focus warmth air pitch calibration levelMatch anchor soften join vibrato rate delay attack release breath '
                 'seed singers maxShift stability bow shift detune stagger contact scatter attackMatch support roster align register '
                 'slur bowLink variation crest dynamicSpan breathCycle choirRows rowDepth diction unison',
                 'ride colour move depth priority intensity vibratoDepth vibratoRate','name voice notes mute solo bus singer')
        vocal=p.get('voice') in ('choir','choirshort','choirflow','choirrise','choirbelt')
        vocal_controls(p,vocal)
        dynamics(p,p.get('voice'))
        if 'singer' in p:
            check(vocal and isinstance(p['singer'],str) and re.fullmatch(r'[mf][1-9][0-9]?', p['singer'])
                  and (not p.get('register') or (p.get('register')==1 and p['singer'].startswith('m'))
                       or (p.get('register')==2 and p['singer'].startswith('f'))),'Invalid preferred singer')
        check(number(p.get('align',0),0,1) and ('register' not in p or (vocal and
              type(p['register']) is int and p['register'] in (0,1,2))),'Invalid onset or choir selection')
        check(number(p.get('support',0),0,1) and ('roster' not in p or (vocal and
              type(p['roster']) is int and p['roster'] in (0,1))),'Invalid legato or singer settings')
        check(type(p.get('maxShift',0)) is int and 0<=p.get('maxShift',0)<=12,'Invalid singer pitch limit')
        check(p.get('voice') in instruments and isinstance(p.get('bus','other'),str) and
              p.get('bus','other') in groups and
              isinstance(p.get('name'),str) and 1<=len(p['name'])<=48 and
              type(p.get('solo')) is bool and type(p.get('mute')) is bool and
              isinstance(p.get('notes'),list) and len(p['notes'])<=8000,'Invalid instrument')
        notes=[]
        for note in p['notes']:
            controls(note,'p t d g cents take layer offset accent attack release join vibrato '
                     'sample second pan send shift bow contact singers stability handoff support align slur crest bowLink diction unison',
                     '','bend shape tone slide blend intensity fader lead onset coda')
            vocal_controls(note,vocal)
            dynamics(note,p['voice'])
            check(all(k in note for k in ('p','t','d','g')) and number(note.get('slide',0),-200,200),
                  'Incomplete note')
            check(number(note.get('support',0),0,1) and number(note.get('align',0),0,1),'Invalid note timing support')
            check(type(note.get('lead',False)) is bool,'Invalid melody flag')
            if 'fader' in note:
                curve(note['fader'],note['d'],-72,18)
            for key in ('shape','tone','bend','blend','intensity'):
                if key in note:
                    a=note[key]
                    lo,hi={'shape':(0,3),'tone':(-12,12),'bend':(-1200,1200),
                           'blend':(0,1),'intensity':(0,1)}[key]
                    check(isinstance(a,list) and 2<=len(a)<=64 and all(number(v,lo,hi) for v in a),
                          'Invalid expression')
            notes.append({k:note[k] for k in ('p','t','d','g')})
            count+=1
            seconds+=note['d']+.25
        if notes:
            rows.append(dict(id='part-'+str(i+1),name=p['name'],notes=notes))
    check(count<=32000 and seconds<=24000 and rows==score.get('orchestra',[]),'Studio and parts disagree')

def validate_score(score, study=False):
    # Accept only the public score schema. In particular a study must never
    # include recorded audio, private link fields or extra data in its notes.
    fields={'format','title','duration','notes','sections'}
    if study:
        check(set(score)<=fields,'Unexpected study fields')
    else:
        check(set(score)-{'orchestra','production','comparison'}==fields|{'description','mix'},'Unexpected piece fields')
    duration=score.get('duration')
    notes=score.get('notes')
    sections=score.get('sections',[])
    check(isinstance(score.get('title'),str) and len(score['title'])<=72 and
          number(duration,1,3600) and isinstance(notes,list) and len(notes)<=8000 and
          isinstance(sections,list),'Invalid score')
    if 'orchestra' in score:
        validate_orchestra(score['orchestra'],duration)
    if 'production' in score:
        validate_production(score)
    if 'comparison' in score:
        info=score['comparison']
        check(not study and 'production' in score
              and any(not s.get('bypass') and s.get('amount',1)>0 for s in score['production']['master'].get('chain',[]))
              and isinstance(info,dict) and set(info)=={'bytes','sha256','masterGain','lufs'}
              and type(info['bytes']) is int and 256<info['bytes']<=24*1024**2
              and isinstance(info['sha256'],str) and re.fullmatch('[0-9a-f]{64}',info['sha256'])
              and number(info['masterGain'],0,1) and info['masterGain']>0
              and number(info['lufs'],-120,6),'Invalid stage comparison')
    last=0
    for note in notes:
        check(isinstance(note,dict) and set(note)<={'p','t','d','part','dynamics'} and
              type(note.get('p')) is int and 36<=note['p']<=93 and
              number(note.get('t'),max(0,last-.00001),duration) and
              number(note.get('d'),.08,duration-note['t']+.00001) and
              isinstance(note.get('part',''),str),'Invalid note')
        last=note['t']+note['d']
        if 'dynamics' in note:
            gains=note['dynamics']
            check(isinstance(gains,list) and 2<=len(gains)<=16 and
                  all(number(g,0,1.2) for g in gains),'Invalid dynamics')
    for section in sections:
        check(isinstance(section,dict) and set(section)=={'t','name'} and
              isinstance(section['name'],str) and number(section['t'],0,duration)
              and section['t']<duration,'Invalid section')

def catalog(data):
    value=document(data,'composer-library-1')
    items=value.get('pieces')
    check(set(value)=={'format','pieces'} and isinstance(items,list),'Invalid catalog')
    ids=set()
    for item in items:
        check(isinstance(item,dict) and set(item)=={'id','title','duration','description'} and
              isinstance(item['id'],str) and re.fullmatch('[a-f0-9]{32}',item['id']) and
              item['id'] not in ids and number(item['duration'],1,3600) and
              isinstance(item['title'],str) and len(item['title'])<=72 and
              isinstance(item['description'],str) and len(item['description'])<=1024,
              'Invalid catalog entry')
        ids.add(item['id'])
    return items

def public_upload(piece_id, data, index, comparison=None):
    score=document(data,'composer-piece-1')
    validate_score(score)
    check(('comparison' in score)==(comparison is not None),'Missing or unexpected comparison')
    if comparison is not None:
        info=score['comparison']
        check(len(comparison)==info['bytes'] and sha(comparison)==info['sha256'] and
              (comparison.startswith(b'ID3') or comparison[0]==255 and comparison[1]&224==224),
              'Damaged comparison MP3')
    items=catalog(index)
    check(items and items[0]==dict(id=piece_id,title=score['title'],duration=score['duration'],
          description=score['description']),'Catalog does not match piece')
    check(isinstance(score['mix'],str),'Missing MP3')
    try:
        audio=base64.b64decode(score['mix'],validate=True)
    except (ValueError,binascii.Error):
        raise SystemExit('Invalid MP3 encoding')
    check(len(audio)>256 and (audio.startswith(b'ID3') or
          (audio[0]==255 and audio[1]&224==224)),'Expected an MP3 mix')
    return items

@contextmanager
def locked_library():
    if os.name == 'nt':
        # Local rehearsal on Windows uses exclusive creation. A remote
        # transfer always takes the Linux volume lock below.
        yield None
        return
    import fcntl
    directory=os.open('.',os.O_DIRECTORY|os.O_RDONLY)
    try:
        fcntl.flock(directory,fcntl.LOCK_EX)
        yield directory
    finally:
        os.close(directory)

def install_exclusive(tmp, name):
    # Windows rename refuses an existing target and works on volumes where
    # hard links are disabled. On POSIX only link gives us this guarantee.
    if os.name == 'nt':
        os.rename(tmp, name)
    else:
        os.link(tmp, name)

def install(name,payload,replace=False):
    # A directory inside the service's mount namespace has no absolute
    # getcwd() in the SSH process. Use only relative, exclusive file opens.
    tmp=Path('.upload-'+secrets.token_hex(16))
    f=tmp.open('xb')
    try:
        with f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        if replace:os.replace(tmp,name)
        else:install_exclusive(tmp,name)
    finally:
        tmp.unlink(missing_ok=True)


def studio_parameters(piece_id, size, checksum, mix):
    check(re.fullmatch('[a-f0-9]{32}', piece_id) and type(size) is int and
          29 <= size <= STUDIO_LIMIT and re.fullmatch('[a-f0-9]{64}', checksum) and
          re.fullmatch('[a-f0-9]{64}', mix), 'Invalid studio transfer parameters')


def studio_file(name, limit, optional=False):
    path = Path(name)
    check(not path.is_symlink(), 'Unexpected library link')
    try:
        status = path.lstat()
    except FileNotFoundError:
        if optional:
            return None
        raise SystemExit('Missing public recording')
    check(stat.S_ISREG(status.st_mode) and 1 <= status.st_size <= limit, 'Unexpected library entry')
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0)
    with os.fdopen(os.open(path, flags), 'rb') as src:
        check(os.path.samestat(status, os.fstat(src.fileno())), 'Library file changed')
        if name.endswith('.zip'):
            return status.st_size, studio_hash(src)
        value = src.read(limit + 1)
        check(len(value) == status.st_size, 'Library file changed')
        return value


def studio_hash(source):
    source.seek(0)
    h = hashlib.sha256()
    for chunk in iter(lambda: source.read(1024**2), b''):
        h.update(chunk)
    source.seek(0)
    return h.hexdigest()


def studio_status(piece_id, size, checksum, mix):
    """Verify the stored mix and both destinations. Never modify a track or catalog."""
    studio_parameters(piece_id, size, checksum, mix)
    items = catalog(current(True))
    entry = next((item for item in items if item['id'] == piece_id), None)
    check(entry, 'Track is absent from the public catalog')
    piece = document(studio_file(piece_id+'.json', 100*1024**2), 'composer-piece-1')
    validate_score(piece)
    check(all(piece[key] == entry[key] for key in ('title', 'description', 'duration')),
          'Public catalog and recording do not match')
    try:
        audio = base64.b64decode(piece['mix'], validate=True)
    except (ValueError, TypeError, binascii.Error):
        raise SystemExit('Invalid published MP3 encoding')
    check(len(audio)>256 and (audio.startswith(b'ID3') or audio[0]==255 and audio[1]&224==224)
          and sha(audio) == mix, 'Studio archive does not match the published MP3')
    info = json.dumps(dict(size=size, sha256=checksum), separators=(',', ':')).encode()
    previous = studio_file(piece_id+'.studio.json', 1024, True)
    check(previous is None or previous == info, 'A different studio descriptor already exists')
    stored = studio_file(piece_id+'.studio.zip', STUDIO_LIMIT, True)
    check(stored is None or stored == (size, checksum), 'A different studio archive already exists')
    return info, previous is not None, stored is not None


def studio_entries(z, count, maximum):
    entries = z.infolist()
    check(not z.comment and 1 <= len(entries) <= count and
          sum(f.file_size for f in entries) <= maximum, 'Unsupported studio ZIP size or comment')
    seen, files, folders = set(), set(), set()
    for f in entries:
        name = f.filename
        parts = name.rstrip('/').split('/')
        kind = stat.S_IFMT(f.external_attr >> 16)
        check(name == f.orig_filename and len(name) <= 512 and
              not f.comment and f.flag_bits & 1 == 0 and
              f.compress_type in (zipfile.ZIP_DEFLATED, zipfile.ZIP_STORED) and
              kind in (0, stat.S_IFDIR if f.is_dir() else stat.S_IFREG) and
              name.lower() not in seen, 'Invalid ZIP entry')
        for part in parts:
            check(re.fullmatch(r'[a-zA-Z0-9_-][a-zA-Z0-9_. -]{0,149}', part) and
                  part[-1] not in '. ' and not re.fullmatch(r'(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])',
                  part.split('.')[0]), 'Unsafe studio filename')
        check(not re.search(r'(?i)(?:^|[-_/. ])(?:credentials?|passwords?|secrets?|id_rsa|tokens?|env|'
                            r'private[-_ ]?key|api[-_ ]?key|service[-_ ]?account)(?=$|[-_/. ])', name),
              'Private material is not allowed in a public studio archive')
        key = name.rstrip('/').lower()
        parents = {'/'.join(parts[:n]).lower() for n in range(1, len(parts))}
        check(not parents.intersection(files) and key not in files and (f.is_dir() or key not in folders),
              'Conflicting studio paths')
        seen.add(name.lower())
        folders.update(parents)
        if f.is_dir():
            folders.add(key)
            check(not f.file_size and not name.endswith('//'), 'Unsupported directory entry')
        else:
            files.add(key)
            yield f


def studio_curve(payload):
    """Accept only numeric MixCurve controls. Never unpickle a supplied array."""
    check(payload.startswith(b'PK\x03\x04') and payload[-22:-18]==b'PK\x05\x06', 'Invalid NPZ envelope')
    with zipfile.ZipFile(io.BytesIO(payload)) as z:
        shapes = {}
        for f in studio_entries(z, 3, 256*1024**2):
            dtypes = {'times.npy':'<f8', 'hz.npy':'<f8',
                      'centidb_deltas.npy':'|u1', 'gains_db.npy':'<f4'}
            check(f.filename in dtypes, 'Unexpected NPZ member')
            with z.open(f) as src:
                prefix = src.read(8)
                check(prefix[:6] == b'\x93NUMPY' and prefix[6:] in (b'\x01\x00',b'\x02\x00',b'\x03\x00'),
                      'Expected a numeric NPY file')
                length = int.from_bytes(src.read(2 if prefix[6] == 1 else 4), 'little')
                check(1 <= length <= 1024, 'Unsupported NPY header size')
                header = ast.literal_eval(src.read(length).decode('ascii').strip())
                dtype = dtypes[f.filename]
                check(isinstance(header,dict) and header.get('descr') == dtype and
                      type(header.get('fortran_order')) is bool and
                      set(header)=={'descr','fortran_order','shape'}, 'Invalid NPY header')
                shape = header['shape']
                check(isinstance(shape,tuple) and 1 <= len(shape) <= 4 and
                      all(type(v) is int and 1 <= v <= 10000000 for v in shape),
                      'Invalid MixCurve dimensions')
                expected = int(dtype[-1])
                for v in shape:
                    expected *= v
                check(expected == f.file_size-src.tell(), 'Unexpected NPY data length')
                shapes[f.filename] = shape
                while src.read(1024**2):
                    pass
        t, hz = shapes.get('times.npy', ()), shapes.get('hz.npy', ())
        check(len(t)==len(hz)==1 and (shapes.get('centidb_deltas.npy') in ((2,1,*t,*hz),(2,3,*t,*hz)) or
              shapes.get('gains_db.npy') == (*t,*hz,3)), 'Expected a Composer MixCurve')


def studio_midi(data):
    check(data.startswith(b'MThd\x00\x00\x00\x06'), 'Invalid MIDI file')
    fmt, tracks, division = struct.unpack('>HHH', data[8:14])
    check(fmt in (0, 1, 2) and division and 1 <= tracks <= 8192, 'Invalid MIDI header')
    pos = 14
    for _ in range(tracks):
        check(data[pos:pos+4] == b'MTrk', 'Expected a MIDI track')
        size = int.from_bytes(data[pos+4:pos+8], 'big')
        pos += 8 + size
        check(4 <= size and data[pos-3:pos] == b'\xff\x2f\x00', 'Invalid MIDI track')
    check(pos == len(data), 'Unexpected embedded data in MIDI')


def inspect_studio(source, piece_id):
    """Read only. Never extract paths, import scripts, or execute project content."""
    check(re.fullmatch('[a-f0-9]{32}', piece_id), 'Invalid public track ID')
    source.seek(0, 2)
    check(29 <= source.tell() <= STUDIO_LIMIT, 'Studio archive must fit within 750 MiB')
    source.seek(0)
    check(source.read(4) == b'PK\x03\x04', 'Expected a ZIP file')
    source.seek(-22, 2)
    check(source.read(4) == b'PK\x05\x06', 'Unexpected data at end of ZIP')
    manifest = None
    entries = 0
    try:
        with zipfile.ZipFile(source) as z:
            for f in studio_entries(z, 8192, 2*1024**3):
                name = f.filename
                ext = Path(name).suffix.lower()
                check(ext in ('.npz','.txt','.json','.tsv','.csv','.mid','.md') and
                      f.file_size <= (128 if ext=='.npz' else 32)*1024**2,
                      'Use only score data, plain text, MIDI and MixCurve NPZ files')
                entries += 1
                payload = z.read(f)
                if ext == '.npz':
                    studio_curve(payload)
                    continue
                if ext == '.mid':
                    studio_midi(payload)
                    continue
                text = payload.decode('utf-8-sig')
                check('\0' not in text and not re.search(
                      r'(?i)(?:-----BEGIN [^\n]*PRIVATE KEY|\.codex-attachments|data:audio/|'
                      r'[a-z]:[\\/]+Users[\\/]|/Users/|/home/|(?:ghp_|github_pat_)[a-z0-9_]{15,}|'
                      r'(?:password|secret|token|api[_-]?key)["\']?\s*[:=]\s*["\']?[^\s,]{5,}|'
                      r'[A-Za-z0-9+/]{4096,})', text),
                      'Unexpected embedded media, private path or credential')
                if ext == '.json':
                    if name == 'studio.json':
                        check(len(payload)<=4096, 'Oversize studio manifest')
                        def unique(fields):
                            check(len(fields) == len(dict(fields)), 'Ambiguous studio manifest')
                            return dict(fields)
                        manifest = json.loads(text, object_pairs_hook=unique)
                        check(isinstance(manifest,dict), 'Invalid studio manifest')
                    else:
                        json.loads(text)
    except (zipfile.BadZipFile, UnicodeError, ValueError, SyntaxError, RecursionError,
            RuntimeError, NotImplementedError, EOFError, struct.error, zlib.error):
        raise SystemExit('Invalid studio archive or embedded data')
    check(entries>1 and manifest and set(manifest)=={'format','public','id','mixSha256'} and
          manifest['format']=='composer-studio-1' and manifest['public'] is True and
          manifest['id']==piece_id and isinstance(manifest['mixSha256'],str) and
          re.fullmatch('[a-f0-9]{64}', manifest['mixSha256']), 'Expected a public studio.json for this track')
    source.seek(0)
    return manifest['mixSha256']


def receive_studio(source, piece_id, size, checksum, mix):
    """Stage, verify, then link both files without replacing any existing entry."""
    studio_parameters(piece_id, size, checksum, mix)
    tmp = Path('.upload-'+secrets.token_hex(16))
    output = tmp.open('x+b')
    try:
        with output:
            remaining = size
            h = hashlib.sha256()
            while remaining:
                block = source.read(min(1024**2, remaining))
                check(block, 'Incomplete studio transfer')
                output.write(block)
                h.update(block)
                remaining -= len(block)
            check(not source.read(1) and h.hexdigest() == checksum, 'Studio hash or length mismatch')
            output.flush()
            os.fsync(output.fileno())
            check(inspect_studio(output, piece_id) == mix, 'Incorrect studio manifest hash')
        with locked_library() as directory:
            info, descriptor_ready, zip_ready = studio_status(piece_id, size, checksum, mix)
            if not zip_ready:
                install_exclusive(tmp, piece_id+'.studio.zip')
            if not descriptor_ready:
                install(piece_id+'.studio.json', info)
            if directory is not None:
                os.fsync(directory)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    volume()
    action=sys.argv[1:2]
    if len(sys.argv)==6 and action in (['studio-check'],['studio-put']):
        piece_id, size, checksum, mix = sys.argv[2:]
        check(re.fullmatch('[0-9]{1,9}', size), 'Invalid studio size')
        args = (piece_id, int(size), checksum, mix)
        if action==['studio-check']:
            _, descriptor_ready, zip_ready = studio_status(*args)
            result = 'Stored' if descriptor_ready and zip_ready else 'Ready'
        else:
            receive_studio(sys.stdin.buffer, *args)
            result = 'Stored'
        print(result, 'studio', piece_id, checksum)
        return
    if len(sys.argv)==2 and action in (['read'],['public-read']):
        public=action==['public-read']
        data=current(public)
        if public and data:
            catalog(data)
        sys.stdout.buffer.write(data)
        return
    if len(sys.argv)==3 and action==['study']:
        data=sys.stdin.buffer.read(4097)
        check(0<len(data)<=4096 and sha(data)==sys.argv[2],'Invalid study upload')
        validate_score(document(data,'composer-notes-2'),study=True)
        with locked_library() as directory:
            install('study.json',data,True)
            os.fsync(directory)
        print('Stored study',sha(data))
        return
    public=action==['public-put']
    check((action in (['put'],['public-put']) and len(sys.argv)==7) or
          (public and len(sys.argv)==8),'Usage error')
    piece_id,prior,size,checksum,indexsum=sys.argv[2:7]
    extra=sys.argv[7] if len(sys.argv)==8 else None
    if extra is not None:
        check(re.fullmatch('[0-9]{1,8}',extra) and 256<int(extra)<=24*1024**2,'Invalid comparison size')
    check(re.fullmatch('[a-f0-9]{32}',piece_id) and re.fullmatch('[0-9]{1,9}',size) and
          29<=int(size)<=100*1024**2,'Invalid package')
    data=sys.stdin.buffer.read(int(size))
    comparison=sys.stdin.buffer.read(int(extra)) if extra is not None else None
    index=sys.stdin.buffer.read(2*1024**2+1)
    check(len(data)==int(size) and sha(data)==checksum and 29<=len(index)<=2*1024**2
          and sha(index)==indexsum,'Incomplete upload')
    if public:
        items=public_upload(piece_id,data,index,comparison)
    with locked_library() as directory:
        previous=current(public)
        check(sha(previous)==prior,'Catalog changed during transfer. Retry the upload.')
        if public:
            check(items[1:]==(catalog(previous) if previous else []),'Unexpected catalog changes')
        if comparison is not None:
            target=piece_id+'.stages.mp3'
            check(not os.path.lexists(piece_id+'.json'),'Piece ID already in use')
            existing=studio_file(target,24*1024**2,True)
            check(existing is None or existing==comparison,'Different comparison already stored')
            if existing is None:
                install(target,comparison)
        install(piece_id+('.json' if public else '.bin'),data)
        os.fsync(directory)
        install('public.json' if public else 'index.bin',index,True)
        os.fsync(directory)
    print('Stored',piece_id,checksum)

if __name__=='__main__': main()
