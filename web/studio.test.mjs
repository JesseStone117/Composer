import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash,webcrypto} from 'node:crypto'
import {RATE,validate,blank,toScore,fromLead,at,instruments,roots} from './public/studio/score.js'
import {stereo,analyse,applyMap,image,convolve,bands,frameCount} from './public/studio/dsp.js'
import {planBalance,finish,measure} from './public/studio/balance.js'
import {render,wave} from './public/studio/render.js'
import {perform,unpack,microphone} from './public/studio/performance.js'
import {exportProject} from './public/studio/project.js'
import {readBanks} from './public/studio/banks.js'
import {restoreTrack} from './public/session.js'
import {parse} from './public/model.js'
import {unpackTrack} from './public/bundle.js'
import {hasTiers} from './public/studio/sections.js'

globalThis.crypto??=webcrypto
const raw=name=>readFileSync(new URL('./public/studio/'+name,import.meta.url))
const files=JSON.parse(raw('banks.json')),banks={}
const bank=id=>banks[id]??=unpack(Uint8Array.from(raw(id+'.bin')).buffer,id)
const audio=(seconds=1,f=440)=>{
  const [l,r]=stereo(Math.floor(RATE*seconds))
  for(let i=0;i<l.length;i++)l[i]=r[i]=.4*Math.sin(2*Math.PI*i*f/RATE)
  return [l,r]
}
const peak=x=>x.reduce((a,b)=>Math.max(a,Math.abs(b)),0)
const difference=(x,y)=>peak(x.map((v,i)=>v-y[i]))
const fixture=()=>validate({...blank('Study',1.4),parts:[
  {voice:'flute',notes:[{t:.04,d:.5,p:69,shape:[.2,1,.6]},{t:.54,d:.43,p:70,slide:-9}]},
  {voice:'harp',notes:[{t:0,p:50,d:1.1},{t:.18,p:58,d:1.05}]}]})

test('every shipped bank has the expected samples, rate, sizes and hashes',()=>{
  for(const k of [...Object.keys(instruments),'hall']){
    const bytes=raw(k+'.bin')
    assert.equal(bytes.length,files[k].bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),files[k].sha256)
    const takes=bank(k)
    assert(takes.length>=2)
    if(k==='hall')continue
    assert.deepEqual([...new Set(takes.map(t=>t.root))],roots[k])
    for(const s of takes){
      assert(Math.abs(s.cents)<66&&s.spread>=0)
      // Compact dynamics use a phase-aligned loop. Some Iowa fortissimo
      // bows decay in under a second. Original long banks retain their limit.
      const minimum=s.oneShot?.35:s.singer?1:hasTiers(k)?.75:3
      assert(s.frames>minimum*RATE&&s.level<0&&s.onset>=0&&s.onset<s.frames-128,s.source)
      if(hasTiers(k)){
        assert.ok(s.pair&&[0,.5,1].includes(s.tier))
        assert.ok(s.frames-s.onset>(s.attack/1000+.5)*RATE)
      }
      if(s.singer)assert(s.trace.length>90&&s.trace.every(Number.isFinite))
    }
    if(k==='violin')for(const v of takes.filter(t=>!t.layer))
      assert(takes.some(t=>t.root===v.root&&t.layer===1))
  }
})
test('recipe is data only, bounded and idempotent; rolls keep polyphony',()=>{
  const s=fixture()
  assert.deepEqual(validate(s),s)
  const score=parse(toScore(s))
  assert.equal(score.notes.length,2)
  assert.equal(score.orchestra[1].notes.length,2)
  assert.equal(fromLead(s.title,s.duration,score.notes).parts[0].notes.length,2)
  for(const change of [
    s=>s.reference='recording.wav',s=>s.parts[0].path='https://example.test',
    s=>s.parts[0].voice='constructor',s=>s.parts[0].notes[0].layer=1,
    s=>s.master.ride=[[1,-1],[.5,-1]],s=>s.master.ride=[[-2,0]],
    s=>s.master.eq=[{hz:0,q:1}],s=>s.master.eq=[{hz:250,q:0}],
    s=>s.parts[0].notes[0].t=Infinity,s=>s.parts[0].notes[0].p=11,
    s=>s.parts[0].notes[0].d=2,s=>s.parts[1].notes[1].shape=[NaN,1]]){
    const copy=structuredClone(s);change(copy);assert.throws(()=>validate(copy))
  }
  assert.equal(at([[0,0],[1,3],[5,1]],3,0),2)
})
test('pitch correction, natural bow handoff, breath gap and alternate recorded dynamics',()=>{
  const p=fixture().parts[0]
  const a=perform(p,RATE,bank('flute'))
  assert(a.log[1].join>0)
  const b=perform({...p,breath:100},RATE,bank('flute'))
  assert.equal(peak(b.audio[0].slice(-4410)),0)
  const violin=fromLead('Solo',1,[{t:0,p:60,d:.8}]).parts[0]
  const soft=perform(violin,RATE,bank('violin'))
  assert(Math.abs(soft.log[0].correction)>10)
  violin.notes[0].layer=1
  const strong=perform(violin,RATE,bank('violin'))
  assert(difference(soft.audio[0],strong.audio[0])>.01)
})
test('microphone correction centers a biased take without changing its mono signal',()=>{
  const [left,right]=audio()
  for(let i=0;i<right.length;i++)right[i]*=.17
  const mic=microphone({left,right,frames:RATE},0,1,1)
  assert(mic.balance<-14&&mic.slope>.6)
  const p=fixture().parts[0]
  const [a,b]=[0,1].map(anchor=>perform({...p,anchor},RATE,bank('flute')).audio)
  const mono=x=>x[0].map((v,i)=>(v+x[1][i])/2)
  assert(difference(mono(a),mono(b))<1e-6)
  assert(difference(a[0],b[0])>.001)
})
test('replucking the same harp string releases it while the other strings ring',()=>{
  const p=fixture().parts[1]
  p.notes.push({...p.notes[0],t:.68,d:.4})
  const take=perform(p,RATE*1.4,bank('harp'))
  assert(take.log[0].flags.some(x=>x.includes('damped')))
  assert(!take.log[1].flags.some(x=>x.includes('damped')))
  assert(peak(take.audio[0])>0)
})
test('neutral spectral processing is transparent through both edges, including mono and sides',()=>{
  const src=audio(1.027)
  src[0][0]=.31;src[1][src[1].length-1]=-.37
  const out=applyMap(src,new Float32Array(frameCount(src[0].length)*bands.length))
  const flat=image(src,{...blank().master,bassMono:0,eq:[{hz:450,q:1,mid:[[0,0]]}]})
  for(const c of [0,1]){
    assert(difference(src[c],out[c])<2e-6)
    assert(difference(src[c],flat[c])<2e-6)
  }
  const centered=image(src,{...blank().master,width:0})
  assert(difference(centered[0],centered[1])<1e-6)
  const tilt=image(audio(),{...blank().master,eq:[{hz:440,q:1,balance:[[0,6]]}]})
  assert(peak(tilt[1])>1.8*peak(tilt[0]))
})
test('priority affects only competing sound and hands off within a phrase',()=>{
  const same=analyse(audio())
  const silence=analyse(stereo(RATE))
  const p=fixture().parts
  const master={...blank().master,clarity:1,tame:0}
  p[0].priority=[[0,0],[.4,0],[.6,1],[1,1]]
  p[1].priority=[[0,1],[.4,1],[.6,0],[1,0]]
  const plans=planBalance(p,[same,same],master)
  assert(plans[0].diagnosis.mask.t<.6&&plans[1].diagnosis.mask.t>.5)
  assert(plans.every(s=>peak(s.map)<=4&&peak(s.map)>.2))
  assert(planBalance(p,[same,silence],master).every(s=>peak(s.map)===0))
  assert(planBalance(p,[same,same],{...master,clarity:0}).every(s=>peak(s.map)===0))
})
test('the measured hall is causal, stereo, respects pre-delay and decays',()=>{
  const src=stereo(RATE*2);src[0][0]=1
  const ret=convolve(src,bank('hall'),{...blank().master,preDelay:20})
  assert(peak(ret[0].subarray(0,900))<1e-6)
  assert(difference(...ret)>.001)
  assert(peak(ret[1].subarray(-1100))<peak(ret[1].subarray(0,20000))*.1)
})
test('linked peak guard catches the first, interior and last frame without extending the print',()=>{
  const a=audio()
  for(const idx of [0,22120,RATE-1])a[0][idx]=5
  const m={...blank().master,ceiling:-2}
  const report=finish(a,m)
  assert(report.maximum>0)
  assert(measure(a).peak<=-1.999)
  assert.equal(a[0].length,RATE)
})
test('solo, mute, stereo automation, reproducibility and full 24-bit project round trip',async()=>{
  const s=fixture()
  for(const voice of ['flute','harp','hall'])bank(voice)
  const first=render(s,banks,{maps:true})
  assert.equal(first.report.frames,61740)
  assert.equal(first.report.automation.parts.length,2)
  const muted=structuredClone(s)
  muted.parts.forEach(p=>p.mute=true)
  assert(render(muted,banks).master.every(a=>peak(a)===0))
  muted.parts[1].mute=false
  const solo=structuredClone(s);solo.parts[1].solo=true
  assert.deepEqual(render(muted,banks).master,render(solo,banks).master)
  const assets={banks:new Blob(['flute','hall','harp'].map(k=>raw(k+'.bin'))),
    sampler:new Blob([raw('../tones/ensemble.bin')])}
  const file=await exportProject(s,first.master,assets)
  const data=await unpackTrack(file)
  const restored=restoreTrack('draft-test',data)
  assert.equal(data.mix.type,'audio/wav')
  assert.deepEqual(restored.original.production,s)
  const recorded=await readBanks(data.banks,s,files)
  const players=Object.fromEntries(recorded.map(([key,b])=>[key,unpack(b,key)]))
  const again=render(restored.original.production,players)
  assert.deepEqual(await data.mix.arrayBuffer(),wave(again.master,s.title))
  await assert.rejects(readBanks(data.banks.slice(0,-1),s,files))
  assert.throws(()=>restoreTrack('draft-test',{...data,banks:null}))
})
