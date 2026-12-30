// Calibrate recording levels separately from the musical dynamic. Curves are
// evaluated on the performance clock, including both sides of a bow change.
import {RATE,at,shape,clamp,gain} from './score.js'
import {hasPair,hasTiers,naturalSpan} from './sections.js'

const smooth=x=>x*x*(3-2*x)
const halfPi=Math.PI*.5
export function intensity(p,n,u,time){
  return n.intensity?shape(n.intensity,u,.5):at(p.intensity,time,.5)
}

// A pinned recording is always a single take. Pinned pitches, in contrast,
// may use a complete matched set. Never substitute an unrelated singer,
// string, articulation, or root for a missing member.
export function dynamicSet(bank,p,n,s,layer){
  const on=!!(n.intensity||p.intensity)
  const fixed=n.sample&&layer===n.layer
  let set
  if(!fixed&&hasTiers(p.voice)){
    set=bank.filter(t=>t.pair===s.pair&&t.layer===layer).sort((a,b)=>a.tier-b.tier)
  }else if(!fixed&&on&&hasPair(p.voice)&&layer<2&&n.second===undefined){
    const other=bank.filter(t=>(t.layer||0)===1-layer)
    const paired=t=>other.some(b=>b.root===t.root)
    let base=s
    if(!paired(base)&&!n.take){
      const possible=bank.filter(t=>(t.layer||0)===layer&&paired(t))
      const match=possible.sort((a,b)=>Math.abs(a.root-n.p)-Math.abs(b.root-n.p))[0]
      if(match&&Math.abs(match.root-n.p)<=Math.abs(s.root-n.p)+1)base=match
    }
    const mate=other.find(t=>t.root===base.root)
    if(mate)set=layer?[mate,base]:[base,mate]
  }
  if(!set?.length)return [{take:s,index:0,count:1,expressive:on}]
  return set.map((take,index)=>({take,index,count:set.length,expressive:true}))
}

export function weight(value,index,count){
  if(count===1)return 1
  const distance=Math.abs(value*(count-1)-index)
  return distance>=1?0:Math.cos(halfPi*distance)
}

const medians=new WeakMap()
function tierCenter(bank,take){
  if(!medians.has(bank)){
    const groups=new Map()
    for(const s of bank){
      const key=s.layer+'/'+s.tier
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(s.level)
    }
    for(const [id,values] of groups){
      values.sort((a,b)=>a-b)
      groups.set(id,values[values.length>>1])
    }
    medians.set(bank,groups)
  }
  return medians.get(bank).get(take.layer+'/'+take.tier)
}

export function calibration(bank,p,s,level){
  // Remove differences between the recording sessions. The level-match
  // slider controls residual variation *within* a dynamic, never its span.
  const centre=hasPair(p.voice)||s.tier!==undefined?tierCenter(bank,s):-36
  return clamp(-36-centre+(centre-level)*p.levelMatch,-45,42)
}

export function dynamics(p,n,layer,start,duration){
  if(!layer.expressive)return null
  const span=p.dynamicSpan??naturalSpan(p.voice)
  const get=u=>intensity(p,n,u,start+u*duration)
  const scale=u=>{
    const value=get(u)
    return weight(value,layer.index,layer.count)*gain((value-.5)*span)
  }
  const marks=[get(0),get(1)]
  if(n.intensity)marks.push(...n.intensity)
  else for(const [time,value] of p.intensity||[])if(time>=start&&time<=start+duration)marks.push(value)
  const low=Math.min(...marks),high=Math.max(...marks)
  const at=layer.count>1?layer.index/(layer.count-1):null
  // A muted tier shouldn't force decoding a full sample. Use the complete
  // range of the piecewise linear curve, including any interior knots.
  const active=at===null||weight(clamp(at,low,high),layer.index,layer.count)>0
  return {scale,active,log:{low,high,span,tier:at,layers:layer.count}}
}

// The outgoing and incoming vibrations approach the *same* moving pitch for
// a whole-tone slur. Retain the leap for a large interval, with a short
// connection on either side. Either neighbour can turn the slur off.
export function slurCents(x,interval,amount,incoming){
  if(!amount||!interval||x<0||x>1)return 0
  const fraction=smooth(clamp((x-.12)/.76,0,1))
  return amount*clamp(interval*100,-235,235)*(incoming?fraction-1:fraction)
}

// Integrate the changing rate in cycles on the score clock. A held bow,
// its next note and any overlapping dynamic layers share the same phase.
// Absolute time also lets a rehearsal enter a phrase without a reset.
export function vibratoClock(p){
  const points=p.vibratoRate
  if(!points)return p.vibratoDepth?t=>t*p.rate:null
  const area=new Float64Array(points.length)
  area[0]=points[0][0]*points[0][1]
  for(let i=1;i<points.length;i++){
    const [before,a]=points[i-1],[now,b]=points[i]
    area[i]=area[i-1]+(now-before)*(a+b)*.5
  }
  return t=>{
    if(t<=points[0][0])return points[0][1]*t
    let i=0,j=points.length
    while(j-i>1){
      const k=(i+j)>>1
      if(points[k][0]<=t)i=k
      else j=k
    }
    const [start,hz]=points[i],elapsed=t-start
    if(j===points.length)return area[i]+elapsed*hz
    const slope=(points[j][1]-hz)/(points[j][0]-start)
    return area[i]+elapsed*(hz+.5*elapsed*slope)
  }
}

function spanOf(curve,start,end,fixed){
  if(!curve)return [fixed,fixed]
  let lo=at(curve,start,fixed),hi=lo
  const add=v=>{lo=Math.min(lo,v);hi=Math.max(hi,v)}
  add(at(curve,end,fixed))
  for(const [t,v] of curve)if(t>start&&t<end)add(v)
  return [lo,hi]
}

export function phraseVibrato(clock,p,n,start,duration,phase){
  if(!clock)return null
  const depth=n.vibrato==null?p.vibratoDepth:null
  const amount=n.vibrato??p.vibrato
  const log={depth:spanOf(depth,start,start+duration,amount),
    rate:spanOf(p.vibratoRate,start,start+duration,p.rate),override:n.vibrato!=null}
  return {log,at:time=>{
    const t=start+time
    const cents=depth?at(depth,t,0):amount*clamp((time-p.delay)/.23,0,1)
    return cents*Math.sin(clock(t)*(2*Math.PI)+phase)
  }}
}

export function breathing(p,member,random){
  if(!p.breathCycle)return null
  const cycle=Math.max(1.2,p.breathCycle)
  const seed=random(member+197)
  const shift=cycle*(.12+.36*(1+seed)*(p.stagger??1))
  const span=.125+.036*random(member+901)
  return time=>{
    const u=((time+shift)%cycle)/cycle
    const edge=Math.min(u,1-u)*cycle
    return edge>=span?1:smooth(clamp((edge-.018)/(span-.018),0,1))
  }
}

// Search around the expected period, normalized for changes of amplitude.
// A small displacement penalty avoids large jumps between equally good cycles.
function align(signal,from,to,period,reach,lo,hi){
  const limit=Math.max(3,Math.ceil(period*.64))
  const a=Math.max(lo,Math.round(to)-limit)
  const b=Math.min(hi,Math.round(to)+limit)
  const step=Math.max(1,Math.floor(period/45))
  const width=Math.min(signal.length-Math.max(from,b)-2,reach)
  let best=clamp(Math.round(to),lo,hi),top=-2,correlation=0
  const sample=Math.max(1,Math.floor(width/96))
  function test(j){
    let ab=0,aa=1e-16,bb=1e-16
    for(let k=0;k<width;k+=sample){
      const x=signal[from+k],y=signal[j+k]
      aa+=x*x;bb+=y*y;ab+=x*y
    }
    const rho=ab/Math.sqrt(aa*bb)
    const score=rho-.014*Math.abs(j-to)/limit-.055*Math.abs(aa-bb)/(aa+bb)
    if(score>top){best=j;top=score;correlation=rho}
  }
  for(let j=a;j<=b;j+=step)test(j)
  const refine=best
  if(step>1)for(let j=Math.max(a,refine-step);j<=Math.min(b,refine+step);j++)test(j)
  return {start:best,correlation:clamp(correlation,0,1)}
}

export function alignedLoop(take,boundary,period,overlap){
  const cycle=RATE/(440*2**((take.root-69+take.cents/100)/12))
  const length=Math.min(overlap,Math.max(1730,Math.round(cycle*11)))
  const end=boundary-length
  const first=clamp(Math.round(take.onset+take.attack*RATE*.001+RATE*.068),2,end-10)
  const to=clamp(end-period,first,end-7)
  const best=align(take.left,end,to,cycle,length,first,end-6)
  return {period:end-best.start,overlap:length,rho:best.correlation}
}

// Waveform-synchronous overlap-add for *recorded* soft–loud–soft vowels.
// The performer supplies the timbre, onset and release. Fit each side of the
// measured crest separately. Moving the crest must not move the sung pitch.
export function gesture(take,entry,frames,crest,nominal){
  const signal=take.left,last=take.frames-4
  const cycle=RATE/(440*2**((take.root-69+take.cents/100)/12))
  const peak=clamp(take.apex*take.frames,entry,last)
  const target=crest??take.apex
  const position=u=>u<=target?entry+(peak-entry)*u/target:
    peak+(last-peak)*(u-target)/(1-target)
  const hop=Math.max(16,Math.min(1800,Math.floor(.125*(last-entry)/Math.max(.15,nominal))))
  let pos=entry,other=entry,corr=1,remain=0
  return {
    get position(){return pos},
    read(frame,speed){
      if(!remain){
        const next=position(Math.min(1,(frame+.92*hop)/frames))-.92*hop*speed
        const hi=Math.max(entry,last-Math.ceil(1.9*hop*speed))
        const fit=align(signal,Math.floor(pos),clamp(next,entry,hi),cycle,
          Math.max(64,Math.round(Math.min(hop*speed,cycle*4))),entry,hi)
        other=fit.start+(pos%1)
        corr=fit.correlation
        remain=hop
      }
      const f=smooth(1-remain/hop),a=1-f
      const i=Math.floor(pos),j=Math.floor(other)
      const x=signal[i]+(pos-i)*(signal[i+1]-signal[i])
      const y=signal[j]+(other-j)*(signal[j+1]-signal[j])
      const value=(x*a+y*f)/Math.sqrt(1-2*a*f*(1-corr))
      pos=Math.min(last,pos+speed)
      other=Math.min(last,other+speed)
      if(!--remain)pos=other
      return value
    }
  }
}
