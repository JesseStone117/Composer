// Stereo planes are packed as real and imaginary inputs to a single transform.
import {RATE, at, clamp, gain} from './score.js'

const plans=new Map()
// JS engines may use different libm implementations. Round the filter
// coefficients well below 24-bit audio precision before accumulation.
const coefficient=x=>Math.round(x*4294967296)/4294967296
function plan(n){
  if(plans.has(n))return plans.get(n)
  const order=new Uint32Array(n),cos=new Float64Array(n/2),sin=new Float64Array(n/2)
  for(let i=1;i<n;i++)order[i]=(order[i>>1]>>1)|((i&1)*(n>>1))
  for(let i=0;i<n/2;i++){
    cos[i]=coefficient(Math.cos(2*Math.PI*i/n))
    sin[i]=-coefficient(Math.sin(2*Math.PI*i/n))
  }
  const table={order,cos,sin}
  plans.set(n,table)
  return table
}
export function fft(x,y,inverse=false){
  const n=x.length,{order,cos,sin}=plan(n)
  for(let i=0;i<n;i++){
    const j=order[i]
    if(j>i){
      const a=x[i],b=y[i]
      x[i]=x[j];y[i]=y[j];x[j]=a;y[j]=b
    }
  }
  for(let step=1;step<n;step*=2){
    const stride=n/(step*2)
    for(let base=0;base<n;base+=step*2){
      for(let i=base,k=0;i<base+step;i++,k+=stride){
        const j=i+step,c=cos[k],s=inverse?-sin[k]:sin[k]
        const a=c*x[j]-s*y[j],b=s*x[j]+c*y[j]
        x[j]=x[i]-a;y[j]=y[i]-b;x[i]+=a;y[i]+=b
      }
    }
  }
  if(inverse)for(let i=0;i<n;i++){ x[i]/=n; y[i]/=n }
}
export function stereo(n){return [new Float32Array(n),new Float32Array(n)]}
export function add(to,from,factor=1){
  for(let c=0;c<2;c++)for(let i=0;i<to[c].length;i++)to[c][i]+=from[c][i]*factor
  return to
}

// Convolve the two stage sends with separate measured L/R responses. Pack
// the two microphones together. Each source channel is a real input.
export function convolve(send,hall,master){
  const n=131072,hop=n-2*RATE
  const out=stereo(send[0].length)
  const lag=Math.round(RATE*master.preDelay/1000)
  const a=new Float64Array(n), b=new Float64Array(n)
  for(let channel=0;channel<2;channel++){
    const h=hall[channel]
    const l=new Float64Array(n),r=new Float64Array(n)
    for(let i=0;i<h.frames;i++){
      const tail=coefficient(Math.exp(-Math.max(0,i/RATE-.045)*4*(1/master.decay-1)))
      l[i]=h.left[i]*tail
      r[i]=h.right[i]*tail
    }
    fft(l,r)
    for(let i=0;i<out[0].length;i+=hop){
      a.fill(0);b.fill(0)
      a.set(send[channel].subarray(i,i+hop))
      fft(a,b)
      for(let k=0;k<n;k++){
        const s=a[k]*l[k]-b[k]*r[k]
        b[k]=a[k]*r[k]+b[k]*l[k]
        a[k]=s
      }
      fft(a,b,true)
      const len=Math.min(n,out[0].length-i-lag)
      for(let k=0;k<len;k++){
        out[0][i+lag+k]+=a[k]*master.space
        out[1][i+lag+k]+=b[k]*master.space
      }
    }
  }
  return out
}

export const bands=Array.from({length:37},(_,i)=>31.25*2**(i/4))
export const size=4096,hop=size/4
const taper=Float64Array.from({length:size},(_,i)=>coefficient(.5-.5*Math.cos(2*Math.PI*i/size)))
const frequency=Float64Array.from({length:size/2+1},(_,i)=>i*RATE/size)
const bandPosition=frequency.map(f=>clamp(Math.log2(Math.max(1,f)/bands[0])*4,0,bands.length-1))
const baseBand=bandPosition.map(Math.floor)
const blend=bandPosition.map((v,k)=>coefficient(v-baseBand[k]))
const nearest=bandPosition.map(Math.round)
export const frameCount=n=>Math.ceil((n+size/2)/hop)+1
export const frameTime=j=>(j-1)*hop/RATE
function frames(signal,callback,write=false){
  const len=signal[0].length
  const out=write?stereo(len):null
  const x=new Float64Array(size),y=new Float64Array(size)
  for(let frame=0;frame<frameCount(len);frame++){
    const start=(frame-1)*hop-size/2
    const lo=Math.max(0,-start),hi=Math.min(size,len-start)
    x.fill(0);y.fill(0)
    for(let i=lo;i<hi;i++){
      x[i]=signal[0][i+start]*taper[i]
      y[i]=signal[1][i+start]*taper[i]
    }
    fft(x,y)
    callback(x,y,frame)
    if(write){
      fft(x,y,true)
      // Four overlapping periodic Hann windows sum to 1.5 after squaring.
      for(let i=lo;i<hi;i++){
        out[0][i+start]+=x[i]*taper[i]/1.5
        out[1][i+start]+=y[i]*taper[i]/1.5
      }
    }
  }
  return out
}
export function analyse(signal){
  const count=frameCount(signal[0].length),n=bands.length
  const energy=new Float32Array(count*n),peak=new Float32Array(count*n)
  const power=new Float32Array(count)
  const scale=1/(size*size*.75)
  frames(signal,(x,y,j)=>{
    for(let k=0;k<size;k++){
      const i=j*n+nearest[Math.min(k,size-k)]
      const e=(x[k]*x[k]+y[k]*y[k])*scale
      energy[i]+=e
      power[j]+=e
      peak[i]=Math.max(peak[i],e)
    }
  })
  return {energy,power,peak,count}
}

// A smoothed, stereo-linked time/frequency grid in dB. The correction
// curves are retained in the report for audition, inspection and reuse.
export function applyMap(signal,corrections){
  const n=bands.length
  const gains=new Float64Array(n)
  return frames(signal,(x,y,j)=>{
    for(let i=0;i<n;i++)gains[i]=coefficient(gain(corrections[j*n+i]))
    for(let k=0;k<size;k++){
      const f=Math.min(k,size-k),i=baseBand[f]
      const g=gains[i]+blend[f]*((gains[i+1]??gains[i])-gains[i])
      x[k]*=g;y[k]*=g
    }
  },true)
}

// Mid, side and L/R balance can be automated independently by band.
// Bell shapes are evaluated once. The original complex phases stay intact.
export function image(signal,m){
  if(!m.eq?.length&&!m.bassMono&&m.width===1&&!m.spread&&!m.move&&!m.tone&&!m.colour)return signal
  const filters=(m.eq||[]).map(b=>({
    ...b,weight:frequency.map(f=>Math.exp(-.5*(Math.log2(Math.max(f,1)/b.hz)*b.q*1.7)**2))
  }))
  const tilt=frequency.map(f=>Math.tanh(Math.log2((f+1)/1000)*.68))
  const bass=frequency.map(f=>1-m.bassMono/(1+(f/132)**4))
  return frames(signal,(x,y,j)=>{
    const t=frameTime(j),dark=m.tone+at(m.colour,t,0)
    const width=m.width*at(m.spread,t,1),pan=at(m.move,t,0)
    const changes=filters.map(f=>{
      const mid=at(f.mid,t,0)
      return {mid,side:at(f.side,t,mid),balance:at(f.balance,t,0),weight:f.weight}
    })
    for(let k=0;k<=size/2;k++){
      const v=(size-k)%size
      const lr=(x[k]+x[v])*.5,li=(y[k]-y[v])*.5
      const rr=(y[k]+y[v])*.5,ri=(x[v]-x[k])*.5
      let mid=dark*tilt[k],side=mid,balance=0
      for(let i=0;i<changes.length;i++){
        const c=changes[i],w=c.weight[k]
        mid+=c.mid*w;side+=c.side*w;balance+=c.balance*w
      }
      const mg=coefficient(.5*gain(clamp(mid,-48,18)))
      const sg=coefficient(.5*width*bass[k]*gain(clamp(side,-48,18)))
      const rg=coefficient(gain(clamp(balance,-24,24)/2))
      const l=Math.sqrt(1-pan)/rg,r=Math.sqrt(1+pan)*rg
      const mr=(lr+rr)*mg,mi=(li+ri)*mg,sr=(lr-rr)*sg,si=(li-ri)*sg
      x[k]=l*(mr+sr)-r*(mi-si);y[k]=l*(mi+si)+r*(mr-sr)
      x[v]=l*(mr+sr)+r*(mi-si);y[v]=-l*(mi+si)+r*(mr-sr)
    }
  },true)
}
