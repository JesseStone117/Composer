// Measure dry performer joins. These figures describe level and casting only.
// The read-only audit uses the stock player, never a target waveform.
import {readFileSync} from 'node:fs'
import {readScore} from './web/public/studio/manuscript.js'
import {RATE,check} from './web/public/studio/score.js'
import {unpack,perform} from './web/public/studio/performance.js'
import {isBow} from './web/public/studio/sections.js'
const [file]=process.argv.slice(2)
check(file,'Pass a Studio score or manuscript JSON file.')
const source=readScore(JSON.parse(readFileSync(file,'utf8')))
const banks={},summary={bow:[],choir:[]}
const db=x=>10*Math.log10(Math.max(1e-15,x))
const mean=a=>a.length?a.reduce((v,w)=>v+w,0)/a.length:null
const q90=x=>x.length?x.slice().sort((a,b)=>a-b)[Math.round((x.length-1)*.9)]:null
let matched=0,possible=0,relocated=0,links=0,adjusted=0
const shifts=[]
for(const p of source.parts){
  const choir=p.voice==='choir'
  if(!p.notes.length||!isBow(p.voice)&&!choir)continue
  const asset=new URL('./web/public/studio/'+p.voice+'.bin',import.meta.url)
  const bank=banks[p.voice]??=unpack(Uint8Array.from(readFileSync(asset)).buffer,p.voice)
  const {audio,log}=perform(p,Math.round(RATE*source.duration),bank)
  const energy=(start,seconds)=>{
    const a=Math.round(start*RATE),z=Math.round((start+seconds)*RATE)
    if(a<0||z>audio[0].length||z===a)return -Infinity
    let total=0
    for(const signal of audio)for(let j=a;j<z;j++)total+=signal[j]**2
    return db(total/((z-a)*2))
  }
  // Look at the dominant vowel on either side of a blend. Preserve the
  // original player ordering when measuring legacy takes without seats.
  const info=(item,n,head)=>{
    const x=n.blend??[0,1],layer=(head?x[0]:x.at(-1))>=.5&&n.second!==undefined?n.second:n.layer
    const players=item.players.filter(v=>bank.some(t=>t.source===v.source&&t.layer===layer))
    return players.map((v,j)=>[v.singer??bank.find(t=>t.source===v.source).singer,
      v.seat??(players.length===1?0:(j/(players.length-1)-.5)*.78),Math.abs(v.root-n.p)])
  }
  for(let i=1;i<log.length;i++){
    const event=log[i]
    if(!event.join)continue
    if(event.connection?.correction)adjusted++
    const a=p.notes[i-1],b=p.notes[i],d=event.join
    const t=event.startFrame===undefined?b.t:event.startFrame/RATE+d*.5
    if(choir){
      const l=info(log[i-1],a,false),r=info(event,b,true)
      possible+=Math.min(l.length,r.length)
      links++
      for(const [s,seat,shift] of r){
        const prior=l.find(v=>v[0]===s)
        if(prior){
          matched++
          if(Math.abs(seat-prior[1])>.001)relocated++
        }
        shifts.push(shift)
      }
    }
    if(Math.min(a.d,b.d)<.175||!b.g||!a.g||d<.04)continue
    const m=Math.min(.06,d*.42)
    const mid=energy(t-m/2,m)
    const before=energy(t-d*.5-.061,.055),after=energy(t+d*.5+.006,.055)
    if(Math.min(before,after)<-77||!Number.isFinite(mid))continue
    summary[choir?'choir':'bow'].push(mid-.5*(before+after))
  }
}
const report={adjusted,casting:{links,matched,possible,relocated,meanShiftSemitones:mean(shifts)}}
for(const [key,v] of Object.entries(summary)){
  const x=v.map(Math.abs)
  report[key]={joins:v.length,meanAbsDb:mean(x),p90AbsDb:q90(x),dipsOver4Db:v.filter(d=>d<-4).length,
    risesOver4Db:v.filter(d=>d>4).length}
}
console.log(JSON.stringify(report,null,2))
