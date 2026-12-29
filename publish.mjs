// Upload a rendered composition, independently of application releases.
import {readFileSync as read,writeFileSync as write,renameSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {parseArgs} from 'node:util'
import {parse} from './web/public/model.js'

const {values:v,positionals:[notes,mp3,...extra]}=parseArgs({
  options:Object.fromEntries(['key','local','ssh','description'].map(k=>[k,{type:'string'}])),
  allowPositionals:true})
function requireThat(condition,message){if(!condition)throw Error(message)}
requireThat(v.key && (v.local||v.ssh) && !(v.local&&v.ssh) && notes && mp3 && !extra.length,
 'Use node publish.mjs score.json mix.mp3 --key library.key (--ssh user@host | --local directory) [--description text]')
const key=Buffer.from(read(v.key,'utf8').trim(),'base64url')
requireThat(key.length===32,'Provide your private Composer key file.')
const sha=b=>createHash('sha256').update(b).digest('hex')
function encode(data){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  return Buffer.concat([iv,cipher.update(JSON.stringify(data),'utf8'),cipher.final(),cipher.getAuthTag()])
}
function decode(b) {
  const c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  c.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString('utf8'))
}
function ssh(args,input) {
  requireThat(/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(v.ssh),'Invalid host')
  const script=read(new URL('./library_ssh.py',import.meta.url),'utf8').replaceAll('\r\n','\n')
  const command="python3 -c '"+script.replaceAll("'","'\"'\"'")+"' "+args.join(' ')
  const result=spawnSync('ssh',['-o','BatchMode=yes','-o','ConnectTimeout=12',
    '-o','StrictHostKeyChecking=yes',v.ssh,command],{input,windowsHide:true,timeout:240000,maxBuffer:3*1024**2})
  if(result.error)throw result.error
  requireThat(result.status===0,result.stderr.toString().trim()||'SSH transfer failed')
  return result.stdout
}
const score=parse(JSON.parse(read(notes,'utf8')))
const mix=read(mp3)
requireThat(mix.length>256 && (mix.toString('ascii',0,3)==='ID3' ||
  (mix[0]===255 && (mix[1]&224)===224)),'Supply the rendered MP3.')
const description=v.description||''
requireThat(description.length<=1024,'Description too long.')
const data=encode({...score,description,format:'composer-piece-1',mix:mix.toString('base64')})
requireThat(data.length<=100*1024**2,'Encode a smaller MP3. The encrypted package must fit within 100 MiB.')
// All current personal scores use the same key. Catch a wrong key even on first publish.
const study=decode(read(new URL('./web/public/study.bin',import.meta.url)))
requireThat(study.format==='composer-notes-2','Incorrect library key.')
const dest=v.local&&join(v.local,'index.bin')
const previous=()=>v.ssh?ssh(['read']):existsSync(dest)?read(dest):Buffer.alloc(0)
const old=previous()
const catalog=old.length?decode(old):{format:'composer-library-1',pieces:[]}
requireThat(catalog.format==='composer-library-1' && Array.isArray(catalog.pieces),'Invalid catalog')
const id=randomBytes(16).toString('hex')
catalog.pieces.unshift({id,title:score.title,duration:score.duration,description})
const index=encode(catalog)
requireThat(index.length<=2*1024**2,'Catalog exceeds 2 MiB')
if(v.ssh){
  const response=ssh(['put',id,sha(old),String(data.length),sha(data),sha(index)],Buffer.concat([data,index]))
  requireThat(response.toString().trim()==='Stored '+id+' '+sha(data),'Unexpected upload response.')
} else {
  mkdirSync(v.local,{recursive:true})
  write(join(v.local,id+'.bin'),data,{flag:'wx',mode:0o600})
  write(dest+'.'+id,index,{flag:'wx',mode:0o600})
  requireThat(sha(previous())===sha(old),'Local catalog changed. Retry.')
  renameSync(dest+'.'+id,dest)
}
console.log('Published',score.title,score.duration+'s',score.notes.length+' lead notes,',catalog.pieces.length+' pieces')
console.log('Open with a saved library key: #piece='+id)
