import {clamp,at,shape} from './score.js'
import {icon} from '../art.js'

export function element(tag,cls='',content){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  if(content!==undefined)el.textContent=content
  return el
}
export function button(label,click,cls='outline slim',glyph){
  const b=element('button',cls,label)
  b.onclick=click
  if(glyph)b.insertAdjacentHTML('afterbegin',icon(glyph))
  return b
}
export function picker(label,choices,value,onchange){
  const s=element('select')
  s.setAttribute('aria-label',label)
  for(const [k,name] of choices)s.add(new Option(name,k))
  s.value=String(value)
  s.onchange=()=>onchange(s.value)
  return s
}
export function editNumber(label,v,lo,hi,step,change){
  const input=element('input')
  input.type='number';input.value=v;input.min=lo;input.max=hi;input.step=step
  input.setAttribute('aria-label',label)
  input.onchange=()=>{
    if(input.value===''){input.value=v;return}
    change(clamp(input.valueAsNumber,lo,hi))
  }
  return input
}
const round=t=>Math.round(10000*t)/10000
let watcher
export function unwatch(){watcher?.disconnect()}

// Preserve the original line on both sides of an edited phrase. Boundary
// values are interpolated and only written once an edit is committed.
export function phraseRange(points,base,from,to){
  const source=points??[]
  const start=[from,at(points,from,base)],end=[to,at(points,to,base)]
  const before=source.filter(([t])=>t<from),after=source.filter(([t])=>t>to)
  const inner=source.filter(([t])=>t>from&&t<to).map(pt=>pt.slice())
  return {
    from,to,points:[start.slice(),...inner,end.slice()],
    merge:rows=>[...before,start,...rows.filter(([t])=>t>from&&t<to),end,...after],
    preset:values=>values.map((v,i)=>[from+(to-from)*(i+1)/(values.length+1),v])
  }
}

// Time automation uses movable knots. Note articulation is sampled at
// evenly spaced points and can be drawn continuously with a pointer.
export function curveEditor(parent,{owner,key,range,unit,change,state,even=false,seconds=1,label,reset,preview,segment=null}){
  const [lo,hi,base]=range
  const div=element('div','editor')
  parent.append(div)
  const count=even?(owner[key]?.length??7):0
  const from=segment?.from??0,to=segment?.to??seconds
  const series=segment?segment.points:even?Array.from({length:count},(_,i)=>[seconds*i/(count-1),owner[key]?.[i]??preview?.[i]??base]):
    (owner[key]??[[0,base],[seconds,base]]).map(pair=>pair.slice())
  const canvas=element('canvas','chart')
  canvas.setAttribute('aria-label',label+' curve')
  const bar=element('div','bar')
  div.append(canvas,bar)
  let active=clamp(state.index,0,series.length-1),drag=null
  const inset=key==='intensity'?39:12
  const X=t=>inset+(t-from)/(to-from)*(canvas.clientWidth-inset-12)
  const locked=i=>segment&&(i===0||i===series.length-1)
  if(segment&&active===0&&series.length>2)active=1
  const tracked=key==='intensity'||key==='vibratoDepth'||key==='vibratoRate'||segment
  if(tracked){
    const cursor=element('div','intensityHead')
    cursor.setAttribute('aria-hidden','true')
    div.append(cursor)
    state.curveTick=t=>{
      const time=t-(even?owner.t:0)
      cursor.hidden=time<from||time>to
      if(!cursor.hidden){
        cursor.style.transform='translateX('+X(time)+'px)'
        cursor.style.setProperty('--height',Y(at(series,time,base))+'px')
      }
    }
  }
  const Y=v=>10+(hi-v)/(hi-lo)*(canvas.clientHeight-20)
  const colour=getComputedStyle(document.documentElement).getPropertyValue('--part')
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(w<24)return
    const scale=devicePixelRatio||1
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
    const c=canvas.getContext('2d')
    c.scale(scale,scale)
    c.strokeStyle='#ffffff12';c.lineWidth=1
    for(let i=1;i<=9;i++){c.beginPath();c.moveTo(X(from+i/10*(to-from)),0);c.lineTo(X(from+i/10*(to-from)),h);c.stroke()}
    c.strokeStyle='#ffffff35';c.setLineDash([3,3])
    const origin=key==='intensity'?inset-7:0
    c.beginPath();c.moveTo(origin,Y(base));c.lineTo(w,Y(base));c.stroke();c.setLineDash([])
    c.beginPath();c.moveTo(origin,Y(series[0][1]))
    for(const [t,v] of series)c.lineTo(X(t),Y(v))
    c.lineTo(w,Y(series.at(-1)[1]));c.strokeStyle=colour;c.lineWidth=2;c.stroke()
    c.lineTo(w,h);c.lineTo(origin,h);c.closePath();c.fillStyle=colour;c.globalAlpha=.075;c.fill();c.globalAlpha=1
    if(key==='intensity'){
      c.font='italic bold 13px Georgia,serif'
      for(const [mark,y] of [['ff',20],['mf',h/2+4],['pp',h-12]]){
        c.fillStyle='#f4dfb7';c.fillText(mark,8,y)
      }
    }
    series.forEach(([t,v],i)=>{
      c.beginPath()
      if(locked(i))c.rect(X(t)-3.5,Y(v)-3.5,7,7)
      else c.arc(X(t),Y(v),i===active?5:3.5,0,2*Math.PI)
      c.fillStyle=i===active?'#fff':colour;c.fill()
      c.lineWidth=1.4;c.strokeStyle='#14151a';c.stroke()
    })
    if(tracked)state.curveTick?.(state.t)
    if(drag!==null){
      const [t,v]=series[active]
      c.fillStyle='#fff';c.font='12px system-ui'
      c.fillText(t.toFixed(2)+'s  '+v.toFixed(2)+unit,X(t)>w-132?X(t)-115:X(t)+9,Y(v)<26?Y(v)+21:Y(v)-10)
    }
  }
  function save(){
    state.index=active
    change(()=>{owner[key]=segment?segment.merge(series):even?series.map(pt=>pt[1]):series})
  }
  function place(i,t,v){
    if(locked(i))return
    if(!even)series[i][0]=clamp(t,i===0?0:series[i-1][0]+.00001,
      i===series.length-1?seconds:series[i+1][0]-.00001)
    series[i][1]=v
  }
  function pick(i){
    active=state.index=i;draw()
    const [t,v]=series[i]
    bar.replaceChildren()
    const group=picker(label+' point',series.map(([s],j)=>[j,(j+1)+' · '+s.toFixed(2)+'s']),i,j=>pick(+j))
    bar.append(group)
    if(!even){
      const when=element('label','','Time')
      const input=editNumber('Time in seconds',t,from,to,.01,x=>{place(i,x,v);save()})
      input.disabled=!!locked(i)
      when.append(input)
      bar.append(when)
    }
    const value=element('label','',unit||'Value')
    const entry=editNumber(label+' value',v,lo,hi,.01,x=>{series[i][1]=x;save()})
    entry.disabled=!!locked(i)
    value.append(entry)
    bar.append(value)
    if(even){
      const size=picker('Number of expression points',Array.from(new Set([count,...Array.from({length:63},(_,i)=>i+2)])).sort((a,b)=>a-b)
        .map(j=>[j,j+' points']),count,m=>change(()=>{
          const values=series.map(pt=>pt[1])
          owner[key]=Array.from({length:+m},(_,j)=>shape(values,j/(m-1),base))
        }))
      bar.append(size)
    }else{
      const add=button('At cursor',()=>{
        const time=clamp(round(state.t-(key==='fader'?owner.t:0)),from,to)
        const other=series.findIndex(s=>Math.abs(s[0]-time)<1e-4)
        if(other>=0)return pick(other)
        series.push([time,at(series,time,base)])
        series.sort((a,b)=>a[0]-b[0])
        active=series.findIndex(s=>s[0]===time)
        save()
      },'slim outline','plus')
      const erase=button('Remove',()=>{series.splice(i,1);active=Math.min(i,series.length-1);save()},'slim')
      erase.disabled=series.length<2||!!locked(i)
      bar.append(add,erase)
    }
    if(segment){
      const line=button('Straighten',()=>change(()=>{state.index=0;owner[key]=segment.merge([])}),'slim')
      line.disabled=series.length<=2
      bar.append(line)
    }else bar.append(button('Reset',()=>change(()=>{delete owner[key];reset?.()}),'slim'))
  }
  function point(e){
    const rect=canvas.getBoundingClientRect()
    const x=e.clientX-rect.left-1,y=e.clientY-rect.top-1
    const t=clamp(round(from+(x-inset)/(canvas.clientWidth-inset-12)*(to-from)),from,to)
    const v=clamp(round(hi-(y-10)/(canvas.clientHeight-20)*(hi-lo)),lo,hi)
    return {t,v,x,y}
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    const {t,v,x,y}=point(e)
    let i=-1,nearest=11
    series.forEach(([time,value],j)=>{
      const distance=Math.hypot(X(time)-x,Y(value)-y)
      if(distance<nearest){nearest=distance;i=j}
    })
    drag={changed:false}
    if(even)i=Math.round(t/seconds*(series.length-1))
    if(i<0){
      i=series.findIndex(pt=>Math.abs(pt[0]-t)<.0001)
      if(i<0){
        series.push([t,v]);series.sort((a,b)=>a[0]-b[0])
        i=series.findIndex(pt=>pt[0]===t)
        drag.changed=true
      }
    }
    active=i
    if(locked(i)){drag=null;pick(i);return}
    if(even&&Math.abs(Y(series[i][1])-y)>6){series[i][1]=v;drag.changed=true}
    draw()
  }
  canvas.onpointermove=e=>{
    if(!drag)return
    const {t,v}=point(e)
    if(even){
      const i=Math.round(t/seconds*(series.length-1)),start=series[active][1]
      for(let j=Math.min(active,i);j<=Math.max(i,active);j++)
        series[j][1]=active===i?v:round(start+(v-start)*(j-active)/(i-active))
      active=i
    }else place(active,t,v)
    drag.changed=true;draw()
  }
  canvas.onpointerup=()=>{
    if(!drag)return
    const {changed}=drag;drag=null
    if(changed)save()
    else pick(active)
  }
  canvas.onpointercancel=()=>{drag=null;state.refresh()}
  watcher=new ResizeObserver(draw);watcher.observe(canvas)
  pick(active)
}
