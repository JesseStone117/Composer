import {RATE,validate,check,db,at} from './score.js'
import {stereo,add,analyse,applyMap,bands,hop,convolve,image} from './dsp.js'
import {perform,seat} from './performance.js'
import {finish,measure,mixPart,planBalance,sameLevel} from './balance.js'

function masked(stats,plan){
  if(!plan.map.some(v=>v!==0))return stats
  return applyMap(stats,plan.map)
}
function tail(audio){
  const n=audio[0].length
  let last=0
  for(let i=n-2205;i<n;i++)last=Math.max(last,Math.abs(audio[0][i]),Math.abs(audio[1][i]))
  for(let j=0;j<2205;j++){
    const f=Math.sin(Math.PI*j/4410)**2
    audio[0][n-1-j]*=f;audio[1][n-1-j]*=f
  }
  return db(last)
}
export function render(raw,banks,{progress=()=>{},maps=false,stems=null,comparisons=true}={}){
  const score=validate(raw),m=score.master
  const n=Math.round(score.duration*RATE),solo=score.parts.some(p=>p.solo)
  const playing=score.parts.map(p=>!p.mute&&(!solo||p.solo))
  const tracks=score.parts.map((p,i)=>({index:i,p})).filter(({index})=>playing[index])
  const parts=tracks.map(x=>x.p)
  const dry=stereo(n),send=stereo(n),direct=stereo(n)
  const notes=[],stats=[],cache=[]
  const keep=n*parts.length<=5200000
  function performPart(i){
    const {index,p}=tracks[i]
    if(stems){
      const stem=stems[index]
      check(stem?.length===2&&stem.every(ch=>ch.length===n&&ch.every(Number.isFinite)),
        'Each part needs two finite channels of exactly the score duration.')
      return {audio:stem.map(ch=>ch.slice()),log:[]}
    }
    return perform(p,n,banks[p.voice])
  }
  for(let i=0;i<parts.length;i++){
    progress('Playing '+parts[i].name)
    const {audio,log}=performPart(i)
    seat(audio,parts[i])
    if(keep)cache.push(audio)
    add(dry,audio)
    stats.push(analyse(audio));notes.push(log)
  }
  progress('Checking harmonics and balance')
  const plan=parts.length?planBalance(parts,stats,m):[]
  stats.length=0
  const reports=[]
  for(let i=0;i<parts.length;i++){
    const audio=keep?cache[i]:seat(performPart(i).audio,parts[i])
    const fixed=masked(audio,plan[i])
    mixPart(fixed,parts[i],direct,send)
    reports.push({index:tracks[i].index,name:parts[i].name,notes:notes[i],...plan[i].diagnosis})
    cache[i]=null
  }
  progress('Placing the players')
  if(m.space&&parts.some(p=>p.send))add(direct,convolve(send,banks.hall,m))
  const endPeak=tail(direct)
  tail(dry)
  const print=image(direct,m)
  const wet=measure(direct)
  const master=print===direct&&comparisons?direct.map(x=>x.slice()):print
  const control=finish(master,m,print===direct?wet:measure(master))
  const result=measure(master)
  check(Number.isFinite(result.peak)&&Number.isFinite(result.lufs),'Non-finite master output.')
  const close=measure(dry)
  const warnings=[]
  if(control.maximum>2)warnings.push('Heavy peak control. Reduce the drive or the loudest attack.')
  if(endPeak+control.input+at(m.ride,score.duration-.05,0)>-43)
    warnings.push('The room is still sounding at the cut. Leave more tail or shorten the last note.')
  if(result.correlation<0&&result.peak>-90)warnings.push('Check mono playback. The two sides partially cancel.')
  if(Math.abs(result.balance)>4)warnings.push('Check the seating. One side is more than 4 dB louder.')
  if(result.peak<-90)warnings.push('Nothing audible. Check mute, solo and note levels.')
  const report={format:'composer-studio-report-1',rate:RATE,frames:n,
    parts:reports,dry:close,hall:wet,final:result,control,endPeak,warnings}
  if(maps)report.automation={hz:bands,hop,firstFrame:-hop,
    parts:plan.map(({map},i)=>({index:tracks[i].index,gains:Array.from(map,v=>Math.round(v*10000)/10000)}))}
  // One constant trim per take. Do not let louder automatically win.
  const target=Math.min(result.lufs,wet.lufs-.5-wet.peak,close.lufs-.5-close.peak)
  report.comparisonLevel=target
  if(!comparisons)return {master,report}
  return {master,report,dry:sameLevel(dry,close,target),hall:sameLevel(direct,wet,target)}
}
export const credits='VSCO 2 CE, Sam Gossner and Simon Dalzell, sample cutting by Elan Hickler (CC0). '+
  'Trimmed, filtered and resampled OpenAIR responses for convolution. Usina del Arte Symphony Hall, '+
  'www.untref.edu.ar, Leandro Rodiño, Alejandro Bidondo and Nahuel Cacavelos. '+
  'https://webfiles.york.ac.uk/OPENAIR/IRs/usina-del-arte-symphony-hall/ '+
  'CC BY 4.0 https://creativecommons.org/licenses/by/4.0/'
export function wave(audio,title){
  const n=audio[0].length
  const enc=new TextEncoder()
  const text=(key,value)=>{
    const bytes=enc.encode(value+'\0')
    const chunk=new Uint8Array(8+bytes.length+bytes.length%2)
    chunk.set(enc.encode(key))
    new DataView(chunk.buffer).setUint32(4,bytes.length,true)
    chunk.set(bytes,8)
    return chunk
  }
  const name=text('INAM',title),attr=text('ICMT',credits)
  const size=n*6,info=name.length+attr.length+4
  const buf=new ArrayBuffer(44+size+8+info),v=new DataView(buf),bytes=new Uint8Array(buf)
  const tag=(offset,s)=>bytes.set(enc.encode(s),offset)
  const word=(offset,x)=>v.setUint32(offset,x,true)
  tag(0,'RIFF');word(4,buf.byteLength-8);tag(8,'WAVEfmt ');word(16,16)
  v.setUint16(20,1,true);v.setUint16(22,2,true)
  word(24,RATE);word(28,RATE*6);v.setUint16(32,6,true);v.setUint16(34,24,true)
  tag(36,'data');word(40,size)
  let pos=44
  for(let i=0;i<n;i++)for(let ch=0;ch<2;ch++){
    const value=Math.min(8388607,Math.max(-8388608,Math.round(audio[ch][i]*8388608)))
    bytes[pos++]=value;bytes[pos++]=value>>8;bytes[pos++]=value>>16
  }
  tag(pos,'LIST');word(pos+4,info);tag(pos+8,'INFO')
  bytes.set(name,pos+12);bytes.set(attr,pos+12+name.length)
  return buf
}
