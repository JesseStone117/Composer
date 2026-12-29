import {Engine,fetchBytes,loadLibrary,loadStudy,loadPiece,peaks} from './sound.js'
import {parse,pitch,round,clamp,MIN,copy,end,insert,resize,move,midi,isPieceId} from './model.js'
import {icon,cover} from './art.js'
import {orchestraView} from './orchestra.js'

const $=id=>document.getElementById(id)
const click=(id,fn)=>$(id).addEventListener('click',fn)
const percent=v=>(100*v)+'%'
const text=(id,s)=>{if($(id).textContent!==s) $(id).textContent=s}
const fmt=(s,n=1)=>{
  const t=Math.round(s*10**n)
  return Math.floor(t/(60*10**n))+':'+(t%(60*10**n)/10**n).toFixed(n).padStart(2+(n?1+n:0),'0')
}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)))
let toastId
function toast(s){
  clearTimeout(toastId)
  text('toast',s)
  $('toast').hidden=false
  toastId=setTimeout(()=>$('toast').hidden=true,3400)
}
function write(k,v){
  try{localStorage.setItem('cm1.'+k,JSON.stringify(v));return true}catch{return false}
}
function read(k,fallback=null){
  try{return JSON.parse(localStorage.getItem('cm1.'+k))??fallback}catch{return fallback}
}
const audio=new Engine()
const catalog=new Map()
const browsing=()=>document.body.classList.contains('browsing')
const grid=$('grid')
const orchestra=orchestraView({seek,fmt})
let score,source,notes=[],duration=0,mode='reference',position=0,playing=false,seq=0
let left=0,span=8,top=87,rows=15,sel=-1,region=null,loop=false
let gesture=null,stacks=[[],[]],frame=0,recordingId=0,duplicate=false
let lastKey=-1,lastActive=-1,lastSection=-1,waveData=[]
const dirty=()=>JSON.stringify(notes)!==JSON.stringify(score.notes)
const activeNotes=()=>mode==='reference'?score.notes:notes
const studyOpen=()=>score.id==='study'
const pieceOpen=()=>isPieceId(score.id)
const hasParts=()=>!!score.bytes&&!!score.orchestra?.length
const fullScore=()=>mode==='reference'&&hasParts()
const referenceLabel=()=>studyOpen()?'Transcription':pieceOpen()||hasParts()?'Orchestra':'Recording'
const referenceReady=()=>studyOpen()||!!source
const current=()=>audio.live?audio.position():position
const viewTime=(el,x)=>clamp((x-el.getBoundingClientRect().left)/el.clientWidth,0,1)
const tx=t=>percent((t-left)/span)
const py=p=>percent((top-p)/rows)
const visible=n=>n.t<left+span&&end(n)>left
const snap=t=>+$('snap').value?round(Math.round(t/+$('snap').value)*+$('snap').value):round(t)
const within=(t)=>t>=left&&t<=left+span
const selection=()=>notes[sel]
function save(){
  if(studyOpen())write('study.notesMode',mode)
  const ok=write('notes.'+score.id,notes)&&write('tone.'+score.id,$('tone').value)
  $('saved').innerHTML=ok?icon('check')+'Saved locally':'Export to save'
  if(!ok)toast('This browser could not save your edit. Use Export to keep it.')
}
function register(id,raw,bytes){
  const track={...parse(raw),id,bytes,undo:[],redo:[],instrument:raw.instrument}
  if(isPieceId(id))track.description=raw.description
  try{
    const stored=read('notes.'+id)
    if(stored) track.draft=parse({...track,notes:stored}).notes
  }catch{toast('One stored draft could not be opened. The original is available.')}
  track.draft??=copy(track.notes)
  catalog.set(id,track)
}
function sourceHelp(){
  if(pieceOpen())return score.description
  if(studyOpen())return 'Transcription plays the estimated high string line from 2:24 to 2:32 of the source recording. Composer performs each note with its own instruments. Both versions follow the same bowing and dynamics until you edit the notes.'
  if(score.id==='crown')return hasParts()?'The editable melody follows the foreground as the players change.':'This is a single lead line marked from the full Composer performance. It follows the foreground as the players change. Accompaniment stays in the recording.'
  return 'This draft plays a single editable lead line. Blank scores and imported notes use the sampled instruments.'
}
function updateShortcut(){
  if(pieceOpen()&&Number.isFinite(score.duration)&&score.title.includes(' · ')){
    const family=score.title.split(' · ')[0]+' · '
    const takes=[...catalog.values()].filter(t=>isPieceId(t.id)&&t.duration===score.duration&&t.title.startsWith(family))
    const i=takes.findIndex(t=>t.id===score.id)
    if(i>=0&&takes.length>=2){
      const older=takes[i+1]||takes[i], newer=takes[i+1]?takes[i]:takes[i-1]
      const partner=older===takes[i]?newer:older
      $('other').hidden=false
      text('other','Blind comparison with '+partner.title.slice(family.length)+' ')
      $('other').insertAdjacentHTML('beforeend',icon('arrow'))
      $('other').onclick=()=>location.assign('./blind.html?a='+older.id+'&b='+newer.id)
      return
    }
  }
  const other=score.id==='crown'&&catalog.has('study')?'study':'crown'
  $('other').hidden=score.id===other
  text('other','Open '+catalog.get(other).title+' ')
  $('other').insertAdjacentHTML('beforeend',icon('arrow'))
  $('other').onclick=()=>openScore(other)
}
let opening=null
function loading(entry){
  opening=entry
  const busy=!!entry
  $('catalog').inert=busy
  document.querySelector('.libraryHead').inert=busy
  document.querySelector('main').inert=busy
  document.querySelector('main').setAttribute('aria-busy',busy)
  document.querySelector('header').inert=busy
  for(const card of $('catalog').children){
    if(card.dataset.id===entry?.id)card.setAttribute('aria-busy','true')
    else card.removeAttribute('aria-busy')
  }
}
function cancelOpening(){
  if(!opening)return
  recordingId++
  loading(null)
}
async function openScore(id){
  cancelOpening()
  const entry=catalog.get(id)
  if(!entry)return showCatalog()
  if(score===entry){
    showEditor(id)
    render()
    return
  }
  stop()
  const rid=++recordingId
  if(entry.load){
    text('libraryStatus',entry.title?'Opening '+entry.title+'…':'Opening recording…')
    loading(entry)
    try{
      const loaded=await entry.load()
      if(rid!==recordingId)return
      register(id,loaded.score,loaded.bytes)
    }catch{
      if(rid!==recordingId)return
      if(!entry.title)catalog.delete(id)
      showCatalog()
      text('libraryStatus','Recording unavailable. Choose another score or refresh to try again.')
      return
    }finally{
      if(rid===recordingId)loading(null)
    }
  }
  score=catalog.get(id)
  showEditor(id)
  $('tone').value=read('tone.'+id,score.instrument)==='harp'?'harp':'strings'
  notes=score.draft
  stacks=[score.undo,score.redo]
  duration=score.duration
  position=0
  region=null
  sel=-1
  left=0
  span=duration<25?duration:Math.min(duration,innerWidth<=620?9:17)
  loop=duration<25
  mode=score.bytes&&!dirty()?'reference':'melody'
  if(studyOpen())mode=read('study.notesMode')==='melody'?'melody':'reference'
  waveData=[]
  source=null
  $('cover').innerHTML=cover(id)
  text('title',score.title)
  text('duration',fmt(duration))
  text('sourceNote',sourceHelp())
  $('sourceNote').hidden=!$('sourceNote').textContent
  $('mp3').hidden=!pieceOpen()
  $('recording').hidden=!studyOpen()&&!score.bytes
  $('recording').innerHTML=icon(studyOpen()?'keys':'wave')+referenceLabel()
  $('recording').title=studyOpen()?'Hear the fixed notes played by Composer':'Hear the orchestral mix'
  $('tone').parentElement.title=studyOpen()?'Instrument for both versions':'Instrument for My melody'
  $('recordingHelp').hidden=!score.bytes
  $('partsHelp').hidden=!hasParts()
  orchestra.load(hasParts()?score.orchestra:[])
  text('mixLabel',referenceLabel())
  $('speedHelp').hidden=!score.bytes
  $('parts').replaceChildren(...score.sections.map(s=>new Option(s.name,String(s.t))))
  $('chapters').hidden=score.sections.length<2
  lastSection=-1
  updateShortcut()
  $('saved').innerHTML=icon('check')+'Saved locally'
  document.querySelector('main').setAttribute('aria-busy','false')
  $('play').disabled=mode==='reference'&&!referenceReady()
  $('recording').disabled=!referenceReady()
  render(true)
  if(score.bytes){
    try {
      // Keep only the current decoded full mix in memory.
      const buffer=await audio.ctx.decodeAudioData(await score.bytes())
      if(rid!==recordingId)return
      source=buffer
      waveData=peaks(source)
      $('recording').disabled=false
      $('play').disabled=false
      drawWave()
    }catch{
      if(rid!==recordingId)return
      setMode('melody')
      toast('Recording unavailable. The editable melody is still playable.')
    }
  }
}
function setPlaying(value){
  playing=value
  $('play').innerHTML=icon(value?'pause':'play')
  $('play').setAttribute('aria-label',value?'Pause':'Play')
  $('play').title=value?'Pause (Space)':'Play (Space)'
}
function stop(){
  seq++
  position=current()
  audio.stop()
  cancelAnimationFrame(frame)
  setPlaying(false)
  if(score)paint()
}
function tick(){
  if(!playing)return
  position=current()
  if(!gesture&&!within(position)){
    left=clamp(position-.07*span,0,duration-span)
    plot(true)
    drawWave()
  }
  paint()
  frame=requestAnimationFrame(tick)
}
async function start(at){
  const [lo,hi]=loop&&region?region:[0,duration]
  if(at<lo||at>=hi-.003)at=lo
  if(mode==='reference'&&!referenceReady())return
  if(mode==='melody'&&!notes.length){toast('Double-click or double-tap the grid to add the first note.');return}
  const token=++seq
  position=at
  cancelAnimationFrame(frame)
  setPlaying(true)
  try {
    await audio.startFrom({at,lo,hi,rate:+$('speed').value,tone:$('tone').value,
      notes:activeNotes(),loop,buffer:mode==='reference'&&score.bytes?source:null,finish:()=>{
        if(token!==seq)return
        position=hi
        setPlaying(false)
        cancelAnimationFrame(frame)
        paint()
      }})
    if(token===seq)tick()
  }catch(e){stop();toast(e.message)}
}
function seek(t,center=false){
  t=clamp(t,0,duration)
  if(region&&loop&&(t<region[0]||t>=region[1]))region=null
  position=t
  if(playing)start(t)
  if(!within(t)||center){
    left=clamp(t-.22*span,0,duration-span)
    render(true)
  }else{
    drawWave()
    paint()
  }
}
function toggle(){if(playing)stop();else start(position)}
function setMode(m){
  if(m==='reference'&&!referenceReady())return
  const t=current()
  mode=m
  if(studyOpen())write('study.notesMode',mode)
  $('play').disabled=false
  if(playing)start(t)
  render(true)
}
function setLoop(v){
  loop=v
  if(playing)start(current())
  render()
}
function changeWindow(w,anchor=current()){
  const old=span
  span=clamp(w,Math.min(1.6,duration),duration)
  left=clamp(anchor-span*clamp((anchor-left)/old,0,1),0,duration-span)
  render(true)
}
function vertical(delta){
  top=clamp(top+delta,35+rows,93)
  plot()
}
function piano(fit){
  const visibleNotes=activeNotes().filter(visible)
  if(fit){
    const vv=visibleNotes.map(n=>n.p)
    const high=vv.length?Math.max(...vv):78,low=vv.length?Math.min(...vv):64
    rows=clamp(high-low+6,15,58)
    top=clamp(Math.ceil((high+low+rows-1)/2),35+rows,93)
  }
  $('keys').style.setProperty('--rows',rows)
  grid.style.setProperty('--rows',rows)
  const rowHeight=grid.clientHeight/rows
  let keys='',lanes=''
  for(let i=0;i<rows;i++){
    const p=top-i,name=pitch(p),cls=name.length>2?' sharp':p%12===0?' middle':''
    const label=rowHeight>=17||rowHeight>11&&name.length===2||p%12===0?name:''
    keys+='<button class="key'+cls+'" data-p="'+p+'" title="'+name+'" aria-label="Hear '+name+'">'+label+'</button>'
    lanes+='<div class="row'+cls+'"></div>'
  }
  $('keys').innerHTML=keys
  $('lanes').innerHTML=lanes
  $('higher').disabled=top>=93
  $('lower').disabled=top-rows+1<=36
}
function plot(fit=false){
  const full=fullScore()
  document.querySelector('.editor').classList.toggle('fullScore',full)
  $('ensemble').hidden=$('orchestraTools').hidden=$('compact').hidden=!full
  $('tone').parentElement.hidden=full
  $('keys').hidden=grid.hidden=full
  $('tip').lastElementChild.textContent=full?'Choose a note to see its timing and jump to it. Drag the ruler to loop a passage.':
    innerWidth<=620?'Drag a note to move or swap. Double-tap to add. Drag the waveform to loop.':'Drag notes to move or swap · Pull the right edge to resize · Double-click to add'
  if(full)orchestra.draw(left,span)
  else piano(fit)
  const width=$('ruler').clientWidth
  const step=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,1200].find(s=>s*width/span>66)||1800
  const minor=step/4
  let ticks='',marks=''
  for(let i=Math.ceil(left/minor-.00001);i*minor<left+span;i++){
    const x=tx(i*minor),major=i%4===0
    ticks+='<div class="vtick '+(major?'major':'')+'" style="left:'+x+'"></div>'
    const enoughSpace=(left+span-i*minor)*width/span>51
    marks+='<div class="mark '+(major?'':'minor')+'" style="left:'+x+'">'+(major&&enoughSpace?fmt(i*minor,step>=1?0:1):'')+'</div>'
  }
  $(full?'ensembleTicks':'ticks').innerHTML=ticks
  $('ruler').innerHTML=marks+'<div class="flag" id="flag"></div>'
  $('out').disabled=span>=duration
  $('in').disabled=span<=1.6
  $('prev').disabled=left<.001
  $('next').disabled=left+span>=duration-.001
  if(full){controls();paint()}
  else drawNotes()
}
function drawNotes(){
  const frag=document.createDocumentFragment()
  const height=grid.clientHeight/rows
  const changed=dirty()
  const ghost=changed&&mode==='melody'
  function draw(n,i,isGhost=false){
    if(!visible(n)||n.p>top||n.p<=top-rows)return
    const el=document.createElement(isGhost?'div':'button')
    const x=Math.max(n.t,left)
    const width=(Math.min(left+span,end(n))-x)/span*grid.clientWidth
    const label=pitch(n.p)
    const modified=changed&&mode==='melody'&&!score.notes.some(a=>a.p===n.p&&a.t===n.t&&a.d===n.d)
    el.className='note'+(isGhost?' ghost':(modified?' changed':'')+(sel===i&&mode==='melody'?' selected':''))
    Object.assign(el.style,{left:tx(x),top:py(n.p),height:Math.max(3,height-(height>15?4:1))+'px',marginTop:(height>15?2:0)+'px',width:Math.max(2,width-(width>12?3:.5))+'px'})
    if(!isGhost){
      el.dataset.i=i
      el.title=label+' · '+n.part+' · '+fmt(n.t,2)+' · '+n.d.toFixed(2)+'s'
      el.setAttribute('aria-label',el.title)
      if(width<54)el.classList.add('narrow')
      if(width<(label.length>2?34:25)||height<12)el.classList.add('tiny')
      else if(height<17)el.classList.add('compact')
      el.textContent=label
      if(end(n)<=left+span+.0001)el.insertAdjacentHTML('beforeend','<span class="handle"></span>')
    }
    frag.append(el)
  }
  if(ghost)score.notes.forEach((n,i)=>draw(n,i,true))
  activeNotes().forEach((n,i)=>draw(n,i))
  $('notes').replaceChildren(frag)
  lastActive=-1
  lastKey=-1
  controls()
  paint()
}
function controls(){
  const n=selection()
  $('undo').disabled=!stacks[0].length
  $('redo').disabled=!stacks[1].length
  $('reset').disabled=!dirty()
  $('split').disabled=!n||n.d<MIN*2
  $('del').disabled=!n
  $('selection').hidden=!n
  if(n){
    text('selPitch',pitch(n.p))
    text('selLen',n.d.toFixed(2)+'s')
    $('up').disabled=n.p>=93
    $('down').disabled=n.p<=36
  }
  $('loop').setAttribute('aria-pressed',loop)
  $('melody').setAttribute('aria-pressed',mode==='melody')
  $('recording').setAttribute('aria-pressed',mode==='reference')
  if(fullScore()){
    text('meta',score.orchestra.length+(score.orchestra.length===1?' part':' parts')+'  ·  '+orchestra.count.toLocaleString()+' notes  ·  '+fmt(duration,1))
    return
  }
  const label=hasParts()?'My melody  ·  '+fmt(duration,1):pieceOpen()?'Orchestra  ·  '+fmt(duration,1):
    studyOpen()?'2:24 – 2:32  ·  Played by Composer':score.id==='crown'?'Full score  ·  9 sections':'Draft  ·  '+fmt(duration,1)
  const count=activeNotes().length
  text('meta',label+'  ·  '+count+(count===1?' note':' notes'))
}
function paint(){
  const t=position
  text('time',fmt(t))
  $('head').style.left=percent(t/duration)
  $('flag').style.left=tx(t)
  const chapter=score.sections.filter(s=>s.t<=t+.001).length-1
  if(chapter!==lastSection){
    $('parts').selectedIndex=chapter
    lastSection=chapter
  }
  if(fullScore()){
    $('now').classList.remove('edited')
    text('now',orchestra.paint(t,playing))
    return
  }
  $('needle').style.left=tx(t)
  const list=activeNotes()
  const active=list.findIndex(n=>n.t<=t&&end(n)>t)
  const sounding=playing?active:-1
  if(sounding!==lastActive){
    $('notes').querySelector('.active')?.classList.remove('active')
    $('notes').querySelector('[data-i="'+sounding+'"]')?.classList.add('active')
    lastActive=sounding
  }
  const n=list[sounding]||selection()||list[active]
  const key=n?.p??-1
  if(key!==lastKey){
    $('keys').querySelector('.sounding')?.classList.remove('sounding')
    $('keys').querySelector('[data-p="'+key+'"]')?.classList.add('sounding')
    lastKey=key
  }
  const part=studyOpen()?($('tone').value==='harp'?'Harp':'Strings'):n?.part
  text('now',n?(part+'  ·  '+pitch(n.p)):mode==='reference'?referenceLabel():dirty()?'Edited melody':'My melody')
  $('now').classList.toggle('edited',mode==='melody'&&dirty())
}
function drawWave(){
  const canvas=$('wave'),ctx=canvas.getContext('2d')
  const w=canvas.width=canvas.clientWidth*2,h=canvas.height=canvas.clientHeight*2
  if(!w)return
  ctx.fillStyle='#9296a1'
  const max=Math.max(.1,...waveData)
  for(let x=0;x<w;x+=6){
    let v=.04
    if(waveData.length){
      const k=waveData.length/w
      let sum=0,count=0
      for(let i=Math.floor(k*x);i<Math.min(waveData.length,k*(x+6));i++){
        sum+=waveData[i]
        count++
      }
      v=clamp(1.43*sum/(count*max),.06,1)
    }else{
      const t=duration*x/w,n=activeNotes().find(n=>n.t<=t&&end(n)>t)
      if(n)v=(.3+(n.p-36)*.009)*(.68+.32*Math.sin((t-n.t)*Math.PI/n.d))
    }
    ctx.fillRect(x,(1-v)*h/2,3,v*h)
  }
  $('view').hidden=duration===span
  $('view').style.left=percent(left/duration)
  $('view').style.width=percent(span/duration)
  const shade=$(fullScore()?'ensembleLoop':'loopShade')
  $('range').hidden=shade.hidden=$('clearRange').hidden=!region
  if(region){
    $('range').style.left=percent(region[0]/duration)
    $('range').style.width=percent((region[1]-region[0])/duration)
    shade.style.left=tx(region[0])
    shade.style.width=percent((region[1]-region[0])/span)
  }
}
function render(fit=false){
  plot(fit)
  drawWave()
}

// A gesture commits exactly one history entry even if it crossed several notes.
function commit(out,i=sel,base=notes){
  if(JSON.stringify(base)!==JSON.stringify(out)){
    stacks[0].push(base)
    if(stacks[0].length>90)stacks[0].shift()
    stacks[1].length=0
  }
  notes=score.draft=out
  sel=i
  mode='melody'
  save()
  if(!notes.length)stop()
  else if(playing)start(current())
  controls()
  drawNotes()
  if(!waveData.length)drawWave()
}
function historyChange(from){
  const src=stacks[from]
  if(!src.length)return
  stacks[1-from].push(notes)
  notes=score.draft=src.pop()
  mode='melody'
  sel=-1
  save()
  if(!notes.length)stop()
  else if(playing)start(current())
  render(true)
}
function focusNote(i,play=true){
  if(!notes[i])return
  sel=i
  const n=notes[i]
  if(!visible(n))left=clamp(n.t-span*.25,0,duration-span)
  if(n.p>top||n.p<=top-rows)top=clamp(n.p+Math.floor(rows/2),35+rows,93)
  render()
  if(play&&!playing)audio.preview(n.p,$('tone').value)
}
function shiftPitch(by){
  const n=selection()
  if(!n)return
  const changed=copy(notes)
  changed[sel].p=clamp(n.p+by,36,93)
  commit(changed)
  focusNote(sel)
}
function adjust(by){
  const n=selection()
  if(n)commit(resize(notes,sel,end(n)+by,duration))
}
function split(){
  const n=selection()
  if(!n||n.d<MIN*2)return
  const copyNotes=copy(notes)
  const at=round(n.t+n.d/2)
  copyNotes[sel].d=round(at-n.t)
  copyNotes.splice(sel+1,0,{...n,t:at,d:round(end(n)-at)})
  commit(copyNotes,sel+1)
}
function remove(){
  if(selection())commit(notes.filter((_,j)=>j!==sel),-1)
}
click('undo',()=>historyChange(0))
click('redo',()=>historyChange(1))
click('reset',()=>{commit(copy(score.notes),-1);render(true);toast('Original notes restored. Undo brings your edits back.')})
click('split',split)
click('del',remove)
click('up',()=>shiftPitch(1))
click('down',()=>shiftPitch(-1))
click('shorten',()=>adjust(-(+$('snap').value||.1)))
click('lengthen',()=>adjust(+$('snap').value||.1))
click('play',toggle)
click('back',()=>seek(region?.[0]??0))
click('loop',()=>setLoop(!loop))
click('clearRange',()=>{region=null;setLoop(false)})
click('recording',()=>{sel=-1;setMode('reference')})
click('melody',()=>setMode('melody'))
click('editLead',()=>setMode('melody'))
click('compact',()=>{
  const compact=document.querySelector('.roll').classList.toggle('compactRows')
  $('compact').setAttribute('aria-pressed',compact)
  text('compact',compact?'Expand rows':'Compact rows')
  $('ensemble').scrollTop=0
  render()
})
$('speed').onchange=()=>{if(playing)start(current())}
$('tone').onchange=()=>{
  write('tone.'+score.id,$('tone').value)
  setMode(studyOpen()?mode:'melody')
  if(!playing)audio.preview(selection()?.p??activeNotes()[0]?.p??69,$('tone').value)
}
let lastVolume=.8
$('volume').oninput=()=>{
  const value=+$('volume').value
  if(value>0)lastVolume=value
  audio.out.gain.setTargetAtTime(value,audio.ctx.currentTime,.01)
  $('mute').innerHTML=icon(value?'volume':'mute')
  $('mute').setAttribute('aria-label',value?'Mute':'Unmute')
}
click('mute',()=>{$('volume').value=+$('volume').value?0:lastVolume;$('volume').oninput()})
click('out',()=>changeWindow(span*1.7))
click('in',()=>changeWindow(span/1.7,selection()?.t??current()))
click('fit',()=>changeWindow(duration))
click('higher',()=>vertical(4))
click('lower',()=>vertical(-4))
function pan(delta){
  left=clamp(left+delta,0,duration-span)
  render(true)
}
click('next',()=>pan(span*.85))
click('prev',()=>pan(-span*.85))
$('parts').onchange=()=>{
  span=innerWidth<=620?9:17
  seek(+$('parts').value,true)
}
$('keys').addEventListener('click',e=>{
  const p=+e.target.dataset.p
  if(p)audio.preview(p,$('tone').value)
})
function scrollRoll(e){
  if(fullScore()&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&Math.abs(e.deltaX)<=Math.abs(e.deltaY))return
  e.preventDefault()
  if(e.ctrlKey||e.metaKey)changeWindow(span*(e.deltaY>0?1.2:1/1.2),left+viewTime($('ruler'),e.clientX)*span)
  else if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))pan(Math.sign(e.deltaX||e.deltaY)*span*.16)
  else vertical(-Math.sign(e.deltaY)*2)
}
for(const el of [grid,$('ensemble')])el.addEventListener('wheel',scrollRoll,{passive:false})
for(const el of [$('wave').parentElement,$('ruler')]){
  const fromX=x=>el.id==='ruler'?left+span*viewTime(el,x):duration*viewTime(el,x)
  let drag=null
  el.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    el.setPointerCapture(e.pointerId)
    drag={t:fromX(e.clientX),x:e.clientX,old:region}
  }
  el.onpointermove=e=>{
    if(!drag)return
    const b=fromX(e.clientX)
    if(Math.abs(e.clientX-drag.x)>5&&Math.abs(b-drag.t)>.15){
      region=[Math.min(b,drag.t),Math.max(b,drag.t)]
      drawWave()
    }
  }
  el.onpointerup=e=>{
    if(!drag)return
    const {t,old}=drag
    drag=null
    if(region!==old){
      loop=true
      if(span<duration&&region[1]-region[0]>.7)span=Math.min(duration,Math.max(2,(region[1]-region[0])*1.25))
      seek(region[0],true)
      toast('Loop  '+fmt(region[0])+' – '+fmt(region[1]))
    }else seek(t,el.id!=='ruler'&&span!==duration)
  }
  el.onpointercancel=()=>{if(drag){region=drag.old;drag=null;drawWave()}}
}
function rowAt(y){
  return top-clamp(Math.floor(rows*(y-grid.getBoundingClientRect().top)/grid.clientHeight),0,rows-1)
}
function addAt(e){
  const t=snap(left+span*viewTime(grid,e.clientX))
  const [out,i]=insert(notes,t,rowAt(e.clientY),duration,Math.min(.65,span*.075))
  if(i<0)return toast('Leave a little more space, or split an existing note.')
  commit(out,i)
  focusNote(i)
}
let tap=null
grid.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||!score)return
  const el=e.target.closest('.note')
  const t=left+span*viewTime(grid,e.clientX)
  if(!el){
    if(tap&&performance.now()-tap.at<390&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<19){
      tap=null
      addAt(e)
    }else{
      sel=-1
      drawNotes()
      tap={x:e.clientX,y:e.clientY,at:performance.now()}
    }
    return
  }
  tap=null
  e.preventDefault()
  const i=+el.dataset.i
  if(mode==='reference'&&dirty()){
    setMode('melody')
    toast('Showing your draft. Select a note to edit it.')
    return
  }
  grid.setPointerCapture(e.pointerId)
  grid.focus({preventScroll:true})
  sel=i
  gesture={i,x:e.clientX,y:e.clientY,base:notes,t,p:notes[i].p,mode,
    resize:e.target.classList.contains('handle'),moved:false}
  if(!playing)audio.preview(notes[i].p,$('tone').value)
  drawNotes()
  $('notes').querySelector('[data-i="'+i+'"]')?.classList.add('selected')
}
grid.onpointermove=e=>{
  if(!gesture)return
  const g=gesture,dx=e.clientX-g.x,dy=e.clientY-g.y,n=g.base[g.i]
  if(!g.moved&&Math.hypot(dx,dy)<4)return
  g.moved=true
  const seconds=Math.abs(dx)<9&&!g.resize?0:dx*span/grid.clientWidth
  const p=clamp(n.p-Math.round(dy*rows/grid.clientHeight),36,93)
  mode='melody'
  sel=g.i
  if(g.resize) notes=resize(g.base,sel,snap(end(n)+seconds),duration)
  else if(seconds===0||g.t+seconds>=n.t&&g.t+seconds<end(n)){
    notes=copy(g.base)
    notes[sel].p=p
  }else{
    const cursor=g.t+seconds
    const over=g.base.some((a,j)=>j!==sel&&a.t<=cursor&&end(a)>cursor)
    ;[notes,sel]=move(g.base,sel,over?cursor:clamp(snap(n.t+seconds),0,duration-n.d),p,duration)
  }
  if(!playing&&p!==g.p&&!g.resize)audio.preview(p,$('tone').value)
  g.p=p
  drawNotes()
}
grid.onpointerup=e=>{
  if(!gesture)return
  const g=gesture
  gesture=null
  if(g.moved)commit(notes,sel,g.base)
  else {
    if(mode==='reference')setMode('melody')
    if(grid.clientWidth*notes[sel].d/span<9||rows>24){
      span=Math.min(duration,innerWidth<=620?5:11)
      left=clamp(notes[sel].t-.27*span,0,duration-span)
      render(true)
    }
    focusNote(sel,false)
  }
}
grid.onpointercancel=()=>{
  if(!gesture)return
  notes=gesture.base
  mode=gesture.mode
  sel=-1
  gesture=null
  render()
}
grid.addEventListener('click',e=>{
  if(e.detail===0&&e.target.closest('.note')){
    const i=+e.target.closest('.note').dataset.i
    setMode('melody')
    focusNote(i)
  }
})
window.addEventListener('keydown',e=>{
  if(browsing()||e.target.closest('dialog,input,select')||!score||gesture||document.querySelector('main').inert)return
  const k=e.key.toLowerCase()
  if(e.ctrlKey||e.metaKey){
    if(!fullScore()&&(k==='z'||k==='y')){e.preventDefault();historyChange(k==='y'||e.shiftKey?1:0)}
    return
  }
  if(e.altKey)return
  if(fullScore()){
    if(k==='escape'){orchestra.clear();closeFormats();return}
    if(k==='arrowleft'||k==='arrowright'){e.preventDefault();pan((k==='arrowleft'?-.85:.85)*span);return}
    if(![' ','home','l'].includes(k))return
  }
  const keys={
    ' ':toggle,home:()=>seek(region?.[0]??0),l:()=>setLoop(!loop),s:split,
    delete:remove,backspace:remove,arrowup:()=>shiftPitch(1),arrowdown:()=>shiftPitch(-1),
    arrowleft:()=>focusNote(Math.max(0,sel-1)),arrowright:()=>focusNote(Math.min(notes.length-1,sel+1)),
    escape:()=>{sel=-1;drawNotes();closeFormats()}
  }
  if(keys[k]){e.preventDefault();if(!e.repeat||k!==' ')keys[k]()}
})

function publicHash(id){
  return isPieceId(id)?'#piece='+id:id==='study'||id==='crown'?'#'+id:'#library'
}
function showEditor(id){
  document.body.classList.remove('browsing')
  document.title=score.title+' · Composer'
  $('share').hidden=id.startsWith('draft-')
  $('share').title='Copy a public link to the original score'
  const hash=id.startsWith('draft-')?'':publicHash(id)
  if(location.hash!==hash)history.pushState(null,'',location.pathname+hash)
  window.scrollTo(0,0)
}
function showCatalog(){
  cancelOpening()
  stop()
  document.body.classList.add('browsing')
  document.title='Music library · Composer'
  $('share').hidden=false
  $('share').title='Copy a link to the public library'
  $('duplicate').hidden=!score
  if(location.hash&&location.hash!=='#library')history.pushState(null,'','#library')
  $('filterLibrary').value=''
  text('libraryStatus','')
  renderCatalog()
  window.scrollTo(0,0)
}
function filterCatalog(){
  const search=$('filterLibrary').value.trim().toLowerCase()
  let count=0
  for(const el of $('catalog').children){
    el.hidden=!el.textContent.toLowerCase().includes(search)
    if(!el.hidden)count++
  }
  text('matchCount',search?count+' of '+$('catalog').childElementCount:'')
  $('noMatches').hidden=count!==0
}
function renderCatalog(){
  const choices=[]
  // Keep the published order for recordings, then show the study and local drafts.
  const rank=id=>isPieceId(id)?0:id==='study'?1:id==='crown'?2:3
  const items=[...catalog.values()].sort((a,b)=>rank(a.id)-rank(b.id))
  const drafts=items.filter(item=>item.id.startsWith('draft-')).length
  const summary=[(items.length-drafts)+(items.length-drafts===1?' score':' scores')]
  if(drafts)summary.push(drafts+(drafts===1?' local draft':' local drafts'))
  text('librarySummary',summary.join(' · '))
  for(const item of items){
    const button=document.createElement('button')
    button.dataset.id=item.id
    const same=score?.id===item.id
    button.setAttribute('aria-current',same)
    const type=isPieceId(item.id)?'Orchestra':item.id==='study'?'Reference study':item.id==='crown'?'Full score':'Local draft'
    const featured=!choices.length
    button.innerHTML='<span class="cover">'+cover(item.id)+'</span><span class="label"><small></small><strong></strong><span class="caption"></span></span>'+
      '<span class="openTrack">'+(featured?'Open score':'')+icon(same?'check':'arrow')+'</span>'
    button.querySelector('strong').textContent=item.title
    button.querySelector('small').textContent=(featured&&isPieceId(item.id)?'Latest · ':'')+type+' · '+fmt(item.duration)+
      (item.draft?' · '+item.draft.length+(item.draft.length===1?' note':' notes'):'')
    button.querySelector('.caption').textContent=item.description||''
    button.onclick=()=>openScore(item.id)
    choices.push(button)
  }
  $('catalog').replaceChildren(...choices)
  $('filterBar').hidden=items.length<2
  filterCatalog()
}
$('filterLibrary').oninput=filterCatalog
click('share',async()=>{
  const home=browsing()
  if(!home&&(!score||score.id.startsWith('draft-')))return
  const link=new URL(location.pathname,location.origin)
  link.hash=publicHash(home?'library':score.id)
  try{
    await navigator.clipboard.writeText(link.href)
    toast(home?'Library link copied.':'Link to the original score copied. Your edits stay here.')
  }catch{toast('Copy the public link from your address bar.')}
})
click('open',showCatalog)
click('switch',showCatalog)
click('help',()=>{stop();$('manual').showModal()})
document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close())
function draftForm(dupe){
  duplicate=dupe
  text('draftTitle',dupe?'Make a copy':'New melody')
  $('draftName').value=dupe?score.title+' variation':'New melody'
  $('length').min=dupe?Math.max(1,notes.length?end(notes.at(-1)):1):1
  $('length').value=dupe?duration:10
  $('newScore').showModal()
  $('draftName').select()
}
click('blank',()=>draftForm(false))
click('duplicate',()=>draftForm(true))
function newTrack(raw){
  const key='draft-'+crypto.randomUUID()
  const parsed={...parse(raw),instrument:raw.instrument==='harp'?'harp':'strings'}
  register(key,parsed)
  const drafts=read('drafts',{})
  drafts[key]=parsed
  if(!write('drafts',drafts))toast('Storage is full. Export this melody before leaving.')
  openScore(key)
}
$('draft').onsubmit=e=>{
  e.preventDefault()
  const title=$('draftName').value.trim()
  if(!title)return
  $('newScore').close()
  newTrack({title,duration:+$('length').value,notes:duplicate?copy(notes):[],sections:duplicate?score.sections:[],instrument:$('tone').value})
}
click('import',()=>$('file').click())
$('file').onchange=async()=>{
  const f=$('file').files[0]
  if(!f)return
  $('file').value=''
  try{
    if(f.size>2_000_000)throw Error('Choose a Composer JSON file smaller than 2 MB.')
    newTrack(JSON.parse(await f.text()))
  }catch(e){toast(e instanceof SyntaxError?'Choose a valid JSON score.':e.message)}
}
function closeFormats(){$('formats').hidden=true;$('export').setAttribute('aria-expanded',false)}
click('export',()=>{
  $('formats').hidden=!$('formats').hidden
  $('export').setAttribute('aria-expanded',!$('formats').hidden)
})
document.addEventListener('click',e=>{if(!e.target.closest('.menuAnchor'))closeFormats()})
function download(content,ext,type){
  const a=document.createElement('a')
  const blob=new Blob([content],{type})
  a.href=URL.createObjectURL(blob)
  const title=score.title.replace(/[^a-zA-Z0-9 -]+/g,'').trim().replace(/ +/g,' ')||'Composer'
  a.download=title+(ext==='mp3'?' - orchestra.':' - melody.')+ext
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  closeFormats()
}
click('mp3',()=>{if(pieceOpen())download(score.bytes(),'mp3','audio/mpeg')})
click('json',()=>download(JSON.stringify({
  version:1,title:score.title,duration,notes,sections:score.sections,instrument:$('tone').value
},null,2),'json','application/json'))
click('midi',()=>download(midi(notes,duration,$('tone').value==='harp'),'mid','audio/midi'))
click('copy',async()=>{
  closeFormats()
  try{
    await navigator.clipboard.writeText(notes.map(n=>[pitch(n.p),n.t.toFixed(3),n.d.toFixed(3)].join('\t')).join('\n'))
    toast('Copied pitch, start and duration in seconds.')
  }catch{toast('Clipboard unavailable. Use Export to save your notes.')}
})
window.addEventListener('resize',()=>{if(score&&!browsing())render()})
function route(){
  // Older links can carry extra fragment fields. Keep only the public view.
  const params=new URLSearchParams(location.hash.slice(1))
  const id=isPieceId(params.get('piece'))?params.get('piece'):params.has('study')?'study':params.has('crown')?'crown':'library'
  const hash=publicHash(id)
  if(location.hash&&location.hash!==hash)history.replaceState(null,'',location.pathname+hash)
  return id
}
async function navigate(id){
  if(isPieceId(id)&&!catalog.has(id)){
    // A published link can still work when the catalog is unavailable.
    catalog.set(id,{id,load:()=>loadPiece(id)})
  }
  if(id==='library'||!catalog.has(id))return showCatalog()
  await openScore(id)
}
async function init(){
  const id=route()
  try{localStorage.removeItem('cm1.study')}catch{}
  const [crown,study,items]=await Promise.all([
    fetch('./crown.json').then(r=>r.json()),
    loadStudy().catch(()=>null),
    loadLibrary().catch(()=>null)
  ])
  register('crown',crown,()=>fetchBytes('./crown.mix'))
  if(study)register('study',study)
  for(const item of items||[])catalog.set(item.id,{...item,load:()=>loadPiece(item.id)})
  for(const [id,draft] of Object.entries(read('drafts',{}))){
    try{if(id.startsWith('draft-'))register(id,draft)}catch{}
  }
  window.addEventListener('hashchange',()=>navigate(route()))
  await navigate(id)
  if(!items&&browsing())text('libraryStatus','Some recordings are unavailable. Refresh to try again.')
}
init().catch(()=>text('librarySummary','Unable to load scores. Refresh to retry.'))
