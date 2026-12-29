export const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi))
export const isPieceId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id)
export const round=x=>Math.round(x*10000)/10000
export const names=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']
export const pitch=p=>names[p%12]+(Math.floor(p/12)-1)
export const end=n=>n.t+n.d
// Remove binary floating-point noise from a grid edit, without rounding
// away a source boundary that has more precision than the editor grid.
export function interval(from,to){
  const d=to-from
  return Math.abs(round(d)-d)<1e-10?round(d):d
}
export const MIN=.08
export const copy=notes=>notes.map(n=>({...n}))

// A performance is polyphonic. It has no lead-line pitch limits, minimum
// grid length or prohibition on overlaps. Keep source paths out of exports.
function readOrchestra(lanes,duration){
  const ids=new Set()
  let count=0
  if(!Array.isArray(lanes)||!lanes.length||lanes.length>128)throw Error('Invalid orchestra parts.')
  return lanes.map(lane=>{
    if(typeof lane?.id!=='string'||!/^[a-z0-9-]{1,64}$/.test(lane.id)||ids.has(lane.id)||
        typeof lane.name!=='string'||!lane.name.trim()||lane.name.length>64||
        !Array.isArray(lane.notes)||!lane.notes.length)throw Error('Invalid orchestra part.')
    ids.add(lane.id)
    let last=0
    const notes=lane.notes.map(n=>{
      if(++count>50000||!Number.isFinite(n?.t)||n.t<last||!Number.isFinite(n.d)||n.d<=0||
          n.t+n.d>duration+.00001||!Number.isInteger(n.p)||n.p<1||n.p>127||
          !Number.isFinite(n.g)||n.g<0||n.g>100)throw Error('Invalid orchestra event.')
      last=n.t
      return {t:n.t,d:n.d,p:n.p,g:n.g}
    })
    return {id:lane.id,name:lane.name,notes}
  })
}

export function parse(data){
  const {duration,notes}=data
  if(!Number.isFinite(duration)||duration<1||duration>3600||!Array.isArray(notes)||notes.length>8000)
    throw Error('Choose a Composer score with a duration and notes.')
  let last=0
  const cleaned=notes.map(n=>{
    if(!Number.isInteger(n.p)||n.p<36||n.p>93||!Number.isFinite(n.t)||!Number.isFinite(n.d)||
       n.d<MIN||n.t<last-.00001||n.t+n.d>duration+.00001)
      throw Error('Use one lead line with non-overlapping notes from C2 to A6.')
    last=n.t+n.d
    // Grid gestures quantize their own results. Reading a score must not
    // change the time of an untouched note or its recorded articulation.
    const note={t:n.t,p:n.p,d:n.d,part:String(n.part||'Melody').slice(0,40)}
    if(n.dynamics!==undefined){
      if(!Array.isArray(n.dynamics)||n.dynamics.length<2||n.dynamics.length>16||
         !n.dynamics.every(v=>Number.isFinite(v)&&v>=0&&v<=1.2))
        throw Error('Use 2 to 16 dynamics values between 0 and 1.2.')
      note.dynamics=n.dynamics.slice()
    }
    return note
  })
  const sections=Array.isArray(data.sections)?data.sections.filter(s=>s&&Number.isFinite(s.t)&&s.t>=0&&s.t<duration)
    .map(s=>({name:String(s.name).slice(0,60),t:s.t})).sort((a,b)=>a.t-b.t):[]
  const score={title:String(data.title||'Untitled').slice(0,72),duration,notes:cleaned,sections}
  if(data.orchestra!==undefined)score.orchestra=readOrchestra(data.orchestra,duration)
  return score
}

// Horizontal drags over occupied time exchange pitches, keeping the rhythm intact.
// In open space the entire note can move without overwriting either neighbour.
export function move(notes,i,t,p,duration){
  const out=copy(notes), n=out[i]
  const target=out.findIndex((x,j)=>i!==j&&t>=x.t&&t<end(x))
  if(target>=0){
    out[i].p=out[target].p
    out[target].p=p
    return [out,target]
  }
  out.splice(i,1)
  let j=out.findIndex(x=>x.t>t)
  if(j===-1) j=out.length
  const lo=j?end(out[j-1]):0,hi=out[j]?.t??duration
  if(hi-lo<n.d-.00001) return [notes,i]
  n.t=clamp(round(t),lo,hi-n.d)
  n.p=p
  out.splice(j,0,n)
  return [out,j]
}

export function resize(notes,i,t,duration){
  const out=copy(notes),n=out[i],next=out[i+1]
  const limit=next?end(next)-MIN:duration
  const right=clamp(round(t),n.t+MIN,limit)
  if(next&&right>next.t){
    next.d=interval(right,end(next))
    next.t=right
  }
  n.d=interval(n.t,right)
  return out
}

export function insert(notes,t,p,duration,length=.5){
  const out=copy(notes)
  let j=out.findIndex(n=>n.t>t)
  if(j===-1) j=out.length
  const left=out[j-1], right=out[j]
  const start=Math.max(round(t),left?left.t+MIN:0)
  const limit=left&&end(left)>start?end(left):right?.t??duration
  const d=interval(start,Math.min(limit,start+round(length)))
  if(d<MIN) return [notes,-1]
  if(left&&end(left)>start) left.d=interval(left.t,start)
  out.splice(j,0,{t:start,p,d,part:'Melody'})
  return [out,j]
}

export function midi(notes,duration,harp=false){
  // 500 ticks per quarter at 120 bpm gives one tick per millisecond.
  const vlq=n=>{
    const v=[n&127]
    while(n>>=7) v.unshift((n&127)|128)
    return v
  }
  const track=[0,255,81,3,7,161,32,0,192,harp?46:48]
  let last=0
  for(const n of notes){
    const at=Math.round(n.t*1000),off=Math.round(end(n)*1000)
    track.push(...vlq(Math.max(0,at-last)),144,n.p,83,...vlq(off-at),128,n.p,0)
    last=off
  }
  track.push(...vlq(Math.max(0,Math.round(duration*1000)-last)),255,47,0)
  const a=track.length
  return new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,1,244,77,84,114,107,a>>>24,a>>>16,a>>>8,a,...track])
}
