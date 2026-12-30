import test from 'node:test'
import assert from 'node:assert/strict'
import {transform} from './public/studio/transform.js'
import {takeLevel,microphone} from './public/studio/performance.js'
import {wave,matchedWave,listeningGains,stagesOff} from './public/studio/render.js'
import {cast} from './public/studio/players.js'
import {blank,toScore,stage,validate,RATE,followers} from './public/studio/score.js'
import {mixStage} from './public/studio/console.js'
import {layout} from './public/studio/follow.js'
import {rehearse} from './public/studio/rehearsal.js'
import {createMatrix,readMatrix,stamp,packMatrices,unpackMatrices,MAP_LIMIT} from './public/studio/matrix.js'
import {compactGrid,mapFile} from './public/studio/mapfile.js'
import {expandMap,setCells} from './public/studio/dense.js'
import {exportScore,openMappedScore,exportProject} from './public/studio/project.js'
import {unpackTrack} from './public/bundle.js'
import {restoreTrack} from './public/session.js'

const source=(n=RATE)=>[0,1].map(c=>Float32Array.from({length:n},(_,i)=>
  (.15+.85*Math.exp(-(i%8119)/1356))*(.12*Math.sin(i*.084+c*.54)+.043*Math.cos(i*.4351+c))))
const clone=x=>x.map(a=>a.slice())
const linked={times:[0,.42,1],hz:[0,810,22050],values:[-1.5,-2,1, .2,.5,-.12, -2,.11,.15]}

test('recording levels are independent of the runtime logarithm',t=>{
  assert.equal(takeLevel(0),-120)
  assert.equal(takeLevel(1),0)
  for(let i=0;i<=2048;i++){
    const amplitude=10**(-7+9*i/2048)
    const db=20*Math.log10(Math.max(1e-6,amplitude))
    assert.ok(Math.abs(takeLevel(amplitude)-db)<5e-14)
  }
  const take={frames:2706,left:new Float32Array(2706),right:new Float32Array(2706)}
  for(let j=0;j<take.frames;j++)take.left[j]=take.right[j]=((j*23)%79-39)*.00043
  const expected=microphone(take,0,.05,.65)
  const native=Math.log10
  t.mock.method(Math,'log10',x=>native(x)*(1+Number.EPSILON))
  assert.equal(microphone(take,0,.05,.65).level,expected.level)
})

test('matched prints share headroom, roles and lengths without changing the score or the master',()=>{
  const original=blank('Audition',1)
  original.master.chain=[{mode:'follow',follow:{kind:'attack'}}]
  const score=validate(original),other=stagesOff(score)
  assert.deepEqual(other.master.chain,[])
  assert.equal(score.master.chain.length,1)
  assert.deepEqual(other.parts,score.parts)
  const report={final:{lufs:-16},comparisonLevel:-18}
  const levels=listeningGains(report,{lufs:-20,peak:-.75})
  assert.equal(levels.target,-19.75)
  const dry=source(),master=clone(dry)
  const db=x=>20*Math.log10(x)
  assert.ok(Math.abs(-16+db(levels.master)-levels.target)<1e-12)
  assert.ok(Math.abs(-20+db(levels.before)-levels.target)<1e-12)
  assert.equal(levels.dry,levels.hall)
  assert.ok(Math.abs(-18+db(levels.hall)-levels.target)<1e-12)
  const print=wave(master,score.title,score)
  for(const key of ['master','before']){
    const data=matchedWave(master,score,key,levels)
    const length=new DataView(data).getUint32(40,true)
    assert.equal(length,RATE*6)
    const adjusted=master.map(ch=>ch.map(x=>x*levels[key]))
    const expected=wave(adjusted,'Level match',score)
    assert.deepEqual(new Uint8Array(data,44,length),new Uint8Array(expected,44,length))
  }
  assert.deepEqual(dry,master)
  assert.deepEqual(wave(master,score.title,score),print)
  assert.throws(()=>matchedWave(master,score,'before',listeningGains(report)))
})

test('exact spectrum includes mixed-radix and prime windows, DC and Nyquist',()=>{
  for(const n of [256,264,512,704,768,1536,2560,2944,3136,5184,5376,9216,9408,10368,10752,24576,32768,6152,65536]){
    const fft=transform(n),x=new Float64Array(n),y=x.slice()
    x[17]=.7;y[21]=.3
    fft(x,y)
    for(let i=0;i<=n/2;i++){
      const q=i*2*Math.PI/n
      assert.ok(Math.abs(x[i]-.7*Math.cos(q*17)-.3*Math.sin(q*21))<2e-8)
      assert.ok(Math.abs(y[i]+.7*Math.sin(q*17)-.3*Math.cos(q*21))<2e-8)
    }
    fft(x,y,true)
    assert.ok(x.every((v,i)=>Math.abs(v-(i===17 ? .7 : 0))<2e-8))
    assert.ok(y.every((v,i)=>Math.abs(v-(i===21 ? .3 : 0))<2e-8))
  }
})

test('precision preserves an empty map, exact boundaries and stereo balance',()=>{
  const original=source(),signal=clone(original)
  const map={times:[0],hz:[0],values:[0,0,0]}
  const s=stage({mode:'grid',precision:true,map,linked:false,window:5376,fade:0},1)
  mixStage(signal,s)
  assert.deepEqual(signal,original)
  s.map.values=[-4,-4,6];s.start=.1;s.end=.75
  mixStage(signal,s)
  for(const c of [0,1]){
    const scale=10**((c?-1:-7)/20)
    assert.ok(signal[c].every((v,i)=>Math.abs(v-original[c][i]*(i>=4410&&i<33075?scale:1))<1e-7))
  }
  const quiet=clone(original)
  mixStage(quiet,stage({mode:'grid',precision:true,map:{times:[0],hz:[0],values:[-80]},fade:0},1))
  assert.ok(quiet[0].every((v,i)=>Math.abs(v-original[0][i]*.0001)<8e-8))
})

test('each adaptive map freezes into the very same sample values, including off-grid edges',async()=>{
  for(const kind of Object.keys(followers)){
    const live=source(),replay=clone(live),capture={}
    const item=stage({mode:'follow',window:3136,start:.031,end:.923,linked:kind!=='image',
      follow:{kind,full:true,bands:kind==='level'?1:196},mid:[[0,.14],[1,-.72]]},1)
    const log=mixStage(live,item,0,{capture})
    assert.equal(log.rows,layout(item,RATE).rows)
    assert.ok(log.active>0&&log.residualDb<0)
    const matrix=await stamp(capture.buffer)
    const {follow,...settings}=item
    const frozen=stage({...settings,mode:'grid',matrix},1)
    mixStage(replay,frozen,0,{matrices:new Map([[matrix.id,capture.buffer]])})
    assert.deepEqual(replay,live,kind)
    assert.ok(readMatrix(capture.buffer).units.some(v=>v!==0),kind)
  }
})

test('large numeric JSON grids use dense storage only when they round-trip',async()=>{
  const file=new Blob([JSON.stringify(linked)])
  file.name='bands.json'
  const bytes=await mapFile(file,2)
  assert.deepEqual([...readMatrix(bytes).units],linked.values.map(x=>Math.round(x*100)))
  assert.throws(()=>compactGrid({times:[0],hz:[1],values:[.007]}))
  assert.deepEqual(await mapFile(file),linked)
})
test('grid edits and dense transforms remain numeric and bounded',async()=>{
  const bytes=expandMap(linked,39,20,1),m=readMatrix(bytes)
  assert.equal(m.units[0],-150)
  assert.equal(m.units.at(-1),15)
  const spec=await stamp(bytes)
  spec.edits=setCells(spec,m.units,1,3,0,-1.55,2,3)
  assert.deepEqual(spec.edits.map(p=>p[0]),[23,24,25,43,44,45])
  assert.throws(()=>createMatrix(MAP_LIMIT,2,3))
  assert.throws(()=>readMatrix(bytes.slice(0,-1)))
  assert.throws(()=>stage({mode:'grid',map:linked,matrix:spec},1))
  assert.throws(()=>stage({mode:'grid',matrix:{...spec,id:'external.map'}},1))
  assert.throws(()=>stage({mode:'grid',matrix:{...spec,edits:[[2,3],[2,1]]}},1))
  assert.throws(()=>stage({mode:'follow',follow:{kind:'image'},linked:true},1))
  assert.throws(()=>stage({mode:'follow',follow:{bands:500},window:768},1))
  assert.throws(()=>stage({mode:'follow',follow:{source:'external.wav'}},1))
  m.units[2]=3700
  assert.throws(()=>readMatrix(bytes))
  m.units[2]=0;m.times[3]=m.times[2]
  assert.throws(()=>readMatrix(bytes))
})

test('portable project keeps immutable maps for the undo stack and rejects damaged maps',async()=>{
  const a=createMatrix(4,2,3),b=createMatrix(4,2,1)
  for(const item of [a,b]){
    item.times.set([0,1.1,2.4,4])
    item.hz.set([100,300])
    item.units[0]=342
  }
  const current=await stamp(a.buffer),previous=await stamp(b.buffer)
  const files=new Map([[current.id,a.buffer],[previous.id,b.buffer]])
  const create=matrix=>{
    const doc=blank('Numeric',4)
    doc.master.chain=[{mode:'grid',matrix,linked:false}]
    doc.parts[0].notes=[{t:.1,d:.5,p:60}]
    return validate(doc)
  }
  const score=create(current),other=create(previous)
  const desk={original:score,past:[{json:JSON.stringify(other),pi:0,ni:0}],future:[]}
  const assets={banks:new Blob(['bank']),sampler:new Blob(['sampler']),matrices:files,desk}
  const project=await exportProject(score,source(4*RATE),assets)
  const data=await unpackTrack(project)
  const restored=restoreTrack('draft-test',data)
  assert.deepEqual(restored.original.production,score)
  const decoded=await unpackMatrices(data.maps,score,restored.desk,{buffers:true})
  assert.deepEqual(decoded,files)
  assert.throws(()=>restoreTrack('draft-test',{...data,maps:null}))
  const bad=new Blob([data.maps.slice(0,-1),new Uint8Array([2])])
  await assert.rejects(unpackMatrices(bad,score,desk))
  assert.throws(()=>packMatrices(new Map(),score))
  const saved=await exportScore(score,files)
  const again=await openMappedScore(saved,{buffers:true})
  assert.deepEqual(again.score,score)
  assert.deepEqual(again.matrices.get(current.id),a.buffer)
  assert.equal(again.matrices.size,1)
})

test('a drawn level target controls the rider and survives freezing and rehearsals',async()=>{
  const goals={times:[0,.4,.6,1],hz:[0,22050],values:[-60,-60,-60,-60,-10,-10,-10,-10]}
  const item=stage({mode:'follow',goals,window:1024,fade:0,
    follow:{kind:'level',bands:1,memory:90,depth:-3}},1)
  const capture={},z=[0,1].map(()=>new Float32Array(RATE).fill(.08))
  mixStage(z,item,0,{capture})
  assert.ok(z[0][11025]<.062&&z[0][33075]>.106)
  const raw=blank('Target',16)
  raw.master.chain=[{...item,end:16,goals:{...goals,times:[0,4,7,16]}}]
  const {project}=rehearse(validate(raw),7,4)
  assert.deepEqual(project.master.chain[0].goals.times,[0,2,6])
  assert.throws(()=>stage({...item,goals:{...goals,values:[-20,4]}},1))
  assert.throws(()=>stage({...item,follow:{kind:'attack'}},1))
})

test('the melody follows explicit handoffs without moving the players',()=>{
  const doc=blank('Handoff',4)
  doc.parts=[
    {voice:'flute',name:'One',notes:[{p:67,t:0,d:1,lead:true},{p:66,t:1,d:1}]},
    {voice:'violin',name:'Two',notes:[{p:72,t:1,d:1,lead:true}]}
  ]
  const out=toScore(doc)
  assert.deepEqual(out.notes.map(n=>[n.part,n.p]),[['One',67],['Two',72]])
  assert.equal(out.orchestra[0].notes.length,2)
  doc.parts[0].notes[0].lead=null
  assert.throws(()=>toScore(doc))
})
test('automatic singer casting can avoid over-stretched supporting voices',()=>{
  const bank=[48,59,60,61].map((root,i)=>({root,singer:String(i)}))
  const p={voice:'choir',singers:4},n={layer:0,p:53}
  assert.equal(cast(bank,p,n,0).length,4)
  assert.equal(cast(bank,{...p,maxShift:5},n,0).length,1)
  assert.equal(cast(bank,{...p,maxShift:2},n,0)[0].root,48)
  assert.equal(cast(bank,{...p,maxShift:3},{...n,take:60},0)[0].root,60)
})

test('short auditions preserve binary map axes on the concert clock',async()=>{
  const data=createMatrix(3,1,1)
  data.times.set([0,4,6]);data.units.set([-220,-20,380])
  const matrix=await stamp(data.buffer)
  const raw=blank('Audition',16)
  raw.master.chain=[{mode:'grid',matrix,fade:0,window:768}]
  const score=validate(raw),{project,start}=rehearse(score,6,4)
  assert.equal(start,4)
  assert.equal(project.master.chain[0].matrix.origin,4)
  const samples=source(RATE*6),copy=clone(samples)
  mixStage(copy,project.master.chain[0],0,{matrices:new Map([[matrix.id,data.buffer]])})
  assert.ok(Math.abs(copy[1][3*RATE]-samples[1][3*RATE]*10**(3.8/20))<1e-7)
  assert.equal(score.master.chain[0].matrix.origin,undefined)
})
