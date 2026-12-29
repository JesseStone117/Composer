"""Content transfer only. Sent over SSH by publish.mjs, never installed."""
import base64
import binascii
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import socket
import subprocess
import sys
import secrets

def check(condition, msg):
    if not condition:
        raise SystemExit(msg)

def volume():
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

def validate_score(score, study=False):
    # Accept only the public score schema. In particular a study must never
    # include recorded audio, private link fields or extra data in its notes.
    fields={'format','title','duration','notes','sections'}
    if study:
        check(set(score)<=fields,'Unexpected study fields')
    else:
        check(set(score)-{'orchestra'}==fields|{'description','mix'},'Unexpected piece fields')
    duration=score.get('duration')
    notes=score.get('notes')
    sections=score.get('sections',[])
    check(isinstance(score.get('title'),str) and len(score['title'])<=72 and
          number(duration,1,3600) and isinstance(notes,list) and len(notes)<=8000 and
          isinstance(sections,list),'Invalid score')
    if 'orchestra' in score:
        validate_orchestra(score['orchestra'],duration)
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

def public_upload(piece_id, data, index):
    score=document(data,'composer-piece-1')
    validate_score(score)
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
    directory=os.open('.',os.O_DIRECTORY|os.O_RDONLY)
    try:
        fcntl.flock(directory,fcntl.LOCK_EX)
        yield directory
    finally:
        os.close(directory)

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
        else:os.link(tmp,name)
    finally:
        tmp.unlink(missing_ok=True)

def main():
    volume()
    action=sys.argv[1:2]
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
    check(action in (['put'],['public-put']) and len(sys.argv)==7,'Usage error')
    public=action==['public-put']
    piece_id,prior,size,checksum,indexsum=sys.argv[2:]
    check(re.fullmatch('[a-f0-9]{32}',piece_id) and re.fullmatch('[0-9]{1,9}',size) and
          29<=int(size)<=100*1024**2,'Invalid package')
    data=sys.stdin.buffer.read(int(size))
    index=sys.stdin.buffer.read(2*1024**2+1)
    check(len(data)==int(size) and sha(data)==checksum and 29<=len(index)<=2*1024**2
          and sha(index)==indexsum,'Incomplete upload')
    if public:
        items=public_upload(piece_id,data,index)
    with locked_library() as directory:
        previous=current(public)
        check(sha(previous)==prior,'Catalog changed during transfer. Retry the upload.')
        if public:
            check(items[1:]==(catalog(previous) if previous else []),'Unexpected catalog changes')
        install(piece_id+('.json' if public else '.bin'),data)
        os.fsync(directory)
        install('public.json' if public else 'index.bin',index,True)
        os.fsync(directory)
    print('Stored',piece_id,checksum)

if __name__=='__main__': main()
