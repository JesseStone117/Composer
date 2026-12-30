import {clamp,instruments} from './score.js'
import {LIMIT,groupFor} from './sections.js'
import {pitch} from '../model.js'
import {button,element} from './curves.js'

const colours=['#ffba84','#83d2be','#b5acf3','#86c2ee','#eaa4c3','#eed494']
const $=id=>document.getElementById(id)
export const clock=t=>{
  const value=Math.round(Math.max(0,t)*10)
  return Math.floor(value/600)+':'+(value%600/10).toFixed(1).padStart(4,'0')
}
const percent=f=>100*f+'%'
const round=x=>Math.round(x*1000)/1000
const tint=i=>colours[i%colours.length]

// Preserve pitch order, but reserve another line when sustaining strings
// on the harp overlap. Do not bury one note's label under another.
function layout(p){
  const ends=new Float64Array(128)
  const separated=Array.from({length:128},()=>new Set())
  const pitches=new Set()
  for(const n of p.notes){
    pitches.add(n.p)
    for(let j=24;j<=100;j++)if(j!==n.p&&ends[j]>n.t+.00001)
      separated[Math.max(n.p,j)].add(Math.min(n.p,j))
    ends[n.p]=Math.max(ends[n.p],n.t+n.d)
  }
  const low=pitches.size?Math.min(...pitches):instruments[p.voice].lo
  const high=pitches.size?Math.max(...pitches):low+12
  const perStep=78/Math.max(10,high-low)
  const pos=new Float64Array(128)
  for(let i=1;i<pos.length;i++){
    pos[i]=pos[i-1]+perStep
    for(const j of separated[i])pos[i]=Math.max(pos[i],pos[j]+17)
  }
  const extent=Math.max(78,pos[high]-pos[low]),height=clamp(extent+26,104,242)
  const y=midi=>.5+(pos[midi]-(pos[low]+pos[high])/2)/extent*(1-26/height)
  const noteAt=f=>{
    let closest=24
    for(let i=25;i<=100;i++)if(Math.abs(y(i)-f)<Math.abs(y(closest)-f))closest=i
    return closest
  }
  return {y,noteAt,height}
}

export function timeline(s){
  const {score,pi,ni,span,left}=s
  const tWidth=$('ruler').clientWidth
  const units=span/Math.max(1,tWidth/60)
  const step=[.05,.1,.2,.25,.5,1,2,2.5,5,10,15,30,60,120,180,360].find(x=>x>=units)||360
  const ruler=$('ruler')
  const X=t=>(t-left)/span
  const time=(el,e)=>{
    const rect=el.getBoundingClientRect()
    return clamp(round(left+(e.clientX-rect.left)/rect.width*span),0,score.duration)
  }
  ruler.onclick=e=>{if(e.target.closest('button'))return;s.seek(time(ruler,e))}
  ruler.replaceChildren()
  for(let t=Math.ceil(left/step)*step;t<left+span-.001;t+=step){
    const label=element('span','',span>60?clock(t).slice(0,-2):round(t)+'s')
    label.style.left=percent(X(t));ruler.append(label)
  }
  score.sections.forEach((seg,i)=>{
    const end=score.sections[i+1]?.t??score.duration
    if(X(seg.t)>1||X(end)<0)return
    const small=(Math.min(1,X(end))-Math.max(0,X(seg.t)))*tWidth<62
    const marker=button(small?String(i+1):seg.name,()=>s.seek(seg.t),small?'mark numbered':'mark')
    marker.setAttribute('aria-label',seg.name+' · '+clock(seg.t))
    marker.style.left=percent(Math.max(0,X(seg.t)))
    marker.style.width=percent(Math.min(1,X(end))-Math.max(0,X(seg.t)))
    marker.title=seg.name+' · '+clock(seg.t)
    ruler.append(marker)
  })
  document.documentElement.style.setProperty('--part',tint(pi))
  const grouped=Object.values(score.master.buses??{}).some(b=>b.solo)
  const parts=$('jumpPart')
  if(parts){
    parts.replaceChildren(...score.parts.map((p,i)=>new Option((i+1)+' · '+p.name,i)))
    parts.value=String(pi)
  }
  const lanes=$('tracks'),solo=score.parts.some(p=>p.solo)
  const rows=[]
  s.nodes=[]
  score.parts.forEach((p,i)=>{
    const selected=i===pi
    const row=element('div','row'+(selected?' active':''))
    row.style.setProperty('--c',tint(i))
    const who=element('div','who')
    const focus=button(p.name,()=>s.select(i,0,'Player'),'partLabel')
    focus.title='Edit '+p.name
    const switches=element('div','bar')
    for(const k of ['mute','solo']){
      const b=button(k[0].toUpperCase(),()=>s.change(()=>{p[k]=!p[k]}),'')
      b.setAttribute('aria-pressed',p[k])
      b.title=k[0].toUpperCase()+k.slice(1)+' '+p.name
      b.setAttribute('aria-label',b.title)
      switches.append(b)
    }
    switches.append(element('small','',p.notes.length+' notes'))
    who.append(focus,switches)
    const bus=score.master.buses?.[groupFor(p)]
    const staff=element('div','staff'+(p.mute||solo&&!p.solo||bus?.mute||grouped&&!bus?.solo?' dim':''))
    staff.style.backgroundSize=percent(step/span)+' 100%,100% 25%'
    staff.style.backgroundPositionX=-(left%step)/span*tWidth+'px,0'
    const {y,noteAt,height}=layout(p)
    staff.style.height=Math.ceil(height)+'px'
    const tone=e=>noteAt((staff.getBoundingClientRect().bottom-e.clientY)/staff.clientHeight)
    staff.onclick=e=>{
      if(e.target!==staff)return
      const t=time(staff,e)
      if(s.lastClick&&s.lastClick.row===i&&e.timeStamp-s.lastClick.time<335&&
          Math.hypot(s.lastClick.x-e.clientX,s.lastClick.y-e.clientY)<7){
        s.lastClick=null;s.addNote(t,tone(e),i)
      }else{
        s.lastClick={row:i,time:e.timeStamp,x:e.clientX,y:e.clientY}
        s.seek(t);s.select(i,-1,'Player')
      }
    }
    p.notes.forEach((n,j)=>{
      const l=clamp(X(n.t),0,1),r=clamp(X(n.t+n.d),0,1)
      if(r<=l)return
      const selectedNote=selected&&ni===j
      const name=pitch(n.p)
      const el=button((r-l)*tWidth>26?name:'',()=>{
        if(el.moved)return
        s.select(i,j,'Note')
        if(!s.playing)s.seek(n.t)
      },'note'+(selectedNote?' selected':'')+(n.lead?' marked':''))
      el.style.left=percent(l);el.style.width='max(3px,calc('+percent(r-l)+' - 2px))'
      el.style.top='calc('+percent(1-y(n.p))+' - 7px)'
      el.style.opacity=clamp(.47+n.g*.58,.48,.99)
      el.title=p.name+' · '+name+' · '+n.t.toFixed(3)+'s · '+n.d+'s long'+(n.lead?' · lead':'')
      el.setAttribute('aria-label',el.title)
      el.setAttribute('aria-pressed',selectedNote)
      let drag
      el.onpointerdown=e=>{
        if(e.button!==0)return
        el.setPointerCapture(e.pointerId)
        el.moved=false
        drag={x:e.clientX,y:e.clientY,t:n.t,p:n.p}
      }
      el.onpointermove=e=>{
        if(!drag||!el.hasPointerCapture(e.pointerId))return
        const dx=e.clientX-drag.x,dy=e.clientY-drag.y
        if(!el.moved&&Math.hypot(dx,dy)<5)return
        el.moved=true
        drag.p=noteAt(y(n.p)-dy/staff.clientHeight)
        drag.t=clamp(round(n.t+dx/staff.clientWidth*span),0,score.duration-n.d)
        el.style.transform='translate('+((drag.t-n.t)/span*staff.clientWidth)+'px,'+
          ((y(n.p)-y(drag.p))*staff.clientHeight)+'px)'
        el.textContent=pitch(drag.p)
        $('selection').textContent=pitch(drag.p)+' · '+drag.t.toFixed(3)+'s'
      }
      el.onpointerup=()=>{
        if(drag&&el.moved){
          s.pi=i;s.ni=j;s.tab='Note'
          s.change(()=>{n.p=drag.p;n.t=drag.t})
        }
        drag=null
      }
      el.onpointercancel=()=>{drag=null;timeline(s)}
      staff.append(el)
      s.nodes.push({el,n})
    })
    row.append(who,staff)
    rows.push(row)
  })
  lanes.replaceChildren(...rows)
  const selected=score.parts[pi],note=selected.notes[ni]
  $('selection').textContent=selected.name+(note?' · '+pitch(note.p)+' · '+note.t.toFixed(3)+'s · '+Number(note.d.toFixed(3))+'s long':'')
  $('players').textContent=score.parts.length+' '+(score.parts.length===1?'part':'parts')
  $('removeNote').disabled=!note
  $('addPart').disabled=score.parts.length>=LIMIT
  $('zoomIn').disabled=span<=1
  $('zoomOut').disabled=span>=score.duration
  $('playhead').style.height='0px'
  $('playhead').style.height=$('arrange').scrollHeight+'px'
  paintTime(s)
}
export function paintTime(s){
  s.curveTick?.(s.t)
  const f=s.t/s.score.duration,x=(s.t-s.left)/s.span
  $('time').textContent=clock(s.t)
  $('seek').value=s.t
  $('progress').style.width=percent(f)
  $('playhead').hidden=x<0||x>1
  $('playhead').style.left='calc(var(--side) + (100% - var(--side)) * '+x+')'
  for(const {el,n} of s.nodes||[])el.classList.toggle('on',s.playing&&n.t<=s.t&&n.t+n.d>s.t)
}
export function waveform(samples,start=0,duration=0){
  const canvas=$('wave'),scale=window.devicePixelRatio||1
  canvas.width=Math.round(canvas.clientWidth*scale)
  canvas.height=Math.round(canvas.clientHeight*scale)
  const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height
  if(!samples||!w)return
  const data=new Float32Array(w)
  let peak=1e-4
  for(let i=0;i<samples[0].length;i++){
    const j=duration?Math.floor((start+i/44100)*w/duration):Math.floor(i*w/samples[0].length)
    const v=Math.max(Math.abs(samples[0][i]),Math.abs(samples[1][i]))
    if(v>data[j])data[j]=v
    if(v>peak)peak=v
  }
  c.fillStyle='#edb892'
  for(let x=0;x<w;x+=2*scale){
    const v=.5+(data[Math.floor(x)]/peak)**.71*(h*.46)
    c.fillRect(x,h/2-v,Math.max(1,1.3*scale),v*2)
  }
}
