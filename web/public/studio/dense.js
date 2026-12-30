import {element,button,editNumber,picker} from './curves.js'
import {check,clamp,RATE} from './score.js'
import {createMatrix,readMatrix} from './matrix.js'
import {register} from './mapstore.js'
import {layout} from './follow.js'

const hint=msg=>element('p','hint',msg)
const field=(grid,name,input)=>{
  const label=element('label','',name)
  label.append(input);grid.append(label)
}
const round=x=>Math.round(x*1000)/1000
const bounds=(u,n,size)=>clamp(u-(size>>1),0,n-size)

// Resample a drawn surface at any requested density, retaining its extent.
// A single point on an axis stays constant along that axis.
function weights(axis,n,max){
  const out=[]
  let i=0
  for(let j=0;j<n;j++){
    const p=axis.length===1?j*max/Math.max(1,n-1):axis[0]+j*(axis.at(-1)-axis[0])/Math.max(1,n-1)
    while(i+1<axis.length&&axis[i+1]<=p)i++
    const next=Math.min(i+1,axis.length-1)
    out.push([p,i,next,i===next?0:(p-axis[i])/(axis[next]-axis[i])])
  }
  return out
}
export function expandMap(map,rows,bands,duration){
  const channels=map.values.length/(map.times.length*map.hz.length)
  const result=createMatrix(rows,bands,channels),units=result.units
  const t=weights(map.times,rows,duration),h=weights(map.hz,bands,RATE/2)
  const width=map.hz.length*channels,values=map.values
  const row=new Float64Array(width)
  for(let j=0;j<bands;j++)result.hz[j]=h[j][0]
  for(let i=0;i<rows;i++){
    const [time,a,b,q]=t[i]
    result.times[i]=time
    for(let j=0;j<width;j++)row[j]=(1-q)*values[a*width+j]+q*values[b*width+j]
    for(let j=0;j<bands;j++){
      const [,x,y,r]=h[j]
      for(let c=0;c<channels;c++)units[(i*bands+j)*channels+c]=
        Math.round(100*((1-r)*row[x*channels+c]+r*row[y*channels+c]))
    }
  }
  return result.buffer
}

export function expandPanel(s,ui,item){
  const panel=element('details','mapDetails')
  panel.append(element('summary','','Convert to a dense map'))
  const {duration}=s.score,grid=ui.group(panel,'compact')
  const auto=layout(item,Math.round(duration*RATE))
  const rows=editNumber('Dense time rows',Math.max(2,auto.rows),1,524288,1,()=>{})
  const bands=editNumber('Dense frequency bands',Math.min(256,item.window/2+1),1,32769,1,()=>{})
  field(grid,'Time rows',rows);field(grid,'Bands',bands)
  const warning=element('p','warn')
  const submit=button('Convert map',async()=>{
    try{
      submit.disabled=true
      const result=expandMap(item.map,+rows.value,+bands.value,duration)
      const matrix=await register(s.matrices,result)
      if(!submit.isConnected)return
      s.change(()=>{delete item.map;item.matrix=matrix;item.precision=true;s.mapTime=s.mapHz=0})
    }catch(e){warning.textContent=e.message;submit.disabled=false}
  },'slim outline')
  panel.append(hint('Resample between the outer points and round to 0.01 dB. This enables precision processing and compact storage. Undo restores the drawing.'),submit,warning)
  ui.dst.append(panel)
}

export function setCells(spec,base,t,f,c,value,dx,dy){
  const {rows,bands,channels}=spec
  const changes=new Map(spec.edits)
  const end=Math.min(t+dx,rows),last=Math.min(f+dy,bands)
  check(Number.isInteger(dx)&&Number.isInteger(dy)&&dx>=1&&dy>=1&&
    (end-t)*(last-f)<=65536,'Paint up to 65,536 settings in one stroke.')
  const v=Math.round(value*100)
  for(let x=t;x<end;x++)for(let y=f;y<last;y++){
    const i=(x*bands+y)*channels+c
    if(base[i]===v)changes.delete(i)
    else changes.set(i,v)
  }
  return Array.from(changes).sort((a,b)=>a[0]-b[0])
}

let lastFile,lastData
async function load(file){
  check(file,'Open the complete score to work with its maps.')
  if(lastFile!==file){
    lastFile=file
    lastData=file.arrayBuffer().then(bytes=>readMatrix(bytes))
  }
  return lastData
}
function saveMap(map,spec){
  const data=readMatrix(map.buffer.slice(0),spec)
  for(const [i,v] of spec.edits??[])data.units[i]=v
  const a=element('a')
  a.download='Studio gains.cmap';a.href=URL.createObjectURL(new Blob([data.buffer]))
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function plot(s,map,item,ui,dst){
  const spec=item.matrix,{rows,bands,channels,units}=map
  const mods=new Map(spec.edits)
  const get=i=>mods.get(i)??units[i]
  const {row,group,spacer}=ui
  const top=row(element('h3','','Dense map'),spacer())
  const ch=item.linked?0:clamp(s.mapChannel??0,0,channels-1)
  if(channels===3&&!item.linked)
    top.append(picker('Dense channel',[[0,'Centre'],[1,'Sides'],[2,'Balance']],ch,v=>{s.mapChannel=+v;s.refresh()}))
  top.append(button('Save map',()=>saveMap(map,spec)))
  const t=clamp(s.mapTime??0,0,rows-1),f=clamp(s.mapHz??0,0,bands-1)
  const position=(t*bands+f)*channels+ch
  const zoom=!!s.cellZoom,n=zoom?Math.min(rows,96):rows,m=zoom?Math.min(bands,40):bands
  const left=bounds(t,rows,n),bottom=bounds(f,bands,m)
  const canvas=element('canvas','chart gridMap')
  canvas.width=1200;canvas.height=240
  canvas.setAttribute('aria-label','Editable dense gains')
  const ctx=canvas.getContext('2d')
  const sx=Math.min(600,n),sy=Math.min(120,m)
  for(let i=0;i<sx;i++)for(let j=0;j<sy;j++){
    const x=left+Math.floor(i*n/sx),y=bottom+Math.floor(j*m/sy)
    const v=get((x*bands+y)*channels+ch)
    ctx.globalAlpha=Math.min(1,Math.abs(v)/240)
    ctx.fillStyle=v<0?'#56c4b5':'#ffad73'
    ctx.fillRect(i*1200/sx,240-(j+1)*240/sy,1200/sx+.1,240/sy+.1)
  }
  ctx.globalAlpha=1;ctx.strokeStyle='#ffddae';ctx.lineWidth=3
  ctx.strokeRect((t-left)*1200/n,240-(f-bottom+1)*240/m,Math.max(3,1200/n),Math.max(3,240/m))
  canvas.onclick=e=>{
    const r=canvas.getBoundingClientRect()
    s.mapTime=left+clamp(Math.floor((e.clientX-r.left)/r.width*n),0,n-1)
    s.mapHz=bottom+clamp(Math.floor((r.bottom-e.clientY)/r.height*m),0,m-1)
    s.refresh()
  }
  const summary=units.length.toLocaleString()+' settings · '+mods.size.toLocaleString()+' edited'
  const detail=button(zoom?'Overview':'Zoom to cell',()=>{s.cellZoom=!zoom;s.refresh()},'outline slim')
  dst.append(top,canvas,row(element('small','',summary),spacer(),detail))
  const grid=group(dst,'compact')
  const select=(key,max,val,id,description)=>field(grid,description,editNumber(key,val+1,1,max,1,
    x=>{s[id]=Math.round(x)-1;s.refresh()}))
  select('Time row',rows,t,'mapTime','Row · '+round(map.times[t])+' s')
  select('Band',bands,f,'mapHz','Band · '+round(map.hz[f])+' Hz')
  const apply=(value,x,y)=>s.change(()=>spec.edits=setCells(spec,units,t,f,ch,value,x,y))
  field(grid,'Gain · dB',editNumber('Dense gain',get(position)/100,-80,36,.01,v=>apply(v,1,1)))
  const brush=element('details','mapDetails')
  brush.open=!!s.brush
  brush.ontoggle=()=>s.brush=brush.open
  brush.append(element('summary','','Edit a range'))
  const options=group(brush,'compact')
  const dx=editNumber('Rows to paint',1,1,rows-t,1,()=>{})
  const dy=editNumber('Bands to paint',1,1,bands-f,1,()=>{})
  const value=editNumber('Paint gain',get(position)/100,-80,36,.01,()=>{})
  field(options,'Rows',dx);field(options,'Bands',dy);field(options,'Gain · dB',value)
  brush.append(hint('Fill a rectangle from the selected cell forward in time and upward in frequency.'),
    button('Apply range',()=>apply(clamp(+value.value,-80,36),+dx.value,+dy.value),'slim outline'))
  dst.append(brush,hint(rows.toLocaleString()+' rows × '+bands.toLocaleString()+' bands. '+
    (channels===1?'This table has one gain per point. Separate the stereo faders for independent automation.':
    'Unlink stereo to edit the centre, sides and balance.')))
}
export async function densePanel(s,ui,item){
  const view=element('section')
  view.append(hint('Reading gain settings…'))
  ui.dst.append(view)
  try{
    const map=await load(s.matrices.get(item.matrix.id))
    if(!view.isConnected)return
    view.replaceChildren();plot(s,map,item,ui,view)
  }catch(e){view.replaceChildren(element('p','warn',e.message))}
}
