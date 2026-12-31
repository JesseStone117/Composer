// Align sparse sections to the same STFT clock. An empty bar must cost
// neither two FFT passes nor a full stereo buffer for every desk.
import {RATE,at,clamp,gain,check,db} from './score.js'
import {groupFor} from './sections.js'
import {bands,hop,frameCount,analyse,applyMap,add,stereo} from './dsp.js'
import {perform,seat} from './performance.js'
import {planBalance,mixPart} from './balance.js'
import {processChain} from './console.js'

export function slices(p,n){
  const spans=[]
  for(let i=0;i<p.notes.length;i++){
    const {t,d}=p.notes[i]
    // Cover a full handoff, player offsets, filter ringing and window skirts.
    const start=Math.max(0,Math.floor((t-.6)*RATE/hop)*hop)
    const end=Math.min(n,Math.ceil((t+d+.67)*RATE/hop)*hop)
    const prev=spans.at(-1)
    if(prev&&start<=prev.end+5*hop){
      prev.end=Math.max(prev.end,end);prev.last=i+1
    }else spans.push({offset:start,end,first:i,last:i+1})
  }
  return spans
}

function play(p,span,bank,stem){
  const {offset,end}=span
  let data
  if(stem){
    check(stem.length===2&&stem.every(c=>c.length===end&&c.every(Number.isFinite)),
      'A stem must match the stereo performance clock.')
    data={audio:stem.map(c=>c.slice()),log:[]}
  }else data=perform(p,end-offset,bank,span)
  seat(data.audio,p,offset)
  if(data.wet)seat(data.wet,p,offset)
  return data
}

function analysePart(index,p,spans,n,dry,cache,bank,stem){
  const count=frameCount(n),energy=new Float32Array(count*bands.length)
  const peak=new Float32Array(energy.length),power=new Float32Array(count)
  const notes=[]
  let level=0
  for(const span of spans){
    const data=play(p,span,bank,stem)
    notes.push(...data.log)
    const k=span.offset/hop,measured=analyse(data.audio)
    energy.set(measured.energy,k*bands.length)
    peak.set(measured.peak,k*bands.length)
    power.set(measured.power,k)
    for(let c=0;c<2;c++){
      const signal=data.audio[c]
      for(let j=0;j<signal.length;j++){
        dry[c][j+span.offset]+=signal[j]
        level=Math.max(level,Math.abs(signal[j]))
      }
    }
    const cost=(data.wet?16:8)*(span.end-span.offset)
    if(cache.remaining>cost){
      span.cache=data
      cache.remaining-=cost
    }
  }
  return {index,notes,peakDb:db(level),stats:{count,energy,power,peak}}
}

// Bus settings apply to close microphones and hall sends, preserving the
// individual depth and send ratios. Inserts follow the direct section sum.
function strip(audio,b,origin){
  if(!b)return
  const [l,r]=audio
  const air=1-Math.exp(-2*Math.PI*2400/RATE),body=1-Math.exp(-2*Math.PI*330/RATE)
  const warm=gain(b.warmth)-1
  const settings=i=>{
    const t=(i+origin)/RATE
    const amp=gain(b.db+at(b.ride,t,0))
    const pan=clamp(b.pan+at(b.move,t,0),-1,1)
    return [amp*Math.sqrt(1-pan),amp*Math.sqrt(1+pan),gain(b.air+at(b.colour,t,0))-1,b.width*at(b.spread,t,1)]
  }
  let [L,R,H,W]=settings(0)
  let x=0,y=0,u=0,v=0
  for(let i=0;i<l.length;i+=128){
    const next=settings(i+128)
    const dl=(next[0]-L)/128,dr=(next[1]-R)/128,dh=(next[2]-H)/128,dw=(next[3]-W)/128
    for(let j=i;j<Math.min(l.length,i+128);j++){
      x+=air*(l[j]-x);y+=air*(r[j]-y)
      u+=body*(l[j]-u);v+=body*(r[j]-v)
      const a=l[j]+H*(l[j]-x)+warm*u,b=r[j]+H*(r[j]-y)+warm*v
      const mid=(a+b)*.5,side=(a-b)*.5*W
      l[j]=(mid+side)*L;r[j]=(mid-side)*R
      L+=dl;R+=dr;H+=dh;W+=dw
    }
  }
}

export function ensemble(score,banks,stems,progress,maps,chain,assets){
  const n=Math.round(score.duration*RATE),m=score.master
  const solo=score.parts.some(p=>p.solo)
  const sectionSolo=Object.values(m.buses||{}).some(b=>b.solo)
  const tracks=[]
  const whole=stems||n*score.parts.length<=5200000
  for(const [index,p] of score.parts.entries()){
    const key=groupFor(p),b=m.buses?.[key]
    if(p.mute||solo&&!p.solo||b?.mute||sectionSolo&&!b?.solo)continue
    const spans=whole?[{offset:0,end:n}]:slices(p,n)
    for(const span of spans){
      if(assets?.context)span.context=assets.context[index]
      if(banks?.bowlinks)span.links=banks.bowlinks
      if(banks?.diction)span.diction=banks.diction
    }
    tracks.push({key,p,b,index,spans})
  }
  const dry=stereo(n),send=stereo(n),direct=stereo(n)
  const cache={remaining:110*1024*1024}
  for(let i=0;i<tracks.length;i++){
    const o=tracks[i]
    progress('Playing '+(i+1)+'/'+tracks.length+' · '+o.p.name)
    o.analysis=analysePart(o.index,o.p,o.spans,n,dry,cache,banks[o.p.voice],stems?.[o.index])
  }
  progress('Checking harmonics and balance')
  const plan=tracks.length?planBalance(tracks.map(x=>x.p),tracks.map(x=>x.analysis.stats),m):[]
  const reports=tracks.map((o,i)=>{
    const {index,p,analysis}=o
    o.plan=plan[i]
    analysis.stats=null
    return {index,name:p.name,notes:analysis.notes,peakDb:analysis.peakDb,bus:o.key,...plan[i].diagnosis}
  })
  const groups=m.chain?.some(s=>s.scope!=='master'&&s.scope!=='room')?
    [...new Set(tracks.map(o=>o.key))]:[null]
  for(const group of groups){
    const insert=m.chain?.some(s=>s.scope===group&&!s.bypass)
    const sum=insert?stereo(n):direct
    for(const {p,key,spans,index,b,plan} of tracks){
      if(group!==null&&key!==group)continue
      progress('Balancing '+p.name)
      for(const span of spans){
        const base=span.offset,first=base/hop*bands.length
        const count=frameCount(span.end-base)*bands.length
        const map=plan.map.subarray(first,first+count)
        let {audio,wet}=span.cache||play(p,span,banks[p.voice],stems?.[index])
        span.cache=null
        if(map.some(x=>whole?x!==0:x<-.0005)){
          audio=applyMap(audio,map)
          if(wet)wet=applyMap(wet,map)
        }
        strip(audio,b,base)
        if(wet)strip(wet,b,base)
        if(b&&(b.send!==1||b.depth)){
          wet??=audio.map(x=>x.slice())
          for(let j=0;j<wet[0].length;j+=128){
            const g=b.send*at(b.depth,(j+base)/RATE,1)
            for(let k=j;k<Math.min(wet[0].length,j+128);k++){
              wet[0][k]*=g;wet[1][k]*=g
            }
          }
        }
        mixPart(audio,p,sum,send,base,wet??audio)
      }
      if(!maps)plan.map=null
    }
    if(insert)add(direct,processChain(sum,m,group,chain,progress,assets))
    else if(m.chain)for(const [index,s] of m.chain.entries()){
      if(s.scope===group)chain.push({index,name:s.name,scope:group,mode:s.mode,bypass:true,peak:0,frames:0})
    }
  }
  return {parts:tracks.map(t=>t.p),tracks,plan,dry,send,direct,reports}
}
