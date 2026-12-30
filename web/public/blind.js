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
const minute=[
  ['Full minute',0,60],['The opening',0,7.45],['The choir',7.45,20.46],
  ['Rising tension',20.46,26.45],['The inner voices',26.45,37.96],
  ['The high strings',37.96,46.11],['The final push',46.11,60]
]
// Choose one shared timeline before shuffling, so switching takes never
// changes a loop boundary or hints at which performance is playing.
function timeline([{duration,sections},other]){
  if(duration!==other.duration)throw Error('Unequal durations')
  if(!sections.length)sections=other.sections
  if(!sections.length&&duration===60)return minute
  const loops=[]
  for(const {name,t} of sections){
    if(duration-t<.05||t-(loops.at(-1)?.[1]??-1)<.05)continue
    if(loops.length)loops.at(-1)[2]=t
    else if(t>=.05)loops.push(['Opening',0,t])
    loops.push([name,t,duration])
  }
  return [['Full performance',0,duration],...loops]
}
let passages,round
const params=new URLSearchParams(location.search)
const pair=['a','b'].map(name=>params.get(name))
const piece=params.get('piece')
const single=/^[a-f0-9]{32}$/.test(piece)&&params.getAll('piece').length===1&&pair.every(id=>id===null)
const validPair=!params.has('piece')&&pair.every(id=>/^[a-f0-9]{32}$/.test(id))&&pair[0]!==pair[1]&&
  params.getAll('a').length===1&&params.getAll('b').length===1
const copy=$('listening-copy')?JSON.parse($('listening-copy').textContent):null
const key='composer.blind.'+(copy?'offline.'+copy.id:single?'stages.'+piece:pair.join('.'))
const letters='AB'
function fresh(){
  const first=crypto.getRandomValues(new Uint8Array(1))[0]&1
  return {order:[first,1-first],votes:passages.map(()=>''),notes:passages.map(()=>''),revealed:false,layout:JSON.stringify(passages)}
}
function read(){
  try{
    const data=JSON.parse(localStorage.getItem(key))
    // Earlier minute rounds used six fixed excerpts. Keep their exact vote
    // boundaries until the listener starts a new round.
    const legacy=data.layout===undefined&&takes[0].duration===60
    const layout=legacy?minute:passages
    if((legacy||data.layout===JSON.stringify(layout))&&['[0,1]','[1,0]'].includes(JSON.stringify(data.order))&&
       typeof data.revealed==='boolean'&&data.votes.length===layout.length&&
       data.votes.every(v=>['','A','B','tie'].includes(v))&&
       data.notes.length===layout.length&&data.notes.every(v=>typeof v==='string')){
      passages=layout
      return data
    }
  }catch{}
  return fresh()
}
function save(){
  try{localStorage.setItem(key,JSON.stringify(round))}
  catch{$('privacy').textContent='A and B stay fixed for this round. Keep this tab open to retain your answers.'}
}
let ctx,master,takes,run=null,frame=0,index=0,selected=0,pos=0,previous=.8,generation=0,pending=false
const decks=[$('a'),$('b')]
const choices=[...document.querySelectorAll('[data-vote]')]
const list=[],steps=[]
async function prepare(){
  ctx=new AudioContext(copy?{sampleRate:44100}:undefined)
  master=ctx.createGain()
  master.gain.value=+$('gain').value
  master.connect(ctx.destination)
  if(copy){
    const {duration,sections,labels,level,gains,names}=copy
    const data=[]
    for(let i=0;i<2;i++){
      const audio=$('recording-'+i)
      const bytes=atob(audio.textContent)
      audio.remove()
      const wav=new Uint8Array(bytes.length)
      for(let j=0;j<wav.length;j++)wav[j]=bytes.charCodeAt(j)
      const buffer=await ctx.decodeAudioData(wav.buffer)
      if(buffer.numberOfChannels!==2||Math.abs(buffer.duration-duration)>.001)throw Error('Invalid listening copy')
      for(let k=0;k<2;k++){
        const channel=buffer.getChannelData(k)
        for(let j=0;j<channel.length;j++)channel[j]*=gains[i]
      }
      data.push({buffer,duration,sections,title:labels[i]})
    }
    if(data[0].buffer.length!==data[1].buffer.length)throw Error('Unequal recording lengths')
    if(names[0]===names[1])$('introTitle').textContent=names[0]
    $('introCopy').textContent='Both performances play at '+level.toFixed(1)+' LUFS. Choose a passage and switch between A and B. Reveal the names when you’re ready.'
    return data
  }
  const {loadPiece}=await import('./sound.js')
  if(single){
    const {score,bytes,comparison:info}=await loadPiece(piece)
    if(!info||!Number.isInteger(info.bytes)||info.bytes<=256||info.bytes>24*1024**2||
        !Number.isFinite(info.masterGain)||info.masterGain<=0||info.masterGain>1||
        !Number.isFinite(info.lufs))throw Error('Missing matched comparison')
    const response=await fetch('./library/'+piece+'.stages.mp3')
    if(!response.ok||+response.headers.get('content-length')!==info.bytes)throw Error('Incomplete comparison')
    const data=await response.arrayBuffer()
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
      v=>v.toString(16).padStart(2,'0')).join('')
    if(data.byteLength!==info.bytes||hash!==info.sha256)throw Error('Mismatched comparison')
    const audio=await Promise.all([bytes(),data].map(b=>ctx.decodeAudioData(b)))
    if(audio[0].length!==audio[1].length||Math.abs(audio[0].duration-score.duration)>.08)
      throw Error('Mismatched performances')
    // A single fixed trim puts the public master at the comparison level.
    // The no-insert print already carries its own trim from Studio.
    if(info.masterGain!==1)for(let c=0;c<audio[0].numberOfChannels;c++){
      const channel=audio[0].getChannelData(c)
      for(let i=0;i<channel.length;i++)channel[i]*=info.masterGain
    }
    $('introTitle').textContent=score.title
    $('introCopy').textContent='Same players, with the processing stages on or off. Both versions are matched to '+
      info.lufs.toFixed(1)+' LUFS. Pick a passage and switch between A and B.'
    document.title=score.title+' · Blind listening · Composer'
    $('backToPiece').href='./#piece='+piece
    $('backToPiece').hidden=false
    return audio.map((buffer,i)=>({title:i?'Stages off':'Stages on',duration:score.duration,
      sections:score.sections,buffer}))
  }
  // Keep each title with its audio regardless of fetch order or the A/B shuffle.
  return Promise.all(pair.map(async id=>{
    const {score,bytes}=await loadPiece(id)
    const buffer=await ctx.decodeAudioData(bytes())
    if(!Number.isFinite(buffer.duration)||Math.abs(buffer.duration-score.duration)>.08)
      throw Error('Invalid recording length')
    return {title:score.title,duration:score.duration,sections:score.sections,buffer}
  }))
}
function position(){
  if(!run)return pos
  const elapsed=Math.max(0,ctx.currentTime-run.start)
  const absolute=run.offset+elapsed
  return index?run.from+(absolute-run.from)%(run.end-run.from):Math.min(run.end,absolute)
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
  if(!index&&t>=run.end){pause();return}
  time(t)
  frame=requestAnimationFrame(tick)
}
function controls(){
  document.body.classList.toggle('running',!!run)
  $('play').querySelector('span').textContent=takes?(run?'Pause':'Play'):'Loading'
  $('symbol').setAttribute('d',run?'M5 4h5v16H5zM14 4h5v16h-5z':'M6 3L21 12L6 21Z')
  decks.forEach((el,i)=>{
    el.setAttribute('aria-pressed',i===selected)
    const label=round.revealed?takes[round.order[i]].title:run?(i===selected?'Listening':'Switch to '+letters[i]):'Play '+letters[i]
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
  if(!takes)return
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
      node.buffer=takes[id].buffer
      node.loop=!!index
      node.loopStart=from
      node.loopEnd=end
      channel.gain.value=i===selected?1:0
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
  run.channels.forEach((channel,j)=>ramp(channel.gain,i===j?1:0))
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
  return vote+' · '+takes[round.order[letters.indexOf(vote)]].title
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
  if(container.scrollHeight>container.clientHeight){
    const top=list[i].offsetTop-list[0].offsetTop
    const bottom=top+list[i].offsetHeight
    if(top<container.scrollTop)container.scrollTop=top
    else if(bottom>container.scrollTop+container.clientHeight)container.scrollTop=bottom-container.clientHeight
  }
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
  round.order.forEach((_,i)=>{
    const card=add($('totals'),'div','','summary')
    add(card,'strong',displayVote(letters[i]))
    const n=excerpts.filter(v=>v===letters[i]).length
    add(card,'b',n+(n===1?' passage':' passages'))
  })
  const ties=excerpts.filter(v=>v==='tie').length
  $('overview').textContent=passages[0][0]+' · '+displayVote(round.votes[0])+'      ·      '+ties+(ties===1?' tie':' ties')+
    ' and '+excerpts.filter(v=>!v).length+' unanswered among the passages.'
  passages.forEach(([label],i)=>{
    const row=add($('breakdown'),'div','','result')
    const line=add(row,'div','','row')
    add(line,'span',label)
    add(line,'b',displayVote(round.votes[i]))
    if(round.notes[i].trim())add(row,'p',round.notes[i])
  })
  $('method').textContent=copy?
    'Both 24-bit masters are embedded in this file. A fixed gain per performance matches the integrated loudness. The full performance counts separately.':
    single?
    'Both versions share the score, players, hall, faders and mastering controls. The ordered processing stages change. Each complete take has one loudness trim.':
    'The full performance counts separately. Both takes share one volume control and play at their published levels.'
  $('results').showModal()
}
function buildMenu(){
  list.length=steps.length=0
  $('passages').replaceChildren()
  $('steps').replaceChildren()
  passages.forEach(([label,start,end],i)=>{
    const button=add($('passages'),'button','','track')
    add(button,'span',i?String(i).padStart(2,'0'):'','num')
    if(!i)button.firstChild.innerHTML='<svg viewBox="0 0 24 24"><path d="M3 10v4m4-7v10m5-14v18m5-13v8m4-6v4"/></svg>'
    add(button,'span',label)
    add(button,'small',fmt(i?start:end))
    add(button,'span','','mark')
    button.onclick=()=>choose(i)
    list.push(button)
    steps.push(add($('steps'),'i',''))
  })
}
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
  passages=timeline(takes)
  round=fresh()
  buildMenu()
  selected=0
  for(const id of ['totals','overview','breakdown','method'])$(id).replaceChildren()
  save()
  choose(0)
  $('confirm').close()
}
document.addEventListener('keydown',e=>{
  if(!takes||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.target.matches('textarea')||document.querySelector('dialog[open]'))return
  const k=e.key.toLowerCase()
  if(k==='home'&&e.target.matches('input'))return
  const id={' ':'play',a:'a',b:'b',m:'mute',home:'home'}[k]
  if(id){e.preventDefault();$(id).click()}
})
function unavailable(){
  $('openingTitle').textContent='This comparison is unavailable'
  $('openingText').textContent='Open a comparison link with two different performances of the same length, or choose a piece in the library.'
}
if(!copy&&!validPair&&!single)unavailable()
else prepare().then(data=>{
  passages=timeline(data)
  takes=data
  round=read()
  buildMenu()
  save()
  const at=Number(params.get('at'))
  const first=(copy||single)&&at>0?passages.findIndex(([,lo,hi],i)=>i>0&&at>=lo&&at<hi):0
  choose(Math.max(0,first))
  volume()
  $('play').disabled=false
  decks.forEach(b=>b.disabled=false)
  $('opening').hidden=true
  document.querySelector('main').hidden=false
  document.querySelector('footer').hidden=false
  controls()
}).catch(unavailable)
