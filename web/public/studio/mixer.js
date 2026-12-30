import {adaptivePanel,stageReadout} from './adaptive.js'
import {densePanel,expandPanel} from './dense.js'
import {mapFile} from './mapfile.js'
import {register} from './mapstore.js'
import {emptyMap,mapEditor,breakLink} from './maps.js'
import {bus,stage,modes,lanes,clamp} from './score.js'
import {groups,groupFor} from './sections.js'
import {element,button,picker,editNumber} from './curves.js'

const label=(where,name,control)=>{
  const text=element('label','',name)
  text.append(control);where.append(text)
}
const msg=s=>element('p','hint',s)
const toggle=(name,value,fn)=>{
  const b=button(name,fn,'outline slim switch')
  b.setAttribute('aria-pressed',value)
  return b
}
const scopes={master:'Master',room:'Hall return',...groups}
export function sectionPanel(s,ui){
  const {score,pi,change}=s
  const {dst,automation,sliders,row,group}=ui
  const chosen=s.group??groupFor(score.parts[pi])
  const owner=score.master.buses?.[chosen]
  const parts=score.parts.filter(p=>groupFor(p)===chosen)
  const selector=picker('Mixer section',Object.entries(groups),chosen,v=>{
    s.group=v;s.busLane='ride';s.index=0;s.refresh()
  })
  const add=()=>change(()=>{
    score.master.buses??={}
    score.master.buses[chosen]=bus({},score.duration)
  })
  const clear=()=>change(()=>delete score.master.buses[chosen])
  const grid=group(dst)
  label(grid,'Section',selector)
  const actions=row(button(owner?'Reset section':'Add controls',owner?clear:add,'outline slim'))
  grid.append(actions)
  dst.append(msg(parts.length?parts.map(p=>p.name).join(' · '):'Assign a player to this section on the Player tab.'))
  if(!owner)return
  actions.prepend(toggle('Mute',owner.mute,()=>change(()=>{owner.mute=!owner.mute})),
    toggle('Solo',owner.solo,()=>change(()=>{owner.solo=!owner.solo})))
  sliders(owner,'bus','db pan width send warmth air')
  automation('bus',owner)
  dst.append(msg('Section moves affect both the direct sound and the room send. Section processors follow the direct sum.'))
}
export function stagePanel(s,ui){
  const {score,change}=s,{dst,row,sliders,group,showCurve,option,spacer}=ui
  s.updateStage=null
  const m=score.master,list=m.chain??[]
  const append=raw=>change(()=>{
    const entry=stage(raw,score.duration)
    m.chain??=[]
    s.processor=m.chain.length;m.chain.push(entry);s.index=0;s.mapTime=s.mapHz=s.mapChannel=0;s.cellZoom=false;s.stageLane='mid'
  })
  const upload=element('input')
  upload.type='file';upload.accept='.json,.cmap,.npz';upload.hidden=true
  const alert=element('p','warn')
  upload.onchange=async()=>{
    try{
      const file=upload.files[0]
      if(!file)return
      const room=4000000-list.reduce((n,p)=>n+(p.map?.values.length??p.goals?.values.length??0),0)
      const map=await mapFile(file,room)
      if(!upload.isConnected)return
      if(map instanceof ArrayBuffer){
        const matrix=await register(s.matrices,map)
        if(upload.isConnected)append({name:'Imported gains',mode:'grid',matrix,linked:matrix.channels===1,fade:0,precision:true})
      }else{
        append({name:'Imported map',mode:'grid',map,linked:map.values?.length===map.hz?.length*map.times?.length})
      }
    }catch(err){alert.textContent=err.message}
  }
  const add=button('Add stage',()=>append({name:'Stage '+(list.length+1),mid:[[0,0],[score.duration,0]]}),'outline slim','plus')
  const create=button('New map',()=>append({mode:'grid',map:emptyMap(score.duration)}),'outline slim','plus')
  const follow=button('Adaptive map',()=>append({name:'Adaptive '+(list.length+1),mode:'follow'}),'slim primary','plus')
  add.disabled=create.disabled=follow.disabled=list.length>=64
  const load=button('Import map',()=>upload.click())
  load.disabled=list.length>=64
  dst.append(row(element('h3','',list.length+' of 64 stages'),spacer(),follow),row(add,create,load),upload,alert)
  if(!list.length){
    dst.append(msg('Add a timed processor to the master, a section, or the hall return. Adaptive maps follow the performance. Import a .cmap, a numeric MixCurve .npz, or a JSON gain grid.'))
    return
  }
  const i=s.processor=clamp(s.processor??0,0,list.length-1),item=list[i]
  const select=n=>{s.processor=n;s.index=0;s.cellZoom=false;s.mapTime=s.mapHz=s.mapChannel=0;s.stageLane='mid';s.refresh()}
  const pick=picker('Selected stage',list.map((p,i)=>[i,(i+1)+' · '+p.name+(p.bypass?' (bypassed)':'')]),i,v=>select(+v))
  const move=delta=>change(()=>{
    const at=i+delta
    list.splice(at,0,...list.splice(i,1));s.processor=at
  })
  const up=button('Earlier',()=>move(-1)),down=button('Later',()=>move(1))
  up.disabled=i===0;down.disabled=i===list.length-1
  const toggleBypass=toggle('Bypass',item.bypass,()=>change(()=>item.bypass=!item.bypass))
  const drop=button('Remove',()=>change(()=>list.splice(i,1)),'slim','trash')
  dst.append(row(pick,toggleBypass,up,down,drop))
  const grid=group(dst,'compact'),name=element('input')
  name.value=item.name;name.maxLength=48
  name.onchange=()=>change(()=>item.name=name.value.trim())
  label(grid,'Name',name)
  label(grid,'Apply to',picker('Apply to',Object.entries(scopes),item.scope,k=>change(()=>item.scope=k)))
  if(!item.map&&!item.matrix&&!item.follow)label(grid,'Detector',picker('Detector',Object.entries(modes).filter(([k])=>k!=='grid'&&k!=='follow'),item.mode,k=>change(()=>item.mode=k)))
  for(const [key,title,lo,hi,step] of [
    ['window','Window · samples',256,65536,8],['start','Start · s',0,score.duration,.001],
    ['end','End · s',0,score.duration,.001],['fade','Edge fade · s',0,10,.01]]){
    label(grid,title,editNumber(title,item[key],lo,hi,step,v=>change(()=>{
      item[key]=v
      if(key==='window'&&item.follow)item.follow.bands=Math.min(item.follow.bands,v/2+1)
    })))
  }
  if(!item.map&&!item.matrix&&!item.follow?.full){
    label(grid,'Centre · Hz',editNumber('Centre frequency',item.hz,25,19000,1,v=>change(()=>item.hz=v)))
    label(grid,'Q',editNumber('Bandwidth',item.q,.05,24,.05,v=>change(()=>item.q=v)))
  }
  if(item.map){
    dst.append(row(toggle('Precision',!!item.precision,()=>change(()=>item.precision=!item.precision)),
      element('small','',item.precision?'Exact bins · 8 overlaps':'Fast · 4 overlaps')))
    mapEditor(s,ui,item);expandPanel(s,ui,item)
  }
  if(item.matrix)densePanel(s,ui,item)
  if(item.follow)adaptivePanel(s,ui,item)
  sliders(item,'stage',['resonance','loud','quiet'].includes(item.mode)?'amount threshold':'amount')
  const link=toggle('Link stereo',item.linked,()=>change(()=>{
    if(item.linked&&item.map&&item.map.values.length===item.map.times.length*item.map.hz.length)
      item.map=breakLink(item.map)
    item.linked=!item.linked;s.stageLane='mid';s.mapChannel=0
  }))
  link.disabled=item.follow?.kind==='image'
  stageReadout(s,ui,i,item)
  if(item.linked)s.stageLane='mid'
  const lane=s.stageLane??'mid'
  const strip=row(element('h3','','Gain automation'),spacer(),link)
  if(!item.linked){
    strip.append(option('stageLane','Stage automation',[['mid','Centre'],['side','Sides'],['balance','Balance']]))
  }
  dst.append(strip)
  if(lane==='side'&&!item.side&&item.mid)
    dst.append(button('Separate sides',()=>change(()=>item.side=structuredClone(item.mid))))
  else showCurve(item,lane,lanes.stage[lane],lane)
  dst.append(msg('Stages on each output run in list order. Section inserts and hall return are mixed before the master. Choose a window divisible by eight.'))
}
