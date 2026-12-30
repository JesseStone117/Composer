import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validate,blank,stage,RATE,instruments} from './public/studio/score.js'
import {roots} from './public/studio/score.js'
import {layers} from './public/studio/takes.js'
import {render} from './public/studio/render.js'
import {mixStage} from './public/studio/console.js'
import {unpack,perform,needed} from './public/studio/performance.js'
import {cast} from './public/studio/players.js'
import {stereo} from './public/studio/dsp.js'
import {workingCopy,openCopy} from './public/studio/history.js'
import {readScore,conductor} from './public/studio/manuscript.js'
import {emptyMap,breakLink,reshape} from './public/studio/maps.js'
import {rehearse} from './public/studio/rehearsal.js'
const banks={}
const load=voice=>banks[voice]??=unpack(Uint8Array.from(readFileSync(new URL('public/studio/'+voice+'.bin',import.meta.url))).buffer,voice)
const sine=(f,seconds=1)=>{
  const x=stereo(Math.round(RATE*seconds))
  for(let i=0;i<x[0].length;i++)x[0][i]=x[1][i]=.3*Math.sin(2*Math.PI*f*i/RATE)
  return x
}
const rms=a=>Math.sqrt(a.reduce((sum,s)=>sum+s*s,0)/a.length)
const input=(parts,master={},length=1)=>validate({...blank('Capacity',length),parts,master})
const block=(voice,notes,extras={})=>({voice,notes,...extras})
const note=(p,extra={})=>({p,t:.04,d:.74,...extra})

test('every orchestral articulation selects a named sound and can play alone',()=>{
  for(const voice of Object.keys(layers)){
    for(const [layer,art] of layers[voice].entries()){
      const p=art.roots[Math.floor(art.roots.length/2)]
      const s=input([block(voice,[note(p,{layer,take:p})])])
      const {audio,log}=perform(s.parts[0],RATE,load(voice))
      assert(log[0].players.length>0)
      assert.equal(log[0].root,p)
      assert(art.takes.includes(log[0].source))
      assert(Number.isFinite(rms(audio[0]))&&rms(audio[0])>.000001,voice+' '+art.name)
    }
  }
})
test('64 desks, 64 ordered stages and data-only bounds',()=>{
  const p=block('violin',[note(60)])
  const score=input(Array(64).fill(p),{chain:Array(64).fill({name:'Pass'})})
  assert.deepEqual(validate(score),score)
  assert.throws(()=>input(Array(65).fill(p)))
  assert.throws(()=>input([p],{chain:Array(65).fill({})}))
  for(const x of [{scope:'outside'},{window:1235},{end:2},{start:.4,end:.4},{uri:'x'},
    {mode:'grid',map:{times:[0],hz:[20,30],values:[1]}},{side:[[1,Infinity]]}]){
    assert.throws(()=>input([p],{chain:[x]}))
  }
  for(const fields of [{sample:999},{singers:1.3},{second:0},{blend:[0,1]},{sample:1,take:72},
    {fader:[[.5,0],[.3,1]]},{fader:[[.8,0]]},{url:'external.wav'}])
    assert.throws(()=>input([block('choir',[note(72,fields)])]))
})
test('linked and stereo maps preserve bypass, boundaries and the requested dB',()=>{
  const a=sine(440)
  const first=a[0].slice()
  const map={times:[0,1],hz:[0,20000],values:[-6,-6,-6,-6]}
  mixStage(a,stage({mode:'grid',map,window:608,fade:0,start:.2,end:.9},1))
  assert.deepEqual(a[0].slice(0,8820),first.slice(0,8820))
  assert.deepEqual(a[0].slice(39690),first.slice(39690))
  const mid=a[0].slice(17000,29000)
  assert(Math.abs(20*Math.log10(rms(mid)/rms(first.slice(17000,29000)))+6)<.001)
  const b=sine(440)
  mixStage(b,stage({mode:'grid',map,bypass:true},1))
  assert.deepEqual(b[0],first)
  const split=stage({mode:'grid',linked:false,map:{times:[0],hz:[200],values:[0,0,4]},fade:0},1)
  mixStage(b,split)
  assert(Math.abs(20*Math.log10(rms(b[1])/rms(b[0]))-4)<.01)
})
test('alternate bows, independent choir casting and section mixing are audible',()=>{
  const notes=[note(69,{t:.04,d:.4,layer:0}),note(72,{t:.44,d:.4,layer:0,second:1,blend:[.1,.9],handoff:40})]
  const part=block('violins',notes,{bow:.7})
  const voices=block('choir',[note(72,{layer:1})],{singers:4})
  const score=input([part,voices])
  needed(score).forEach(load)
  const {report,master}=render(score,banks)
  assert.equal(report.parts[0].notes[1].players.length,2)
  assert.equal(report.parts[1].notes[0].players.length,4)
  const singers=cast(banks.choir,score.parts[1],voices.notes[0],0)
  assert.equal(new Set(singers.map(s=>s.singer)).size,4)
  const quiet=render(input([part,voices],{buses:{choir:{mute:true}}}),banks)
  assert.equal(quiet.report.parts.length,1)
  assert.notDeepEqual(quiet.master[0],master[0])
  const solo=input([part,voices],{buses:{choir:{solo:true}},chain:[
    {scope:'choir',mid:[[0,-3]]},{scope:'room',mid:[[0,-2]]},{scope:'master',mid:[[0,-1]]}]})
  const {report:r}=render(solo,banks)
  assert.equal(r.parts[0].index,1)
  assert.equal(r.chain.length,3)
  assert(r.chain.every(x=>x.frames>0))
})
test('beat score compiles to ordinary independent notes, rides and mix controls',()=>{
  const tempo=[[0,60],[2,120]]
  const clock=conductor(tempo,4)
  assert.deepEqual([0,1,2,4].map(clock),[0,.875,1.5,2.5])
  const script={format:'composer-manuscript-1',title:'Timing',beats:4,tempo,tail:1,
    themes:{line:'C4+Eb4/1*0.8@0! r/0.5 G4/0.5'},
    parts:[{voice:'violins',ride:[[0,0],[4,-3]],style:{roll:.025},phrases:[
      [0,[1,.5],'line',{repeat:2,transpose:2,edits:{5:{bow:.5}}}]]}],
    master:{chain:[{start:1,end:4,mid:[[0,0],[2,1]]}],buses:{strings:{ride:[[2,1]]}}},
    sections:[[0,'Test'],[2,'Second']]}
  const score=readScore(script),p=score.parts[0]
  assert.equal(score.duration,3.5)
  assert.deepEqual(p.notes.map(n=>n.p),[62,65,69,62,65,69])
  assert.equal(p.notes[0].accent,2.6)
  assert.equal(p.notes[1].t,.025)
  assert.equal(p.notes[0].d,.875)
  assert.equal(p.notes[5].bow,.5)
  assert.deepEqual(p.ride,[[0,0],[2.5,-3]])
  assert.equal(score.master.chain[0].start,.875)
  assert.equal(score.master.buses.strings.ride[0][0],1.5)
  assert.deepEqual(readScore(score),score)
  assert.throws(()=>readScore({...script,render:'hook'}))
  assert.throws(()=>readScore({...script,tempo:[[0,60],[0,80]]}))
  assert.throws(()=>readScore({...script,parts:[{voice:'violin',phrases:[[0,1,'C4/1',{file:'audio'}]]}]}))
})
test('large edits and redo history restore losslessly with a compact local copy',()=>{
  const score=input([block('choir',Array.from({length:84},(_,i)=>note(60,{g:i/180})))])
  const copy=(i,title)=>{
    const prev=structuredClone(score)
    prev.title=title;prev.parts[0].notes[i].g=1.35
    return {pi:0,ni:i,json:JSON.stringify(prev)}
  }
  const desk={original:score,past:[copy(2,'Previous'),copy(3,'Capacity')],future:[copy(4,'Capacity'),copy(5,'Capacity')]}
  const text=workingCopy(score,desk)
  assert(text.length<JSON.stringify({score,desk}).length/2)
  assert.deepEqual(openCopy(text),{score,original:score,desk})
  assert.deepEqual(openCopy(JSON.stringify({score,original:score,desk})),{score,original:score,desk})
  const bad=JSON.parse(text);bad.base=[-1,4,'']
  assert.throws(()=>openCopy(JSON.stringify(bad)))
})
test('map editor interpolates time, pitch and stereo independently, preserving existing cells',()=>{
  const map={times:[1,3],hz:[20,40],values:[0,6,4,8]}
  const more=reshape(map,'times',0,2).map
  assert.deepEqual(more.values,[0,6,2,7,4,8])
  const split=breakLink(more)
  const dense=reshape(split,'hz',0,30).map
  assert.deepEqual(dense.values.slice(0,9),[0,0,0,3,3,0,6,6,0])
  assert.deepEqual(dense.values.slice(9,18),[2,2,0,4.5,4.5,0,7,7,0])
  assert.deepEqual(reshape(dense,'hz',1).map,split)
  assert.deepEqual(reshape(more,'times',1).map,map)
  assert.deepEqual(reshape(map,'hz',0,50).map.values,[0,6,6,4,8,8])
  assert.deepEqual(reshape(map,'times',0,0).map.values,[0,6,0,6,4,8])
  assert.throws(()=>reshape(map,'times',0,1))
  assert(stage({mode:'grid',map:emptyMap(10)},10))
})
test('the rehearsal rebases the active notes, gain and grid without damaging the print',()=>{
  const map={times:[0,20],hz:[0],values:[0,10]}
  const score=input([block('violin',[note(60),note(61,{t:2,d:15,fader:[[0,-15],[15,0]]}),
    note(62,{t:19,d:.25})],{ride:[[0,0],[20,10]]})],
    {chain:[{start:0,end:2},{mode:'grid',start:3,end:15,map}]},20)
  const same=structuredClone(score)
  const {project,start,selection}=rehearse(score,10,8)
  assert.equal(start,8)
  assert.deepEqual(selection,[[1]])
  assert.deepEqual(project.parts[0].notes[0].fader,[[0,-9],[9,0]])
  assert.deepEqual(project.parts[0].ride,[[0,4],[10,9]])
  assert.deepEqual(project.master.chain[0].map,{times:[0,10],hz:[0],values:[4,9]})
  assert.equal(project.master.chain[0].end,7)
  assert.equal(rehearse(score,9,0).project,score)
  assert.deepEqual(score,same)
})
test('attack matching controls loud plucks and does not trim normal attacks',()=>{
  const bank=load('harp')
  const make=attackMatch=>input([block('harp',[note(69),note(45,{t:.5,d:.32})],{attackMatch})])
  const match=perform(make(.85).parts[0],RATE,bank)
  assert(match.log[0].attackTrim>7)
  assert.equal(match.log[1].attackTrim,0)
  assert(rms(match.audio[0])<rms(perform(make(0).parts[0],RATE,bank).audio[0]))
})

// A non-musical capacity fixture. Only the workload counts come from the
// benchmark. The exercise never reads a project, audio mix or passage.
test('224 seconds, 44 parts, 1814 events, 480 vocal entries, 37 passes',{skip:!process.env.COMPOSER_STRESS},()=>{
  const ids=Object.keys(instruments).filter(i=>i!=='choir')
  const sections=Array.from({length:44},(_,i)=>{
    const voice=i<8?'choir':ids[(i-8)%ids.length]
    const size=i<8?60:(i<10?38:37),r=roots[voice]
    const notes=Array.from({length:size},(_,j)=>note(r[(j*7+i)%r.length],{
      t:1+(i*31)%193+j*.35,d:.34,g:.21}))
    return block(voice,notes,{seed:i+1,focus:(i%7)/7,singers:3})
  })
  const chain=Array.from({length:37},(_,i)=>({name:'Test '+i,start:i*5,end:i*5+4,
    window:[512,1024,5184][i%3],hz:200+110*i,mid:[[0,-.7]],mode:['tone','attack','loud'][i%3]}))
  const s=input(sections,{chain},224)
  needed(s).forEach(load)
  const result=render(s,banks,{comparisons:false})
  const {parts,frames,chain:stages}=result.report
  assert.equal(frames,224*RATE)
  assert.equal(parts.length,44)
  assert.equal(parts.flatMap(p=>p.notes).length,1814)
  assert.equal(parts.slice(0,8).flatMap(p=>p.notes).length,480)
  assert.equal(stages.length,37)
  assert(stages.every((v,i)=>v.index===i&&v.frames>0))
  assert(result.master.every(x=>x.every(Number.isFinite)))
  assert(result.report.final.peak<=-1)
  console.log('Orchestral stress test RSS',Math.round(process.memoryUsage().rss/1048576),'MiB')
})
