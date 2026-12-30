import {RATE,at,shape,gain,db,clamp,check,instruments} from './score.js'
import {playEvent} from './players.js'
import {sections,groupFor} from './sections.js'
import {stereo} from './dsp.js'

export function unpack(bytes,name){
  const len=new DataView(bytes).getUint32(0,true)
  const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,4,len)))
  check(meta.format===1&&meta.rate===RATE&&meta.voice===name,'Instrument bank mismatch.')
  let pos=len+4
  const takes=meta.takes.map(item=>{
    const {frames,scale}=item
    check(Number.isInteger(frames)&&frames>0&&frames<=RATE*8&&scale>0&&scale<1,'Invalid take.')
    const channels=item.channels??2
    check(channels===1||channels===2,'Invalid instrument channels.')
    const view=new DataView(bytes,pos,frames*channels*2)
    pos+=frames*channels*2
    // Keep unused articulations in the packed form until a player needs them.
    let left,right
    function decode(){
      if(left)return
      left=new Float32Array(frames)
      right=channels===1?left:new Float32Array(frames)
      for(let i=0;i<frames;i++){
        left[i]=view.getInt16(i*channels*2,true)*scale
        if(channels===2)right[i]=view.getInt16(i*4+2,true)*scale
      }
    }
    return {...item,get left(){decode();return left},get right(){decode();return right}}
  })
  check(pos===bytes.byteLength,'Unexpected instrument data.')
  return takes
}
export function needed(s){
  return [...new Set([...s.parts.map(p=>p.voice),'hall'])]
}

export function playingBanks(s){
  const solo=s.parts.some(p=>p.solo)
  const any=Object.values(s.master.buses||{}).some(b=>b.solo)
  return needed({parts:s.parts.filter(p=>{
    const b=s.master.buses?.[groupFor(p)]
    return p.notes.length&&!p.mute&&(!solo||p.solo)&&!b?.mute&&(!any||b?.solo)
  })})
}

function pick(bank,n){
  bank=bank.filter(t=>(t.layer||0)===n.layer)
  check(bank.length,'This instrument has only one recorded layer.')
  if(n.take){
    const choice=bank.find(record=>record.root===n.take)
    check(choice,'Take '+n.take+' is unavailable. Choose Auto or another recorded pitch.')
    return choice
  }
  return bank.reduce((near,s)=>Math.abs(near.root-n.p)<=Math.abs(s.root-n.p)?near:s)
}
export function cubic(x,i,f){
  const a=x[i-1],b=x[i],c=x[i+1],d=x[i+2]
  return b+f*.5*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))
}
function join(a,b,part){
  if(!a||!b||part.voice==='harp'||Math.abs(a.t+a.d-b.t)>.012)return 0
  return Math.max(0,Math.min((b.join??part.join)/1000,a.d*.41,b.d*.41))
}
// The measured microphone level sets the gain for a whole take. Native
// log10 can differ by one bit between engines and flip a Float32 sample.
// Reduce x to [1/sqrt(2), sqrt(2)], then evaluate log(x) from the first
// twelve odd powers of (x-1)/(x+1). The omitted terms are below 2e-20.
// Called once per take, never on the sample loop.
export function takeLevel(amplitude){
  let x=Math.max(1e-6,amplitude),exponent=0
  if(!Number.isFinite(x))return x
  while(x<Math.SQRT1_2){x*=2;exponent--}
  while(x>Math.SQRT2){x*=.5;exponent++}
  const t=(x-1)/(x+1),s=t*t
  let terms=1/23
  for(let k=21;k>=3;k-=2)terms=1/k+s*terms
  const remainder=2*t*(1+s*terms)
  // Split log10(2) so adding the fraction loses only one rounding.
  const high=.3010299955494702,low=1.1451100898021839e-10
  return 20*(exponent*high+(exponent*low+remainder*Math.LOG10E))
}

export function microphone(take,offset,length,anchor){
  // Remove the component of Side that is a scaled copy of Mid. This is
  // microphone bias, distinct from the desired pan and the diffuse field.
  // The direct mono sum remains invariant at every anchor setting.
  const end=Math.min(take.frames,offset+Math.max(.13,Math.min(3,length))*RATE)
  let power=0,side=0,cross=0,n=0
  for(let i=offset;i<end;i+=6){
    const v=(take.left[i]+take.right[i])*.5
    const s=(take.left[i]-take.right[i])*.5
    power+=v*v;side+=s*s;cross+=s*v;n++
  }
  const slope=anchor*clamp(cross/Math.max(1e-20,power),-1.25,1.25)
  const diffuse=Math.sqrt(Math.max(1e-20,side-2*cross*slope+power*slope*slope))
  const scale=1-anchor*Math.max(0,1-.68*Math.sqrt(power)/diffuse)
  const balance=db(Math.sqrt(Math.max(0,power+side-2*cross)))-db(Math.sqrt(Math.max(0,power+side+2*cross)))
  return {level:takeLevel(Math.sqrt(power/Math.max(n,1))),slope,scale,balance}
}
const sin=Math.sin
const pi=Math.PI
const pole=f=>1-Math.exp(-2*pi*f/RATE)
const airPole=pole(2240)

function sound(out,p,n,i,bank,log,dampAt=Infinity,origin=0){
  const def=instruments[p.voice],s=pick(bank,n)
  const before=join(p.notes[i-1],n,p),after=join(n,p.notes[i+1],p)
  const gap=after?0:Math.min(p.breath*.001,n.d*.42)
  const start=Math.max(0,Math.round((n.t-before/2)*RATE)-origin)
  const end=Math.min(out[0].length,Math.round(Math.min(dampAt,n.t+n.d+after/2-gap)*RATE)-origin)
  const duration=Math.max(.02,(end-start)/RATE)
  const a=(n.attack??p.attack)/1000,b=(n.release??p.release)/1000
  const attack=before||Math.max(.0004,Math.min(a,duration*.46))
  const release=after||Math.max(.003,Math.min(b,duration*.68,dampAt<n.t+n.d?.065:Infinity))
  const pluck=p.voice==='harp',bow=p.voice==='violin'||p.voice==='cello'
  const rate=2**((n.p-s.root)/12)
  const initial=before?.39:0
  // Keep the recorded pluck. For a joined note enter inside the held bow
  // or air column, at a different position for repeated turns.
  const readAt=n.offset || (pluck?0:Math.max(0,s.attack/1000*(before?1.17:.57)+initial+
    (before?((i*73+31)%101)/230:0)-.042))
  const offset=Math.max(1,s.onset+Math.round(readAt*RATE))
  check(offset<s.frames-RATE*.65,'Start the take earlier.')
  const mic=microphone(s,offset,duration*rate,p.anchor)
  const section=pluck?s.level:mic.level
  const match=clamp(-36-section,-16,16)*p.levelMatch
  const amp=n.g*gain(9+match)
  const tune=n.cents+p.pitch-s.cents*p.calibration
  const bend=n.bend,arc=n.shape,colour=n.tone
  const tremor=n.vibrato??p.vibrato
  // Ease the brightest bow takes toward their neighbours. This changes
  // upper partials only. It leaves the recorded vibrato completely intact.
  const soften=bow?clamp(s.treble+14,0,11)*p.soften:0
  const loopEnd=s.frames-Math.round(.24*RATE),period=Math.round(2.31*RATE)
  const fade=Math.round(.39*RATE)
  let pos=offset,looped=false,lowL=0,lowR=0
  let energy=0,peak=0,speed=1,level=0,levelStep=0,high=1,highStep=0
  const block=32
  const dynamic=u=>{
    const v=shape(arc,u,1)
    return amp*v*gain(n.accent*Math.exp(-u*duration/.092))
  }
  const brightness=u=>gain(shape(colour,u,0)-soften+(bow?2.8*(shape(arc,u,1)-1):0))
  level=dynamic(0);high=brightness(0)
  for(let k=start;k<end;k++){
    const frame=k-start
    if(!(frame%block)){
      const time=frame/RATE,u=frame/(end-start)
      const next=Math.min(1,(frame+block)/(end-start))
      const slide=n.slide*(1-clamp(time/Math.min(.153,.45*duration),0,1))**2
      const vib=tremor*clamp((time-p.delay)/.27,0,1)*sin(time*p.rate*2*pi+.22*sin(7*time))
      speed=rate*2**((tune+slide+shape(bend,u,0)+vib)/1200)
      levelStep=(dynamic(next)-level)/block
      highStep=(brightness(next)-high)/block
    }
    const j=Math.floor(pos),f=pos-j
    let l=cubic(s.left,j,f),r=cubic(s.right,j,f)
    if(pos>=loopEnd-fade){
      const phase=(pos-loopEnd+fade)*pi/(2*fade)
      const a=Math.cos(phase),b=sin(phase)
      l=l*a+cubic(s.left,j-period,f)*b
      r=r*a+cubic(s.right,j-period,f)*b
      looped=true
    }
    const up=Math.min(1,frame/(RATE*attack))
    const down=Math.min(1,(end-k-1)/(RATE*release))
    const ampNow=level*sin(up*pi/2)*sin(down*pi/2)
    lowL+=airPole*(l-lowL);lowR+=airPole*(r-lowR)
    l=(lowL+(l-lowL)*high)*ampNow
    r=(lowR+(r-lowR)*high)*ampNow
    const mono=(l+r)*.5,difference=((l-r)*.5-mic.slope*mono)*mic.scale
    out[0][k]+=mono+difference;out[1][k]+=mono-difference
    peak=Math.max(peak,Math.abs(l),Math.abs(r))
    energy+=l*l+r*r
    level+=levelStep;high+=highStep
    pos+=speed
    if(pos>=loopEnd)pos-=period
  }
  const flags=[]
  if(n.p<def.lo||n.p>def.hi||Math.abs(n.p-s.root)>4)flags.push('Large pitch shift')
  if(looped)flags.push('Extended sustain')
  if(dampAt<n.t+n.d-.00001)flags.push('Harp string damped before the next pluck')
  if(!pluck&&p.notes[i-1]&&n.t+.012<p.notes[i-1].t+p.notes[i-1].d)flags.push('Overlapping players')
  if(Math.abs(s.cents)*(1-p.calibration)>10)flags.push('Check tuning')
  if(tremor>12&&s.spread>6)flags.push('Two vibratos')
  if(peak<1e-6&&n.g>0)flags.push('Silent take')
  log.push({t:n.t,p:n.p,d:n.d,root:s.root,layer:n.layer,offset:offset/RATE,attack,release,
    join:before,correction:-s.cents*p.calibration,spread:s.spread,match,soften,
    treble:s.treble,fundamental:s.fundamental,pickup:s.attack,looped,
    micBalance:mic.balance,sideTrim:db(mic.scale),projection:mic.slope,
    peak:db(peak),rms:db(Math.sqrt(energy/Math.max(1,2*(end-start)))),flags})
}

export function perform(p,frames,bank,{offset=0,first=0,last=p.notes.length}={}){
  const custom=p.notes.some(n=>n.send!==undefined)
  const wet=custom?stereo(frames):null
  const extended=Object.hasOwn(sections,p.voice)||custom||p.attackMatch>0||p.bow!=null||p.contact!=null||p.shift!=null||
    p.notes.some(n=>['pan','sample','second','bow','contact','handoff','shift','fader'].some(k=>n[k]!=null))
  const audio=stereo(frames),log=[]
  const damp=[]
  if(p.voice==='harp'){
    // Each string has only one sounding length. A new pluck stops its
    // previous vibration without cutting the tails on adjacent strings.
    const next=new Map()
    for(let i=p.notes.length-1;i>=0;i--){
      const n=p.notes[i]
      damp[i]=next.get(n.p)
      if(n.g>0)next.set(n.p,n.t+((n.shift??0)+(p.shift??0))*.001)
    }
  }
  for(let i=first;i<last;i++){
    const n=p.notes[i]
    if(extended)log.push(playEvent(audio,wet,p,n,i,bank,offset,damp[i]))
    else sound(audio,p,n,i,bank,log,damp[i],offset)
  }
  return {audio,log,wet}
}

// Per-part faders, high pass, tone, stereo width and seating. All moves
// interpolate through the note. The hall send stays independent of the pan.
export function seat(signal,p,origin=0){
  const h=pole(instruments[p.voice].hp*.64),b=pole(410)
  let hpL=0,hpR=0,bL=0,bR=0,aL=0,aR=0
  const warm=gain(p.warmth)-1
  let l=0,r=0,air=0
  const controls=t=>{
    const g=gain(p.db+at(p.ride,t,0))
    const pan=clamp(p.pan+at(p.move,t,0),-1,1)
    return [g*Math.sqrt(1-pan),g*Math.sqrt(1+pan),gain(p.air+at(p.colour,t,0))-1]
  }
  ;[l,r,air]=controls(origin/RATE)
  for(let i=0;i<signal[0].length;i+=128){
    const [left,right,colour]=controls((i+128+origin)/RATE)
    const dl=(left-l)/128,dr=(right-r)/128,da=(colour-air)/128
    for(let j=i;j<Math.min(i+128,signal[0].length);j++){
      let x=signal[0][j],y=signal[1][j]
      hpL+=h*(x-hpL);hpR+=h*(y-hpR)
      x-=hpL;y-=hpR
      bL+=b*(x-bL);bR+=b*(y-bR)
      aL+=airPole*(x-aL);aR+=airPole*(y-aR)
      x+=warm*bL+air*(x-aL)
      y+=warm*bR+air*(y-aR)
      const mid=(x+y)*.5,side=(x-y)*.5*p.width
      signal[0][j]=(mid+side)*l
      signal[1][j]=(mid-side)*r
      l+=dl;r+=dr;air+=da
    }
  }
  return signal
}
