// Ordered stereo processors for an isolated section, room return or master.
// A pass writes the *change* against the original STFT into a separate buffer.
// This leaves bypassed samples and the audio outside a pass completely intact.
import {RATE,clamp,db,at,gain,check} from './score.js'
import {precisionStage} from './precision.js'
import {fft,stereo} from './dsp.js'

const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const round=x=>Math.round(x*4294967296)/4294967296
function position(axis,t){
  if(axis.length===1||t<=axis[0])return 0
  if(t>=axis.at(-1))return axis.length-1
  let a=0,b=axis.length-1
  while(a+1<b){
    const m=(a+b)>>1
    if(axis[m]<=t)a=m
    else b=m
  }
  return a+(t-axis[a])/(axis[b]-axis[a])
}

// The grid is time-major. Each cell stores either linked gain or
// mid gain, side gain and the right-minus-left difference in dB.
function surface(map,count,step){
  const {times,hz,values}=map
  const cols=hz.length,cells=times.length*cols,channels=values.length/cells
  const indices=new Int32Array(count),ratio=new Float64Array(count)
  for(let k=0;k<count;k++){
    const pos=position(hz,k*step)
    indices[k]=Math.floor(pos)*channels
    ratio[k]=pos-Math.floor(pos)
  }
  const row=new Float64Array(cols*channels+channels)
  return {
    set(t){
      const u=position(times,t),j=Math.floor(u)
      const a=j*cols*channels,b=Math.min(j+1,times.length-1)*cols*channels
      for(let i=0;i<cols*channels;i++)row[i]=values[a+i]+(u-j)*(values[b+i]-values[a+i])
    },
    gain(k,c){
      if(channels===1&&c===2)return 0
      const i=indices[k]+(channels===1?0:c)
      return row[i]+ratio[k]*(row[i+channels]-row[i])
    }
  }
}
export function mixStage(audio,stage,offset=0,assets={}){
  const log={name:stage.name,scope:stage.scope,mode:stage.mode,bypass:stage.bypass,frames:0,peak:0}
  if(stage.bypass||!stage.amount)return log
  if(stage.precision||stage.matrix||stage.mode==='follow'){
    check(!offset,'Precision stages require the complete bus clock.')
    return precisionStage(audio,stage,log,assets)
  }
  const len=audio[0].length
  const first=Math.max(0,Math.round(stage.start*RATE)-offset)
  const last=Math.min(len,Math.round(stage.end*RATE)-offset)
  if(first>=last)return log
  const w=stage.window,N=2**Math.ceil(Math.log2(w)),hop=w/4,half=N/2
  // The Hann aperture has the requested sample length, including non-power
  // of two settings. Padding only determines the spacing of the FFT bins.
  const window=Float64Array.from({length:w},(_,j)=>round(.5-.5*Math.cos(Math.PI*2*j/w)))
  const weights=Float64Array.from({length:half+1},(_,i)=>
    round(Math.exp(-.5*(Math.log2(Math.max(i*RATE/N,1)/stage.hz)*stage.q*1.7)**2)))
  const x=new Float64Array(N),y=new Float64Array(N)
  const difference=stereo(last-first)
  const grid=stage.map&&surface(stage.map,half+1,RATE/N)
  const baseline=new Float64Array(half+1)
  const k1=grid?0:weights.findIndex(v=>v>1e-5)
  let k2=half
  if(k1===-1)return log
  if(!grid)while(k2>k1&&weights[k2]<1e-5)k2--
  const dynamic=stage.mode!=='tone'&&!grid
  let envelope=0
  const lambda=1-Math.exp(-hop/(.112*RATE))
  const scale=1/(N*w*.375)
  let lastLive=-Infinity
  for(let point=(Math.floor((first+offset)/hop)-1)*hop-offset;point<last+hop*2;point+=hop){
    const start=point-w/2,a=Math.max(0,-start),b=Math.min(w,len-start)
    x.fill(0);y.fill(0)
    let active=false
    for(let j=a;j<b;j++){
      const l=audio[0][start+j],r=audio[1][start+j]
      active=active||l!==0||r!==0
      x[j]=l*window[j];y[j]=r*window[j]
    }
    if(!active)continue
    fft(x,y)
    if(point-lastLive>hop*1.5){envelope=0;baseline.fill(0)}
    lastLive=point
    let gate=1
    if(dynamic){
      let power=0
      for(let k=k1;k<=k2;k++){
        const v=(N-k)%N
        power+=weights[k]*(x[k]*x[k]+y[k]*y[k]+x[v]*x[v]+y[v]*y[v])
      }
      const level=db(Math.sqrt(power*scale)),lastDb=db(Math.sqrt(envelope*scale))
      const onset=smooth((level-lastDb+1)/11)*smooth((level+84)/24)
      if(stage.mode==='attack')gate=onset
      if(stage.mode==='body')gate=1-onset
      if(stage.mode==='loud')gate=smooth((level-stage.threshold+5)/12)
      if(stage.mode==='quiet')gate=smooth((stage.threshold-level+4)/12)
      envelope+=lambda*(power-envelope)
    }
    const t=clamp((point+offset)/RATE,stage.start,stage.end)
    const mid=at(stage.mid,t,0),side=at(stage.side,t,mid),balance=at(stage.balance,t,0)
    if(grid)grid.set(t)
    // Make bins outside a bell exactly zero in the delta transform.
    for(let k=0;k<=half;k++){
      const v=(N-k)%N
      if(k<k1||k>k2){x[k]=0;y[k]=0;x[v]=0;y[v]=0;continue}
      const lr=(x[k]+x[v])*.5,li=(y[k]-y[v])*.5
      const rr=(y[k]+y[v])*.5,ri=(x[v]-x[k])*.5
      let factor=stage.amount*gate
      if(!grid)factor*=weights[k]
      if(stage.mode==='resonance'){
        const amp=lr*lr+li*li+rr*rr+ri*ri
        // Expose persistent, louder partials while sparing the attack.
        baseline[k]+=lambda*(amp-baseline[k])
        factor*=smooth((db(Math.sqrt(baseline[k]*scale))+6-stage.threshold)/14)
          *clamp(2*baseline[k]/Math.max(1e-18,amp),0,1)
      }
      const mg=clamp(factor*(mid+(grid?grid.gain(k,0):0)),-72,24)
      const sg=stage.linked?mg:clamp(factor*(side+(grid?grid.gain(k,1):0)),-72,24)
      const pan=stage.linked?0:clamp(factor*(balance+(grid?grid.gain(k,2):0)),-36,36)
      log.peak=Math.max(log.peak,Math.abs(mg),Math.abs(sg),Math.abs(pan))
      const m=round(.5*gain(mg)),s=stage.linked?m:round(.5*gain(sg))
      const right=pan?round(gain(pan/2)):1
      const mr=(lr+rr)*m,mi=(li+ri)*m,sr=(lr-rr)*s,si=(li-ri)*s
      const dl=(mr+sr)/right-lr,di=(mi+si)/right-li
      const dr=(mr-sr)*right-rr,dj=(mi-si)*right-ri
      x[k]=dl-dj;y[k]=di+dr;x[v]=dl+dj;y[v]=dr-di
    }
    fft(x,y,true)
    log.frames++
    for(let i=Math.max(a,first-start);i<Math.min(b,last-start);i++){
      const f=start+i-first
      difference[0][f]+=x[i]*window[i]/1.5
      difference[1][f]+=y[i]*window[i]/1.5
    }
  }
  for(let k=first;k<last;k++){
    const dist=Math.min(k+offset-stage.start*RATE,stage.end*RATE-(k+offset))
    const env=stage.fade?smooth(dist/(stage.fade*RATE)):1
    audio[0][k]+=difference[0][k-first]*env
    audio[1][k]+=difference[1][k-first]*env
  }
  check(Number.isFinite(log.peak),'Check levels in '+stage.name+'.')
  return log
}
export function processChain(signal,m,scope,report,progress,assets={}){
  for(let i=0;i<(m.chain?.length??0);i++){
    const stage=m.chain[i]
    if(stage.scope!==scope)continue
    if(!stage.bypass)progress('Mixing '+stage.name)
    const capture=assets.capture?.index===i?assets.capture:null
    report.push({index:i,...mixStage(signal,stage,0,{matrices:assets.matrices,capture})})
  }
  return signal
}
