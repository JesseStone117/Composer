// Portable, data-only performance. All times are seconds, gain is dB unless marked.
import {sections as desks,allRoots,layerNames,layerSpec,groups,LIMIT,isChoir,singersOf,isViolin} from './sections.js'
import {matrixSpec,MIX_LIMIT} from './matrix.js'
export const RATE=44100
export const consonants={h:'Breath',s:'S',st:'St',t:'T',f:'F',p:'P',d:'D',g:'G'}
export const roots={
  violin:[55,60,64,67,69,72,76,79],harp:[38,41,45,48,52,55,59,62,65,69,72,76],
  flute:[60,64,69,72,76,81,84],oboe:[62,65,70],cello:[36,40,43,47,50,53,57,60,64,67],horn:[46,50,57,60],...allRoots
}
export const instruments={
  violin: {label:'Solo violin', lo:55, hi:89, attack:68, release:210, join:80, hp:128},
  harp:   {label:'Concert harp',lo:32, hi:86, attack:1, release:470, join:0, hp:35},
  flute:  {label:'Flute',lo:60, hi:85, attack:48, release:160, join:55, hp:148},
  cello:  {label:'Cello section',lo:35, hi:76, attack:95, release:245, join:95, hp:45},
  oboe:   {label:'Oboe',lo:58, hi:81, attack:36, release:130, join:47, hp:154},
  horn:   {label:'French horn',lo:39, hi:71, attack:85, release:230, join:75, hp:58},...desks
}
export const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
export const gain=dB=>Math.pow(10,dB/20)
export const db=x=>20*Math.log10(Math.max(1e-6,x))
export const fields={
  // [min, max, default] — these are also the editor's control limits
  part:{db:[-48,15,0], pan:[-1,1,0], width:[0,2,1], send:[0,1.4,.38], focus:[0,1,.5],
    warmth:[-8,8,0], air:[-10,8,0], pitch:[-100,100,0], calibration:[0,1,1],
    levelMatch:[0,1,.86], anchor:[0,1,.81], soften:[0,1,.4], join:[0,240], vibrato:[0,38,0],
    rate:[2,9,5.4], delay:[0,2,.28], attack:[0,1250], release:[0,2500], breath:[0,350,0],
    singers:[1,8],choirRows:[1,4],rowDepth:[0,1],diction:[0,1],unison:[0,1],
    maxShift:[0,12],scatter:[0,95],detune:[0,27],stability:[0,1],stagger:[0,1],seed:[0,65535],
    bow:[0,1],contact:[0,1],shift:[-120,120],attackMatch:[0,1],support:[0,1],roster:[0,1],register:[0,2],align:[0,1],
    dynamicSpan:[0,36],bowLink:[0,1],slur:[0,1],variation:[0,1],breathCycle:[0,24],crest:[.12,.88]},
  note:{p:[24,100], t:[0,360], d:[.04,360], g:[0,2,.65], cents:[-100,100,0],
    take:[0,100,0], layer:[0,15,0],sample:[0,256],second:[0,15],pan:[-1,1],send:[0,2],shift:[-120,120],
    bow:[0,1],contact:[0,1],singers:[1,8],diction:[0,1],unison:[0,1],stability:[0,1],handoff:[-160,160],support:[0,1],align:[0,1],
     offset:[0,4,0], slide:[-200,200,0], accent:[-9,9,0],
    attack:[0,1250], release:[0,2500], join:[0,240], vibrato:[0,38],bowLink:[0,1],slur:[0,1],crest:[.12,.88]},
  bus:{db:[-48,15,0],pan:[-1,1,0],width:[0,2,1],send:[0,2,1],air:[-12,12,0],warmth:[-12,12,0]},
  stage:{hz:[25,19000,1400],q:[.05,24,.8],window:[256,65536,4096],amount:[0,2,1],
    threshold:[-96,0,-30],start:[0,360,0],end:[0,360],fade:[0,10,.12]},
  master:{space:[0,1.6,.78], decay:[.2,1.2,.93], preDelay:[0,135,8],
    clarity:[0,1,.55], tame:[0,1,.56], compression:[0,1,.2], bassMono:[0,1,.45],
    width:[0,1.6,1], tone:[-5,5,0], ceiling:[-9,-.5,-1.6], drive:[-18,12,0],
    target:[-32,-12,-18]}
}
export const lanes={
  stage:{mid:[-24,18,0],side:[-24,18,0],balance:[-18,18,0]},
  bus:{ride:[-30,12,0],colour:[-9,9,0],move:[-1,1,0],depth:[0,2,1],spread:[0,2,1]},
  part:{ride:[-30,12,0], colour:[-9,9,0], move:[-1,1,0], depth:[0,2,1], priority:[0,1,.5], intensity:[0,1,.5],
    vibratoDepth:[0,38,0],vibratoRate:[2,9,5.4]},
  master:{ride:[-96,12,0], colour:[-9,9,0], spread:[0,2,1], move:[-1,1,0]}
}
export function check(ok,error){if(!ok)throw Error(error)}
function object(x,keys,where){
  check(x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k)),
    'Check the fields in '+where+'.')
}
function label(x,n){
  check(typeof x==='string'&&x.trim()&&x.length<=n,'Choose a name of 1–'+n+' characters.')
  return x
}
function number(v,min,max,what){
  check(Number.isFinite(v)&&v>=min&&v<=max,what+' must be between '+min+' and '+max+'.')
  return v
}
function settings(kind,x,extras=[],fallback={}){
  const bounds=fields[kind]
  object(x,[...Object.keys(bounds),...Object.keys(lanes[kind]||{}),...extras],kind)
  const result={}
  for(const [name,[lo,hi,base]] of Object.entries(bounds)){
    let v=x[name]===undefined?(base??fallback[name]):x[name]
    if(v!==undefined)result[name]=number(v,lo,hi,name)
  }
  return result
}
function curve(points,lo,hi,duration,name){
  check(Array.isArray(points)&&points.length>0&&points.length<=4096,'Invalid '+name+' curve.')
  let last=-1
  return points.map(pt=>{
    check(Array.isArray(pt)&&pt.length===2&&pt[0]>last,'Order the '+name+' points by time.')
    last=number(pt[0],0,duration,'Time')
    return [last,number(pt[1],lo,hi,name)]
  })
}
function automation(kind,x,duration){
  const result={}
  for(const [key,[lo,hi]] of Object.entries(lanes[kind])){
    if(x[key]!==undefined)result[key]=curve(x[key],lo,hi,duration,key)
  }
  return result
}
function note(e,duration){
  const n=settings('note',e,['shape','bend','tone','blend','intensity','fader','lead','onset','coda'])
  for(const key of ['onset','coda'])if(e[key]!==undefined){
    check(typeof e[key]==='string'&&Object.hasOwn(consonants,e[key]),'Choose an available choir consonant.')
    n[key]=e[key]
  }
  check(Number.isInteger(n.p)&&Number.isInteger(n.take)&&Number.isInteger(n.layer)&&Number.isFinite(n.t+n.d)&&
    n.t+n.d<=duration+1e-5,'Keep each note inside the piece and use a whole MIDI pitch.')
  if(e.lead!==undefined){
    check(typeof e.lead==='boolean','Use a switch to mark the lead.')
    n.lead=e.lead
  }
  if(e.fader!==undefined)n.fader=curve(e.fader,-72,18,n.d,'Note fader')
  for(const [name,lo,hi] of [['blend',0,1],['intensity',0,1],['shape',0,3],['bend',-1200,1200],['tone',-12,12]]){
    if(e[name]===undefined)continue
    check(Array.isArray(e[name])&&e[name].length>=2&&e[name].length<=64,'Use 2–64 values for '+name+'.')
    n[name]=e[name].map(v=>number(v,lo,hi,name))
  }
  return n
}
function performanceFields(obj,v){
  check(isChoir(v)||(!obj.onset&&!obj.coda&&obj.diction==null),'Use diction on choir parts only.')
  check(isChoir(v)||obj.unison==null,'Use unison timing on choir parts only.')
  check(obj.crest==null||v==='choirrise','Choose the recorded swells choir to move a peak.')
  check(obj.breathCycle==null||(isChoir(v)&&!layerSpec(v,0)?.shot),'Choose a sustained choir for staggered breaths.')
  check(obj.bowLink==null||isViolin(v),'Choose a violin for recorded legato.')
}
export function part(x,duration){
  check(x&&Object.hasOwn(instruments,x.voice),'Choose an instrument from the Studio bank.')
  const def=instruments[x.voice]
  const p=settings('part',x,['name','voice','notes','mute','solo','bus','singer'],def)
  if(x.bus!==undefined){
    check(typeof x.bus==='string'&&Object.hasOwn(groups,x.bus),'Choose a section bus.')
    p.bus=x.bus
  }
  performanceFields(p,x.voice)
  if(p.register!==undefined)check(isChoir(x.voice)&&Number.isInteger(p.register),'Select a choir register.')
  if(p.roster!==undefined)check(isChoir(x.voice)&&Number.isInteger(p.roster),'Use phrase casting for the choir only.')
  if(p.choirRows!==undefined||p.rowDepth!==undefined)check(isChoir(x.voice),'Use rows of singers for choir parts only.')
  if(x.singer!==undefined){
    check(singersOf(x.voice,p.register).includes(x.singer),'Choose a singer in this voice range.')
    p.singer=x.singer
  }
  for(const k of ['seed','singers','choirRows','maxShift'])if(p[k]!=null)check(Number.isInteger(p[k]),'Use a whole value for '+k+'.')
  check(Array.isArray(x.notes)&&x.notes.length<=8000,'Too many notes in one part.')
  for(const k of ['mute','solo'])check(x[k]===undefined||typeof x[k]==='boolean','Invalid part switch.')
  const notes=x.notes.map(e=>note(e,duration)).sort((a,b)=>a.t-b.t)
  const layers=layerNames(x.voice)
  for(const n of notes){
    performanceFields(n,x.voice)
    const spec=layerSpec(x.voice,n.layer)
    check(n.layer<layers.length,'Select an available articulation.')
    check(!n.take||(spec?.roots??roots[x.voice]).includes(n.take),'Select an available recorded pitch.')
    if(n.singers!=null)check(Number.isInteger(n.singers),'Choose a whole singer count.')
    if(n.sample!=null){
      check(Number.isInteger(n.sample)&&n.sample<=(spec?.takes.length??0),'Select a valid recorded sample.')
      check(!n.sample||!n.take,'Choose a specific sample or pitch.')
    }
    check(n.second===undefined||(Number.isInteger(n.second)&&n.second<layers.length&&n.second!==n.layer),
      'Choose a different second articulation.')
    check(!n.blend||n.second!==undefined,'Select a second articulation to blend.')
  }
  return {...p,...automation('part',x,duration),voice:x.voice,name:label(x.name??def.label,48),
    mute:x.mute??false,solo:x.solo??false,notes}
}
export const modes={tone:'Tone',attack:'Attack',body:'Sustain',loud:'Above threshold',quiet:'Below threshold',
  resonance:'Resonance',grid:'Frequency map',follow:'Adaptive map'}
export const followers={
  partials:'Prominent harmonics',sustain:'Sustained sound',attack:'Bow & attack',
  tail:'Releases',level:'Level rider',image:'Width & balance'
}
export const followLimits={bands:[1,32769,96],depth:[-12,12,-1.5],memory:[8,1800,150],
  floor:[-114,-24,-85],sensitivity:[1,24,8],width:[-36,6,-9]}
function strategy(raw,w){
  const x=raw===undefined?{}:raw
  object(x,['kind','scale','full',...Object.keys(followLimits)],'the adaptive map')
  const {kind='partials',scale='ear',full=false}=x
  check(typeof kind==='string'&&Object.hasOwn(followers,kind)&&['ear','linear'].includes(scale)&&
    typeof full==='boolean','Check the adaptive map controls.')
  const result={kind,scale,full}
  for(const [key,[lo,hi,def]] of Object.entries(followLimits)){
    result[key]=number(x[key]===undefined?def:x[key],lo,hi,key)
  }
  check(Number.isInteger(result.bands)&&result.bands<=w/2+1,'Choose at most one band per frequency bin.')
  check(kind!=='partials'||result.bands>=3,'Use at least three bands to compare neighbouring harmonics.')
  return result
}
export function bus(raw,duration){
  const b=settings('bus',raw,['mute','solo'])
  for(const k of ['mute','solo']){
    check(raw[k]===undefined||typeof raw[k]==='boolean','Invalid group switch.')
    b[k]=raw[k]??false
  }
  return {...b,...automation('bus',raw,duration)}
}
function grid(raw,goals=false){
  object(raw,['times','hz','values'],'the mix map')
  const axis=(v,limit,max)=>{
    check(Array.isArray(v)&&v.length>=1&&v.length<=limit,'Check map dimensions.')
    return v.map((x,i)=>{
      check(!i||x>v[i-1],'Sort map points in increasing order.')
      return number(x,0,max,'Map axis')
    })
  }
  const times=axis(raw.times,65536,360),hz=axis(raw.hz,8192,RATE/2)
  const cells=times.length*hz.length,values=raw.values
  check(Array.isArray(values)&&(values.length===cells||!goals&&values.length===cells*3)&&values.length<=2000000,
    'Provide one gain or three gains per time and frequency.')
  return {times,hz,values:values.map(x=>goals?number(x,-110,0,'Target level'):number(x,-80,36,'Map gain'))}
}
export function stage(x,duration){
  const item=settings('stage',x,['name','mode','scope','linked','bypass','map','matrix','precision','follow','goals'],{end:duration})
  check(item.start<item.end&&item.end<=duration&&item.window%8===0,'Check stage times and use an FFT window divisible by eight.')
  const {mode='tone',scope='master',linked=true,bypass=false}=x
  check(typeof mode==='string'&&Object.hasOwn(modes,mode)&&typeof scope==='string'&&
    (scope==='master'||scope==='room'||Object.hasOwn(groups,scope))&&typeof linked==='boolean'&&typeof bypass==='boolean',
    'Check the mix stage type and routing.')
  const matrix=x.matrix!==undefined,adaptive=mode==='follow'
  check(Number(x.map!==undefined)+Number(matrix)===Number(mode==='grid'),'Use exactly one map for a frequency map stage.')
  check(adaptive||x.follow===undefined,'Choose an adaptive map to use a follower.')
  if(x.precision!==undefined)check(mode==='grid'&&typeof x.precision==='boolean'&&(!matrix||x.precision),
    'Dense maps require precision processing.')
  if(x.goals!==undefined){
    check(adaptive&&x.follow?.kind==='level','Only a level rider uses band targets.')
    item.goals=grid(x.goals,true)
  }
  if(adaptive&&x.follow?.kind==='image')check(!linked,'Separate the centre and sides for image correction.')
  return {...item,name:label(x.name??modes[mode],48),mode,scope,linked,bypass,...automation('stage',x,duration),
    ...(x.map!==undefined?{map:grid(x.map)}:{}),...(matrix?{matrix:matrixSpec(x.matrix)}:{}),
    ...(x.precision!==undefined?{precision:x.precision}:{}),...(adaptive?{follow:strategy(x.follow,item.window)}:{})}
}
export function validate(x){
  object(x,['format','title','duration','parts','master','sections'],'the performance')
  check(x.format==='composer-studio-score-1','Choose a Composer Studio score.')
  const duration=number(x.duration,1,360,'Duration')
  check(Array.isArray(x.parts)&&x.parts.length>=1&&x.parts.length<=LIMIT,'Use 1 to '+LIMIT+' parts.')
  const parts=x.parts.map(p=>part(p,duration))
  const seconds=parts.reduce((sum,p)=>p.notes.reduce((a,n)=>a+(n.d+.25)*(p.choirRows??1),sum),0)
  check(seconds<=24000&&parts.reduce((n,p)=>n+p.notes.length,0)<=32000,'Split this performance into movements.')
  const m=x.master===undefined?{}:x.master
  const master={...settings('master',m,['eq','buses','chain']),...automation('master',m,duration)}
  if(m.buses!==undefined){
    object(m.buses,Object.keys(groups),'the mixer')
    master.buses=Object.fromEntries(Object.entries(m.buses).map(([k,v])=>[k,bus(v,duration)]))
  }
  if(m.chain!==undefined){
    check(Array.isArray(m.chain)&&m.chain.length<=64,'Use at most 64 mix stages.')
    master.chain=m.chain.map(item=>stage(item,duration))
    // Keep ordinary JSON small enough to edit. Large numeric assets live in
    // the portable project and are opened independently, one stage at a time.
    const inline=master.chain.reduce((n,f)=>n+(f.map?.values.length??f.goals?.values.length??0),0)
    check(inline<=4000000,'Store large maps as dense maps before adding more inline values.')
    const dense=master.chain.reduce((n,{matrix:m})=>n+(m?m.rows*m.bands*m.channels:0),0)
    check(dense+inline<=MIX_LIMIT,'Dense maps exceed the project limit.')
  }
  if(m.eq!==undefined){
    check(Array.isArray(m.eq)&&m.eq.length<=32,'Use up to 32 EQ bands.')
    master.eq=m.eq.map(eq=>{
      object(eq,['hz','q','mid','side','balance'],'the equalizer')
      const band={hz:number(eq.hz,25,19000,'Frequency'),q:number(eq.q,.25,12,'Bandwidth')}
      for(const name of ['mid','side','balance']){
        if(eq[name]!==undefined)band[name]=curve(eq[name],-12,12,duration,name)
      }
      return band
    })
  }
  const sections=x.sections===undefined?[]:x.sections
  check(Array.isArray(sections)&&sections.length<=256,'Too many phrases.')
  return {format:x.format,title:label(x.title,72),duration,parts,master,
    sections:sections.map(s=>{
      object(s,['t','name'],'a phrase')
      check(s.t<duration,'Place the phrase within the piece.')
      return {t:number(s.t,0,duration,'Phrase'),name:label(s.name,60)}
    }).sort((a,b)=>a.t-b.t)}
}

export function blank(title='Untitled',duration=20){
  return validate({format:'composer-studio-score-1',title,duration,parts:[{voice:'violin',notes:[]}]})
}
export function editHistory(data){
  if(!data)return null
  object(data,['original','past','future'],'Studio history')
  const stack=list=>{
    check(Array.isArray(list)&&list.length<=50,'Invalid Studio history length.')
    return list.map(entry=>{
      object(entry,['json','pi','ni'],'an edit')
      check(typeof entry.json==='string'&&Number.isInteger(entry.pi)&&Number.isInteger(entry.ni),'Invalid Studio edit.')
      return {json:JSON.stringify(validate(JSON.parse(entry.json))),pi:entry.pi,ni:entry.ni}
    })
  }
  return {original:validate(data.original),past:stack(data.past),future:stack(data.future)}
}
export function fromLead(title,duration,notes,voice='violin'){
  const p=blank(title,duration)
  p.parts=[{voice,notes:notes.map(n=>({p:n.p,t:n.t,d:n.d,...(n.dynamics?{shape:n.dynamics}:{})}))}]
  return validate(p)
}
export function toScore(raw){
  const production=validate(raw)
  const {title,duration,sections,parts}=production
  const orchestra=parts.map(({name,notes},i)=>({id:'part-'+(i+1),name,
    notes:notes.map(({t,d,p,g})=>({t,d,p,g}))})).filter(p=>p.notes.length)
  // Marked notes follow the tune across desks. The separate melody view
  // remains monophonic. Leave every recorded part and its timing intact.
  const marked=parts.flatMap(p=>p.notes.filter(n=>n.lead).map(n=>({...n,part:p.name})))
  marked.sort((a,b)=>a.t-b.t)
  const line=marked.length?marked:orchestra[0]?.notes??[]
  const notes=[]
  for(const {t,d,p,part} of line){
    if(p<36||p>93||d<.08)continue
    const previous=notes.at(-1)
    if(previous&&t<previous.t+previous.d-.00001){
      // A marked entrance takes precedence over the ringing tail of a
      // previous lead. Shorten only the independent melody copy. Keep
      // the first playable voice of a chord or unmarked accompaniment.
      const gap=t-previous.t
      if(!marked.length||gap<.08-1e-10)continue
      previous.d=Math.max(.08,gap)
    }
    notes.push({t,d,p,part:(part??orchestra[0].name).slice(0,40)})
  }
  return {title,duration,sections,notes,production,...(orchestra.length?{orchestra}:{})}
}
export function at(curve,t,otherwise){
  if(!curve)return otherwise
  if(t<=curve[0][0])return curve[0][1]
  const last=curve.length-1
  if(t>=curve[last][0])return curve[last][1]
  let i=0,j=last
  while(j-i>1){
    const k=(i+j)>>1
    if(curve[k][0]<=t)i=k
    else j=k
  }
  const f=(t-curve[i][0])/(curve[j][0]-curve[i][0])
  return curve[i][1]+f*(curve[j][1]-curve[i][1])
}
export function shape(a,t,fallback){
  if(!a)return fallback
  const p=clamp(t,0,1)*(a.length-1),i=Math.floor(p)
  return a[i]+(p-i)*((a[i+1]??a[i])-a[i])
}
