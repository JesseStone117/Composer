// A time-frequency grid is ordinary, editable score data. Inserting a row
// uses the interpolation of the existing surface, leaving its sound intact.
import {clamp,check} from './score.js'
import {element,button,picker,editNumber} from './curves.js'

export function emptyMap(duration){
  const hz=[45,90,180,360,720,1440,2880,5760,11520,18000]
  return {times:[0,duration],hz,values:Array(2*hz.length).fill(0)}
}
const channels=m=>m.values.length/(m.times.length*m.hz.length)
export function breakLink(m){
  check(3*m.values.length<=2000000,'Reduce the map size before separating the stereo channels.')
  return {...m,values:m.values.flatMap(x=>[x,x,0])}
}
export function reshape(map,key,index,value){
  const axis=map[key],copy=axis.slice(),insert=value!==undefined
  const depth=channels(map)
  const stride=key==='times'?map.hz.length*depth:depth
  const values=[],length=stride*axis.length
  if(insert){
    const i=axis.findIndex(x=>x>=value)
    index=i<0?axis.length:i
    check(axis[index]!==value,'There is already a point here.')
    check(map.values.length/axis.length*(axis.length+1)<=2000000,'This map is full.')
    copy.splice(index,0,value)
  }else{
    check(axis.length>1,'Keep at least one point on each axis.')
    copy.splice(index,1)
  }
  const a=Math.max(0,index-1),b=Math.min(axis.length-1,index)
  const fraction=a===b?0:(value-axis[a])/(axis[b]-axis[a])
  for(let row=0;row<map.values.length;row+=length){
    for(let i=0;i<length;i++){
      if(insert&&i===index*stride){
        for(let j=0;j<stride;j++){
          const start=map.values[row+a*stride+j],end=map.values[row+b*stride+j]
          values.push(start+fraction*(end-start))
        }
      }
      if(insert||i<index*stride||i>=(index+1)*stride)values.push(map.values[row+i])
    }
    if(insert&&index===axis.length){
      for(let j=length-stride;j<length;j++)values.push(map.values[row+j])
    }
  }
  return {map:{...map,[key]:copy,values},index:Math.min(index,copy.length-1)}
}

export function mapEditor(s,ui,item,goals=false){
  const key=goals?'goals':'map'
  const m=item[key],n=channels(m),{dst,group,row,spacer}=ui
  const columns=m.times.length,rows=m.hz.length
  const t=clamp(s.mapTime??0,0,columns-1),f=clamp(s.mapHz??0,0,rows-1)
  const ch=item.linked||goals?0:clamp(s.mapChannel??0,0,n-1)
  const top=row(element('h3','',goals?'Target levels':'Frequency map'),spacer())
  if(n===3&&!item.linked)
    top.append(picker('Map channel',[[0,'Centre'],[1,'Sides'],[2,'Balance']],ch,x=>{s.mapChannel=+x;s.refresh()}))
  const save=button('Save map',()=>{
    const a=element('a')
    a.download='Studio map.json';a.href=URL.createObjectURL(new Blob([JSON.stringify(m)],{type:'application/json'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  })
  if(!goals)top.append(save)
  const canvas=element('canvas','chart gridMap')
  canvas.setAttribute('aria-label',goals?'Target level by time and frequency':'Gain by time and frequency')
  canvas.width=1200;canvas.height=235
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height
  const get=(i,j)=>(i*rows+j)*n+ch
  // Bound canvas work even for a densely sampled imported surface.
  const sx=Math.min(600,columns),sy=Math.min(117,rows)
  for(let i=0;i<sx;i++)for(let j=0;j<sy;j++){
    const a=Math.floor(i*columns/sx),b=Math.floor(j*rows/sy),v=m.values[get(a,b)]-(goals?item.threshold:0)
    ctx.fillStyle=v<0?'#56c4b5':'#ffad73'
    ctx.globalAlpha=Math.min(1,Math.abs(v)/8)
    ctx.fillRect(i*w/sx,h-(j+1)*h/sy,w/sx+.3,h/sy+.3)
  }
  ctx.globalAlpha=1;ctx.strokeStyle='#ffffff18';ctx.lineWidth=1
  for(let i=1;i<Math.min(columns,60);i++)ctx.strokeRect(i*w/Math.min(columns,60),0,0,h)
  for(let j=1;j<Math.min(rows,20);j++)ctx.strokeRect(0,j*h/Math.min(rows,20),w,0)
  ctx.strokeStyle='#ffcc99';ctx.lineWidth=3
  ctx.strokeRect(t*w/columns,h-(f+1)*h/rows,Math.max(3,w/columns),Math.max(3,h/rows))
  canvas.onclick=e=>{
    const rect=canvas.getBoundingClientRect()
    s.mapTime=clamp(Math.floor((e.clientX-rect.left)/rect.width*columns),0,columns-1)
    s.mapHz=clamp(Math.floor((rect.bottom-e.clientY)/rect.height*rows),0,rows-1);s.refresh()
  }
  dst.append(top,canvas,element('p','hint',goals?'Set the desired power at each time and frequency. Teal is below the threshold and orange is above it. The depth limits how far the rider can move.':'Select a cell. Time runs left to right. High frequencies are at the top. Teal cuts, orange boosts.'))
  const controls=group(dst,'compact')
  const field=(text,control)=>{
    const label=element('label','',text);label.append(control);controls.append(label)
  }
  const change=(axis,index,value)=>s.change(()=>{
    const result=reshape(m,axis,index,value)
    item[key]=result.map
    s[axis==='times'?'mapTime':'mapHz']=result.index
  })
  const select=(name,i,v,last,k)=>field(name+' · '+v,editNumber(name,i+1,1,last,1,x=>{s[k]=Math.round(x-1);s.refresh()}))
  select('Time row',t,m.times[t].toFixed(3)+' s',columns,'mapTime')
  select('Band',f,m.hz[f]+' Hz',rows,'mapHz')
  const pos=get(t,f)
  field(goals?'Target · dB':'Gain · dB',editNumber(goals?'Map target':'Map gain',m.values[pos],goals?-110:-80,goals?0:36,
    goals ? .1 : .01,x=>s.change(()=>m.values[pos]=x)))
  const at=editNumber('New time',clamp(s.t,0,s.score.duration),0,s.score.duration,.001,()=>{})
  const hz=editNumber('New frequency',1000,0,22050,1,()=>{})
  field('New time · s',at);field('New band · Hz',hz)
  const delTime=button('Remove time',()=>change('times',t),'slim')
  const delBand=button('Remove band',()=>change('hz',f),'slim')
  delTime.disabled=columns===1;delBand.disabled=rows===1
  dst.append(row(button('Add time',()=>change('times',t,+at.value),'slim outline','plus'),
    button('Add band',()=>change('hz',f,+hz.value),'slim outline','plus'),spacer(),delTime,delBand))
  dst.append(element('p','hint',columns+' times × '+rows+' bands. The display spaces points evenly. Gains interpolate at the written times and frequencies.'))
}
