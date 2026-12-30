// A follower measures the signal entering its own insert. It writes one
// row of centi-dB gains at a time. There is no second waveform or reference.
import {RATE,clamp,gain} from './score.js'
import {mapLength,createMatrix} from './matrix.js'

const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const powerDb=x=>10*Math.log10(Math.max(1e-20,x))

export function layout(stage,length){
  const w=stage.window,hop=w/8,half=w/2
  const first=Math.max(0,Math.round(stage.start*RATE))
  const last=Math.min(length,Math.round(stage.end*RATE))
  // Centres lie on the performance clock, including the final padded frame.
  const from=Math.max(0,(Math.floor((first-half)/hop)+1)*hop)
  const to=Math.min(Math.ceil(length/hop)*hop,Math.floor((last-1+half)/hop)*hop)
  return {first,last,from,to,hop,rows:Math.max(0,1+(to-from)/hop)}
}
export function bandsFor(n,scale){
  const top=RATE/2
  return Float64Array.from({length:n},(_,i)=>{
    if(n===1)return 0
    if(i===n-1)return top
    const u=i/(n-1)
    return scale==='ear'?Math.round(700*Math.expm1(u*Math.log1p(top/700))*1e6)/1e6:u*top
  })
}
// Linear scatter and gather share the exact same two weights. A single
// band pools the entire spectrum, useful for rides or an image trim.
export function projection(hz,w){
  const a=new Int32Array(w/2+1),r=new Float64Array(w/2+1)
  for(let k=0,i=0;k<a.length;k++){
    const f=k*RATE/w
    while(i+1<hz.length&&f>=hz[i+1])i++
    a[k]=i
    if(i+1<hz.length)r[k]=clamp((f-hz[i])/(hz[i+1]-hz[i]),0,1)
  }
  return {a,r}
}

// Interpolate a written power target across the follower's band centres
// and along the timeline. It contains desired levels, never measured audio.
function targetSurface({times,hz,values},centres){
  const field=new Float64Array(hz.length+1)
  const low=new Int32Array(centres.length),frac=new Float64Array(centres.length)
  for(let i=0,j=0;i<centres.length;i++){
    while(j+1<hz.length&&hz[j+1]<=centres[i])j++
    low[i]=j
    if(j+1<hz.length)frac[i]=clamp((centres[i]-hz[j])/(hz[j+1]-hz[j]),0,1)
  }
  let row=0
  return {
    set(t){
      while(row+1<times.length&&times[row+1]<=t)row++
      const next=Math.min(row+1,times.length-1)
      const w=next===row?0:clamp((t-times[row])/(times[next]-times[row]),0,1)
      for(let i=0;i<hz.length;i++){
        const u=values[row*hz.length+i],v=values[next*hz.length+i]
        field[i]=u+w*(v-u)
      }
    },
    at(i){
      const j=low[i]
      return field[j]+frac[i]*(field[j+1]-field[j])
    }
  }
}

export function follower(stage,length,norm,capture){
  const {follow:f,window:w}=stage,cols=f.bands,image=f.kind==='image'
  const {from,hop,rows}=layout(stage,length),half=w/2
  const channels=image?3:1,hz=bandsFor(cols,f.scale)
  const {a,r}=projection(hz,w)
  const goals=stage.goals?targetSurface(stage.goals,hz):null
  const frame=()=>new Float64Array(cols+1)
  const power=frame(),history=frame(),mid=frame(),right=frame(),slowMid=frame(),slowRight=frame()
  const units=new Int16Array(cols*channels)
  const weights=frame()
  const width=1-Math.exp(-hop*1000/(RATE*f.memory))
  const floor=gain(f.floor)**2,depth=f.depth,sensitivity=f.sensitivity
  for(let i=0;i<cols;i++){
    const delta=Math.log2(Math.max(hz[i],1)/stage.hz)*stage.q*1.7
    weights[i]=f.full||cols===1?1:Math.exp(-.5*delta*delta)
  }
  let output
  if(capture){
    mapLength({rows,bands:cols,channels})
    output=createMatrix(rows,cols,channels)
    output.hz.set(hz)
  }
  function measure(x,y,point){
    if(goals)goals.set(point/RATE)
    power.fill(0)
    if(image){mid.fill(0);right.fill(0)}
    for(let k=0;k<=half;k++){
      const j=k===0?0:w-k,i=a[k],q=r[k]
      const b=(k===0||k===half ? .5 : 1)*norm
      const p=.5*b*(x[k]*x[k]+y[k]*y[k]+x[j]*x[j]+y[j]*y[j])
      power[i]+=p*(1-q);power[i+1]+=p*q
      if(image){
        const lr=(x[k]+x[j])*.5,li=(y[k]-y[j])*.5
        const rr=(y[k]+y[j])*.5,ri=(x[j]-x[k])*.5
        const m=.5*b*((lr+rr)**2+(li+ri)**2),z=b*(rr*rr+ri*ri)
        mid[i]+=m*(1-q);mid[i+1]+=m*q
        right[i]+=z*(1-q);right[i+1]+=z*q
      }
    }
    for(let i=0;i<cols;i++){
      const p=power[i],h=history[i],level=powerDb(p+floor)
      const delta=level-powerDb(h+floor)
      const audible=p/(p+floor*3)
      const amount=weights[i]*audible*depth
      const rise=smooth(delta/sensitivity)
      let factor=0
      switch(f.kind){
        case 'attack':factor=rise;break
        case 'sustain':factor=(1-rise)*smooth((delta+2*sensitivity)/(2*sensitivity));break
        case 'tail':factor=smooth(-delta/sensitivity);break
        case 'level':{
          const target=goals?goals.at(i):stage.threshold
          // Smoothed power keeps a rider from reacting to every cycle.
          const detected=powerDb(h+width*(p-h)+floor)
          factor=clamp((detected-target)/sensitivity,-1,1)
          break
        }
        case 'partials':{
          // Compare a local peak with its shoulders. Spare the leading edge.
          const lo=Math.max(0,i-2),hi=Math.min(cols-1,i+2)
          const other=(power[lo]+power[hi])*.5
          factor=smooth((level-powerDb(other+floor)-1)/sensitivity)*(1-rise)
          break
        }
        case 'image':{
          const t=history[i]=h+width*(p-h)
          const m=slowMid[i]+=width*(mid[i]-slowMid[i])
          const r=slowRight[i]+=width*(right[i]-slowRight[i])
          const lr=powerDb(r+floor)-powerDb(t-r+floor)
          const sm=powerDb(t-m+floor)-powerDb(m+floor)
          // Negative depth damps an imbalance. Leave centred mono centred.
          const widthChange=amount*clamp((sm-f.width)/sensitivity,-1,1)
          units[3*i]=Math.round(-50*widthChange)
          units[3*i+1]=Math.round(50*widthChange)
          units[3*i+2]=Math.round(100*amount*clamp(lr/sensitivity,-1,1))
          continue
        }
      }
      units[i]=Math.round(100*factor*amount)
      history[i]=h+width*(p-h)
    }
    if(output){
      const at=(point-from)/hop
      output.times[at]=point/RATE
      output.units.set(units,at*units.length)
    }
  }
  return {channels,hz,a,r,units,measure,output}
}
