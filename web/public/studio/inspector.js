import {sectionPanel,stagePanel} from './mixer.js'
import {groupOf,groups,isBow,isShort,layerNames,layerSpec,isChoir,singersOf} from './sections.js'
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
  mid:'Centre',side:'Sides',balance:'Right − left',shift:'Placement',handoff:'Move change',stability:'Vibrato control',
  seed:'Take rotation',maxShift:'Pitch shift limit',singers:'Singers',scatter:'Entry spread',detune:'Pitch spread',stagger:'Breath stagger',
  support:'Legato support',align:'Attack alignment',attackMatch:'Attack matching',contact:'Bow contact',bow:'Bow pressure',amount:'Amount',threshold:'Threshold'
}
const unit=k=>{
  if(k==='maxShift')return 'semitones'
  if(['db','warmth','air','accent','ceiling','drive','ride','colour','tone','mid','side','balance'].includes(k))return 'dB'
  if(['attack','join','preDelay','release','breath','scatter','shift','handoff'].includes(k))return 'ms'
  if(['pitch','vibrato','slide','cents','detune'].includes(k))return 'ct'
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
  const defaults={shift:0,handoff:0,seed:0,singers:4,scatter:43,detune:6,stability:.74,stagger:.6,bow:0,contact:0}
  const p=score.parts[pi],note=p.notes[ni],m=score.master
  const dst=$('controls')
  dst.replaceChildren()
  $('tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab))
  const head=(name,...buttons)=>dst.append(row(element('h2','',name),spacer(),...buttons))
  const selectPart=()=>picker('Selected instrument',score.parts.map((part,i)=>[i,part.name]),pi,
    i=>select(+i,0,tab))
  const valueOf=(owner,key)=>owner[key]??(owner===note?({pan:0,send:1,shift:0}[key]??p[key]):undefined)??defaults[key]??0
  const numbers=(owner,kind,keys,parent=dst)=>{
    const grid=group(parent,'compact')
    for(const key of keys.split(' ')){
      const [lo,hi]=fields[kind][key]
      labeled(grid,labels[key]+(unit(key)?' · '+unit(key):''),editNumber(labels[key],valueOf(owner,key),
        lo,hi,key==='seed'?1:['t','d','offset'].includes(key)?.001:.1,v=>change(()=>{owner[key]=v})))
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
      control.step=max>90||key==='singers'||key==='maxShift'?1:max>5?.1:.01
      const value=valueOf(owner,key)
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
    const curves=lanes[kind],mode=kind+'Lane',key=state[mode]??'ride'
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
      for(const k of ['join','attack','release','vibrato','shift','handoff','pan','send','singers','stability','contact','bow','support','align'])delete note[k]
    }),'slim')
    head(p.name,switchNote,inherit)
    const lead=button('Mark as lead',()=>change(()=>{if(note.lead)delete note.lead;else note.lead=true}),'slim outline switch')
    lead.setAttribute('aria-pressed',!!note.lead)
    lead.title='The melody view follows marked entrances across players. Overlapping tails are shortened only in that view. With no marks it uses the first part.'
    lead.disabled=note.p<36||note.p>93||note.d<.08
    dst.append(lead)
    const grid=group(dst,'compact')
    labeled(grid,'Pitch',picker('Pitch',Array.from({length:77},(_,j)=>[j+24,pitch(j+24)]),
      note.p,v=>change(()=>{note.p=+v})))
    for(const key of ['t','d','g']){
      const [lo,hi]=fields.note[key]
      labeled(grid,labels[key]+(unit(key)?' · s':''),editNumber(labels[key],note[key],lo,hi,key==='g'?.01:.001,
        v=>change(()=>{note[key]=v})))
    }
    const log=report?.parts.find(x=>x.index===pi)?.notes
    const actual=report?.origin!==undefined?log?.find(x=>x.originalIndex===ni):log?.[ni]
    const arts=layerNames(p.voice).map((name,i)=>[i,name])
    const spec=layerSpec(p.voice,note.layer)
    if(arts.length>1){
      const title=isChoir(p.voice)?'Vowel':p.voice==='violin'?'Recorded bow':'Articulation'
      labeled(grid,title,picker(title,arts,note.layer,v=>change(()=>{
        note.layer=+v;note.take=0;delete note.sample
        if(note.second===note.layer){delete note.second;delete note.blend}
      })))
    }
    labeled(grid,'Recorded take',picker('Recorded take',[[0,'Auto'+(actual?' · '+pitch(actual.root):'')],
      ...(spec?.roots??roots[p.voice]).map(k=>[k,pitch(k)])],note.take,v=>change(()=>{note.take=+v;delete note.sample})))
    if(spec)labeled(grid,'Specific recording',picker('Specific recording',[[0,'Rotate takes'],...spec.takes.map((x,i)=>[i+1,x])],
      note.sample??0,v=>change(()=>{if(+v){note.sample=+v;note.take=0}else delete note.sample})))
    if(arts.length>1)labeled(grid,'Blend into',picker('Blend into',[[-1,'None'],...arts.filter(([k])=>k!==note.layer)],
      note.second??-1,v=>change(()=>{
        if(+v<0){delete note.second;delete note.blend;state.shape='shape'}
        else{note.second=+v;note.blend??=[0,.15,.8,1];state.shape='blend'}
      })))
    const shapes=[['shape','Pressure'],['bend','Pitch bend'],['tone','Brightness'],['fader','Level · dB']]
    if(note.second!==undefined)shapes.push(['blend','Articulation blend'])
    if(!shapes.some(([k])=>k===state.shape))state.shape='shape'
    dst.append(row(element('h3','','Expression'),spacer(),option('shape','Expression curve',shapes)))
    const key=state.shape
    const large=note.bend?.some(v=>Math.abs(v)>200)
    const span=large||state.wideBend?1200:200
    if(key==='bend'){
      const menu=picker('Pitch bend range',[[200,'±2 semitones'],[1200,'±1 octave']],span,v=>{
        state.wideBend=+v===1200;refresh()
      })
      menu.disabled=!!large
      labeled(group(dst),'Pitch bend range',menu)
      if(large)dst.append(info('The full octave stays visible while a bend exceeds two semitones.'))
    }
    if(key==='fader')curveEditor(dst,{owner:note,key,range:[-72,18,0],unit:'dB',change,state,seconds:note.d,label:'Level'})
    else showCurve(note,key,{blend:[0,1,0],shape:[0,Math.max(1.6,...(note.shape||[])),1],bend:[-span,span,0],tone:[-12,12,0]}[key],key,true)
    const more=details('Timing, tuning and articulation','note')
    sliders(note,'note','attack release join vibrato accent slide cents',more)
    if(isShort(p.voice,note.layer)||note.second!==undefined&&isShort(p.voice,note.second))
      sliders(note,'note','align',more)
    if(!isShort(p.voice,note.layer)){
      sliders(note,'note','support',more)
      more.append(info('Legato support applies to the change into this note. Set it to 0 to leave this transition alone.'))
    }
    sliders(note,'note','shift handoff pan send'+(isBow(p.voice)?' bow contact':'')+(isChoir(p.voice)?' singers stability':''),more)
    numbers(note,'note','offset',more)
    if(isChoir(p.voice))more.append(info('A specific recording selects a solo singer. Rotate takes to let the section sing together.'))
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
      delete p.roster;delete p.register;delete p.singer
      for(const key of ['attack','join','release'])p[key]=instruments[v][key]
      for(const n of p.notes){n.take=0;n.layer=0;delete n.sample;delete n.second;delete n.blend;delete n.offset;delete n.singers;delete n.stability}
    })))
    labeled(grid,'Route to',picker('Route to',[['','Auto · '+groups[groupOf(p.voice)]],...Object.entries(groups)],p.bus??'',v=>change(()=>{
      if(v)p.bus=v;else delete p.bus
      state.group=v||groupOf(p.voice)
    })))
    sliders(p,'part','db pan width send focus warmth air')
    if(isChoir(p.voice)){
      dst.append(element('h3','','Section singing'))
      const cast=group(dst)
      labeled(cast,'Voice range',picker('Voice range',[[0,'Mixed'],[1,'Lower voices'],[2,'Upper voices']],p.register??0,v=>change(()=>{
        if(+v)p.register=+v
        else delete p.register
        if(!singersOf(p.voice,p.register).includes(p.singer))delete p.singer
      })))
      const singers=singersOf(p.voice,p.register).map(id=>[id,(id[0]==='f'?'Upper ':'Lower ')+id.slice(1)])
      labeled(cast,'Preferred singer',picker('Preferred singer',[['','Automatic'],...singers],p.singer??'',v=>change(()=>{
        if(v)p.singer=v
        else delete p.singer
      })))
      labeled(cast,'Choir casting',picker('Choir casting',[[0,'Rotate per note'],[1,'Keep singers']],p.roster??0,v=>change(()=>{
        if(+v)p.roster=1
        else delete p.roster
      })))
      dst.append(info('Set Singers to 1 for a solo. Composer keeps the preferred singer when a take fits the vowel and pitch limit. Otherwise it uses the closest available voice. A pinned recording always wins.'))
      dst.append(info('When two recordings are equally close in pitch, Keep singers gives priority to returning voices. They keep their place and tuning offset through connected notes and vowel changes. A rest starts a new group. Pinned recordings take priority over the voice range.'))
      sliders(p,'part','singers scatter detune stability stagger maxShift')
      dst.append(info('Count is the maximum number of distinct recorded singers per vowel. Vibrato control reduces measured pitch variation. Pitch shift limit caps the transposition of preferred and extra singers. Zero selects automatic limits.'))
    }
    if(isBow(p.voice))sliders(p,'part','bow contact')
    if(layerNames(p.voice).some((_,i)=>!isShort(p.voice,i))){
      dst.append(element('h3','','Connected notes'))
      sliders(p,'part','support')
      dst.append(info('Smooth dips and bumps where two notes meet. Raise the slider from 0 for more support. Inspect shows each adjustment, up to 4.5 dB.'))
    }
    if(layerNames(p.voice).some((_,i)=>isShort(p.voice,i))){
      dst.append(element('h3','','Short notes'))
      sliders(p,'part','align attackMatch')
      dst.append(info('Attack alignment brings the recorded stroke closer to the beat by starting its lead-in up to 180 ms early. Attack matching softens unusually loud plucks and hits. Inspect shows each change.'))
    }
    dst.append(element('h3','','Sample calibration'))
    sliders(p,'part','calibration levelMatch anchor pitch'+(isBow(p.voice)?' soften':''))
    dst.append(info('Seat stability corrects differences between the recording microphones before the pan control.'))
    const more=details('Articulation and breath','player')
    sliders(p,'part','attack release join breath vibrato rate delay shift',more)
    numbers(p,'part','seed',more)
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
    head('Whole ensemble',option('mixPage','Mix controls',[['room','Balance & room'],['sections','Section mixer'],['chain','Processing stages'],['master','Master'],['eq','Equalizer']]))
    const ui={dst,sliders,automation,group,row,spacer,showCurve,option}
    if(state.mixPage==='sections')return sectionPanel(state,ui)
    if(state.mixPage==='chain')return stagePanel(state,ui)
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
  const j=clamp(report.origin===undefined?ni:item.notes.findIndex(n=>n.originalIndex===ni),0,item.notes.length-1),take=item.notes[j]
  dst.append(row(element('h3','','Calibration'),spacer(),picker('Inspect note',item.notes.map((n,i)=>[i,noteLabel(n)]),j,i=>{
    select(pi,item.notes[+i].originalIndex??+i,'Inspect');state.seek(item.notes[+i].t)
  })))
  dst.append(info('Recorded '+pitch(take.root)+' · played '+pitch(take.p)+' · '+fixed(take.correction)+
    ' cents correction · '+fixed(take.spread)+' cents of measured pitch movement.'),
    info('Microphone bias '+fixed(take.micBalance)+' dB right minus left · side trim '+fixed(take.sideTrim)+' dB.'),
    info('Fundamental '+fixed(take.fundamental*100)+'% of harmonic amplitude · treble above 2.6 kHz '+fixed(take.treble)+' dB relative to the full take.'),
    info('Body level '+fixed(take.match)+' dB · attack '+Math.round(1000*take.attack)+' ms · legato '+
      Math.round(1000*take.join)+' ms · release '+Math.round(1000*take.release)+' ms.'))
  if(take.alignment){
    const a=take.alignment,ms=frames=>fixed(frames/44.1)+' ms'
    dst.append(element('h3','','Attack alignment'),
      info('Recorded lead-in '+ms(a.arrival)+' · advanced '+ms(a.advance)+' · remaining '+ms(a.remaining)+'.'+
        (a.trim?' Skipped '+ms(a.trim)+' before time zero.':'')))
  }
  if(take.connection){
    const c=take.connection
    const sign=n=>(fixed(n)>0?'+':'')+fixed(n)+' dB'
    dst.append(element('h3','','Legato support'),
      info('Centre adjustment '+sign(c.correction)+' · deviation from the surrounding notes '+sign(c.prior)+' → '+sign(c.residual)+'.'))
  }
  if(take.attackTrim)dst.append(info('Attack matching reduced this take by '+fixed(take.attackTrim)+' dB.'))
  if(take.players?.length){
    dst.append(element('h3','','Recorded performances'))
    for(const w of take.players){
      const seat=w.singer?' · '+(w.seat===0?'centre':Math.round(Math.abs(w.seat)*100)+'% '+(w.seat<0?'left':'right')):''
      dst.append(info(w.source+' · '+(w.startFrame/44100+(report.origin||0)).toFixed(3)+' s · '+fixed(w.correction)+' ct'+seat))
    }
  }
  let warnings=0
  for(const n of item.notes)if(n.flags.length){
    if(++warnings<=8)tip(n.t,pitch(n.p)+' · '+n.flags.join(' · '))
  }
  if(!warnings)dst.append(info('No range, sustain or tuning warnings.'))
  dst.append(button('Edit this note',()=>select(pi,take.originalIndex??j,'Note'),'outline slim','music'))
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
    const where=clamp(Math.round((t-rows[0][0])/Math.max(.001,rows.at(-1)[0]-rows[0][0])*(rows.length-1)),0,rows.length-1)
    const [when,level,mask,ring]=rows[where]
    mark.style.left=(where/rows.length*100)+'%'
    values.textContent=state.clock(when)+' · '+(level<=-110?'Rest':level.toFixed(1)+' dBFS')+
      ' · Masking '+(-mask).toFixed(2)+' dB · Resonance '+(-ring).toFixed(2)+' dB'
  }
  const time=e=>rows[0][0]+clamp(e.offsetX/c.clientWidth,0,1)*(rows.at(-1)[0]-rows[0][0])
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
  const peaks=(report.control.events??[]).filter(e=>e.db>=.05).slice(0,3)
  if(peaks.length){
    hints.append(element('h3','','Peak reduction'))
    for(const hit of peaks){
      const button=jump(state,hit.t,hit.db.toFixed(2)+' dB at '+hit.t.toFixed(3)+' s')
      button.title='Listen just before this peak'
      hints.append(button)
    }
  }
  const active=r.timeline.filter(([,v])=>v>r.lufs-20)
  if(active.length){
    const high=active.reduce((best,p)=>p[1]>best[1]?p:best)
    hints.append(element('h3','','Loudest phrase'),jump(state,high[0],high[1].toFixed(1)+' LUFS over 400 ms'))
  }
  hints.append(info('Listening options are level matched. The export uses the full master level.'))
  if(report.origin!==undefined)return
  const count=report.parts.reduce((sum,p)=>sum+p.notes.length,0)
  const stages=report.chain.filter(t=>t.frames>0&&!t.bypass).length
  hints.append(element('h3','','Render details'),
    info('Score and instrument banks · '+report.parts.length+(report.parts.length===1?' active part · ':' active parts · ')+
      count.toLocaleString()+(count===1?' note · ':' notes · ')+stages+(stages===1?' active mix stage.':' active mix stages.')))
  const output=element('p','hash'),message=info('')
  output.setAttribute('role','status')
  const verify=button('Check master WAV',async()=>{
    verify.disabled=true;message.textContent='Checking the 24-bit master…'
    try{
      const {hash,same}=await state.verifyPrint()
      message.textContent=same===null?'SHA-256 of this render, including WAV metadata.':
        same?'Exact match to the imported WAV.':'This print differs from the imported WAV. Check edits and renderer versions.'
      output.textContent=hash
    }catch(e){message.textContent=e.message}
    finally{verify.disabled=false}
  },'outline slim')
  verify.id='verifyPrint'
  hints.append(verify,message,output)
}
