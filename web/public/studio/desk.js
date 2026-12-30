import {icon} from '../art.js'
import {loadPiece} from '../sound.js'
import {loadLocal} from '../session.js'
import {RATE,blank,validate,fromLead,instruments,clamp,check,gain,editHistory} from './score.js'
import {needed} from './performance.js'
import {loadBank,readBanks} from './banks.js'
import {wave} from './render.js'
import {importProject,exportProject} from './project.js'
import {timeline,paintTime,clock,waveform} from './timeline.js'
import {inspector,meters} from './inspector.js'

const $=id=>document.getElementById(id)
const on=(id,fn)=>$(id).addEventListener('click',fn)
const params=new URLSearchParams(location.search)
const s={pi:0,ni:0,tab:'Note',t:0,playing:false,shape:'shape',index:0,partLane:'ride',masterLane:'ride',
  mixPage:'room',band:0,channel:'mid',expanded:{},left:0,clock,refresh,select,change,seek,addNote,removePart}
const back=[],ahead=[]
let original,previous,slot,worker,serial=0,timer,result,activeBanks=new Set()
let context,source,epoch,frame,take='master',loop=false,mono=false,printing=false,creating=false
const cache=new Map()
const key='composer.studio.'
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))
function alertUser(text=''){
  $('message').hidden=!text
  $('message').textContent=text
}
function status(text,busy=false){
  $('status').dataset.busy=busy;$('status').textContent=text
}
function store(){
  try{
    const compact={original,score:s.score}
    const full=JSON.stringify({...compact,desk:edits()})
    try{
      localStorage.setItem(key+slot,full)
    }catch{
      localStorage.setItem(key+slot,JSON.stringify(compact))
      alertUser('The score was saved locally. Export the full track to keep the undo history.')
    }
    localStorage.setItem(key+'last',slot)
    $('saved').textContent='Saved locally'
  }catch{$('saved').textContent='Export to save';alertUser('Browser storage is full. Export the score before leaving.')}
}
function loadSlot(id){
  try{
    const record=JSON.parse(localStorage.getItem(key+id))
    if(record)return {score:validate(record.score),original:validate(record.original),desk:editHistory(record.desk)}
  }catch{alertUser('Could not restore your edits. Open an exported Studio track.')}
}
function edits(){
  return {original,past:back.slice(),future:ahead.slice()}
}
function arm(project,id,restore=false,desk=null){
  stop()
  const existing=restore?loadSlot(id):null
  slot=id
  const history=existing?existing.desk:desk
  original=existing?.original||history?.original||validate(project)
  const score=existing?.score??validate(project)
  Object.assign(s,{pi:0,ni:score.parts[0].notes.length?0:-1,tab:score.parts[0].notes.length?'Note':'Player',
    score,t:0,left:0,span:score.duration,index:0,expanded:{}})
  back.length=0;ahead.length=0;previous=JSON.stringify(score)
  if(history){back.push(...history.past);ahead.push(...history.future)}
  take='master'
  reflectTake()
  if(restore&&existing)$('saved').textContent='Local edits'
  else $('saved').textContent=score.parts.some(p=>p.notes.length)?'Original':'New score'
  rebuild()
}
function select(pi,ni,tab){
  s.pi=pi;s.ni=s.score.parts[pi].notes.length?ni:-1;s.tab=tab;s.index=0
  timeline(s);refresh()
}
function refresh(){inspector(s)}
function redraw(){
  $('title').textContent=s.score.title
  document.title=s.score.title+' · Composer Studio'
  const n=s.score.parts.reduce((sum,p)=>sum+p.notes.length,0)
  $('summary').textContent=s.score.parts.map(p=>p.name).join('  ·  ')+'  /  '+n+' notes'
  $('length').textContent=clock(s.score.duration)
  $('seek').max=s.score.duration
  $('undo').disabled=!back.length;$('redo').disabled=!ahead.length
  $('revert').disabled=JSON.stringify(original)===previous
  timeline(s);refresh();meters(s)
}
function change(edit){
  alertUser()
  const before={json:previous,pi:s.pi,ni:s.ni}
  try{
    edit()
    const selected=s.score.parts[s.pi]?.notes[s.ni]
    const ordered=s.score.parts[s.pi]?.notes.slice().sort((a,b)=>a.t-b.t)
    const next=validate(s.score)
    const json=JSON.stringify(next)
    if(json===previous){s.score=next;redraw();return}
    if(selected)s.ni=ordered.indexOf(selected)
    s.score=next
    back.push(before);ahead.length=0
    if(back.length>50)back.shift()
    previous=json
    store();rebuild()
  }catch(err){
    s.score=JSON.parse(previous);s.pi=clamp(before.pi,0,s.score.parts.length-1)
    s.ni=clamp(before.ni,-1,s.score.parts[s.pi].notes.length-1)
    alertUser(err.message);redraw()
  }
}
function recall(from,to){
  if(!from.length)return
  const old=from.pop()
  to.push({json:previous,pi:s.pi,ni:s.ni})
  previous=old.json
  s.score=JSON.parse(previous)
  s.pi=clamp(old.pi,0,s.score.parts.length-1)
  s.ni=clamp(old.ni,-1,s.score.parts[s.pi].notes.length-1)
  store();rebuild()
}
on('undo',()=>recall(back,ahead))
on('redo',()=>recall(ahead,back))
on('revert',()=>change(()=>{
  s.score=structuredClone(original)
  s.pi=0;s.ni=0;s.t=0;s.left=0;s.span=original.duration
}))

function stopWorker(){
  worker?.terminate();worker=null;activeBanks.clear()
}
function fail(message){
  stopWorker()
  alertUser(message);status('Check score')
}
function rebuild(){
  const id=++serial
  clearTimeout(timer)
  if(!result)stopWorker()
  stop();result=null;s.report=null;cache.clear()
  s.t=clamp(s.t,0,s.score.duration);s.span=clamp(s.span,1,s.score.duration)
  s.left=clamp(s.left,0,s.score.duration-s.span)
  s.pi=clamp(s.pi,0,s.score.parts.length-1)
  s.ni=clamp(s.ni,-1,s.score.parts[s.pi].notes.length-1)
  $('play').disabled=$('print').disabled=$('full').disabled=$('saveReport').disabled=true
  redraw()
  waveform()
  if(!s.score.parts.some(p=>p.notes.length)){
    status('Add a note to begin')
    return
  }
  status('Preparing instruments…',true)
  timer=setTimeout(()=>build(id),140)
}
async function build(id){
  try{
    const project=s.score,assets={}
    await Promise.all(needed(project).map(async name=>{
      if(activeBanks.has(name))return
      const bytes=await loadBank(name)
      assets[name]=bytes.slice(0)
    }))
    if(id!==serial)return
    if(!worker){
      worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'})
      worker.onerror=e=>fail(e.message||'The audio worker stopped. Reload and try a shorter score.')
      worker.onmessage=({data})=>{
        if(data.request!==serial)return
        if(data.error)return fail(data.error)
        if(data.message)return status(data.message+'…',true)
        result=data.result
        s.report=result.report
        $('play').disabled=$('print').disabled=$('full').disabled=$('saveReport').disabled=false
        status('Ready · '+s.report.parts.length+' active')
        waveform(result.master);meters(s)
        if(s.tab==='Inspect'||s.tab==='Note'&&!$('controls').contains(document.activeElement))refresh()
      }
    }
    for(const name in assets)activeBanks.add(name)
    worker.postMessage({request:id,raw:project,assets},Object.values(assets))
  }catch(err){if(id===serial)fail(err.message)}
}
function readPosition(){
  if(!source)return s.t
  const time=context.currentTime-epoch
  return loop?time%s.score.duration:Math.min(s.score.duration,time)
}
function stop(){
  if(source){
    s.t=readPosition()
    source.onended=null;source.stop();source.disconnect();source=null
  }
  s.playing=false
  cancelAnimationFrame(frame)
  $('play').innerHTML=icon('play')
  $('play').setAttribute('aria-label','Play')
  if(s.score)paintTime(s)
}
function paint(){
  s.t=readPosition()
  if(s.t>s.left+s.span||s.t<s.left){
    s.left=clamp(s.t-.07*s.span,0,s.score.duration-s.span)
    timeline(s)
  }
  paintTime(s)
  if(s.playing)frame=requestAnimationFrame(paint)
}
function listen(){
  if(!result||source)return
  context??=new AudioContext()
  context.resume().catch(e=>alertUser(e.message))
  if(s.t>=s.score.duration-.002)s.t=0
  const key=take+mono
  if(!cache.has(key)){
    const channels=result[take],length=channels[0].length
    const buf=context.createBuffer(mono?1:2,length,RATE)
    const level=take==='master'?gain(s.report.comparisonLevel-s.report.final.lufs):1
    if(mono){
      const dst=buf.getChannelData(0)
      for(let i=0;i<length;i++)dst[i]=(channels[0][i]+channels[1][i])*level*.5
    }else for(let c=0;c<2;c++){
      const dst=buf.getChannelData(c)
      for(let i=0;i<length;i++)dst[i]=channels[c][i]*level
    }
    cache.set(key,buf)
    if(cache.size>2)cache.delete(cache.keys().next().value)
  }
  source=context.createBufferSource()
  source.buffer=cache.get(key)
  source.loop=loop
  source.connect(context.destination)
  source.onended=()=>{stop();s.t=0;s.left=0;timeline(s)}
  epoch=context.currentTime-s.t
  source.start(0,s.t)
  s.playing=true
  $('play').innerHTML=icon('pause');$('play').setAttribute('aria-label','Pause')
  paint()
}
function seek(t){
  const resume=s.playing
  stop()
  s.t=clamp(t,0,s.score.duration)
  if(s.t<s.left||s.t>s.left+s.span){
    s.left=clamp(s.t-s.span*.25,0,s.score.duration-s.span)
    timeline(s)
  }
  paintTime(s)
  if(resume)listen()
}
function reflectTake(){
  for(const b of $('compare').children)b.setAttribute('aria-pressed',b.dataset.take===take)
}
for(const b of $('compare').children)b.onclick=()=>{
  take=b.dataset.take;reflectTake()
  if(s.playing)seek(readPosition())
}
on('play',()=>s.playing?stop():listen())
on('home',()=>seek(0))
on('loop',()=>{
  loop=!loop
  $('loop').setAttribute('aria-pressed',loop)
  if(s.playing)seek(readPosition())
})
on('mono',()=>{
  mono=!mono
  $('mono').setAttribute('aria-pressed',mono)
  if(s.playing)seek(readPosition())
})
$('seek').oninput=e=>seek(+e.target.value)
function zoom(scale){
  s.span=clamp(s.span*scale,1,s.score.duration)
  s.left=clamp(s.t-s.span*.35,0,s.score.duration-s.span)
  timeline(s)
}
on('zoomIn',()=>zoom(.5));on('zoomOut',()=>zoom(2));on('fit',()=>zoom(Infinity))
function addNote(t=s.t,pitch=null,part=s.pi){
  change(()=>{
    const p=s.score.parts[part],n=p.notes[s.ni]
    const d=Math.min(.85,s.score.duration)
    const start=clamp(Math.round(t*1000)/1000,0,s.score.duration-.08)
    const end=Math.min(start+d,s.score.duration)
    p.notes.push({t:start,d:end-start,p:pitch??n?.p??clamp(62,instruments[p.voice].lo,instruments[p.voice].hi)})
    s.pi=part;s.ni=p.notes.length-1;s.tab='Note'
  })
}
function removePart(){
  if(s.score.parts.length<=1)return alertUser('Keep one part. To clear the score, choose New.')
  change(()=>{
    s.score.parts.splice(s.pi,1)
    s.pi=Math.max(0,s.pi-1);s.ni=0;s.tab='Player'
  })
}
on('addNote',()=>addNote())
on('addPart',()=>{
  change(()=>{
    const used=s.score.parts.map(p=>p.voice)
    const voice=Object.keys(instruments).find(v=>!used.includes(v))||'violin'
    s.score.parts.push({voice,notes:[]})
    s.pi=s.score.parts.length-1;s.ni=-1;s.tab='Player'
  })
  $('arrange').scrollTop=$('arrange').scrollHeight
})
on('removeNote',()=>{
  if(s.ni<0)return
  change(()=>{
    s.score.parts[s.pi].notes.splice(s.ni,1)
    s.ni=Math.min(s.ni,s.score.parts[s.pi].notes.length-1)
  })
})
for(const b of $('tabs').children)b.onclick=()=>{
  s.tab=b.dataset.tab;s.index=0
  if(s.tab==='Note'&&s.ni<0&&s.score.parts[s.pi].notes.length){s.ni=0;timeline(s)}
  refresh()
}
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]')||e.target.closest('input,select,textarea')||!s.score)return
  if(e.key==='Escape')options(false)
  const key=e.key.toLowerCase()
  if(e.ctrlKey||e.metaKey){
    if(key!=='z'&&key!=='y')return
    e.preventDefault();$(key==='y'||e.shiftKey?'redo':'undo').click()
  }else if(!e.altKey){
    const commands={' ':'play',home:'home',l:'loop',delete:'removeNote'}
    if(!Object.hasOwn(commands,key))return
    e.preventDefault();$(commands[key]).click()
  }
})
function projectDialog(isNew){
  creating=isNew
  $('name').value=creating?'Untitled':s.score.title
  $('seconds').value=creating?20:s.score.duration
  $('projectHeading').textContent=creating?'New Studio score':'Score settings'
  $('formHint').textContent=creating?'Export your current track before starting a new score.':''
  $('accept').textContent=creating?'Create':'Save'
  $('projectDialog').showModal()
  $('name').select()
}
on('title',()=>projectDialog(false))
on('new',()=>projectDialog(true))
on('cancel',()=>$('projectDialog').close())
on('help',()=>$('guide').showModal())
function startLocal(project,desk=null){
  const id='session-'+crypto.randomUUID()
  history.pushState(null,'','./studio.html?session='+id)
  $('backLink').href='./#library';$('backLink').textContent='Library'
  arm(project,id,false,desk);store()
}
$('projectForm').onsubmit=e=>{
  e.preventDefault()
  try{
    const name=$('name').value.trim(),duration=+$('seconds').value
    if(creating)startLocal(blank(name,duration))
    else{
      const score=validate({...s.score,title:name,duration})
      change(()=>{s.score=score;s.left=0;s.span=duration})
    }
    $('projectDialog').close()
  }catch(err){$('formHint').textContent=err.message}
}
on('open',()=>$('file').click())
$('file').onchange=async()=>{
  const file=$('file').files[0]
  $('file').value=''
  if(!file)return
  try{
    alertUser()
    const incoming=await importProject(file)
    startLocal(incoming.score,incoming.desk)
  }catch(e){alertUser(e.message)}
}
function options(show){
  $('options').hidden=!show
  $('export').setAttribute('aria-expanded',show)
}
on('export',()=>options($('options').hidden))
document.addEventListener('click',e=>{if(!e.target.closest('.anchor'))options(false)})
async function saveFile(suffix,work){
  if(printing)return
  printing=true;options(false)
  $('export').disabled=true
  const title=s.score.title.replace(/[^\p{L}\p{N} -]/gu,'').trim()||'Studio'
  try{
    const file=await work()
    const link=document.createElement('a')
    link.href=URL.createObjectURL(file);link.download=title+suffix
    document.body.append(link);link.click();link.remove()
    setTimeout(()=>URL.revokeObjectURL(link.href),90000)
  }catch(err){alertUser(err.message)}
  finally{printing=false;$('export').disabled=false}
}
on('full',()=>saveFile('.composer',()=>exportProject(s.score,result.master,{desk:edits()})))
on('print',()=>saveFile('.wav',()=>new Blob([wave(result.master,s.score.title)],{type:'audio/wav'})))
on('saveScore',()=>saveFile('.json',()=>new Blob([JSON.stringify(s.score,null,2)],{type:'application/json'})))
on('saveReport',()=>saveFile(' - Mix report.json',()=>new Blob([JSON.stringify(s.report,null,2)],{type:'application/json'})))
window.addEventListener('resize',()=>{
  if(s.score)timeline(s)
  waveform(result?.master)
})
window.addEventListener('popstate',()=>location.reload())
async function init(){
  const piece=params.get('piece'),local=params.get('local'),draft=params.get('draft')
  if(piece){
    const entry=await loadPiece(piece),project=entry.original.production
    $('backLink').href='./#piece='+piece
    $('backLink').textContent='Published score'
    arm(project||fromLead(entry.score.title,entry.score.duration,entry.score.notes),piece,true)
    if(!project)alertUser('This older track has a rendered mix. Studio starts from its lead notes only.')
    return
  }
  if(local&&/^draft-[a-z0-9-]{1,80}$/.test(local)){
    const entry=await loadLocal(local)
    check(entry.original.production,'This track has no Studio data.')
    await readBanks(entry.local.banks,entry.original.production)
    return arm(entry.original.production,local,true,entry.desk)
  }
  if(draft&&/^[a-z0-9-]{1,80}$/.test(draft)){
    const project=JSON.parse(sessionStorage.getItem('studio.'+draft))
    if(project){
      arm(project,draft,true);store()
      alertUser('This is a working copy of your melody. Your original recording is unchanged.')
      return
    }
  }
  let id=params.get('session')
  try{id??=localStorage.getItem(key+'last')}catch{}
  const saved=id&&loadSlot(id)
  if(saved)return arm(saved.original,id,true)
  arm(blank(),'session-'+crypto.randomUUID())
}
init().catch(e=>{arm(blank(),'session-'+crypto.randomUUID());alertUser(e.message)})
