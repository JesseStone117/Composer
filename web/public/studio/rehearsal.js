import {at,clamp,shape,validate,lanes,RATE} from './score.js'
// Short auditions are intentionally separate from a print. They use two
// seconds of lead-in for the hall and recompute loudness in the selected span.
function move(points,start,end){
  if(!points)return
  const result=[[0,at(points,start,0)]]
  for(const [t,v] of points)if(t>start&&t<end)result.push([t-start,v])
  if(end>start)result.push([end-start,at(points,end,0)])
  return result
}
function automation(source,fields,start,end){
  const obj={...source}
  for(const name of Object.keys(fields))if(source[name])obj[name]=move(source[name],start,end)
  return obj
}
export function rehearse(score,cursor,seconds){
  if(!seconds||score.duration<=seconds)return {project:score,start:0,selection:null}
  const left=clamp(cursor,0,score.duration-seconds),start=Math.max(0,left-2)
  const end=Math.min(left+seconds,score.duration),duration=end-start
  const selection=[]
  const parts=score.parts.map(p=>{
    const part=automation(p,lanes.part,start,end)
    const notes=[],indices=[]
    p.notes.forEach((n,k)=>{
      const a=Math.max(n.t,start),b=Math.min(n.t+n.d,end)
      const shift=((p.shift??0)+(n.shift??0))*.001
      if(b-a<.04||b+shift-start<.01||end-a-shift<.01)return
      const note={...n,t:a-start,d:Math.min(b-a,duration-(a-start))}
      if(note.d<.04)return
      if(n.fader)note.fader=move(n.fader,a-n.t,a-n.t+note.d).map(([t,v])=>[Math.min(note.d,t),v])
      if(a>n.t||b<n.t+n.d)for(const key of ['tone','shape','bend','blend','intensity']){
        const values=n[key]
        if(values)note[key]=values.map((_,j)=>shape(values,(a-n.t+(b-a)*j/(values.length-1))/n.d,0))
      }
      notes.push(note);indices.push(k)
    })
    selection.push(indices)
    return {...part,notes}
  })
  const m=automation(score.master,lanes.master,start,end)
  if(m.eq)m.eq=m.eq.map(b=>automation(b,lanes.stage,start,end))
  if(m.buses)m.buses=Object.fromEntries(Object.entries(m.buses).map(([k,b])=>[k,automation(b,lanes.bus,start,end)]))
  if(m.chain)m.chain=m.chain.filter(s=>s.start<end&&s.end>start).map(s=>{
    const q=automation(s,lanes.stage,start,end)
    q.start=clamp(s.start-start,0,duration)
    q.end=clamp(s.end-start,0,duration)
    if(q.matrix)q.matrix={...q.matrix,origin:(q.matrix.origin??0)+start}
    for(const key of ['map','goals'])if(q[key]){
      // Retain both neighbouring map frames at an excerpt boundary.
      const {times,hz,values}=q[key],cols=values.length/times.length
      let first=0,last=times.length-1
      while(first+1<times.length&&times[first+1]<=start)first++
      while(last>first&&times[last-1]>=end)last--
      const expanded=[],out=[]
      for(let i=first;i<=last;i++){
        const t=clamp(times[i],start,end)
        if(expanded.length&&t-start<=expanded.at(-1))continue
        expanded.push(t-start)
        const next=clamp(t<times[i]?i-1:i+1,0,times.length-1)
        const f=next===i?0:clamp((t-times[i])/(times[next]-times[i]),0,1)
        for(let c=0;c<cols;c++)out.push(values[i*cols+c]*(1-f)+f*values[next*cols+c])
      }
      q[key]={times:expanded,hz,values:out}
    }
    return q
  })
  const project=validate({...score,duration,parts,master:m,sections:[]})
  const origin=Math.round(start*RATE),limit=Math.round(score.duration*RATE)
  const context=score.parts.map((part,i)=>({part,indices:selection[i],start,origin,limit}))
  return {project,start,selection,context}
}
export function positionReport(r,start,selection){
  if(!selection)return r
  r.origin=start
  for(const event of r.control?.events??[])event.t+=start
  // A local excerpt deliberately ends in the middle of the performance.
  if(r.tailWarning)r.warnings=r.warnings.filter(text=>!text.startsWith('The room is still sounding'))
  for(const p of r.parts){
    p.notes.forEach((n,i)=>{n.originalIndex=selection[p.index][i];n.t+=start})
    for(const k of ['mask','ring'])if(p[k])p[k].t+=start
    p.timeline.forEach(row=>row[0]+=start)
  }
  for(const name of ['dry','hall','final'])r[name].timeline.forEach(row=>row[0]+=start)
  return r
}
