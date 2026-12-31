// Unvoiced edges are independent of note pitch. A singer articulates once
// even when a vowel change and the dynamic crossfade use four recordings.
import {RATE,check,clamp,gain} from './score.js'

export const usesDiction=p=>p.notes.some(n=>n.onset||n.coda)
const level={h:-10,s:-16,st:-12,f:-11,t:-8.5,d:-6,g:-5,p:-6}

export function articulate(audio,wet,p,n,i,played,mouths,offset,bank,random){
  const amount=n.diction??p.diction??.6
  if(!amount||!n.g||!mouths.length)return
  check(bank?.length,'Load the choir diction bank to perform the selected consonants.')
  const energy=played.reduce((v,t)=>v+gain(t.rms)**2,0)
  if(energy<=played.length*1.01e-12)return
  const strength=amount/.6*Math.sqrt(energy/mouths.length)
  const shift=((n.shift??0)+(p.shift??0))*.001
  const [l,r]=audio
  const log={}
  for(const edge of ['onset','coda']){
    const key=n[edge]
    if(!key)continue
    const takes=bank.filter(x=>x.sound===key)
    check(takes.length,'Missing choir articulation '+key+'.')
    const open=edge==='onset'
    const seed=(p.seed??0)*3863+(i+1)*899+(open?293:631)
    const first=Math.floor((random(seed)+1)*.5*takes.length)
    const sources=[]
    for(const [j,place] of mouths.entries()){
      const take=takes[(j+first)%takes.length],k=seed+j*131
      const speed=1+.077*random(k+17)
      // Place the burst at the entrance. Air and sibilants lead into it.
      // A closing gesture finishes inside the note, even on a short pickup.
      const mark=open&&['t','st','p','g','d'].includes(key)?take.anchor:take.frames
      const spread=Math.min(n.d*.11,(p.scatter??43)*.00058)
      const drift=random(k+37)*spread
      const loose=open?n.t+shift+.012+place.lag+drift:
        n.t+n.d+shift-spread+drift
      const lock=place.attackAt===undefined?0:(n.unison??p.unison??0)
      // Shape the burst just before this singer's vowel, keeping a little
      // independent consonant time. Close with the actual staggered release.
      let time=loose
      if(lock){
        const close=open?place.attackAt-.009+drift*.2:place.releaseAt-.005+drift*.15
        time+=lock*(close-loose)
      }
      const cutoff=n.t+n.d+shift+place.lag
      const stop=lock?cutoff+lock*(place.releaseAt-cutoff):cutoff
      const end=Math.min(l.length,Math.round(stop*RATE)-offset)
      const start=Math.round(time*RATE-mark/speed)-offset
      const from=Math.max(0,start,open?0:Math.round((n.t+shift)*RATE)-offset)
      const to=Math.min(end,start+Math.floor((take.frames-1)/speed))
      if(to-from<8)continue
      const pan=clamp((n.pan??0)+place.pan,-1,1)
      const v=strength*gain(level[key]+1.32*random(k+19)-2.4*place.depth)
      const left=v*Math.sqrt(1-pan),right=v*Math.sqrt(1+pan)
      const src=take.left
      for(let t=from;t<to;t++){
        const x=(t-start)*speed,a=Math.floor(x)
        const y=(src[a]+(src[a+1]-src[a])*(x-a))*Math.min(1,(t-from)/85,(to-1-t)/85)
        l[t]+=left*y;r[t]+=right*y
        if(wet){wet[0][t]+=left*y*place.send;wet[1][t]+=right*y*place.send}
      }
      sources.push(take.source)
    }
    if(sources.length)log[edge]={sound:key,sources}
  }
  return log
}
