import {pitch} from '../model.js'
import {fields,lanes,instruments,roots,clamp} from './score.js'
import {element,button,picker,editNumber,curveEditor,unwatch} from './curves.js'

const labels={
  db:'Fader',pan:'Seat',width:'Stereo width',send:'Hall send',focus:'Priority',warmth:'Body',
  air:'Air',pitch:'Tuning',calibration:'Pitch correction',levelMatch:'Level matching',soften:'Bow softness',anchor:'Seat stability',
  join:'Legato',vibrato:'Added vibrato',rate:'Vibrato speed',delay:'Vibrato delay',attack:'Attack',
  release:'Release',breath:'Breath gap',p:'Pitch',t:'Start',d:'Length',g:'Strength',cents:'Tuning',
  offset:'Take offset',slide:'Slide in',accent:'Attack accent',space:'Hall return',decay:'Decay',
  preDelay:'Pre-delay',clarity:'Masking control',tame:'Resonance control',compression:'Peak softening',
  bassMono:'Bass centering',tone:'Tonal tilt',ceiling:'Peak ceiling',drive:'Drive',target:'Loudness',
  ride:'Level',colour:'Brightness',move:'Pan offset',depth:'Hall send ×',priority:'Priority',spread:'Width ×',
  mid:'Centre',side:'Sides',balance:'Right − left'
}
const unit=k=>{
  if(['db','warmth','air','accent','ceiling','drive','ride','colour','tone','mid','side','balance'].includes(k))return 'dB'
  if(['attack','join','preDelay','release','breath'].includes(k))return 'ms'
  if(['pitch','vibrato','slide','cents'].includes(k))return 'ct'
  if(['delay','offset','t','d'].includes(k))return 's'
  return k==='rate'?'Hz':k==='target'?'LUFS':''
}
const strings=Object.entries(instruments).map(([id,i])=>[id,i.label])
const row=(...items)=>{const el=element('div','bar');el.append(...items);return el}
const spacer=()=>element('span','spring')
const noteLabel=n=>pitch(n.p)+' · '+n.t.toFixed(3)+'s'
const fixed=v=>Math.round(v*100)/100
const info=text=>element('p','hint',text)
const $=id=>document.getElementById(id)
const group=(parent,cls='')=>{
  const dst=element('div','fields '+cls)
  parent.append(dst)
  return dst
}
function labeled(parent,label,input){
  const el=element('label','',label)
  el.append(input)
  parent.append(el)
}

export function inspector(state){
  unwatch()
  const {score,pi,ni,tab,report,change,refresh,select}=state
  const p=score.parts[pi],note=p.notes[ni],m=score.master
  const dst=$('controls')
  dst.replaceChildren()
  $('tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab))
  const head=(name,...buttons)=>dst.append(row(element('h2','',name),spacer(),...buttons))
  const selectPart=()=>picker('Selected instrument',score.parts.map((part,i)=>[i,part.name]),pi,
    i=>select(+i,0,tab))
  const numbers=(owner,kind,keys,parent=dst)=>{
    const grid=group(parent,'compact')
    for(const key of keys.split(' ')){
      const [lo,hi]=fields[kind][key]
      labeled(grid,labels[key]+(unit(key)?' · '+unit(key):''),editNumber(labels[key],owner[key]??p[key],
        lo,hi,['t','d','offset'].includes(key)?.001:.1,v=>change(()=>{owner[key]=v})))
    }
    return grid
  }
  function sliders(owner,kind,keys,parent=dst){
    const grid=group(parent)
    for(const key of keys.split(' ')){
      const [min,max]=fields[kind][key],name=labels[key],u=unit(key)
      const control=element('input'),label=element('label'),caption=element('span','',name)
      const readout=element('output')
      control.type='range';control.min=min;control.max=max
      control.step=max>90?1:max>5?.1:.01
      const value=owner[key]??p[key]
      control.value=value
      const update=v=>{readout.textContent=String(fixed(v))+(u?' '+u:'')}
      update(value)
      control.setAttribute('aria-label',name)
      control.oninput=()=>update(+control.value)
      control.onchange=()=>change(()=>{owner[key]=+control.value})
      caption.append(readout);label.append(caption,control);grid.append(label)
    }
  }
  function showCurve(owner,key,range,label,even=false){
    curveEditor(dst,{owner,key,range,unit:even?{bend:'ct',tone:'dB'}[key]||'':unit(key),
      change,state,even,seconds:even?note.d:score.duration,label})
  }
  function option(key,name,rows){
    return picker(name,rows,state[key],value=>{state[key]=value;state.index=0;refresh()})
  }
  const details=(label,id)=>{
    const group=element('details')
    group.append(element('summary','',label));group.open=!!state.expanded[id]
    group.ontoggle=()=>{state.expanded[id]=group.open}
    dst.append(group)
    return group
  }
  function automation(kind,owner){
    const curves=lanes[kind],mode=kind+'Lane',key=state[mode]
    const items=Object.keys(curves).map(k=>[k,labels[k]])
    const limit=curves[key].slice()
    if(key==='priority')limit[2]=p.focus
    dst.append(row(element('h3','','Automation'),spacer(),option(mode,'Automation lane',items)))
    showCurve(owner,key,limit,labels[key])
    dst.append(info(key==='priority'?'Higher priority gives this part more room only where the parts compete.':
      'Click to add a point, then drag it or enter an exact time and value.'))
  }
  if(tab==='Note'){
    if(!note){
      head(p.name,selectPart())
      dst.append(info('Select a note in the timeline, or add one here.'),
        button('Add note',state.addNote,'primary','plus'))
      return
    }
    const switchNote=picker('Selected note',p.notes.map((n,i)=>[i,noteLabel(n)]),ni,i=>{
      select(pi,+i,'Note');state.seek(p.notes[+i].t)
    })
    const inherit=button('Use player settings',()=>change(()=>{
      for(const k of ['join','attack','release','vibrato'])delete note[k]
    }),'slim')
    head(p.name,switchNote,inherit)
    const grid=group(dst,'compact')
    labeled(grid,'Pitch',picker('Pitch',Array.from({length:77},(_,j)=>[j+24,pitch(j+24)]),
      note.p,v=>change(()=>{note.p=+v})))
    for(const key of ['t','d','g']){
      const [lo,hi]=fields.note[key]
      labeled(grid,labels[key]+(unit(key)?' · s':''),editNumber(labels[key],note[key],lo,hi,key==='g'?.01:.001,
        v=>change(()=>{note[key]=v})))
    }
    const actual=report?.parts.find(x=>x.index===pi)?.notes[ni]
    labeled(grid,'Recorded take',picker('Recorded take',[[0,'Auto'+(actual?' · '+pitch(actual.root):'')],
      ...roots[p.voice].map(k=>[k,pitch(k)])],note.take,v=>change(()=>{note.take=+v})))
    if(p.voice==='violin')labeled(grid,'Recorded bow',picker('Recorded bow',[[0,'Piano'],[1,'Forte']],
      note.layer,v=>change(()=>{note.layer=+v})))
    const shapes=[['shape','Pressure'],['bend','Pitch bend'],['tone','Brightness']]
    dst.append(row(element('h3','','Expression'),spacer(),option('shape','Expression curve',shapes)))
    const key=state.shape
    showCurve(note,key,{shape:[0,Math.max(1.6,...(note.shape||[])),1],bend:[-200,200,0],tone:[-12,12,0]}[key],key,true)
    const more=details('Timing, tuning and articulation','note')
    sliders(note,'note','attack release join vibrato accent slide cents',more)
    numbers(note,'note','offset',more)
    more.append(info('Offset 0 chooses the start from the recorded attack and neighbouring notes.'))
    return
  }
  if(tab==='Player'){
    head('Instrument',selectPart(),button('Remove part',state.removePart,'slim','trash'))
    const grid=group(dst)
    const name=element('input')
    name.value=p.name;name.maxLength=48;name.onchange=()=>change(()=>{p.name=name.value.trim()})
    labeled(grid,'Part name',name)
    labeled(grid,'Instrument',picker('Instrument',strings,p.voice,v=>change(()=>{
      if(p.name===instruments[p.voice].label)p.name=instruments[v].label
      p.voice=v
      for(const key of ['attack','join','release'])p[key]=instruments[v][key]
      for(const n of p.notes){n.take=0;n.layer=0}
    })))
    sliders(p,'part','db pan width send focus warmth air')
    dst.append(element('h3','','Sample calibration'))
    sliders(p,'part','calibration levelMatch anchor pitch'+(['cello','violin'].includes(p.voice)?' soften':''))
    dst.append(info('Seat stability corrects differences between the recording microphones before the pan control.'))
    const more=details('Articulation and breath','player')
    sliders(p,'part','attack release join breath vibrato rate delay',more)
    more.append(info('Legato blends adjacent notes. Breath gap leaves space at the end of each disconnected phrase.'))
    return
  }
  if(tab==='Phrases'){
    head('Phrase shaping',selectPart())
    automation('part',p)
    const marks=details('Phrase markers','marks')
    marks.append(button('Mark cursor',()=>change(()=>{
      score.sections.push({t:Math.min(score.duration-.01,fixed(state.t)),name:'Phrase '+(score.sections.length+1)})
    }),'outline slim','plus'))
    score.sections.forEach((s,i)=>{
      const text=element('input');text.value=s.name;text.maxLength=60
      text.setAttribute('aria-label','Phrase '+(i+1))
      text.onchange=()=>change(()=>s.name=text.value)
      const grid=group(marks,'compact')
      grid.append(editNumber('Marker time',s.t,0,score.duration-.001,.01,v=>change(()=>s.t=v)),text,
        button('Remove',()=>change(()=>score.sections.splice(i,1)),'slim'))
    })
    return
  }
  if(tab==='Mix'){
    head('Whole ensemble',option('mixPage','Mix controls',[['room','Balance & room'],['master','Master'],['eq','Equalizer']]))
    if(state.mixPage==='room'){
      sliders(m,'master','space decay preDelay clarity tame')
      dst.append(info('Two measured seating positions in the Usina del Arte hall. Masking control uses player priorities. Resonance control protects the written pitch and its low harmonics.'))
    }else if(state.mixPage==='master'){
      sliders(m,'master','width tone bassMono compression ceiling drive target')
      automation('master',m)
    }else{
      const add=button('Add band',()=>change(()=>{
        m.eq??=[]
        state.band=m.eq.length
        state.channel='mid'
        m.eq.push({hz:1000,q:1,mid:[[0,0],[score.duration,0]]})
      }),'outline slim','plus')
      if(!m.eq?.length){dst.append(add,info('Add a frequency band to automate its level or stereo placement.'));return}
      const index=state.band=clamp(state.band,0,m.eq.length-1)
      const eq=m.eq[index]
      const drop=button('Remove band',()=>change(()=>m.eq.splice(index,1)),'slim')
      dst.append(row(picker('EQ band',m.eq.map((b,i)=>[i,(i+1)+' · '+b.hz+' Hz']),index,i=>{
        state.band=+i;state.index=0;refresh()
      }),add,drop))
      const grid=group(dst)
      labeled(grid,'Frequency · Hz',editNumber('Frequency',eq.hz,25,19000,1,v=>change(()=>eq.hz=v)))
      labeled(grid,'Q',editNumber('Q',eq.q,.25,12,.05,v=>change(()=>eq.q=v)))
      labeled(grid,'Channel',option('channel','Channel',['mid','side','balance'].map(k=>[k,labels[k]])))
      if(state.channel==='side'&&!eq.side&&eq.mid){
        dst.append(info('Sides follow the centre until you separate them.'),
          button('Separate sides',()=>change(()=>{eq.side=structuredClone(eq.mid)})))
      }else showCurve(eq,state.channel,[-12,12,0],labels[state.channel])
    }
    return
  }
  head('Performance notes',selectPart())
  const item=report?.parts.find(r=>r.index===pi)
  if(!item){dst.append(info(report?'This part is muted or excluded by another solo.':'Waiting for this mix.'));return}
  function tip(t,desc){dst.append(jump(state,t,desc))}
  if(item.notes.length)trace(dst,item,state)
  if(item.mask)tip(item.mask.t,'Made '+fixed(item.mask.db)+' dB of room at '+Math.round(item.mask.hz)+' Hz for '+score.parts[item.mask.lead].name+'.')
  if(item.ring)tip(item.ring.t,'Reduced a narrow peak at '+Math.round(item.ring.hz)+' Hz by '+fixed(item.ring.db)+' dB.')
  if(!item.mask&&!item.ring)dst.append(info('No significant masking or narrow resonances detected for this part.'))
  if(!item.notes.length)return
  const j=clamp(ni,0,item.notes.length-1),take=item.notes[j]
  dst.append(row(element('h3','','Calibration'),spacer(),picker('Inspect note',item.notes.map((n,i)=>[i,noteLabel(n)]),j,i=>{
    select(pi,+i,'Inspect');state.seek(item.notes[+i].t)
  })))
  dst.append(info('Recorded '+pitch(take.root)+' · played '+pitch(take.p)+' · '+fixed(take.correction)+
    ' cents correction · '+fixed(take.spread)+' cents of measured pitch movement.'),
    info('Microphone bias '+fixed(take.micBalance)+' dB right minus left · side trim '+fixed(take.sideTrim)+' dB.'),
    info('Fundamental '+fixed(take.fundamental*100)+'% of harmonic amplitude · treble above 2.6 kHz '+fixed(take.treble)+' dB relative to the full take.'),
    info('Body level '+fixed(take.match)+' dB · attack '+Math.round(1000*take.attack)+' ms · legato '+
      Math.round(1000*take.join)+' ms · release '+Math.round(1000*take.release)+' ms.'))
  let warnings=0
  for(const n of item.notes)if(n.flags.length){
    if(++warnings<=8)tip(n.t,pitch(n.p)+' · '+n.flags.join(' · '))
  }
  if(!warnings)dst.append(info('No range, sustain or tuning warnings.'))
  dst.append(button('Edit this note',()=>select(pi,j,'Note'),'outline slim','music'))
}

// Draw the same values that drive the diagnostics. The traces follow the
// strongest band at each frame, so they do not imply broadband reduction.
function trace(parent,item,state){
  const c=element('canvas','trace')
  c.width=1200;c.height=160
  const x=c.getContext('2d')
  const max=Math.max(1,...item.timeline.map(a=>Math.max(a[2],a[3])))
  const rows=item.timeline,step=c.width/rows.length
  x.fillStyle='#ffffff16'
  rows.forEach(([,level],i)=>{
    const h=clamp(1+level/70,0,1)*c.height
    x.fillRect(i*step,c.height-h,step,h)
  })
  for(const [key,color] of [[2,'#83d2be'],[3,'#ffba84']]){
    x.beginPath()
    rows.forEach((point,i)=>x.lineTo(i*step,c.height-4-point[key]/max*(c.height-13)))
    x.strokeStyle=color;x.lineWidth=3;x.stroke()
  }
  const mark=element('div','traceCursor')
  const box=element('div','traceBox')
  box.append(c,mark)
  const values=info('')
  const read=t=>{
    const where=clamp(Math.round(t/state.score.duration*rows.length),0,rows.length-1)
    const [when,level,mask,ring]=rows[where]
    mark.style.left=(where/rows.length*100)+'%'
    values.textContent=state.clock(when)+' · '+(level<=-110?'Rest':level.toFixed(1)+' dBFS')+
      ' · Masking '+(-mask).toFixed(2)+' dB · Resonance '+(-ring).toFixed(2)+' dB'
  }
  const time=e=>clamp(e.offsetX/c.clientWidth,0,1)*state.score.duration
  c.onpointermove=e=>read(time(e))
  c.onclick=e=>{state.seek(time(e));read(time(e))}
  c.onpointerleave=()=>read(state.t)
  read(state.t)
  parent.append(box,values,info('Green shows space made for another part. Amber shows resonance control. Click to seek.'))
}

function jump(state,t,description){
  const b=button('',()=>state.seek(Math.max(0,t-.35)),'tip')
  b.append(element('time','',state.clock(t)),document.createTextNode(description))
  return b
}
export function meters(state){
  const {report}=state,area=$('meters'),hints=$('analysis')
  area.replaceChildren();hints.replaceChildren()
  if(!report){hints.append(info('Measurements appear after the performance renders.'));return}
  const r=report.final
  for(const [name,value] of [['Integrated LUFS',r.lufs],['Peak dBFS',r.peak],['L/R correlation',r.correlation],
    ['Peak reduction dB',report.control.maximum]]){
    const item=element('div')
    item.append(element('strong','',value.toFixed(name.includes('correlation')?2:1)),element('span','',name))
    area.append(item)
  }
  for(const w of report.warnings)hints.append(element('p','warn',w))
  const active=r.timeline.filter(([,v])=>v>r.lufs-20)
  if(active.length){
    const high=active.reduce((best,p)=>p[1]>best[1]?p:best)
    hints.append(element('h3','','Loudest phrase'),jump(state,high[0],high[1].toFixed(1)+' LUFS over 400 ms'))
  }
  hints.append(info('Players, hall and master are level matched for listening. The export uses the full master level.'))
}
