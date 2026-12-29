'use strict'
const $=id=>document.getElementById(id)
const add=(parent,tag,text,cls='')=>{
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  parent.append(el)
  return el
}
const fmt=t=>{
  const n=Math.round(t*10)
  return Math.floor(n/600)+':'+(n%600/10).toFixed(1).padStart(4,'0')
}
const passages=[
  ['Full minute',0,60],['The opening',0,7.45],['The choir',7.45,20.46],
  ['Rising tension',20.46,26.45],['The inner voices',26.45,37.96],
  ['The high strings',37.96,46.11],['The final push',46.11,60]
]
const params=new URLSearchParams(location.search)
const pair=['a','b'].map(name=>params.get(name))
const validPair=pair.every(id=>/^[a-f0-9]{32}$/.test(id))&&pair[0]!==pair[1]&&
  params.getAll('a').length===1&&params.getAll('b').length===1
const key='composer.blind.'+pair.join('.')
const answerNames=['Second pass','Third pass']
const letters='AB'
function fresh(){
  const first=crypto.getRandomValues(new Uint8Array(1))[0]&1
  return {order:[first,1-first],votes:passages.map(()=>''),notes:passages.map(()=>''),revealed:false}
}
function read(){
  try{
    const data=JSON.parse(localStorage.getItem(key))
    if(['[0,1]','[1,0]'].includes(JSON.stringify(data.order))&&
       typeof data.revealed==='boolean'&&data.votes.length===passages.length&&
       data.votes.every(v=>['','A','B','tie'].includes(v))&&
       data.notes.length===passages.length&&data.notes.every(v=>typeof v==='string'))return data
  }catch{}
  return fresh()
}
let round=read()
function save(){
  try{localStorage.setItem(key,JSON.stringify(round))}
  catch{$('privacy').textContent='A and B stay fixed for this round. Keep this tab open to retain your answers.'}
}
// Integrated LUFS of the two final one-minute performances, measured with
// FFmpeg EBU R128. The pair link lists the second pass before the third pass.
const clips=[{lufs:-15.4},{lufs:-15.4}]
const target=Math.min(...clips.map(c=>c.lufs))
const trim=clips.map(c=>target-c.lufs)
let ctx,master,buffers,run=null,frame=0,index=0,selected=0,pos=0,previous=.8,generation=0,pending=false
const decks=[$('a'),$('b')]
const choices=[...document.querySelectorAll('[data-vote]')]
const list=[],steps=[]
async function prepare(){
  ctx=new AudioContext()
  master=ctx.createGain()
  master.gain.value=+$('gain').value
  master.connect(ctx.destination)
  return Promise.all(pair.map(async id=>{
    const response=await fetch('./library/'+id+'.json',{cache:'no-store',redirect:'error'})
    if(!response.ok||Number(response.headers.get('Content-Length'))>100*1024*1024)
      throw Error('Unavailable performance')
    const item=await response.json()
    if(item?.format!=='composer-piece-1'||typeof item.mix!=='string'||!item.mix||
       (item.duration!==undefined&&item.duration!==60))throw Error('Invalid performance')
    const encoded=atob(item.mix)
    const raw=new Uint8Array(encoded.length)
    for(let i=0;i<encoded.length;i++)raw[i]=encoded.charCodeAt(i)
    return ctx.decodeAudioData(raw.buffer)
  }))
}
function position(){
  if(!run)return pos
  const elapsed=Math.max(0,ctx.currentTime-run.start)
  const absolute=run.offset+elapsed
  return index?run.from+(absolute-run.from)%(run.end-run.from):Math.min(60,absolute)
}
function time(at){
  pos=at
  const [,lo,hi]=passages[index]
  $('clock').textContent=fmt(pos)
  $('seek').value=pos
  $('seek').style.setProperty('--at',100*(pos-lo)/(hi-lo)+'%')
  $('seek').setAttribute('aria-valuetext',fmt(pos))
}
function tick(){
  if(!run)return
  const t=position()
  if(!index&&t>=60){pause();time(60);return}
  time(t)
  frame=requestAnimationFrame(tick)
}
function controls(){
  document.body.classList.toggle('running',!!run)
  $('play').querySelector('span').textContent=buffers?(run?'Pause':'Play'):'Loading'
  $('symbol').setAttribute('d',run?'M5 4h5v16H5zM14 4h5v16h-5z':'M6 3L21 12L6 21Z')
  decks.forEach((el,i)=>{
    el.setAttribute('aria-pressed',i===selected)
    const label=round.revealed?answerNames[round.order[i]]:run?(i===selected?'Listening':'Switch to '+letters[i]):'Play '+letters[i]
    el.querySelector('span').textContent=label
  })
}
function ramp(param,value,seconds=.014){
  const now=ctx.currentTime,current=param.value
  param.cancelScheduledValues(now)
  param.setValueAtTime(current,now)
  param.linearRampToValueAtTime(value,now+seconds)
}
function pause(){
  generation++
  pending=false
  if(!run)return
  const at=position(),old=run
  run=null
  cancelAnimationFrame(frame)
  ramp(old.output.gain,0,.008)
  old.sources.forEach(node=>node.stop(ctx.currentTime+.012))
  setTimeout(()=>old.output.disconnect(),80)
  time(at)
  controls()
}
function audioError(){
  $('error').hidden=false
  $('error').textContent='Unable to start audio. Open the complete file in a current browser with audio enabled.'
}
async function play(){
  if(!buffers)return
  const request=++generation
  pending=true
  try{
    if(ctx.state!=='running')await ctx.resume()
    if(request!==generation||run)return
    const [,from,end]=passages[index]
    const offset=pos>=end-.005?from:pos
    const output=ctx.createGain()
    output.connect(master)
    const sources=[],channels=[]
    // Both decoders feed one sample clock. A take change moves only the gains.
    round.order.forEach((id,i)=>{
      const node=ctx.createBufferSource(),channel=ctx.createGain()
      node.buffer=buffers[id]
      node.loop=!!index
      node.loopStart=from
      node.loopEnd=end
      channel.gain.value=i===selected?10**(trim[id]/20):0
      node.connect(channel).connect(output)
      channels.push(channel)
      sources.push(node)
    })
    // A six-millisecond dip at each loop edge prevents a click at a cut.
    let edge
    if(index){
      const rate=ctx.sampleRate,length=Math.round((end-from)*rate)
      const envelope=ctx.createBuffer(1,length,rate)
      const samples=envelope.getChannelData(0)
      samples.fill(1)
      const n=Math.round(rate*.006)
      for(let i=0;i<n;i++)samples[i]=samples[length-1-i]=i/n
      edge=ctx.createBufferSource()
      edge.buffer=envelope
      edge.loop=true
      const mask=ctx.createGain()
      mask.gain.value=0
      edge.connect(mask.gain)
      output.disconnect()
      output.connect(mask).connect(master)
    }
    const start=ctx.currentTime+.016
    output.gain.setValueAtTime(0,start)
    output.gain.linearRampToValueAtTime(1,start+.008)
    for(const node of sources)node.start(start,offset)
    if(edge){edge.start(start,offset-from);sources.push(edge)}
    run={sources,channels,output,start,offset,from,end}
    $('error').hidden=true
    controls()
    tick()
  }catch{audioError()}
  finally{if(generation===request)pending=false}
}
function listen(i){
  selected=i
  if(!run){controls();play();return}
  run.channels.forEach((channel,j)=>ramp(channel.gain,i===j?10**(trim[round.order[j]]/20):0))
  controls()
}
function jump(t){
  const active=!!run||pending
  pause()
  time(t)
  if(active)play()
}
function volume(){
  const value=+$('gain').value
  if(value)previous=value
  if(master)ramp(master.gain,value)
  $('gain').style.setProperty('--at',value*100+'%')
  $('speaker').setAttribute('d',value?'M16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12':'M16 9l6 6m0-6-6 6')
  $('mute').setAttribute('aria-label',value?'Mute':'Unmute')
}
function displayVote(vote){
  if(!vote)return 'No vote'
  if(vote==='tie')return 'Tie'
  return vote+' · '+answerNames[round.order[letters.indexOf(vote)]]
}
function status(){
  round.votes.forEach((v,i)=>{
    const mark=list[i].querySelector('.mark')
    mark.classList.toggle('done',!!v)
    mark.innerHTML=v?'<svg viewBox="0 0 20 20"><path d="M4 10l4 4 8-8"/></svg>':''
    mark.setAttribute('aria-label',v?'Choice saved':'Unanswered')
    steps[i].classList.toggle('done',!!v)
  })
  const n=round.votes.filter(Boolean).length
  $('count').textContent=n+' of '+passages.length+' choices saved'
  $('message').textContent=round.revealed?displayVote(round.votes[index]):
    round.votes[index]?'Saved. Choose again to replace your vote.':'Your choice stays hidden until the reveal.'
  $('question').textContent=round.revealed?'Your preference':'Which do you prefer?'
  $('reveal').textContent=round.revealed?'View results':'Reveal results'
  $('note').readOnly=round.revealed
  choices.forEach(b=>b.disabled=round.revealed)
}
function choose(i){
  const active=!!run||pending
  pause()
  index=i
  const [name,lo,hi]=passages[i]
  $('title').textContent=name
  $('mode').textContent=index?'Loop · '+fmt(lo)+' – '+fmt(hi):'One continuous play'
  $('seek').min=lo
  $('seek').max=hi
  $('end').textContent=fmt(hi)
  $('note').value=round.notes[index]
  list.forEach((el,n)=>el.setAttribute('aria-current',n===i))
  const container=$('passages')
  if(container.scrollWidth>container.clientWidth)container.scrollLeft=list[i].offsetLeft-list[0].offsetLeft-5
  status()
  time(lo)
  controls()
  if(active)play()
}
function results(){
  pause()
  round.revealed=true
  save()
  controls()
  status()
  $('totals').replaceChildren()
  $('breakdown').replaceChildren()
  const excerpts=round.votes.slice(1)
  round.order.forEach((id,i)=>{
    const card=add($('totals'),'div','','summary')
    add(card,'strong',letters[i]+' · '+answerNames[id])
    const n=excerpts.filter(v=>v===letters[i]).length
    add(card,'b',n+(n===1?' passage':' passages'))
    add(card,'small',clips[id].lufs.toFixed(1)+' LUFS original')
    add(card,'small',trim[id].toFixed(1)+' dB playback trim')
  })
  const ties=excerpts.filter(v=>v==='tie').length
  $('overview').textContent='Full minute · '+displayVote(round.votes[0])+'      ·      '+ties+(ties===1?' tie':' ties')+
    ' and '+excerpts.filter(v=>!v).length+' unanswered among the passages.'
  passages.forEach(([label],i)=>{
    const row=add($('breakdown'),'div','','result')
    const line=add(row,'div','','row')
    add(line,'span',label)
    add(line,'b',displayVote(round.votes[i]))
    if(round.notes[i].trim())add(row,'p',round.notes[i])
  })
  $('method').textContent='The full minute counts separately. Each take was measured over the whole minute with FFmpeg EBU R128. Playback matches the quieter take at '+target.toFixed(1)+' LUFS, preserving each performance’s dynamics.'
  $('results').showModal()
}
passages.forEach(([label,start],i)=>{
  const button=add($('passages'),'button','','track')
  add(button,'span',i?String(i).padStart(2,'0'):'','num')
  if(!i)button.firstChild.innerHTML='<svg viewBox="0 0 24 24"><path d="M3 10v4m4-7v10m5-14v18m5-13v8m4-6v4"/></svg>'
  add(button,'span',label)
  add(button,'small',i?fmt(start):'1:00')
  add(button,'span','','mark')
  button.onclick=()=>choose(i)
  list.push(button)
  steps.push(add($('steps'),'i',''))
})
decks.forEach((b,i)=>{b.disabled=true;b.onclick=()=>listen(i)})
$('play').onclick=()=>run||pending?pause():play()
$('home').onclick=()=>jump(passages[index][1])
$('next').onclick=()=>choose((index+1)%passages.length)
$('seek').oninput=()=>jump(+$('seek').value)
$('gain').oninput=volume
$('mute').onclick=()=>{$('gain').value=+$('gain').value?0:previous;volume()}
choices.forEach(b=>b.onclick=()=>{
  if(round.revealed)return
  round.votes[index]=b.dataset.vote
  save()
  status()
})
$('note').oninput=()=>{
  if(!round.revealed){round.notes[index]=$('note').value;save()}
}
$('reveal').onclick=results
$('close').onclick=()=>$('results').close()
$('reset').onclick=()=>{pause();$('confirm').showModal()}
$('cancel').onclick=()=>$('confirm').close()
$('clear').onclick=()=>{
  round=fresh()
  selected=0
  for(const id of ['totals','overview','breakdown','method'])$(id).replaceChildren()
  save()
  choose(0)
  $('confirm').close()
}
document.addEventListener('keydown',e=>{
  if(!buffers||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('textarea')||document.querySelector('dialog[open]'))return
  const k=e.key.toLowerCase()
  if(k==='home'&&e.target.matches('input'))return
  const id={' ':'play',a:'a',b:'b',m:'mute',home:'home'}[k]
  if(id){e.preventDefault();$(id).click()}
})
function unavailable(){
  $('openingTitle').textContent='This comparison is unavailable'
  $('openingText').textContent='Open a complete comparison link with two different one-minute performances, or choose a piece in the library.'
}
if(!validPair)unavailable()
else prepare().then(data=>{
  if(data.some(buffer=>!Number.isFinite(buffer.duration)||Math.abs(buffer.duration-60)>.08))
    throw Error('Invalid duration')
  buffers=data
  save()
  choose(0)
  volume()
  $('play').disabled=false
  decks.forEach(b=>b.disabled=false)
  $('opening').hidden=true
  document.querySelector('main').hidden=false
  document.querySelector('footer').hidden=false
  controls()
}).catch(unavailable)
