// Complex transforms at the *written* length. Zero padding would change bin
// centres. Radix two uses Studio's existing plan. Most other window lengths
// are products of small primes. Bluestein covers the remaining lengths.
import {fft} from './dsp.js'

const quant=x=>Math.round(x*4294967296)/4294967296
const vector=n=>new Float64Array(n)

function chirp(n){
  const m=2**Math.ceil(Math.log2(2*n-1))
  const a=vector(m),b=vector(m),u=vector(m),v=vector(m),c=vector(n),s=vector(n)
  for(let i=0;i<n;i++){
    const t=Math.PI*((i*i)%(2*n))/n
    u[i]=c[i]=quant(Math.cos(t))
    v[i]=s[i]=quant(Math.sin(t))
    if(i){u[m-i]=u[i];v[m-i]=v[i]}
  }
  fft(u,v)
  return (x,y)=>{
    a.fill(0,n);b.fill(0,n)
    for(let i=0;i<n;i++){
      a[i]=x[i]*c[i]+y[i]*s[i]
      b[i]=y[i]*c[i]-x[i]*s[i]
    }
    fft(a,b)
    for(let i=0;i<m;i++){
      const w=a[i]*u[i]-b[i]*v[i]
      b[i]=a[i]*v[i]+b[i]*u[i];a[i]=w
    }
    fft(a,b,true)
    for(let i=0;i<n;i++){
      x[i]=a[i]*c[i]+b[i]*s[i]
      y[i]=b[i]*c[i]-a[i]*s[i]
    }
  }
}

function mixed(n,factors){
  const order=new Uint32Array(n),a=vector(n),b=vector(n)
  const c=vector(n),s=vector(n),u=vector(23),v=vector(23)
  for(let i=0;i<n;i++){
    let id=i,step=n
    for(const radix of factors){
      step/=radix
      order[i]+=(id%radix)*step
      id=Math.floor(id/radix)
    }
    c[i]=quant(Math.cos(2*Math.PI*i/n))
    s[i]=quant(-Math.sin(2*Math.PI*i/n))
  }
  const plans=[]
  let size=1
  for(const r of factors){
    const p=size
    size*=r
    const stride=n/size
    if(r===2){
      const sizeForPair=p*2
      plans.push(()=>{
        for(let at=0;at<n;at+=sizeForPair){
          for(let i=at,k=0;i<at+p;i++,k+=stride){
            const j=i+p,re=c[k]*a[j]-s[k]*b[j],im=c[k]*b[j]+s[k]*a[j]
            a[j]=a[i]-re;b[j]=b[i]-im;a[i]+=re;b[i]+=im
          }
        }
      })
      continue
    }
    const step=p*r,C=vector(r*r),S=vector(r*r)
    for(let i=0;i<r;i++)for(let j=0;j<r;j++){
      const k=(i*j%r)*(n/r)
      C[i*r+j]=c[k];S[i*r+j]=s[k]
    }
    plans.push(()=>{
      for(let at=0;at<n;at+=step)for(let j=at,k=0;j<at+p;j++,k+=stride){
        let re=u[0]=a[j],im=v[0]=b[j]
        for(let l=1,h=j+p;l<r;l++,h+=p){
          const q=l*k
          re+=u[l]=a[h]*c[q]-b[h]*s[q]
          im+=v[l]=b[h]*c[q]+a[h]*s[q]
        }
        a[j]=re;b[j]=im
        // Conjugate roots in opposite output bins. The input is complex.
        for(let h=1;h*2<r;h++){
          let xr=u[0],xi=v[0],yr=0,yi=0
          for(let l=1,d=h*r+1;l<r;l++,d++){
            xr+=u[l]*C[d];xi+=v[l]*C[d]
            yr-=v[l]*S[d];yi+=u[l]*S[d]
          }
          a[j+h*p]=xr+yr;b[j+h*p]=xi+yi
          a[j+(r-h)*p]=xr-yr;b[j+(r-h)*p]=xi-yi
        }
      }
    })
  }
  return (x,y)=>{
    for(let i=0;i<n;i++){a[i]=x[order[i]];b[i]=y[order[i]]}
    for(const run of plans)run()
    x.set(a);y.set(b)
  }
}

export function transform(n){
  if(!Number.isInteger(n)||n<2||n>65536)throw Error('Invalid transform length.')
  if((n&(n-1))===0)return fft
  let left=n
  const factors=[]
  for(const r of [2,3,5,7,11,13,17,19,23])while(left%r===0){
    factors.push(r);left/=r
  }
  const forward=left===1?mixed(n,factors):chirp(n)
  return (x,y,inverse=false)=>{
    if(!inverse)return forward(x,y)
    forward(y,x)
    for(let i=0;i<n;i++){x[i]/=n;y[i]/=n}
  }
}
