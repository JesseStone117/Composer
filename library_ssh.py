"""Content transfer only. Sent over SSH by publish.mjs, never installed."""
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
import tempfile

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
    check(any(line.split()[4]=='/app/library' for line in mounts), 'No persistent library mount')
    root=Path(f'/proc/{pid}/root/app/library')
    check(root.is_dir() and not root.is_symlink() and root.stat().st_uid==account.pw_uid,
          'Unexpected storage owner or mount')
    # Never accept a path or command from an upload. Work as the service user.
    os.chdir(root)
    os.setgroups([])
    os.setgid(account.pw_gid)
    os.setuid(account.pw_uid)
    os.umask(0o077)

def current():
    path=Path('index.bin')
    check(not path.is_symlink(),'Invalid index')
    if not path.exists():return b''
    check(path.is_file() and 29<=path.stat().st_size<=2*1024**2,'Unexpected index')
    return path.read_bytes()

def install(name,payload,replace=False):
    with tempfile.NamedTemporaryFile(dir='.',delete=False) as f:
        try:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
            if replace:os.replace(f.name,name)
            else:os.link(f.name,name)
        finally:
            Path(f.name).unlink(missing_ok=True)

def main():
    volume()
    if sys.argv[1:] == ['read']:
        sys.stdout.buffer.write(current())
        return
    check(sys.argv[1:2]==['put'] and len(sys.argv)==7,'Usage error')
    key,prior,size,checksum,indexsum=sys.argv[2:]
    check(re.fullmatch('[a-f0-9]{32}',key) and 29<=int(size)<=100*1024**2,'Invalid package')
    data=sys.stdin.buffer.read(int(size))
    index=sys.stdin.buffer.read(2*1024**2+1)
    sha=lambda b:hashlib.sha256(b).hexdigest()
    check(len(data)==int(size) and sha(data)==checksum and 29<=len(index)<=2*1024**2
          and sha(index)==indexsum,'Incomplete upload')
    directory=os.open('.',os.O_DIRECTORY|os.O_RDONLY)
    fcntl.flock(directory,fcntl.LOCK_EX)
    check(sha(current())==prior,'Catalog changed during transfer. Retry the upload.')
    install(key+'.bin',data)
    os.fsync(directory)
    install('index.bin',index,True)
    os.fsync(directory)
    print('Stored',key,checksum)

if __name__=='__main__': main()
