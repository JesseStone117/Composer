import {RATE,validate,check,db,at,gain} from './score.js'
import {add,bands,hop,convolve,image} from './dsp.js'
import {finish,measure,sameLevel} from './balance.js'
import {ensemble} from './ensemble.js'
import {rehearse} from './rehearsal.js'
import {isChoir} from './sections.js'
import {processChain} from './console.js'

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
export function render(raw,banks,{progress=()=>{},maps=false,stems=null,comparisons=true,matrices=null,capture=null,rehearsal=null}={}){
  const full=validate(raw)
  if(rehearsal)check(!stems&&!capture&&Number.isFinite(rehearsal.cursor)&&
    Number.isFinite(rehearsal.seconds)&&rehearsal.seconds>=1,'Choose a valid rehearsal interval.')
  const {project:score,context}=rehearsal?rehearse(full,rehearsal.cursor,rehearsal.seconds):{project:full}
  const m=score.master
  const n=Math.round(score.duration*RATE),chain=[]
  const assets={matrices,capture,context}
  const {parts,tracks,plan,dry,send,direct,reports}=ensemble(score,banks,stems,progress,maps,chain,assets)
  progress('Placing the players')
  if(m.space&&parts.some(p=>p.send))
    add(direct,processChain(convolve(send,banks.hall,m),m,'room',chain,progress,assets))
  const endPeak=tail(direct)
  tail(dry)
  const print=image(direct,m)
  const wet=measure(direct)
  const master=print===direct&&comparisons?direct.map(x=>x.slice()):print
  processChain(master,m,'master',chain,progress,assets)
  const control=finish(master,m,print===direct&&!m.chain?.length?wet:measure(master))
  const result=measure(master)
  check(Number.isFinite(result.peak)&&Number.isFinite(result.lufs),'Non-finite master output.')
  const close=measure(dry)
  const warnings=[]
  if(control.maximum>2)warnings.push('Heavy peak control. Reduce the drive or the loudest attack.')
  const tailWarning=endPeak+control.input+at(m.ride,score.duration-.05,0)>-43
  if(tailWarning)
    warnings.push('The room is still sounding at the cut. Leave more tail or shorten the last note.')
  if(result.correlation<0&&result.peak>-90)warnings.push('Check mono playback. The two sides partially cancel.')
  if(Math.abs(result.balance)>4)warnings.push('Check the seating. One side is more than 4 dB louder.')
  if(result.peak<-90)warnings.push('Nothing audible. Check mute, solo and note levels.')
  const report={format:'composer-studio-report-1',rate:RATE,frames:n,
    parts:reports,chain,source:stems?'external stems':'score and instrument banks',dry:close,hall:wet,final:result,control,endPeak,tailWarning,warnings}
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
const keyCredits=' English harpsichord, Versilian Community Sample Library, Versilian Studios LLC (CC0). https://github.com/sgossner/VCSL'
const bellCredits=' Tubular Bells 1, trimmed individual strikes from the Versilian Community Sample Library, Versilian Studios LLC (CC0). https://github.com/sgossner/VCSL'
const consonantCredits=' Unvoiced consonants isolated from Speech Commands by Pete Warden and contributors, CC BY 4.0. https://research.google/blog/launching-the-speech-commands-dataset/'
export const vocalCredits=' Vocals from isolated long vowels in VocalSet, Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo, '+
  'https://zenodo.org/records/1442513 · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/. Cropped, retuned and layered.'
// Keep the score and take choices fixed during the comparison. Only the
// ordered processing stages change. Bypassed assets need not be loaded.
export function stagesOff(score){
  return {...score,master:{...score.master,chain:[]}}
}

// One gain for each complete take. The player and hall signals already
// have the initial loudness trim, so only the shared safety trim applies.
export function listeningGains(report,before){
  const {comparisonLevel:initial,final}=report
  const target=before?Math.min(initial,before.lufs-.5-before.peak):initial
  return {target,master:gain(target-final.lufs),dry:gain(target-initial),hall:gain(target-initial),
    before:before?gain(target-before.lufs):null}
}

export function matchedWave(signal,score,key,levels){
  check((key==='master'||key==='before')&&levels.before!==null,'Prepare both versions first.')
  const label=key==='before'?'Stages off':'Stages on'
  return wave(signal,score.title+' · '+label+' · matched',score,levels[key])
}

export function wave(audio,title,score,level=1){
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
  const parts=score?.parts??[]
  const vocals=parts.some(p=>p.voice==='choirbelt')?
    vocalCredits.replace('long vowels','vowels including belted exercise notes'):vocalCredits
  const name=text('INAM',title),attr=text('ICMT',credits+(parts.some(p=>isChoir(p.voice))?vocals:'')+
    (parts.some(p=>p.voice==='harpsichord')?keyCredits:'')+
    (parts.some(p=>p.voice==='tubular')?bellCredits:'')+
    (parts.some(p=>p.notes.some(n=>n.onset&&n.onset!=='h'||n.coda&&n.coda!=='h'))?consonantCredits:''))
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
    const sample=level===1?audio[ch][i]:Math.fround(audio[ch][i]*level)
    const value=Math.min(8388607,Math.max(-8388608,Math.round(sample*8388608)))
    bytes[pos++]=value;bytes[pos++]=value>>8;bytes[pos++]=value>>16
  }
  tag(pos,'LIST');word(pos+4,info);tag(pos+8,'INFO')
  bytes.set(name,pos+12);bytes.set(attr,pos+12+name.length)
  return buf
}
