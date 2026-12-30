import {pitch} from './model.js'
import {groupOf,layerNames} from './studio/sections.js'

const $=id=>document.getElementById(id)
const pct=x=>100*x+'%'
const unpitched=new Set(['timpani-hits','timpani-roll','bass-drum','bass-drum-roll',
  'snares','crash','suspended','cymbal-roll','cymbal-scrape','gong','gong-scrape'])

const palettes={solo:'#ffba84',strings:'#82cfc0',winds:'#92bdf5',brass:'#eac57b',choir:'#c4abf7',
  percussion:'#e38d91',harp:'#f4a6be'}
const studioHits=new Set(['bassdrum','snare','cymbal','gong'])
function colour(id,voice){
  if(voice&&palettes[groupOf(voice)])return palettes[groupOf(voice)]
  if(unpitched.has(id)||id==='timpani')return '#e38d91'
  if(id.includes('choir'))return '#c4abf7'
  if(/^(horn|trumpet|trombone)/.test(id))return '#eac57b'
  if(/^(flute|oboe|english|clarinet|bassoon)/.test(id))return '#92bdf5'
  if(/cello|bass/.test(id))return '#79cabc'
  if(/viola/.test(id))return '#ef9f9e'
  return '#f3b17e'
}

// Each overlapping voice needs a separate bar, including doubled unisons.
// Allocate a free slot near the pitch and retain the layout across paging.
function arrange(part,player){
  const voice=player?.voice,hit=unpitched.has(part.id)||studioHits.has(voice)
  let low=127,high=1,depth=1,ends=[]
  for(const n of part.notes){
    low=Math.min(low,n.p)
    high=Math.max(high,n.p)
    ends=ends.filter(e=>e>n.t)
    ends.push(n.t+n.d)
    depth=Math.max(depth,ends.length)
  }
  const height=Math.max(48,depth*16+10)
  const room=height-10
  const size=room/depth
  ends=Array(depth).fill(0)
  const bars=part.notes.map((note,i)=>{
    const y=high===low?.5:(high-note.p)/(high-low)
    let row=-1
    for(let j=0;j<depth;j++){
      if(ends[j]<=note.t&&(row<0||Math.abs(j+.5-y*depth)<Math.abs(row+.5-y*depth)))row=j
    }
    ends[row]=note.t+note.d
    return {note,y:(5+row*size+(size-14)*y)/height,h:14/height,
      label:hit?'Hit':pitch(note.p),art:voice?layerNames(voice)[player.notes[i]?.layer??0]:null}
  })
  return {part,voice,bars,height}
}

function element(parent,tag,cls,content){
  const el=document.createElement(tag)
  el.className=cls
  if(content!==undefined)el.textContent=content
  parent.append(el)
  return el
}

export function orchestraView({seek,fmt}){
  const viewport=$('ensemble'),rows=$('partRows'),jump=$('jumpPart')
  let parts=[],left=0,span=0,selected=null,highlight=null,total=0
  function clear(){
    highlight?.classList.remove('inspected')
    highlight=null
    selected=null
    $('inspect').hidden=true
  }
  $('dismissNote').onclick=clear
  jump.onchange=()=>{
    const line=parts[+jump.value]?.row
    if(line){
      viewport.scrollTop=Math.max(0,line.offsetTop-(viewport.clientHeight-line.clientHeight)/2)
      line.querySelector('.partName').focus({preventScroll:true})
    }
    jump.value=''
  }
  function load(data,production){
    clear()
    const players=new Map(production?.parts?.map((p,i)=>['part-'+(i+1),p])??[])
    parts=data.map(p=>arrange(p,players.get(p.id)))
    total=parts.reduce((sum,p)=>sum+p.bars.length,0)
    viewport.closest('.roll').style.setProperty('--tracks',Math.max(1,parts.length))
    jump.replaceChildren(new Option('Find part',''),...parts.map(({part},i)=>new Option(part.name,i)))
    jump.options[0].disabled=true
    jump.value=''
    rows.replaceChildren()
    for(const track of parts){
      const {part,height}=track
      const row=track.row=element(rows,'div','partRow')
      row.style.setProperty('--tint',colour(part.id,track.voice))
      row.style.setProperty('--lane',height+'px')
      const name=element(row,'button','partName',part.name)
      name.title='Jump to the first note of '+part.name
      name.disabled=!track.bars.length
      name.onclick=()=>inspect(track,track.bars[0])
      const lane=track.lane=element(row,'div','partLane')
      lane.onclick=e=>{
        const el=e.target.closest('.partNote')
        if(el)inspect(track,track.bars[+el.dataset.index])
        else{
          clear()
          seek(left+span*(e.clientX-lane.getBoundingClientRect().left)/lane.clientWidth)
        }
      }
    }
    viewport.scrollTop=0
  }
  function info(part,bar){
    const {note:n,label}=bar
    const name=(label==='Hit'?part.name:part.name+' · '+label)+(bar.art?' · '+bar.art:'')
    return name+' · '+fmt(n.t,3)+' – '+fmt(n.t+n.d,3)+' · '+Number(n.d.toFixed(3))+' s'
  }
  function inspect(track,bar,jump=true){
    clear()
    selected=bar
    $('noteInfo').textContent=info(track.part,bar)
    $('inspect').hidden=false
    if(jump)seek(bar.note.t)
    highlight=track.lane.querySelector('[data-index="'+track.bars.indexOf(bar)+'"]')
    highlight?.classList.add('inspected')
  }
  function draw(start,width){
    left=start
    span=width
    highlight=null
    $('ruler').style.setProperty('--gutter',viewport.offsetWidth-viewport.clientWidth+'px')
    const pixels=$('ruler').clientWidth
    for(const track of parts){
      const {part,bars,lane}=track
      const frag=document.createDocumentFragment()
      track.visible=[]
      bars.forEach((bar,i)=>{
        const n=bar.note
        if(n.t>=left+span||n.t+n.d<=left)return
        const x=Math.max(left,n.t),w=Math.min(left+span,n.t+n.d)-x
        const el=element(frag,'button','partNote',w*pixels/span>28?bar.label:'')
        el.dataset.index=i
        el.title=info(part,bar)
        el.setAttribute('aria-label',el.title)
        Object.assign(el.style,{left:pct((x-left)/span),width:pct(w/span),top:pct(bar.y),height:pct(bar.h)})
        el.style.setProperty('--strength',.7+.3*Math.min(1,n.g))
        if(selected===bar){highlight=el;el.classList.add('inspected')}
        track.visible.push({el,n,sounding:false})
      })
      lane.replaceChildren(frag)
    }
  }
  function paint(t,playing){
    $('ensembleNeedle').style.left=pct((t-left)/span)
    let voices=0,count=0
    for(const track of parts){
      let current=0
      for(const item of track.visible){
        const {n}=item
        const active=n.t<=t&&t<n.t+n.d
        if(active)current++
        if(active!==item.sounding){
          item.el.classList.toggle('sounding',active)
          item.sounding=active
        }
      }
      if(current)voices++
      count+=current
      if(current!==track.current){
        track.row.classList.toggle('playing',!!current)
        track.current=current
      }
    }
    if(!count)return playing?'Rest':'Orchestra'
    return voices+(voices===1?' part':' parts')+' · '+count+(count===1?' note':' notes')
  }
  function restore(indices){
    const track=indices&&parts[indices[0]]
    if(track?.bars[indices[1]])inspect(track,track.bars[indices[1]],false)
  }
  function selection(){
    if(selected)for(const [i,part] of parts.entries()){
      const j=part.bars.indexOf(selected)
      if(j>=0)return [i,j]
    }
    return null
  }
  return {load,draw,paint,clear,selection,restore,get count(){return total}}
}
