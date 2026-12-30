import {loadSampler} from './sampler.js'
import {end,parse,isPieceId} from './model.js'

export async function fetchBytes(path){
  const r=await fetch(path)
  if(!r.ok) throw Error('Could not load '+path+'. Please reload the page.')
  return r.arrayBuffer()
}
function decode64(value){
  const binary=atob(value)
  const bytes=new Uint8Array(binary.length)
  for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i)
  return bytes
}
async function readPackage(path,limit,error,optional=false){
  const response=await fetch(path,{cache:'no-store'})
  if(optional&&response.status===404)return null
  if(!response.ok)throw Error('Recording unavailable.')
  if(Number(response.headers.get('Content-Length'))>limit)throw Error(error)
  const bytes=await response.arrayBuffer()
  if(bytes.byteLength>limit)throw Error(error)
  return JSON.parse(new TextDecoder().decode(bytes))
}
export async function loadStudy(original=false){
  const payload=await readPackage('./library/study.json',4096,'The study must contain only a short score.',true)
  if(payload===null)return null
  if(payload.format!=='composer-notes-2'||'mix' in payload)throw Error('Unsupported study format.')
  const score=parse(payload)
  return original?payload:score
}
export async function loadLibrary(){
  const data=await readPackage('./library/public.json',2*1024*1024,'The catalog is too large.',true)
  if(data===null)return []
  if(data.format!=='composer-library-1'||!Array.isArray(data.pieces))throw Error('Unsupported library format.')
  const pieces=[]
  for(const item of data.pieces){
    if(!isPieceId(item?.id)||typeof item.title!=='string'||!Number.isFinite(item.duration)||
       item.duration<1||item.duration>3600)continue
    pieces.push({id:item.id,title:item.title.slice(0,72),duration:item.duration,
      description:typeof item.description==='string'?item.description:''})
  }
  return pieces
}
export async function loadPiece(id){
  if(!isPieceId(id))throw Error('Invalid piece ID.')
  const payload=await readPackage('./library/'+id+'.json',100*1024*1024,'The orchestra file is too large.')
  if(payload.format!=='composer-piece-1'||typeof payload.mix!=='string'||!payload.mix)
    throw Error('Unsupported orchestra format.')
  let score
  try{score=parse(payload)}catch(err){
    if(!payload.orchestra)throw err
    // A bad optional timeline must never prevent hearing the original mix.
    score=parse({...payload,orchestra:undefined})
  }
  score.description=typeof payload.description==='string'?payload.description:''
  const mix=decode64(payload.mix)
  // Web Audio takes ownership of the input buffer. Retain the compressed
  // performance in memory for MP3 export and reopening the score.
  delete payload.mix
  // The comparison is listening material only. Keep it out of the editor,
  // Studio projects, full-track exports and the renderer.
  const comparison=payload.comparison
  delete payload.comparison
  return {score,original:payload,bytes:()=>mix.slice().buffer,comparison}
}

// The editor, reference and offline renders share one note scheduler.
export function scheduleNotes(play,bus,{notes,tone,first,hi,rate,boundary},track=()=>{}){
  for(const n of notes){
    if(n.t>=hi) break
    if(end(n)<=first) continue
    const t=Math.max(n.t,first),d=(Math.min(end(n),hi)-t)/rate
    if(d>.006) track(play(bus,tone,n.p,boundary+(t-first)/rate,d,1,(t-n.t)/rate,
      n.dynamics,n.d/rate))
  }
}

// Build the waveform from the same decoded samples the audio clock follows.
export function peaks(buffer,count=2200){
  const x=buffer.getChannelData(0),vals=[]
  for(let a=0;a<count;a++){
    const start=Math.floor(a*x.length/count),stop=Math.floor((a+1)*x.length/count)
    let energy=0
    for(let i=start;i<stop;i++) energy+=x[i]*x[i]
    vals.push(Math.sqrt(energy/Math.max(1,stop-start)))
  }
  return vals
}

export class Engine{
  constructor(){
    this.ctx=new AudioContext()
    this.out=this.ctx.createGain()
    this.out.connect(this.ctx.destination)
    this.out.gain.value=.8
    this.generation=0
    this.previewId=0
    this.live=false
    this.voices=new Set()
    this.sampler=null
  }
  useSampler(blob=null,play=null){
    if(blob===this.sampler&&this.bank)return
    this.previewId++
    this.fade(this.touch)
    this.sampler=blob
    this.bank=play?Promise.resolve(play):null
    this.load()
  }
  load(){
    if(!this.bank){
      const bank=loadSampler(this.ctx,this.sampler).catch(()=>{
        if(this.bank===bank)this.bank=null
        return null
      })
      this.bank=bank
    }
    return this.bank
  }
  arm(){
    if(this.ctx.state!=='running') return this.ctx.resume()
  }
  async preview(p,tone){
    const req=++this.previewId
    await this.arm()
    const play=await this.load()
    if(!play || this.live || req!==this.previewId) return
    this.fade(this.touch)
    this.touch=this.bus()
    play(this.touch,tone,p,this.ctx.currentTime+.008,.48,.92)
    this.retire(this.touch,.48)
  }
  bus(){
    const b=this.ctx.createGain()
    b.connect(this.out)
    return b
  }
  retire(bus,time){
    setTimeout(()=>bus.disconnect(),1000*(time+2))
  }
  fade(bus){
    if(!bus) return
    const now=this.ctx.currentTime
    bus.gain.cancelScheduledValues(now)
    bus.gain.setTargetAtTime(0,now,.007)
    setTimeout(()=>bus.disconnect(),65)
  }
  stop(){
    this.generation++
    this.live=false
    clearInterval(this.timer)
    this.fade(this.master)
    this.master=null
    for(const s of this.voices) {
      try{s.stop(this.ctx.currentTime+.045)}catch{}
    }
    this.voices.clear()
  }
  track(source){
    if(!source)return
    this.voices.add(source)
    source.addEventListener('ended',()=>this.voices.delete(source),{once:true})
  }
  position(){
    const at=this.start+Math.max(0,this.ctx.currentTime-this.zero)*this.rate
    if(at<this.hi) return at
    return this.loop?this.lo+(at-this.lo)%(this.hi-this.lo):this.hi
  }
  async startFrom({at,lo,hi,rate,notes,tone,buffer,loop,finish}){
    this.stop()
    const id=this.generation
    this.fade(this.touch)
    await this.arm()
    const play=buffer?null:await this.load()
    if(id!==this.generation) return
    if(!buffer&&!play) throw Error('Instruments could not load. Check your connection and play again.')
    const ctx=this.ctx,master=this.master=this.bus()
    this.live=true
    this.zero=ctx.currentTime+.035
    this.start=at
    Object.assign(this,{lo,hi,rate,loop})
    // Schedule against Web Audio time. Each repeat starts at an absolute
    // sample-clock boundary, independent of screen refresh or timer drift.
    let boundary=this.zero,first=at,done=false
    const fill=()=>{
      if(id!==this.generation)return
      if(!loop&&ctx.currentTime>=this.zero+(hi-at)/rate){
        this.stop()
        finish()
        return
      }
      if(buffer&&done) return
      while(!done&&boundary<ctx.currentTime+.42){
        const seconds=(hi-first)/rate
        if(buffer){
          const src=ctx.createBufferSource()
          src.buffer=buffer
          src.playbackRate.value=rate
          src.loop=loop
          src.loopStart=lo
          src.loopEnd=hi
          src.connect(master)
          src.start(boundary,first)
          if(!loop)src.stop(boundary+seconds)
          this.track(src)
          done=true
        }else{
          const bus=ctx.createGain()
          bus.connect(master)
          bus.gain.setValueAtTime(1,boundary)
          bus.gain.setValueAtTime(1,boundary+Math.max(0,seconds-.02))
          bus.gain.linearRampToValueAtTime(0,boundary+seconds)
          this.retire(bus,seconds+boundary-ctx.currentTime)
          scheduleNotes(play,bus,{notes,tone,first,hi,rate,boundary},s=>this.track(s))
          done=!loop
        }
        boundary+=seconds
        first=lo
      }
    }
    fill()
    this.timer=setInterval(fill,100)
  }
}
