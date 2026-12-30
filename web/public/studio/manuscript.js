// A compact, optional way to author an orchestra in beats. Reads data only.
// The result is always a regular Studio score. No embedded expressions,
// callbacks, file references, or additional processing are supported.
import {validate,check,lanes,shape} from './score.js'
const keys=(o,names,label)=>{
  check(o&&typeof o==='object'&&!Array.isArray(o),label+' must be an object.')
  const allowed=names.split(' ')
  for(const k of Object.keys(o))check(allowed.includes(k),'Unrecognized '+label+' field '+k+'.')
}
const round=x=>Math.round(x*1e7)/1e7
const number=(x,a,b,what)=>{
  check(Number.isFinite(x)&&x>=a&&x<=b,'Check '+what+'.')
  return x
}
// Linearly interpolate seconds per beat, then integrate exactly. All players
// see the same tempo changes, including the duration across a ritardando.
export function conductor(tempo,beats){
  number(beats,1,5000,'length in beats')
  check(Array.isArray(tempo)&&tempo.length>0&&tempo.length<=2048&&tempo[0][0]===0,'Start the tempo map at beat zero.')
  let prev=-1
  const anchors=tempo.map(entry=>{
    check(Array.isArray(entry)&&entry.length===2&&entry[0]>prev,'Keep tempo changes in order.')
    prev=number(entry[0],0,beats,'tempo position')
    return [prev,60/number(entry[1],15,400,'tempo')]
  })
  if(prev<beats)anchors.push([beats,anchors.at(-1)[1]])
  let seconds=0
  anchors[0].push(0)
  for(let i=1;i<anchors.length;i++){
    const a=anchors[i-1],b=anchors[i]
    seconds+=(b[0]-a[0])*(a[1]+b[1])/2
    b.push(seconds)
  }
  return beat=>{
    number(beat,0,beats+1e-5,'position in the tempo map')
    let i=0
    while(i+2<anchors.length&&anchors[i+1][0]<beat)i++
    const [t,v,at]=anchors[i],[end,to]=anchors[i+1],d=beat-t
    return round(at+v*d+(to-v)*.5*d*d/(end-t))
  }
}
function parsePattern(text){
  check(typeof text==='string'&&text.length<=60000,'Use a text phrase.')
  return text.trim().split(/\s+/).filter(t=>t!=='|').map(token=>{
    const parts=/^([A-Ga-gRr0-9#+b]+)(?:\/([0-9.]+))?(?:\*([0-9.]+))?(?:@(\d+))?(!?)$/.exec(token)
    check(parts,'Invalid note '+token+'.')
    const [,name,beats='1',gain='1',layer,accent]=parts
    const pitches=name==='r'||name==='R'?[]:name.split('+').map(key=>{
      const n=/^([a-gA-G])([#b]?)([1-7])$/.exec(key)
      check(n,'Use a note such as C#4 or Bb3. Found '+key+'.')
      return 12*(+n[3]+1)+'C D EF G A B'.indexOf(n[1].toUpperCase())+(n[2]==='#'?1:n[2]==='b'?-1:0)
    })
    check(pitches.length<=16,'Too many pitches in a chord.')
    return {pitches,beats:number(+beats,.02,300,'beat length'),gain:number(+gain,0,3,'strength'),
      layer:layer==null?null:+layer,accent:!!accent}
  })
}
function curves(obj,keys,clock){
  const result={...obj}
  for(const name of keys)if(result[name]!==undefined)
    result[name]=result[name].map(([beat,value])=>[clock(beat),value])
  return result
}
function conductorMix(raw,clock){
  const m=curves(raw,Object.keys(lanes.master),clock)
  if(m.eq)m.eq=m.eq.map(eq=>curves(eq,['mid','side','balance'],clock))
  if(m.buses)m.buses=Object.fromEntries(Object.entries(m.buses).map(([k,v])=>[k,curves(v,Object.keys(lanes.bus),clock)]))
  if(m.chain)m.chain=m.chain.map(s=>{
    const item=curves(s,Object.keys(lanes.stage),clock)
    if(s.start!=null)item.start=clock(s.start)
    if(s.end!=null)item.end=clock(s.end)
    return item
  })
  return m
}

export function readScore(source){
  if(source.format!=='composer-manuscript-1')return validate(source.production??source)
  keys(source,'format title beats tail tempo themes sections parts master','manuscript')
  const clock=conductor(source.tempo,source.beats)
  const duration=round(clock(source.beats)+number(source.tail??2,0,15,'room tail'))
  const parts=[],themes=new Map()
  const sections=(source.sections||[]).map(([beat,name])=>({t:clock(beat),name}))
  for(const [symbol,pattern] of Object.entries(source.themes??{})){
    check(/^[a-z0-9-]{1,48}$/i.test(symbol),'Use simple names for the themes.')
    themes.set(symbol,parsePattern(pattern))
  }
  check(Array.isArray(source.parts)&&source.parts.length<=64,'Choose up to 64 parts.')
  let events=0,total=0
  for(const part of source.parts){
    const {phrases,style={},...p}=part
    check(Array.isArray(phrases)&&phrases.length<=4096&&!('notes' in p),'Write the phrases for '+(p.name??p.voice)+'.')
    const notes=[]
    for(const phrase of phrases){
      try{
        check(Array.isArray(phrase)&&phrase.length>=3&&phrase.length<=4,'Write [beat, strength, notes, optional settings].')
        const [position,levels,spec,settings={}]=phrase
        const text=themes.get(spec)??parsePattern(spec)
        check((total+=text.length)<=64000,'Too many note and rest tokens.')
        const options={...style,...settings}
        const {transpose=0,gate=1,scale=1,roll=0,ring=0,repeat=1,step,shape:arc,
          stress=[1],nudge=0,edits={},...controls}=options
        number(roll,-.3,.3,'chord roll')
        number(ring,0,15,'ring time')
        number(scale,.05,16,'duration multiplier')
        number(nudge,-.6,.6,'placement')
        number(gate,.05,2,'gate')
        check(Number.isInteger(transpose)&&Math.abs(transpose)<=48,'Transpose by whole semitones.')
        check(Number.isInteger(repeat)&&repeat>=1&&repeat<=512,'Check repetition count.')
        const line=Array.isArray(levels)?levels:[levels]
        check(line.length>0&&line.length<=256&&line.every(v=>Number.isFinite(v)&&v>=0&&v<=2),'Check phrase strengths.')
        check(Array.isArray(stress)&&stress.length>0&&stress.every(v=>Number.isFinite(v)&&v>=0&&v<=3),'Check accents.')
        const len=text.reduce((v,n)=>v+n.beats*scale,0)
        const stride=step??len
        check(Number.isFinite(stride)&&stride>0&&text.length>0&&(total+=text.length*(repeat-1))<=64000,'Phrase is too large.')
        let index=0
        for(let rep=0;rep<repeat;rep++){
          let time=position+rep*stride
          for(const token of text){
            const start=clock(time),end=clock(time+token.beats*scale)
            const u=(time-position)/(len+stride*(repeat-1))
            const keys=roll<0?[...token.pitches].reverse():token.pitches
            for(const [key,pitch] of keys.entries()){
              const t=round(start+nudge+Math.abs(roll)*key)
              const d=round(Math.min(duration-t,(end-start)*gate+ring))
              const g=round(shape(line,u,1)*token.gain*stress[index%stress.length])
              const note={...controls,t,d,g,p:pitch+transpose}
              if(arc)note.shape=arc
              if(token.layer!=null)note.layer=token.layer
              if(token.accent)note.accent=(controls.accent??0)+2.6
              const update=edits[index]
              check(++events<=32000,'Too many played events.')
              notes.push(update?{...note,...update}:note)
              index++
            }
            time+=token.beats*scale
          }
        }
        check(Object.keys(edits).every(i=>/^\d+$/.test(i)&&Number(i)<index),'A note edit is out of range.')
      }catch(err){throw Error((p.name??p.voice)+' at beat '+phrase?.[0]+'. '+err.message)}
    }
    parts.push({...curves(p,Object.keys(lanes.part),clock),notes})
  }
  return validate({format:'composer-studio-score-1',title:source.title,duration,sections,parts,
    master:conductorMix(source.master??{},clock)})
}
