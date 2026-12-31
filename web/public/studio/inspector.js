import {sectionPanel,stagePanel} from './mixer.js'
import {groupOf,groups,isBow,isShort,layerNames,layerSpec,isChoir,singersOf,hasPair,hasTiers,naturalSpan,isViolin} from './sections.js'
import {pitch} from '../model.js'
import {fields,lanes,instruments,roots,clamp,at,consonants} from './score.js'
import {element,button,picker,editNumber,curveEditor,phraseRange,unwatch} from './curves.js'

const labels={
  vibratoDepth:'Vibrato depth',vibratoRate:'Vibrato rate',
  intensity:'Playing intensity',dynamicSpan:'Dynamic range',slur:'Slur',bowLink:'Recorded legato',variation:'Take variation',
  crest:'Swell peak',breathCycle:'Breath interval',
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
  choirRows:'Choir rows',rowDepth:'Row depth',diction:'Diction level',unison:'Unison timing',
  support:'Legato support',align:'Attack alignment',attackMatch:'Attack matching',contact:'Bow contact',bow:'Bow pressure',amount:'Amount',threshold:'Threshold'
}
const unit=k=>{
  if(k==='maxShift')return 'semitones'
  if(['db','warmth','air','accent','ceiling','drive','ride','colour','tone','mid','side','balance','dynamicSpan'].includes(k))return 'dB'
  if(['attack','join','preDelay','release','breath','scatter','shift','handoff'].includes(k))return 'ms'
  if(['pitch','vibrato','slide','cents','detune','vibratoDepth'].includes(k))return 'ct'
  if(['delay','offset','t','d','breathCycle'].includes(k))return 's'
  return k==='rate'||k==='vibratoRate'?'Hz':k==='target'?'LUFS':''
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
  unwatch();state.curveTick=null
  const {score,pi,ni,tab,report,change,refresh,select}=state
  const defaults={shift:0,handoff:0,seed:0,singers:4,choirRows:1,rowDepth:.7,diction:.6,scatter:43,detune:6,stability:.74,stagger:.6,bow:0,contact:0,crest:.5}
  const p=score.parts[pi],note=p.notes[ni],m=score.master
  defaults.dynamicSpan=naturalSpan(p.voice)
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
      control.step=max>90||['singers','choirRows','maxShift'].includes(key)?1:max>5?.1:.01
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
  function showCurve(owner,key,range,label,even=false,segment=null){
    curveEditor(dst,{owner,key,range,unit:even?{bend:'ct',tone:'dB'}[key]||'':unit(key),
      change,state,even,seconds:even?note.d:score.duration,label,segment})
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
  function dynamicsHelp(n){
    if(n?.sample)return 'This note pins one recording. Choose Rotate takes to hear the full set of dynamics.'
    if(p.voice==='choirrise')return 'The singers supply their own swell. Playing intensity adds a level contour. Set the peak position under Player or Note.'
    if(hasTiers(p.voice))return 'Hear the same player at different intensities. The curve moves between recorded layers while the fader controls the mix.'
    if(hasPair(p.voice)&&(!n||(n.layer<2&&n.second===undefined)))return 'A curve connects matching soft and strong sustains. A pinned recording, manual blend or missing pitch pair keeps its own timbre.'
    return 'This selection follows the curve in level. Choose Chamber choir, Iowa or IRCAM for recorded changes of tone.'
  }
  function setGesture(owner,key,values,segment){
    state.index=0
    if(segment){
      owner[key]=segment.merge(segment.preset(values))
      state.index=1
      return
    }
    const start=p.notes[0]?.t??0
    const end=p.notes.length?Math.min(score.duration,Math.max(...p.notes.map(q=>q.t+q.d))):score.duration
    owner[key]=values.map((v,j)=>[j===values.length-1?end:start+(end-start)*j/(values.length-1),v])
  }
  function focusPhrase(owner,key,base){
    const markers=score.sections.slice()
    if(!markers.length)return null
    if(markers[0].t>0)markers.unshift({t:0,name:'Opening'})
    const spans=markers.map(({t,name},i)=>({t,name,end:markers[i+1]?.t??score.duration}))
      .filter(q=>q.end-q.t>=.04)
    if(spans.length<2)return null
    const choice=spans.find(q=>q.t===state.phraseAt)
    const span=picker('Edit range',[['','Full piece'],...spans.map(q=>[q.t,q.t.toFixed(2)+'s · '+q.name])],
      choice?.t??'',k=>{
        state.phraseAt=k===''?null:+k
        state.index=0
        if(k!=='')state.seek(+k)
        refresh()
      })
    dst.append(row(element('span','hint','Edit range'),spacer(),span))
    if(!choice)return null
    return phraseRange(owner[key],base,choice.t,choice.end)
  }
  function markings(owner,even,segment=null){
    const actions=element('div','dynamics')
    const samples=[['pp',[0,0]],['mf',[.5,.5]],['ff',[1,1]],['Rise',[0,.18,.62,1]],
      ['Swell',[0,.18,.64,1,.79,.3,0]],['Fall',[1,.62,.18,0]]]
    for(const [label,values] of samples){
      const action=button(label,()=>change(()=>{
        state.index=0
        if(even)owner.intensity=values
        else setGesture(owner,'intensity',values,segment)
      }),'slim outline')
      action.title='Set '+(even?'note':'phrase')+' intensity to '+label
      actions.append(action)
    }
    dst.append(actions,info(dynamicsHelp(even?owner:null)))
  }
  function automation(kind,owner){
    const curves=lanes[kind],mode=kind+'Lane',key=state[mode]??'ride'
    const items=Object.keys(curves).map(k=>[k,labels[k]])
    const limit=curves[key].slice()
    if(key==='priority')limit[2]=p.focus
    if(key==='vibratoDepth')limit[2]=p.vibrato
    if(key==='vibratoRate')limit[2]=p.rate
    dst.append(row(element('h3','','Automation'),spacer(),option(mode,'Automation lane',items)))
    const segment=kind==='part'?focusPhrase(owner,key,limit[2]):null
    showCurve(owner,key,limit,labels[key],false,segment)
    if(segment)dst.append(info('Square points hold the values at '+fixed(segment.from)+'s and '+fixed(segment.to)+'s. Straighten connects them. Choose Full piece to move them.'))
    if(key==='intensity'){
      markings(owner,false,segment)
      dst.append(info('0 is pianissimo, 0.5 is mezzo forte and 1 is fortissimo. Note curves override the phrase.'+
        (segment?'':' Reset to follow the chosen articulation.')))
      return
    }
    if(key==='vibratoDepth'||key==='vibratoRate'){
      const depth=key==='vibratoDepth'
      const actions=depth?[['Still',[0,0]],['Bloom',[0,1,5,9,11,7,2]],['Release',[9,8,4,1,0]]]:
        [['Broaden',[5.9,5.6,5.1,4.6]],['Quicken',[4.7,5,5.5,5.9,6.2]]]
      dst.append(row(...actions.map(([name,values])=>button(name,
        ()=>change(()=>setGesture(owner,key,values,segment)),'slim outline'))))
      dst.append(info(depth?'Depth adds pitch movement in cents over the recorded performance. This curve replaces the player’s vibrato depth and delay. A note with its own setting keeps it.':
        'Rate sets cycles per second. The motion continues through connected notes. Raise the vibrato depth to hear it.'))
      if(!owner[key]&&segment)dst.append(info('The first edit turns on this lane for the part. Other phrases start from the player setting.'))
      return
    }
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
      for(const k of ['join','attack','release','vibrato','shift','handoff','pan','send','singers','stability','contact','bow','support','align','slur','crest','intensity','bowLink','diction','unison'])delete note[k]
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
    if(isChoir(p.voice)){
      const sounds=[['','None'],...Object.entries(consonants)]
      for(const [id,label] of [['onset','Before vowel'],['coda','End sound']])
        labeled(grid,label,picker(label,sounds,note[id]??'',v=>change(()=>{
          if(v)note[id]=v
          else delete note[id]
        })))
      if(note.onset||note.coda){
        sliders(note,'note','diction')
        dst.append(info('A breath or consonant can lead the beat. Leave a little time before the first note to hear the full entrance.'))
      }
    }
    const shapes=[['shape','Pressure'],['intensity','Playing intensity'],['bend','Pitch bend'],['tone','Brightness'],['fader','Level · dB']]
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
    else if(key==='intensity'){
      const preview=Array.from({length:7},(_,i)=>at(p.intensity,note.t+note.d*i/6,.5))
      curveEditor(dst,{owner:note,key,range:[0,1,.5],unit:'',change,state,seconds:note.d,label:labels[key],even:true,preview})
      markings(note,true)
      dst.append(info(note.intensity?'This note overrides the phrase. Reset to inherit it.':'Following the player. Draw a curve to override it for this note.'))
    }
    else showCurve(note,key,{blend:[0,1,0],shape:[0,Math.max(1.6,...(note.shape||[])),1],bend:[-span,span,0],tone:[-12,12,0]}[key],key,true)
    const more=details('Timing, tuning and articulation','note')
    sliders(note,'note','attack release join vibrato accent slide cents',more)
    if(p.vibratoDepth){
      more.append(info(note.vibrato==null?'Vibrato follows the phrase. Adjust Added vibrato to override it here.':'This note has its own vibrato depth.'))
      if(note.vibrato!=null)more.append(button('Use phrase vibrato',()=>change(()=>{delete note.vibrato}),'outline slim'))
    }
    if(isShort(p.voice,note.layer)||note.second!==undefined&&isShort(p.voice,note.second))
      sliders(note,'note','align',more)
    if(!isShort(p.voice,note.layer)){
      sliders(note,'note','support slur'+(p.voice==='choirrise'?' crest':'')+(isViolin(p.voice)?' bowLink':''),more)
      more.append(info('Legato support applies to the change into this note. Set it to 0 to leave this transition alone.'))
    }
    sliders(note,'note','shift handoff pan send'+(isBow(p.voice)?' bow contact':'')+(isChoir(p.voice)?' singers stability unison':hasTiers(p.voice)?' stability':''),more)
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
      delete p.bowLink;delete p.roster;delete p.register;delete p.singer;delete p.breathCycle;delete p.crest
      if(!isChoir(v)){
        delete p.choirRows;delete p.rowDepth;delete p.diction;delete p.unison
        for(const n of p.notes){delete n.onset;delete n.coda;delete n.diction;delete n.unison}
      }
      for(const key of ['attack','join','release'])p[key]=instruments[v][key]
      if(v==='choirflow'||v==='choirrise')p.roster=1
      for(const n of p.notes){delete n.bowLink;delete n.crest;n.take=0;n.layer=0;delete n.sample;delete n.second;delete n.blend;delete n.offset;delete n.singers;delete n.stability}
    })))
    labeled(grid,'Route to',picker('Route to',[['','Auto · '+groups[groupOf(p.voice)]],...Object.entries(groups)],p.bus??'',v=>change(()=>{
      if(v)p.bus=v;else delete p.bus
      state.group=v||groupOf(p.voice)
    })))
    sliders(p,'part','db pan width send focus warmth air')
    dst.append(row(element('h3','','Musical dynamics'),spacer(),
      button('Draw intensity',()=>{state.partLane='intensity';select(pi,ni,'Phrases')},'slim outline')))
    sliders(p,'part','dynamicSpan variation')
    dst.append(row(...['vibratoDepth','vibratoRate'].map(key=>button(labels[key],()=>{
      state.partLane=key;select(pi,ni,'Phrases')
    },'slim outline'))))
    dst.append(info(dynamicsHelp()))
    if(p.voice==='choirrise'){
      sliders(p,'part','crest')
      dst.append(info('The peak follows each singer until you set a position. 0.5 places it halfway through each note.'))
      if(p.crest!=null)dst.append(button('Use recorded peaks',()=>change(()=>{delete p.crest}),'slim outline'))
    }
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
      sliders(p,'part','singers choirRows rowDepth scatter unison detune stability stagger maxShift diction')
      dst.append(info('Singers sets the number of voices per row. Extra rows use available singers first, then vary performances of the same recordings. Depth moves the back rows farther into the hall. Set Singers to 1 or pin a sample for a single row.'))
      dst.append(info('Choose consonants and breaths on individual notes. Diction level controls their volume.'))
      dst.append(info('Unison timing brings the rows onto one beat and keeps each singer’s consonants with their vowel. Use a lower value on the held response. Pitch and room depth stay independent.'))
      if(p.voice==='choirbelt')dst.append(info('Belted accents are short recordings. For a long note, let Chamber choir sustain the vowel after the accent.'))
      if(!isShort(p.voice,0)){
        sliders(p,'part','breathCycle')
        dst.append(info('Set the breath interval to zero to sing continuously. Above zero each singer takes a short, staggered break.'))
      }
      dst.append(info('Vibrato control reduces measured pitch variation. Pitch shift limit caps the transposition of preferred and extra singers. Zero selects automatic limits.'))
    }
    if(isBow(p.voice))sliders(p,'part','bow contact')
    if(hasTiers(p.voice)&&!isChoir(p.voice)){
      sliders(p,'part','stability')
      dst.append(info('Vibrato control steadies the recorded pitch. Low values keep more of the original movement.'))
    }
    if(layerNames(p.voice).some((_,i)=>!isShort(p.voice,i))){
      dst.append(element('h3','','Connected notes'))
      sliders(p,'part','support slur')
      if(isViolin(p.voice)){
        sliders(p,'part','bowLink')
        dst.append(info('Recorded legato blends a real violin transition into connected half and whole steps. Set it to zero to use only the sustain recordings. Inspect shows each transition used.'))
      }
      dst.append(info('Slur connects pitch on both sides of a legato change. Set the overlap under Articulation and breath.'))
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
  const j=clamp(report.origin===undefined?ni:item.notes.findIndex(n=>n.originalIndex===ni),0,item.notes.length-1),event=item.notes[j]
  const take=event.calibrationTake?{...event,...event.calibrationTake}:event
  dst.append(row(element('h3','','Calibration'),spacer(),picker('Inspect note',item.notes.map((n,i)=>[i,noteLabel(n)]),j,i=>{
    select(pi,item.notes[+i].originalIndex??+i,'Inspect');state.seek(item.notes[+i].t)
  })))
  if(take.calibrationTake)dst.append(info('Calibration uses the strongest recording by average level · '+take.source))
  dst.append(info('Recorded '+pitch(take.root)+' · played '+pitch(take.p)+' · '+fixed(take.correction)+
    ' cents correction · '+fixed(take.spread)+' cents of measured pitch movement.'),
    info('Microphone bias '+fixed(take.micBalance)+' dB right minus left · side trim '+fixed(take.sideTrim)+' dB.'),
    info('Fundamental '+fixed(take.fundamental*100)+'% of harmonic amplitude · treble above 2.6 kHz '+fixed(take.treble)+' dB relative to the full take.'),
    info('Body level '+fixed(take.match)+' dB · attack '+Math.round(1000*take.attack)+' ms · legato '+
      Math.round(1000*take.join)+' ms · release '+Math.round(1000*take.release)+' ms.'))
  if(take.dynamics){
    const d=take.dynamics
    dst.append(element('h3','','Playing intensity'),
      info(fixed(d.low)+' – '+fixed(d.high)+' · '+fixed(d.span)+' dB range · '+d.layers+' recorded '+(d.layers===1?'level':'levels')+' per player.'))
  }
  if(take.crest)dst.append(info('Swell peaks at '+fixed(100*take.crest)+'% of this note.'))
  if(take.bowChange){
    const link=take.bowChange
    dst.append(info('Recorded legato · '+pitch(link.root)+' → '+pitch(link.to)+' · '+
      fixed(link.amount*100)+'% · '+fixed(link.dbAdjust)+' dB at centre · '+link.source))
  }
  if(take.slur)dst.append(info('Connected pitch · '+fixed(100*take.slur)+'% slur.'))
  if(take.vibratoMotion){
    const {depth,rate,override}=take.vibratoMotion
    const range=([lo,hi])=>fixed(lo)===fixed(hi)?fixed(lo):fixed(lo)+'–'+fixed(hi)
    dst.append(info((override?'Note vibrato':'Phrase vibrato')+' · '+range(depth)+' ct · '+range(rate)+' Hz'))
  }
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
      if(take.coordination){
        const c=take.coordination
        dst.append(info('Unison timing '+fixed(c.amount*100)+'% · '+c.voices+' voices · entrance span '+
          fixed(c.entrance)+' ms · release span '+fixed(c.release)+' ms.'))
      }
    for(const [edge,x] of Object.entries(take.diction||{}))
      dst.append(info((edge==='onset'?'Entrance':'Ending')+' · '+consonants[x.sound]+' · '+x.sources.length+' gestures from '+new Set(x.sources).size+' recordings'))
    if(take.players.some(w=>w.rms!=null))dst.append(info('RMS and peak levels are measured before the part fader, room and master.'))
    for(const w of take.players){
      const seat=w.singer?' · '+(w.seat===0?'centre':Math.round(Math.abs(w.seat)*100)+'% '+(w.seat<0?'left':'right')):''
      dst.append(info((w.row?'Row '+w.row+' · ':'')+w.source+' · '+(w.startFrame/44100+(report.origin||0)).toFixed(3)+' s · '+fixed(w.correction)+' ct'+seat+
        (w.dynamics?.tier!=null?' · '+({0:'pp',0.5:'mf',1:'ff'}[w.dynamics.tier]):'')+
        (w.crest?' · swell at '+fixed(100*w.crest)+'%':'')+
        (w.rms!=null?' · '+fixed(w.rms)+' dBFS RMS · '+fixed(w.peak)+' dBFS peak':'')))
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
