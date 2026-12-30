// Upload a rendered composition, independently of application releases.
import {readFileSync as read,writeFileSync as write,renameSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {parseArgs} from 'node:util'
import {parse} from './web/public/model.js'

const {values:v,positionals:[notes,mp3,...extra]}=parseArgs({
  options:{...Object.fromEntries(['key','local','ssh','description','id','log'].map(k=>[k,{type:'string'}])),
    public:{type:'boolean'},study:{type:'boolean'},ab:{type:'boolean'}},
  allowPositionals:true})
function requireThat(condition,message){if(!condition)throw Error(message)}
requireThat(Boolean(v.key)!==Boolean(v.public) && (v.local||v.ssh) && !(v.local&&v.ssh) &&
 notes && (v.study ? v.public&&!mp3&&!v.id : mp3) && !extra.length,
 'Use node publish.mjs score.json mix.mp3 --public (--ssh user@host | --local directory) [--description text] [--ab]')
requireThat(!v.ab||(v.public&&!v.study&&/\.mp3$/i.test(mp3)),'Use --ab on a complete public Studio release.')
const key=v.key?Buffer.from(read(v.key,'utf8').trim(),'base64url'):null
if(key)requireThat(key.length===32,'Provide your private Composer key file.')
const sha=b=>createHash('sha256').update(b).digest('hex')
function encode(data){
  if(v.public)return Buffer.from(JSON.stringify(data))
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
  return Buffer.concat([iv,cipher.update(JSON.stringify(data),'utf8'),cipher.final(),cipher.getAuthTag()])
}
function decode(b) {
  if(v.public)return JSON.parse(b.toString('utf8'))
  const c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  c.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([c.update(b.subarray(12,-16)),c.final()]).toString('utf8'))
}
function ssh(args,input) {
  requireThat(/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(v.ssh),'Invalid host')
  // Stream the trusted receiver first, avoiding Windows' command-line length limit.
  // Only the fixed byte count of the local script is executed. The rest is upload data.
  const script=read(new URL('./library_ssh.py',import.meta.url))
  const command=`python3 -B -c 'import sys;exec(compile(sys.stdin.buffer.read(${script.length}),"library_ssh.py","exec"))' `+args.join(' ')
  input=input?Buffer.concat([script,input]):script
  const result=spawnSync('ssh',['-o','BatchMode=yes','-o','ConnectTimeout=12',
    '-o','StrictHostKeyChecking=yes',v.ssh,command],{input,windowsHide:true,timeout:240000,maxBuffer:3*1024**2})
  if(result.error)throw result.error
  requireThat(result.status===0,result.stderr.toString().trim()||'SSH transfer failed')
  return result.stdout
}
const source=JSON.parse(read(notes,'utf8'))
const sibling=mp3?.replace(/\.mp3$/i,'-notes.tsv')
if(v.study)requireThat(!v.log&&!source.orchestra,'Publish a full performance to include orchestra parts.')
const log=v.log||(!source.orchestra&&sibling&&sibling!==mp3&&existsSync(sibling)?sibling:null)
if(log){
  const converter=new URL('./orchestra_score.py',import.meta.url)
  const {fileURLToPath}=await import('node:url')
  const result=spawnSync(process.platform==='win32'?'python':'python3',
    ['-B',fileURLToPath(converter),log,String(source.duration)],
    {encoding:'utf8',maxBuffer:10*1024**2,windowsHide:true})
  if(result.error)throw result.error
  requireThat(result.status===0,result.stderr||'Could not read performance log')
  source.orchestra=JSON.parse(result.stdout)
}
const score=parse(source)
if(source.production!==undefined){
  requireThat(!v.study&&!log,'Studio performances carry their own parts.')
  const {toScore}=await import('./web/public/studio/score.js')
  const complete=toScore(source.production)
  requireThat(JSON.stringify(parse(complete))===JSON.stringify(score),'Studio performance and score differ.')
  score.production=complete.production
}
if(v.study){
  const bytes=encode({format:'composer-notes-2',...score})
  requireThat(bytes.length<=4096,'Study must fit in 4 KiB')
  if(v.ssh){
    const result=ssh(['study',sha(bytes)],bytes)
    requireThat(result.toString().trim()==='Stored study '+sha(bytes),'Unexpected study response')
  } else {
    mkdirSync(v.local,{recursive:true})
    write(join(v.local,'study.json'),bytes,{mode:0o600})
  }
  console.log('Published study',score.notes.length,'notes')
  process.exit(0)
}
const mix=read(mp3)
requireThat(mix.length>256 && (mix.toString('ascii',0,3)==='ID3' ||
  (mix[0]===255 && (mix[1]&224)===224)),'Supply the rendered MP3.')
let comparison
if(v.ab){
  requireThat(score.production?.master.chain?.some(s=>s.amount&&!s.bypass),
    'Use a Studio score with active stages for a listening comparison.')
  const file=suffix=>read(mp3.replace(/\.mp3$/i,suffix))
  const meta=JSON.parse(file('-Comparison.json'))
  comparison=file('-Stages-off.mp3')
  requireThat(meta.format==='composer-comparison-1'&&meta.master===sha(mix)&&
    meta.score===sha(JSON.stringify(score.production))&&meta.sha256===sha(comparison)&&
    meta.bytes===comparison.length&&meta.bytes>256&&meta.bytes<=24*1024*1024&&
    (comparison.toString('ascii',0,3)==='ID3'||(comparison[0]===255&&(comparison[1]&224)===224))&&
    Number.isFinite(meta.masterGain)&&meta.masterGain>0&&meta.masterGain<=1&&
    Number.isFinite(meta.lufs)&&meta.lufs>=-120&&meta.lufs<=6,'Mismatched listening comparison. Render with studio.py --ab again.')
  score.comparison={sha256:meta.sha256,bytes:meta.bytes,masterGain:meta.masterGain,lufs:meta.lufs}
}
const description=v.description||''
requireThat(description.length<=1024,'Description too long.')
const data=encode({...score,description,format:'composer-piece-1',mix:mix.toString('base64')})
requireThat(data.length<=100*1024**2,'Encode a smaller MP3. The package must fit within 100 MiB.')
if(key){
  const study=decode(read(new URL('./web/public/study.bin',import.meta.url)))
  requireThat(study.format==='composer-notes-2','Incorrect library key.')
}
const dest=v.local&&join(v.local,v.public?'public.json':'index.bin')
const previous=()=>v.ssh?ssh([v.public?'public-read':'read']):existsSync(dest)?read(dest):Buffer.alloc(0)
const old=previous()
const catalog=old.length?decode(old):{format:'composer-library-1',pieces:[]}
requireThat(catalog.format==='composer-library-1' && Array.isArray(catalog.pieces),'Invalid catalog')
const id=v.id??randomBytes(16).toString('hex')
requireThat(/^[a-f0-9]{32}$/.test(id),'Invalid piece ID')
requireThat(!catalog.pieces.some(entry=>entry.id===id),'A piece already has this ID')
catalog.pieces.unshift({id,title:score.title,duration:score.duration,description})
const index=encode(catalog)
requireThat(index.length<=2*1024**2,'Catalog exceeds 2 MiB')
if(v.ssh){
  const args=[v.public?'public-put':'put',id,sha(old),String(data.length),sha(data),sha(index)]
  if(comparison)args.push(String(comparison.length))
  const response=ssh(args,Buffer.concat(comparison?[data,comparison,index]:[data,index]))
  requireThat(response.toString().trim()==='Stored '+id+' '+sha(data),'Unexpected upload response.')
} else {
  mkdirSync(v.local,{recursive:true})
  if(comparison)write(join(v.local,id+'.stages.mp3'),comparison,{flag:'wx',mode:0o600})
  write(join(v.local,id+(v.public?'.json':'.bin')),data,{flag:'wx',mode:0o600})
  write(dest+'.'+id,index,{flag:'wx',mode:0o600})
  requireThat(sha(previous())===sha(old),'Local catalog changed. Retry.')
  renameSync(dest+'.'+id,dest)
}
console.log('Published',score.title,score.duration+'s',score.notes.length+' lead notes,',
  (score.orchestra?.length||0)+' orchestra parts,',catalog.pieces.length+' pieces')
console.log('Open #piece='+id)
if(comparison)console.log('Blind comparison blind.html?piece='+id)
