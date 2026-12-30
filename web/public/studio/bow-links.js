// Optional, real two-note violin transitions. Operate only on an isolated
// join before seating, hall and bus processing. Preserve rests, held chord
// tones, custom sends, both note levels and the continuous expression lane.
import {RATE,clamp,at,shape,check,db,gain} from './score.js'
import {isShort,isViolin} from './sections.js'

export function usesLinks(p){
  return isViolin(p.voice)&&(p.bowLink>0||p.notes.some(n=>n.bowLink>0))
}
const fade=x=>x*x*(3-2*x)
function choose(links,a,b,seed){
  const steps=b.p-a.p
  const options=links.filter(s=>s.to-s.root===steps&&Math.abs(s.root-a.p)<=3)
  if(!options.length)return
  options.sort((x,y)=>Math.abs(x.root-a.p)-Math.abs(y.root-a.p)||x.dip-y.dip)
  const tied=options.filter(t=>t.root===options[0].root&&t.dip<=options[0].dip+4)
  return tied[seed%tied.length]
}
function value(data,x){
  const j=Math.floor(x)
  return data[j]+(data[j+1]-data[j])*(x-j)
}

// Align both flanks independently. A phase jump at the meeting point makes
// a particularly audible chirp on a solo violin. Ease between the offsets.
function align(audio,mid,position,take,from,half,period){
  let best=0,quality=-2
  const signal=take.left
  const limit=Math.min(135,Math.ceil(period*.55))
  for(let d=-limit;d<=limit;d++){
    let xx=1e-16,yy=1e-16,xy=0
    for(let j=from-half;j<from+half;j+=5){
      const v=audio[0][j+mid]+audio[1][j+mid],u=value(signal,position(j)+d)
      xx+=v*v;yy+=u*u;xy+=u*v
    }
    const corr=xy/Math.sqrt(xx*yy)
    if(corr>quality){best=d;quality=corr}
  }
  return {best,quality:clamp(quality,0,1)}
}

function bridge(audio,wet,mid,radius,take,p,a,b,amount){
  const source=take.left
  const velocity=(n,cents,u)=>2**((100*(a.p-take.root)+p.pitch+
    n.cents+shape(n.bend,u,0)-cents*p.calibration)/1200)
  const l=velocity(a,take.cents,1),r=velocity(b,take.endCents,0)
  const position=j=>take.centre+j*(.5*(l+r)+(r-l)*clamp(j/(radius*1.25),-.5,.5))
  if(position(-radius)<145||position(radius)>take.frames-148)return
  const flank=(sign,root)=>{
    const edge=sign*Math.floor(radius*.66)
    const h=Math.max(1,Math.floor(radius*.17))
    const period=RATE/(440*2**((root-69)/12))
    const {best,quality}=align(audio,mid,position,take,edge,h,period)
    let left=0,right=0,ref=1e-20
    for(let j=edge-h;j<edge+h;j++){
      left+=audio[0][mid+j]**2;right+=audio[1][mid+j]**2
      ref+=value(source,position(j)+best)**2
    }
    return {offset:best,quality,left:Math.sqrt(left/ref),right:Math.sqrt(right/ref),
      power:Math.sqrt((left+right)/(4*h))}
  }
  const prior=flank(-1,take.root),next=flank(1,take.to)
  if(Math.min(prior.power,next.power)<.000012)return
  const blend=(x,y,t)=>x+(y-x)*t
  // Calibrate the middle independently of the two shoulders. Individual
  // bow changes can be 12 dB below their notes even with matched endpoints.
  // Preserve a slight natural dip and the original short-time movement.
  const half=Math.round(Math.min(.023*RATE,radius*.23))
  let middle=0
  for(let k=-half;k<=half;k++)middle+=value(source,position(k))**2
  const native=Math.sqrt(middle/(2*half+1))
  const scaled=native*Math.hypot(prior.left+next.left,prior.right+next.right)/Math.sqrt(8)
  const dbAdjust=p.levelMatch*clamp(db(Math.sqrt(prior.power*next.power))-db(scaled)-1.1,-4.5,8)
  const boost=gain(dbAdjust)-1
  const reach=1/Math.max(1,radius)
  for(let j=-radius;j<=radius;j++){
    const x=j*reach
    const u=fade(clamp(.5+x*.74,0,1))
    const pos=position(j)+blend(prior.offset,next.offset,u)
    const amp=value(source,pos)*(1+boost*Math.exp(-5*x*x))
    const v=amount*fade(clamp((1-Math.abs(x))/.72,0,1))
    const dry=Math.cos(v*Math.PI*.5),legato=Math.sin(v*Math.PI*.5)
    const norm=1/Math.sqrt(1+2*dry*legato*blend(prior.quality,next.quality,u))
    const send=blend(a.send??1,b.send??1,u)
    const index=mid+j
    for(let side=0;side<2;side++){
      const level=side?blend(prior.right,next.right,u):blend(prior.left,next.left,u)
      const signal=amp*level*legato
      audio[side][index]=(audio[side][index]*dry+signal)*norm
      if(wet)wet[side][index]=(wet[side][index]*dry+signal*send)*norm
    }
  }
  return {source:take.source,root:take.root,to:take.to,amount,frames:radius*2+1,dbAdjust}
}

export function bowLinks(audio,wet,p,log,first,offset,links){
  if(!usesLinks(p))return
  check(links?.length,'Load the recorded violin transitions before rendering.')
  const end=t=>t.players?Math.max(...t.players.map(x=>x.startFrame+x.frames)):0
  const start=t=>t.players?Math.min(...t.players.map(x=>x.startFrame)):Infinity
  const later=new Float64Array(log.length+1)
  later[log.length]=Infinity
  for(let i=log.length-1;i>=0;i--)later[i]=Math.min(start(log[i]),later[i+1])
  let prior=-Infinity
  for(let i=1;i<log.length;i++){
    if(i>=2)prior=Math.max(prior,end(log[i-2]))
    const a=p.notes[i+first-1],b=p.notes[i+first],prev=log[i-1],next=log[i]
    const amount=b.bowLink??p.bowLink
    if(!amount||!next.join||!prev.release||!a.g||!b.g||
      [a,b].some(n=>isShort(p.voice,n.layer)||(n.second!=null&&isShort(p.voice,n.second)))||
      shape(a.shape,1,1)===0||shape(b.shape,0,1)===0||at(a.fader,a.d,0)<-12||at(b.fader,0,0)<-12)continue
    const join=end(prev)-start(next)
    if(join<.024*RATE)continue
    const mid=Math.round((end(prev)+start(next))/2)
    const radius=Math.floor(Math.min(.11*RATE,join*1.12,.31*RATE*Math.min(a.d,b.d),
      mid-prior-1,later[i+1]-mid-1,mid-offset,audio[0].length-1-mid+offset))
    if(radius<.035*RATE)continue
    const take=choose(links,a,b,(p.seed??0)+i+first)
    if(!take)continue
    const result=bridge(audio,wet,mid-offset,radius,take,p,a,b,amount)
    if(result)next.bowChange=result
  }
}
