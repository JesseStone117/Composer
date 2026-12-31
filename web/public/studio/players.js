// Native performance of multiple recorded layers. The seed is score data.
// There is no sample lookup outside the instrument's verified bank.
import {RATE,at,shape,gain,db,clamp,check} from './score.js'
import {isBow,isShort,isChoir,layerSpec,layerNames,hasTiers} from './sections.js'
import {dynamicSet,dynamics,calibration,alignedLoop,breathing,gesture,slurCents,phraseVibrato} from './dynamics.js'
import {microphone,cubic} from './performance.js'
import {articulate} from './diction.js'

function random(k){
  let x=Math.imul(k^0x31cb2187,0x45d9f3b)
  x=Math.imul(x^(x>>>16),0x45d9f3b)
  return ((x^(x>>>16))>>>0)/2147483648-1
}
const noJoin=(voice,n)=>!n||isShort(voice,n.layer)
const sectionSize=(p,n)=>n.singers??p.singers??4
// A pin or solo overrides the entire gesture, including a second vowel.
const rowCount=(p,n)=>n.sample||sectionSize(p,n)===1?1:p.choirRows??1
function edge(p,a,b){
  if(noJoin(p.voice,a)||noJoin(p.voice,b)||Math.abs(a.t+a.d-b.t)>.012)return null
  const d=Math.min(a.d,b.d)
  const length=Math.min((b.join??p.join)*.001,d*.41)
  if(!length)return null
  const change=clamp((b.handoff??0)*.001,-d*.2,d*.2)
  return {length,change}
}

export function cast(bank,p,n,index,layer=n.layer,primary=true,continuity=null){
  const choices=bank.filter(s=>(s.layer||0)===layer)
  check(choices.length,'This part has no recordings for the selected articulation.')
  if(primary&&n.sample){
    const name=layerSpec(p.voice,layer).takes[n.sample-1]
    const sample=choices.find(s=>s.source===name)
    check(sample,'The selected recording is missing.')
    return [sample]
  }
  const choir=isChoir(p.voice)
  // Cast a player once. Their other dynamics travel with this same choice.
  const entries=hasTiers(p.voice)?choices.filter(s=>s.tier===0):choices
  const candidates=primary&&n.take?entries.filter(s=>s.root===n.take):entries
  check(candidates.length,'Check the recorded pitch.')
  const group=choir&&p.register?candidates.filter(s=>s.singer?.startsWith(p.register===1?'m':'f')):null
  // A manually pinned pitch remains available even when only another
  // section recorded it. An explicit sample has already returned above.
  const options=group?.length?group:candidates
  const seed=(p.seed??0)+index
  const sort=(s,k)=>{
    const distance=Math.abs(s.root-n.p)
    if(!choir)return distance
    const tie=random(k+seed*131)
    if(!continuity)return distance+.43*tie
    const {preferred,previous,other}=continuity
    // The entire tie-break range is smaller than one semitone.
    return distance+.04*tie-(preferred.has(s.singer)?.5:0)-
      (previous.has(s.singer)?.2:0)-(other?.has(s.singer)?.1:0)
  }
  const ordered=options.map((s,i)=>({s,score:sort(s,i)})).sort((a,b)=>a.score-b.score)
  if(!choir){
    const same=ordered.filter(x=>x.s.root===ordered[0].s.root)
    return [same[seed%same.length].s]
  }
  // A preferred soloist keeps their timbre across adjacent register changes.
  // Explicit note pins, the selected range and the pitch limit take priority.
  if(p.singer){
    const chosen=ordered.findIndex(({s})=>s.singer===p.singer&&Math.abs(s.root-n.p)<=(p.maxShift||12))
    if(chosen>0)ordered.unshift(ordered.splice(chosen,1)[0])
  }
  const found=[],names=new Set()
  for(const {s} of ordered){
    // Always keep the nearest available voice. Extra singers can be
    // restricted to a comfortable transposition for this particular section.
    if(names.has(s.singer))continue
    if(found.length&&Math.abs(s.root-n.p)>Math.min(p.maxShift||Infinity,Math.abs(found[0].root-n.p)+4))continue
    found.push(s)
    names.add(s.singer)
    if(found.length>=sectionSize(p,n)*rowCount(p,n))break
  }
  return found
}

// Select the nearest recorded pitches first. The same singer wins ties
// across joined notes and vowel blends. Pinned recordings always win.
// This plan lives for a render span only and is never written into a score.
export function phraseCast(p,bank,first=0,last=p.notes.length){
  if(!isChoir(p.voice)||!p.roster||first>=last)return null
  const groups=new Map(),plan=new Map()
  for(const s of bank){
    if(!groups.has(s.layer))groups.set(s.layer,new Set())
    groups.get(s.layer).add(s.singer)
  }
  // If a short rehearsal starts inside a phrase, replay only the casting
  // decisions back to its first breath. No sample data needs to be decoded.
  let start=first
  while(start>0&&edge(p,p.notes[start-1],p.notes[start]))start--
  let previous=new Map(),held=new Set()
  for(let i=start;i<last;i++){
    const n=p.notes[i]
    if(!edge(p,p.notes[i-1],n)){previous=new Map();held=new Set()}
    const layers=new Map()
    const select=(layer,primary,preferred,other)=>{
      const singers=cast(bank,p,n,i,layer,primary,{preferred,other,previous})
      layers.set(layer,singers)
      return new Set(singers.map(s=>s.singer))
    }
    const a=select(n.layer,true,held,groups.get(n.second))
    const b=n.second===undefined?null:select(n.second,false,a,held)
    const members=[...new Set([...a,...(b??[])])]
    const seats=new Map()
    for(const singer of members)if(previous.has(singer))seats.set(singer,previous.get(singer))
    // Reuse vacancies. When the section grows, choose the widest available
    // gap without moving a returning voice. The player's pan still applies.
    const count=members.length
    const slots=Array.from({length:count},(_,j)=>count===1?0:(j/(count-1)-.5)*.78)
    for(const singer of members){
      if(seats.has(singer))continue
      const positions=[...seats.values()].map(s=>s.pan)
      const distance=x=>Math.min(...positions.map(y=>Math.abs(y-x)))
      let pan=slots[0]
      if(positions.length)for(const x of slots)if(distance(x)>distance(pan))pan=x
      let id=0
      for(const c of singer)id=(Math.imul(31,id)+c.charCodeAt(0))|0
      seats.set(singer,{pan,id})
    }
    if(i>=first)plan.set(i,{seats,layers})
    held=b&&(n.blend?.at(-1)??1)>=.5?b:a
    previous=seats
  }
  return plan
}

const quarter=Math.PI/2
const pole=1-Math.exp(-2*Math.PI*2240/RATE)
const swing=t=>Math.sin(clamp(t,0,1)*quarter)

// Give each pass through the cast its own perspective. Keep travel time and
// tuning continuous across a handoff and identical for paired dynamic takes.
// This is deliberately opt-in so existing scores keep their original seats.
function placeRow(p,n,chair,k,count,index,rows){
  const id=(chair?.id??k*131)+index*104729
  const key=(p.seed??0)*3863+id
  const depth=(p.rowDepth??.7)*index/(rows-1)
  const position=chair?.pan??(count>1?(k/(count-1)-.5)*.78:0)
  const pan=clamp(position*(1+.3*depth)+.13*random(key+149),-.72,.72)
  const lag=depth*(.021+.004*random(key+233))
  const level=gain(-2.4*depth)/Math.sqrt(rows)
  const send=(n.send??1)*(1+.64*depth)
  const word=key+Math.round(n.t*1000)
  const vowelShift=random(word+443)*Math.min(.16,.048/n.d)
  // Slow, non-periodic movement within a singer's tuning range. The same
  // absolute performance clock is used for excerpts and complete renders.
  const scale=(p.detune??6)*.48
  const pitch=time=>{
    const x=time*2.3,i=Math.floor(x),u=x-i
    const a=random(key+i+2027),b=random(key+i+2028)
    return scale*(a+(b-a)*u*u*(3-2*u))
  }
  return {id,pan,lag,level,send,depth,pitch,vowelShift,row:index+1}
}

// A crossfade inside a short vowel uses two original regions of that vowel.
// Two independent positions prevent a pitch jump where the loop wraps.
function read(s,j,a,ix,f){
  const x=cubic(s,j,f)
  return ix>0?x*Math.cos(a)+cubic(s,ix,f)*Math.sin(a):x
}
// Loudness averaged through a decay can hide a much louder initial pluck.
// Compare the loudest overlapping 10 ms mono window to the calibrated body.
// Leave the first 4 dB alone. Trim this take as a whole, preserving its attack.
export function attackTrim(sample,position,amount){
  if(!amount)return 0
  const end=Math.min(position+Math.round(.17*RATE),sample.frames-441)
  let high=0
  for(let i=position;i<=end;i+=220){
    let power=0
    for(let j=i;j<i+441;j++){
      const v=(sample.left[j]+sample.right[j])*.5
      power+=v*v
    }
    high=Math.max(high,power)
  }
  return amount*clamp(db(Math.sqrt(high/441))-sample.level-4,0,16)
}

// The zero point of an orchestral sample often precedes its audible stroke.
// Locate the first 2.5 ms frame within 8 dB of the strongest early frame.
// Keep the pre-attack recording, including bow noise, before the beat.
export function onsetFrames(s,position){
  const hop=110,frames=Math.min(88,Math.floor((s.frames-position)/hop))
  if(frames<2)return 0
  const power=new Float64Array(frames)
  let peak=0
  const left=s.left,right=s.right
  for(let j=0;j<frames;j++){
    const lo=position+j*hop
    let sum=0
    for(let i=lo;i<lo+hop;i++)sum+=left[i]*left[i]+right[i]*right[i]
    power[j]=sum
    if(sum>peak)peak=sum
  }
  if(peak<1e-9)return 0
  return hop*power.findIndex(x=>x>=.16*peak)
}

function instrument(audio,wet,p,n,memberTake,layer,second,voice,voices,ordinal,links,seat,bank){
  const s=memberTake.take
  const {startAt,before,after,offset,ordinaryEnd}=links
  const [l,r]=audio,choir=isChoir(p.voice),bow=isBow(p.voice)
  const shot=s.oneShot||p.voice==='harp'
  const member=(p.seed??0)*3863+(seat?.id??(voice*131+(second?7:0)))
  const seed=member+(ordinal+1)*899
  const variation=p.variation??0
  const drift=(choir?(p.detune??6)*random((seat?member:seed)+21):0)+variation*random(seed+59)*3.8
  const inhale=choir?breathing(p,member,random):null
  // Adjacent notes share the handoff. Jitter the starts of disconnected vowels
  // and stagger individual releases. Keep the section on the conductor's beat.
  // A conductor can tighten the entrances without pulling the back row
  // forward in the mix. Preserve some variation even on the closest attack.
  const lock=choir?(n.unison??p.unison??0):0
  const delay=choir?Math.min(n.d*.16,(p.scatter??43)*.001)*(1-.86*lock):Math.min(.12*n.d,variation*.017)
  const distance=seat?.lag??0
  // Keep a shared legato boundary unchanged when a note overrides the part.
  const nominal=Math.round((startAt+distance*(before?1:1-.78*lock)+(before?0:random(seed+2)*delay))*RATE)
  const end=Math.min(l.length,Math.round((ordinaryEnd+distance*(after?1:1-.78*lock)-(after?0:(p.stagger??.6)*delay*(1+random(seed+65))))*RATE)-offset)
  const speed0=2**((n.p-s.root)/12)
  const startBias=choir?.03+.048*(random(seed+13)+1):before?.35+(1+random(seed+92))*.154:0
  const expressive=memberTake.expressive
  const bias=s.apex?0:startBias
  const natural=Math.max(0,bias+s.attack*.001*(before?1.04:.48)-.026+
    (s.apex?0:variation*(1+random(seed+173))*(before?.073:.015)))
  const skip=n.offset||(shot?0:expressive?Math.min(natural,s.frames/RATE*.38):natural)
  let pos0=Math.max(1,s.onset+Math.round(skip*RATE))
  if(seat?.row>1&&!shot&&!s.apex&&!n.offset){
    // Take a different portion of the sustained vowel while preserving the
    // actual attack on shorts and the measured apex on recorded swells.
    const extra=(seat.row-1)*.112+.057*(1+random(seed+513))
    pos0+=Math.max(0,Math.min(Math.round(extra*RATE),Math.floor(s.frames*.59)-pos0))
  }
  check(pos0<s.frames-128,'Choose an earlier take offset for '+p.name+'.')
  const cents=n.cents+p.pitch+drift-s.cents*p.calibration
  const align=shot?(n.align??p.align??0):0
  let lead=0,alignment
  if(align){
    const rate=speed0*2**((cents+n.slide+shape(n.bend,0,0))/1200)
    const arrival=Math.round(onsetFrames(s,pos0)/rate)
    lead=Math.min(Math.round(.18*RATE),Math.round(align*arrival))
    // At time zero there is no negative timeline. Skip only the unavailable
    // part of the lead-in. Leave the written end and following rests alone.
    const trim=clamp(lead-nominal,0,lead)
    pos0+=Math.round(trim*rate)
    alignment={arrival,advance:lead,trim,remaining:arrival-lead}
  }
  // Anchor a mouth once, on its first vowel, even for two-layer dynamics.
  if(lock&&links.mouth&&links.mouth.attackAt===undefined){
    links.mouth.attackAt=(nominal+(alignment?.remaining??0))/RATE
    links.mouth.releaseAt=(end+offset)/RATE
  }
  const start=Math.max(0,nominal-lead-offset)
  const dur=(end-start)/RATE
  if(dur<.003)return
  const dynamic=dynamics(p,n,memberTake,(start+offset)/RATE,dur)
  if(dynamic&&!dynamic.active)return
  // Keep articulated shorts crisp on a desk whose default is a long bow.
  // Percussion and harp use the player's attack, including custom settings.
  const playerAttack=shot&&layerNames(p.voice).some((_,i)=>!isShort(p.voice,i))?1:p.attack
  const engage=before||Math.min((n.attack??playerAttack)*.001,dur*.46)
  const release=after||Math.min((n.release??p.release)*.001,dur*(shot?.45:.65))
  const attack=Math.max(.00032,engage)
  const mic=microphone(s,pos0,dur*speed0,p.anchor)
  // Measure whole swells once, even when a note compresses a long performance.
  const strength=dynamic||s.apex?calibration(bank,p,s,s.apex||s.tier!==undefined?s.level:mic.level):
    clamp(-36-(shot?s.level:mic.level),-24,24)*p.levelMatch
  const trim=shot?attackTrim(s,pos0,p.attackMatch):0
  const amp=n.g*gain(9+strength-trim+variation*.92*random(seed+17))/Math.sqrt(voices)*(seat?.level??1)
  const hall=seat?.send??n.send??1
  const arc=n.shape,control=bow?(n.bow??p.bow??0):0,contact=bow?(n.contact??p.contact??0):0
  const soften=bow?clamp(s.treble+14,0,11)*p.soften:0
  const jitter=seat?.pan??(voices>1?(voice/(voices-1)-.5)*.78:0)
  const pan=clamp((n.pan??0)+jitter,-1,1)
  const pl=Math.sqrt(1-pan),pr=Math.sqrt(1+pan)
  const stability=n.stability??p.stability??.74
  const ext=Math.min(.18*RATE,Math.floor(s.frames*.08))
  const boundary=shot?s.frames-3:s.frames-Math.round(ext)
  let period=Math.round(Math.min(RATE*(2.18+random(seed+83)*.22),boundary*.66))
  let overlap=Math.round(Math.min(period*.38,(boundary-period)*.64,.37*RATE))
  let rho=0
  if(!shot&&!s.apex&&(dynamic||variation||links.inSlur||links.outSlur)){
    const loop=alignedLoop(s,boundary,period,overlap)
    period=loop.period;overlap=loop.overlap;rho=loop.rho
  }
  const swell=s.apex?gesture(s,pos0,end-start,n.crest??p.crest,speed0):null
  const reset=boundary-overlap
  check(shot||swell||pos0<boundary-overlap,'Move the sample offset before the sustaining loop in '+p.name+'.')
  const vib=n.vibrato??p.vibrato
  const motion=phraseVibrato(links.clock,p,n,(start+offset)/RATE,dur,Math.PI*random(member+619))
  let pos=pos0,loL=0,loR=0,peak=0,sum=0,looped=false,level=0,hi=1,dlevel=0,dhi=0,speed=speed0
  const strengthAt=u=>{
    const t=u*dur
    const touch=1-contact*.48*Math.exp(-t/.041)
    const pressure=shape(arc,u,1)
    const bowPressure=1+control*(.14*Math.sin(Math.PI*u)-.09*(2*u-1))
    const vowel=seat?.row?u+seat.vowelShift*4*u*(1-u):u
    const colour=shape(n.blend,vowel,vowel)
    const layerGain=n.second===undefined?1:second?swing(colour):swing(1-colour)
    const lifecycle=inhale?inhale((start+offset)/RATE+t):1
    return amp*pressure*bowPressure*touch*layerGain*gain(n.accent*Math.exp(-t/.092)+at(n.fader,t,0))*
      (dynamic?dynamic.scale(u):1)*lifecycle
  }
  const shine=u=>gain(shape(n.tone,u,0)-soften+
    (bow?(2.8+control*3)*(shape(arc,u,1)-1)+contact*5*Math.exp(-u*dur/.052):0)+
    (choir?clamp((s.root-n.p)*.46,-3.7,3.7)-2.7*(seat?.depth??0):0))
  level=strengthAt(0);hi=shine(0)
  for(let t=start;t<end;t++){
    const frame=t-start
    if(shot&&pos>=boundary)break
    if((frame&31)===0){
      const u=frame/(end-start),time=frame/RATE,next=Math.min(1,(frame+32)/(end-start))
      const slide=n.slide*(1-clamp(time/Math.min(.16,.46*dur),0,1))**2
      const buzz=motion?motion.at(time):vib*clamp((time-p.delay)/.23,0,1)*Math.sin(time*p.rate*Math.PI*2+.35*Math.sin(9*time)+voice)
      const contour=s.trace?shape(s.trace,(swell?swell.position:pos)/s.frames,0):0
      const entry=links.inSlur?slurCents(time/before,links.inInterval,links.inSlur,true):
        before&&control?control*links.slide*(1-clamp(time/(before+.036),0,1))**2:0
      const exit=links.outSlur?slurCents(1-(dur-time)/after,links.outInterval,links.outSlur,false):0
      const transition=entry+exit+(seat?.pitch?seat.pitch((t+offset)/RATE):0)
      speed=speed0*2**((cents+slide+transition+shape(n.bend,u,0)+buzz-stability*contour)/1200)
      dlevel=(strengthAt(next)-level)/32;dhi=(shine(next)-hi)/32
    }
    const j=Math.floor(pos),f=pos-j
    const cross=!shot&&pos>=reset
    let left,right
    if(swell){
      left=right=swell.read(frame,speed)
    }else if(cross){
      const amount=quarter*(pos-reset)/overlap
      const norm=rho?1/Math.sqrt(1+rho*Math.sin(2*amount)):1
      left=read(s.left,j,amount,j-period,f)*norm
      right=read(s.right,j,amount,j-period,f)*norm
      looped=true
    }else{
      left=cubic(s.left,j,f);right=cubic(s.right,j,f)
    }
    const final=shot?swing((boundary-pos)/Math.min(412,boundary*.05)):1
    const taper=swing(frame/(RATE*attack))*swing((end-1-t)/(RATE*Math.max(.003,release)))*final
    loL+=pole*(left-loL);loR+=pole*(right-loR)
    left=(loL+(left-loL)*hi)*level*taper;right=(loR+(right-loR)*hi)*level*taper
    const mid=(left+right)*.5,side=((left-right)*.5-mic.slope*mid)*mic.scale
    const a=(mid+side)*pl,b=(mid-side)*pr
    l[t]+=a;r[t]+=b
    if(wet){wet[0][t]+=a*hall;wet[1][t]+=b*hall}
    sum+=a*a+b*b;peak=Math.max(peak,Math.abs(a),Math.abs(b))
    pos+=speed
    if(!shot&&pos>=boundary)pos-=period
    level+=dlevel;hi+=dhi
  }
  const flags=[]
  if(!s.unpitched&&Math.abs(n.p-s.root)>(choir?6:4))flags.push('Large pitch shift')
  if(looped&&!choir)flags.push('Extended sustain')
  if((motion?.log.depth[1]??vib)>12&&s.spread>6)flags.push('Two vibratos')
  return {...(alignment?{alignment}:{}),...(seat?{singer:s.singer,seat:seat.pan}:{}),root:s.root,layer:s.layer??layer,source:s.source??p.voice+' '+s.root,offset:pos0/RATE,
    ...(seat?.row?{row:seat.row}:{}),
    ...(dynamic?{dynamics:dynamic.log}:{}),...(swell?{crest:n.crest??p.crest??s.apex,recordedCrest:s.apex}:{}),
    ...(links.inSlur?{slur:links.inSlur}:{}),...(motion?{vibratoMotion:motion.log}:{}),
    startFrame:start+offset,frames:end-start,attack,release,join:before,
    correction:-s.cents*p.calibration+drift,spread:s.spread,match:strength,attackTrim:trim,soften,looped,treble:s.treble,
    fundamental:s.fundamental,pickup:s.attack,micBalance:mic.balance,sideTrim:db(mic.scale),projection:mic.slope,
    peak:db(peak),rms:db(Math.sqrt(sum/Math.max(1,2*(end-start)))),flags}
}

export function playEvent(audio,wet,p,n,i,bank,offset=0,damp=Infinity,roster=null,clock=null,diction=null){
  const prev=p.notes[i-1],next=p.notes[i+1]
  const left=edge(p,prev,n),right=edge(p,n,next)
  const before=left?.length??0,after=right?.length??0
  const lag=((n.shift??0)+(p.shift??0))*.001
  const gap=after?0:Math.min(p.breath*.001,n.d*.4)
  const slide=prev?clamp((prev.p-n.p)*8,-28,28):0
  const startAt=n.t+lag-before/2+(left?.change??0)
  const ordinaryEnd=Math.min(damp,n.t+n.d+lag+after/2+(right?.change??0)-gap)
  const links={before,after,startAt,ordinaryEnd,offset,slide,clock,
    inSlur:before?(n.slur??p.slur??0):0,outSlur:after?(next.slur??p.slur??0):0,
    inInterval:before?n.p-prev.p:0,outInterval:after?next.p-n.p:0}
  const played=[]
  const rows=rowCount(p,n)
  const timing=n.unison??p.unison??0
  const mouths=n.onset||n.coda||timing?[]:null
  for(const layer of n.second===undefined?[n.layer]:[n.layer,n.second]){
    const voices=roster?.layers.get(layer)??cast(bank,p,n,i,layer,layer===n.layer)
    const count=Math.min(sectionSize(p,n),voices.length)
    for(let row=0;row<rows;row++)for(let k=0;k<count;k++){
      const voice=voices[(row*count+k)%voices.length]
      const chair=roster?.seats.get(voice.singer)
      const place=rows>1?placeRow(p,n,chair,k,count,row,rows):chair
      links.mouth=null
      if(mouths&&layer===n.layer){
        links.mouth=rows>1?place:{
          pan:chair?.pan??(count>1?(k/(count-1)-.5)*.78:0),lag:0,depth:0,send:n.send??1
        }
        mouths.push(links.mouth)
      }
      for(const member of dynamicSet(bank,p,n,voice,layer)){
        const info=instrument(audio,wet,p,n,member,layer,layer!==n.layer,k,count,i,links,place,bank)
        if(info)played.push(info)
      }
    }
  }
  const main=played[0]
  check(main,'Note falls outside its part. Reduce the timing offset for '+p.name+'.')
  const edges=n.onset||n.coda?articulate(audio,wet,p,n,i,played,mouths,offset,diction,random):null
  let coordination
  if(timing){
    // Count performed mouths, not one voice for every dynamic or vowel layer.
    const active=mouths.filter(m=>m.attackAt!==undefined)
    const range=times=>times.length?1000*(Math.max(...times)-Math.min(...times)):0
    coordination={amount:timing,voices:active.length,
      entrance:range(active.map(m=>m.attackAt)),release:range(active.map(m=>m.releaseAt))}
  }
  const flags=[...new Set(played.flatMap(x=>x.flags))]
  if(damp<n.t+n.d+lag-.00001)flags.push(p.voice==='harpsichord'?'Key released for repeated note':'Harp string damped before the next pluck')
  if(Math.max(...played.map(x=>x.peak))<-115&&n.g>0)flags.push('Silent take')
  if(!isShort(p.voice,n.layer)&&prev&&prev.t+prev.d>n.t+.012)flags.push('Overlapping players')
  // Leave the original timing anchor untouched for supportJoins. The first
  // sample can be nearly silent when a bow reaches the strongest layer.
  const strongest=played.reduce((a,b)=>b.rms>a.rms?b:a)
  const {source,root,correction,spread,match,micBalance,sideTrim,fundamental,treble,projection}=strongest
  const calibrationTake=played.length>1?{source,root,correction,spread,match,micBalance,sideTrim,fundamental,treble,projection}:null
  return {...main,p:n.p,t:n.t,d:n.d,flags,...(calibrationTake?{calibrationTake}:{}),
    ...(coordination?{coordination}:{}),
    ...(edges?{diction:edges}:{}),
    players:played.map(({source,root,startFrame,frames,correction,offset,singer,seat,layer,row,dynamics,crest,rms,peak})=>
    ({source,root,startFrame,frames,correction,offset,rms,peak,...(singer?{singer,seat,layer}:{}),
      ...(row?{row}:{}),...(dynamics?{dynamics}:{}),...(crest?{crest}:{})}))}
}
