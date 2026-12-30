import {RATE,at,clamp,db,gain} from './score.js'
import {unpitched} from './sections.js'
import {bands,frameTime,hop} from './dsp.js'

const N=bands.length
const logPower=e=>10*Math.log10(Math.max(1e-12,e))
function nearby(e,j,b){
  return e[j*N+b]+.53*((b>0?e[j*N+b-1]:0)+(b<N-1?e[j*N+b+1]:0))
}

// Mark the nearest quarter-octave bands of each written note's harmonics.
// The same protection is applied to the lead and to the accompaniment.
function harmonics(p,count){
  const result=new Uint8Array(count*N)
  for(const note of p.notes){
    if(!note.g||unpitched.has(p.voice))continue
    const f=440*2**((note.p-69)/12)
    const start=Math.max(0,Math.floor((note.t-.05)*RATE/hop))
    const stop=Math.min(count,Math.ceil((note.t+note.d+.05)*RATE/hop)+1)
    for(let h=1;h<=10&&h*f<=bands.at(-1);h++){
      const k=Math.round(Math.log2(h*f/bands[0])*4)
      for(let b=Math.max(0,k-1);b<=Math.min(N-1,k+1);b++){
        for(let j=start;j<stop;j++)result[j*N+b]=Math.max(result[j*N+b],h<4?2:1)
      }
    }
  }
  return result
}

export function planBalance(parts,stats,master){
  const count=stats[0].count
  const interests=parts.map(p=>Float32Array.from({length:count},(_,j)=>at(p.priority,frameTime(j),p.focus)))
  const protectedBands=parts.map(p=>harmonics(p,count))
  const floor=stats.map(({power})=>power.reduce((a,b)=>Math.max(a,b),0)*.00004+1e-12)
  return stats.map(({energy,power,peak},i)=>{
    const map=new Float32Array(count*N),mask=new Float32Array(N),ring=new Float32Array(N)
    const worst={mask:null,ring:null},timeline=[]
    let sum=0,sounding=0
    for(let j=0;j<count;j++){
      const t=frameTime(j),active=power[j]>floor[i]
      let maxMask=0,maxRing=0
      for(let b=0;b<N;b++){
        const k=j*N+b
        let cut=0,tame=0,lead=-1
        if(active&&energy[k]>power[j]*.00003){
          // Priority, simultaneous audibility and spectral overlap must all
          // agree. Never turn a quiet solo, rest or unrelated register down.
          const own=nearby(energy,j,b)
          for(let a=0;a<parts.length;a++){
            const weight=interests[a][j]-interests[i][j]
            if(weight<=0||a===i||stats[a].power[j]<=floor[a])continue
            const other=nearby(stats[a].energy,j,b)
            const share=other/stats[a].power[j]
            const match=clamp((logPower(own/Math.max(1e-12,other))+13)/18,0,1)
            const hear=clamp((logPower(share)+29)/18,0,1)
            const salience=protectedBands[a][k]===2?1:.68
            const candidate=master.clarity*weight*4.2*match*hear*salience
            if(candidate>cut){cut=candidate;lead=a}
          }
          // Ignore short pluck transients and protect the fundamental.
          if(b>5&&b<N-2&&peak[k]>.18*energy[k]&&protectedBands[i][k]!==2){
            const sides=(energy[k-2]+energy[k+2]+energy[k-1]+energy[k+1])*.25
            const excess=logPower(energy[k]/Math.max(sides,power[j]*1e-5))-8
            tame=master.tame*clamp(excess*.19,0,3)*(protectedBands[i][k]?.38:1)
          }
        }
        mask[b]+=(cut-mask[b])*(cut>mask[b]?.32:.124)
        ring[b]+=(tame-ring[b])*(tame>ring[b]?.125:.072)
        maxMask=Math.max(maxMask,mask[b]);maxRing=Math.max(maxRing,ring[b])
        if(mask[b]>.05&&lead>=0&&mask[b]>(worst.mask?.db||0))worst.mask={t,hz:bands[b],db:mask[b],lead}
        if(ring[b]>.1&&ring[b]>(worst.ring?.db||0))worst.ring={t,hz:bands[b],db:ring[b]}
      }
      for(let b=0;b<N;b++){
        const current=mask[b]+ring[b]
        const left=b===0?current:mask[b-1]+ring[b-1]
        const right=b===N-1?current:mask[b+1]+ring[b+1]
        map[j*N+b]=-Math.min(4,current*.72+.14*(left+right))
      }
      if(active){sum+=maxMask;sounding++}
      if(j%4===1)timeline.push([t,logPower(power[j]),maxMask,maxRing])
    }
    return {map,diagnosis:{...worst,meanMask:sum/Math.max(1,sounding),timeline}}
  })
}

// Stage perspective. Feed both measured microphone pairs for a centre seat,
// preserve left-right energy changes, and automate the send before convolution.
export function mixPart(audio,p,direct,send,start=0,wet=audio){
  for(let i=0;i<audio[0].length;i+=128){
    const level=p.send*at(p.depth,(i+start)/RATE,1)*.51
    for(let j=i;j<Math.min(i+128,audio[0].length);j++){
      const l=audio[0][j],r=audio[1][j]
      const a=wet[0][j],b=wet[1][j]
      direct[0][j+start]+=l;direct[1][j+start]+=r
      send[0][j+start]+=(a*.95+b*.19)*level
      send[1][j+start]+=(b*.95+a*.19)*level
    }
  }
}

function biquad(input,f,q,shelf){
  const k=Math.tan(Math.PI*f/RATE),k2=k*k,n=1+k/q+k2
  const vh=gain(3.999843853973347),vb=vh**.4996667741545416
  const b0=shelf?(vh+vb*k/q+k2)/n:1,b1=shelf?2*(k2-vh)/n:-2,b2=shelf?(vh-vb*k/q+k2)/n:1
  const a1=2*(k2-1)/n,a2=(1-k/q+k2)/n
  const output=new Float32Array(input.length)
  let m=0,z=0
  for(let i=0;i<input.length;i++){
    const y=b0*input[i]+m
    m=b1*input[i]-a1*y+z;z=b2*input[i]-a2*y
    output[i]=y
  }
  return output
}
const loudness=e=>-.691+logPower(e)
const mean=items=>items.reduce((a,b)=>a+b,0)/Math.max(1,items.length)
export function measure(signal){
  const n=signal[0].length,chunk=RATE/10,count=Math.ceil(n/chunk)
  const energies=new Float64Array(count)
  for(const ch of signal){
    const y=biquad(biquad(ch,1681.974450955533,.7071752369554196,true),38.13547087602444,.5003270373238773,false)
    for(let i=0;i<n;i++)energies[Math.floor(i/chunk)]+=y[i]*y[i]/chunk
  }
  const gates=[],timeline=[]
  for(let i=0;i+4<=count;i++){
    const e=mean(energies.subarray(i,i+4))
    if(loudness(e)>=-70)gates.push(e)
    timeline.push([i/10,loudness(e)])
  }
  const threshold=.1*mean(gates)
  let peak=0,L=0,R=0,C=0
  for(let i=0;i<n;i++){
    const l=signal[0][i],r=signal[1][i]
    peak=Math.max(peak,Math.abs(l),Math.abs(r))
    L+=l*l;R+=r*r;C+=l*r
  }
  return {lufs:loudness(mean(gates.filter(v=>v>=threshold))),peak:db(peak),
    correlation:C/Math.sqrt(Math.max(1e-18,L*R)),rms:db(Math.sqrt((L+R)/(2*n))),
    balance:db(Math.sqrt(R/n))-db(Math.sqrt(L/n)),timeline}
}
export function sameLevel(signal,metrics,target){
  const linear=gain(Math.min(-.5-metrics.peak,target-metrics.lufs,30))
  for(const x of signal)for(let i=0;i<x.length;i++)x[i]*=linear
  return signal
}

// Slow phrase-preserving compression followed by a linked 4 ms lookahead
// safety stage. The latter only intervenes when a real peak needs it.
// Report the actual peaks that triggered the limiter. Its look-ahead and
// release can attenuate many other samples around the same attack.
function peakEvents(guards,step,[left,right]){
  const candidates=[],events=[]
  for(let j=0;j<guards.length;j++){
    if(guards[j]>0&&guards[j]>(guards[j-1]??0)&&guards[j]>=(guards[j+1]??0))candidates.push(j)
  }
  candidates.sort((a,b)=>guards[b]-guards[a])
  for(const j of candidates){
    const first=j*step,end=Math.min(first+step,left.length)
    let sample=first,peak=0
    for(let i=first;i<end;i++){
      const x=Math.max(Math.abs(left[i]),Math.abs(right[i]))
      if(x>peak){peak=x;sample=i}
    }
    const t=sample/RATE
    if(events.some(e=>Math.abs(e.t-t)<.12))continue
    events.push({t,db:guards[j]})
    if(events.length===6)break
  }
  return events
}

export function finish(audio,m,dryMetrics=measure(audio)){
  const n=audio[0].length, step=44
  const peaks=new Float32Array(Math.ceil(n/step))
  let reduction=0,smooth=1,maximum=0
  const input=clamp(m.target-dryMetrics.lufs,-30,30)+m.drive
  const limit=gain(m.ceiling)
  for(let j=0;j<peaks.length;j++){
    const t=j*step/RATE
    const idx=clamp(Math.floor((t-.14)*10),0,dryMetrics.timeline.length-1)
    const loud=dryMetrics.timeline[idx][1]
    const need=clamp(loud-dryMetrics.lufs-2,0,9)*.54*m.compression
    reduction+=(need-reduction)*(need>reduction?.018:.0035)
    const level=gain(input+at(m.ride,t,0)-reduction)
    if(!j)smooth=level
    const delta=(level-smooth)/step
    for(let i=j*step;i<Math.min(n,(j+1)*step);i++){
      smooth+=delta
      audio[0][i]*=smooth;audio[1][i]*=smooth
      peaks[j]=Math.max(peaks[j],Math.abs(audio[0][i]),Math.abs(audio[1][i]))
    }
  }
  const guards=peaks.map(v=>Math.max(0,db(v/limit)))
  const events=peakEvents(guards,step,audio)
  let cut=0
  for(let j=0;j<guards.length;j++){
    let target=guards[j]
    for(let i=1;i<=5&&j+i<guards.length;i++)target=Math.max(target,guards[j+i]*(1-(i-1)*.2))
    const next=Math.max(target,cut*.984)
    const delta=(next-cut)/step
    if(!j)cut=next
    maximum=Math.max(maximum,next)
    for(let i=j*step;i<Math.min(n,(j+1)*step);i++){
      const g=gain(-Math.max(cut,guards[j]))
      audio[0][i]*=g;audio[1][i]*=g
      if(j)cut+=delta
    }
    cut=next
  }
  return {input,maximum,events}
}
