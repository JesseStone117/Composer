// Exact-length, eight-overlap spectral inserts. A map, a packed table and
// a live follower all drive this same renderer. Gain interpolation is in dB.
import {RATE,at,clamp,gain,check} from './score.js'
import {stereo} from './dsp.js'
import {transform} from './transform.js'
import {matrixFor} from './matrix.js'
import {follower,projection,layout} from './follow.js'

const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const coefficient=x=>Math.round(x*4294967296)/4294967296

function table(stage,matrices){
  const grid=stage.matrix?matrixFor(stage.matrix,matrices):stage.map
  const {times,hz}=grid,values=grid.units??grid.values,mult=grid.units ? .01 : 1
  const channels=values.length/(times.length*hz.length)
  const {a,r}=projection(hz,stage.window),stride=hz.length*channels
  const row=new Float64Array(stride+channels)
  let index=0
  function update(point){
    const t=point/RATE+(stage.matrix?.origin??0)
    while(index+1<times.length&&t>=times[index+1])index++
    const next=Math.min(index+1,times.length-1)
    const w=index===next?0:clamp((t-times[index])/(times[next]-times[index]),0,1)
    const at=index*stride,end=next*stride
    for(let i=0;i<stride;i++){
      const left=values[at+i]
      row[i]=(left+(values[end+i]-left)*w)*mult
    }
  }
  return {a,r,hz,channels,row,update,rows:times.length}
}

// A small, bounded preview of the actual moves. The largest absolute
// change wins each pixel. These diagnostics never feed the signal path.
function thumbnail(cols,rows){
  const width=Math.min(rows,120),height=Math.min(cols,40)
  const pixels=new Int16Array(width*height)
  const bins=Int32Array.from({length:cols},(_,i)=>Math.floor(i*height/cols)*width)
  return {
    record(frame,row,channels){
      const x=Math.floor(frame*width/rows)
      for(let i=0,k=0;i<cols;i++,k+=channels){
        const j=bins[i]+x
        let value=row[k]
        for(let c=1;c<channels;c++)if(Math.abs(row[k+c])>Math.abs(value))value=row[k+c]
        const v=Math.round(value*100)
        if(Math.abs(v)>Math.abs(pixels[j]))pixels[j]=v
      }
    },
    read:()=>({width,height,centidb:Array.from(pixels)})
  }
}

export function precisionStage(signal,stage,log,assets={}){
  const w=stage.window,n=signal[0].length,half=w/2
  const {first,last,from,to,hop,rows}=layout(stage,n)
  if(first>=last||rows===0)return log
  const fft=transform(w)
  const taper=Float32Array.from({length:w},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(w-1)))
  let energy=0
  for(let j=0;j<w;j++)energy+=taper[j]*taper[j]
  const follow=stage.mode==='follow'?follower(stage,n,1/(w*energy),!!assets.capture):null
  const grid=follow??table(stage,assets.matrices)
  const {a,r,channels}=grid,cols=grid.hz.length
  const row=grid.row??new Float64Array(cols*channels+channels)
  const mono=stage.linked
  const size=last-first,change=stereo(size),norm=new Float32Array(size)
  const x=new Float64Array(w),y=new Float64Array(w)
  const thumb=thumbnail(cols,rows)
  let used=0,absolute=0,total=0,frame=0
  log.precision=true;log.window=w;log.hop=hop
  log.rows=grid.rows??rows;log.bands=cols;log.channels=channels;log.settings=log.rows*cols*channels
  for(let point=from;point<=to;point+=hop,frame++){
    const start=point-half,lo=Math.max(0,-start),hi=Math.min(w,n-start)
    const left=Math.max(lo,first-start),right=Math.min(hi,last-start)
    if(lo){x.fill(0,0,lo);y.fill(0,0,lo)}
    if(hi<w){x.fill(0,hi);y.fill(0,hi)}
    let live=false
    for(let i=lo;i<hi;i++){
      const l=signal[0][i+start],z=signal[1][i+start]
      x[i]=l*taper[i];y[i]=z*taper[i]
      if(l!==0||z!==0)live=true
    }
    for(let i=left;i<right;i++)norm[i+start-first]+=taper[i]*taper[i]
    if(live)fft(x,y)
    if(follow){
      follow.measure(x,y,point)
      for(let j=0;j<cols*channels;j++)row[j]=follow.units[j]*.01
    }else grid.update(point)
    thumb.record(frame,row,channels)
    if(!live)continue

    const t=clamp(point/RATE,stage.start,stage.end)
    const mid=at(stage.mid,t,0),side=at(stage.side,t,mid),balance=at(stage.balance,t,0)
    for(let k=0;k<=half;k++){
      const j=k===0?0:w-k,i=a[k]*channels,b=i+channels,q=r[k]
      const base=row[i]+(row[b]-row[i])*q
      const mg=clamp(stage.amount*(mid+base),-80,24)
      const sg=mono?mg:clamp(stage.amount*(side+(channels===1?base:
        row[i+1]+(row[b+1]-row[i+1])*q)),-80,24)
      const pan=mono?0:clamp(stage.amount*(balance+(channels===1?0:
        row[i+2]+(row[b+2]-row[i+2])*q)),-36,36)
      const peak=Math.max(Math.abs(mg),Math.abs(sg),Math.abs(pan))
      log.peak=Math.max(log.peak,peak)
      absolute+=peak;total++
      if(!peak){x[k]=y[k]=x[j]=y[j]=0;continue}
      used++
      // Subtract the dry signal first. A flat map stays bit-identical.
      if(mg===sg&&pan===0){
        const delta=coefficient(gain(mg))-1
        x[k]*=delta;y[k]*=delta
        if(k!==j){x[j]*=delta;y[j]*=delta}
        continue
      }
      const lr=(x[k]+x[j])*.5,li=(y[k]-y[j])*.5
      const rr=(y[k]+y[j])*.5,ri=(x[j]-x[k])*.5
      const m=coefficient(.5*gain(mg)),s=coefficient(.5*gain(sg))
      const tilt=pan?coefficient(gain(pan*.5)):1
      const mr=(lr+rr)*m,mi=(li+ri)*m,sr=(lr-rr)*s,si=(li-ri)*s
      const dl=(mr+sr)/tilt-lr,di=(mi+si)/tilt-li
      const dr=(mr-sr)*tilt-rr,dj=(mi-si)*tilt-ri
      x[k]=dl-dj;y[k]=di+dr;x[j]=dl+dj;y[j]=dr-di
    }
    fft(x,y,true)
    log.frames++
    for(let i=left;i<right;i++){
      const at=start+i-first
      change[0][at]+=x[i]*taper[i]
      change[1][at]+=y[i]*taper[i]
    }
  }
  let input=0,output=0,delta=0
  for(let j=0;j<size;j++){
    const k=j+first
    const dist=Math.min(k-stage.start*RATE,stage.end*RATE-k)
    const weight=(stage.fade?smooth(dist/(stage.fade*RATE)):1)/norm[j]
    for(let c=0;c<2;c++){
      const dry=signal[c][k]
      signal[c][k]=dry+change[c][j]*weight
      const wet=signal[c][k]
      input+=dry*dry;output+=wet*wet;delta+=(wet-dry)**2
    }
  }
  check(Number.isFinite(output)&&Number.isFinite(log.peak),'Check levels in '+stage.name+'.')
  log.mean=absolute/Math.max(1,total);log.active=used/Math.max(1,total)
  log.changeDb=10*Math.log10((output+1e-30)/(input+1e-30))
  log.residualDb=delta&&input?10*Math.log10(delta/input):null
  log.preview=thumb.read()
  if(follow?.output)assets.capture.buffer=follow.output.buffer
  return log
}
