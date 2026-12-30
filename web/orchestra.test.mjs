import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {validate,blank,stage,RATE,instruments,toScore} from './public/studio/score.js'
import {roots} from './public/studio/score.js'
import {layers} from './public/studio/takes.js'
import {render,wave} from './public/studio/render.js'
import {listeningCopy} from '../blind_print.mjs'
import {mixStage} from './public/studio/console.js'
import {finish} from './public/studio/balance.js'
import {unpack,perform,needed} from './public/studio/performance.js'
import {cast,phraseCast,onsetFrames} from './public/studio/players.js'
import {stereo} from './public/studio/dsp.js'
import {workingCopy,openCopy} from './public/studio/history.js'
import {readScore,conductor} from './public/studio/manuscript.js'
import {emptyMap,breakLink,reshape} from './public/studio/maps.js'
import {rehearse,positionReport} from './public/studio/rehearsal.js'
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

test('marked legato entrances survive melody extraction without changing the orchestra',()=>{
  const lead=(t,d,p)=>note(p,{t,d,lead:true})
  const score=input([block('violins',[lead(.12,.54,67),lead(.40,.19,72)]),
                     block('horns',[lead(.20,.62,60),lead(.40,.25,61),lead(.47,.13,65),lead(.60,.2,66)])])
  const original=structuredClone(score)
  const out=toScore(score)
  assert.deepEqual(out.notes.map(n=>[n.t,n.p]),[[.12,67],[.2,60],[.4,72],[.6,66]])
  assert(out.notes.every(n=>n.d>=.08))
  assert.equal(out.notes[1].d,.2)
  assert.equal(out.notes[2].d,.19)
  assert.equal(out.orchestra[0].notes[0].d,.54)
  assert.equal(out.orchestra[1].notes.length,4)
  assert.deepEqual(out.production,original)
  assert.deepEqual(score,original)
  const plain=input([block('harp',[note(60,{t:.1,d:.65}),note(65,{t:.2,d:.3})])])
  assert.deepEqual(toScore(plain).notes.map(n=>[n.p,n.d]),[[60,.65]])
})

test('peak reduction reports distinct triggering samples and follows rehearsal time',()=>{
  const audio=stereo(RATE+7)
  // The first transient and a nearby ripple share one jump. Include the
  // last partial block, the first sample, both channels and negative peaks.
  const strongest=1234
  audio[0][0]=.68
  audio[1][strongest]=-.99
  audio[0][strongest+64]=.9
  audio[0][11721]=.89
  audio[1][RATE+6]=-.74
  const m={target:-18,drive:0,ceiling:-6,compression:0}
  const dry={lufs:-18,timeline:[[0,-18]]}
  const control=finish(audio,m,dry)
  assert.deepEqual(control.events.map(e=>Math.round(e.t*RATE)),[strongest,11721,RATE+6])
  assert.equal(control.events[0].db,control.maximum)
  assert(Math.abs(control.maximum-(6+20*Math.log10(.99)))<1e-5)
  assert(Math.abs(audio[1][strongest]+10**(-6/20))<1e-6)
  const report={control,parts:[],dry:{timeline:[]},hall:{timeline:[]},final:{timeline:[]}}
  positionReport(report,10.75,[])
  assert.equal(control.events[0].t,10.75+strongest/RATE)
  assert.deepEqual(finish(stereo(300),m,dry).events,[])
  const single=stereo(1)
  single[1][0]=-.8
  assert.equal(finish(single,m,dry).events[0].t,0)
  const repeated=stereo(2*RATE)
  for(let i=0;i<10;i++)repeated[0][i*8820]=.60+i*.02
  const hits=finish(repeated,m,dry).events
  assert.equal(hits.length,6)
  assert(hits.every((hit,i)=>Math.round(hit.t*RATE)===(9-i)*8820))
})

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
test('short recordings align to the pulse without changing the notated release',()=>{
  const bank=load('violins')
  const layer=layers.violins.findIndex(l=>l.name==='Spiccato')
  const samples=layers.violins[layer].takes.map((name,i)=>{
    const s=bank.find(t=>t.source===name)
    return {sample:i+1,p:s.root,arrival:onsetFrames(s,Math.max(1,s.onset))}
  })
  const {p,sample,arrival}=samples.sort((a,b)=>b.arrival-a.arrival)[0]
  assert(arrival>.06*RATE)
  const run=(extra,n={})=>{
    const part=input([block('violins',[note(p,{t:.27,d:.17,layer,sample,...n})],extra)]).parts[0]
    return perform(part,RATE,bank)
  }
  const plain=run({}),aligned=run({align:1}),overridden=run({align:1},{align:0})
  assert.deepEqual(plain.audio,overridden.audio)
  assert.equal(plain.log[0].alignment,undefined)
  const start=aligned.log[0].startFrame,info=aligned.log[0].alignment
  assert(info.advance>0&&info.advance<=.18*RATE)
  assert.equal(info.advance+info.remaining,info.arrival)
  assert.equal(start+info.advance,plain.log[0].startFrame)
  assert.equal(start+aligned.log[0].frames,plain.log[0].startFrame+plain.log[0].frames)
  const first=run({align:1},{t:0})
  assert.equal(first.log[0].startFrame,0)
  assert.equal(first.log[0].alignment.trim,info.advance)
  assert(rms(first.audio[0])>1e-5)
  const harp=extra=>perform(input([block('harp',[note(64,extra)])]).parts[0],RATE,load('harp')).audio
  assert.deepEqual(harp({}),harp({align:0}))
  assert.throws(()=>run({align:1.01}))
  assert.throws(()=>run({},{align:-.01}))
})
test('choir range, soloist preference, pitch limit and note overrides survive score validation',()=>{
  for(const voice of ['choir','choirshort']){
    const bank=load(voice)
    const build=cfg=>input([block(voice,[note(72,{layer:1})],cfg)]).parts[0]
    for(const register of [1,2]){
      const part=build({register,roster:1,singers:5})
      const choices=cast(bank,part,part.notes[0],0)
      assert(choices.length)
      assert(choices.every(x=>x.singer.startsWith(register===1?'m':'f')))
    }
    const part=build({register:2,roster:1,singers:1,singer:'f4'})
    assert.equal(cast(bank,part,part.notes[0],2)[0].singer,'f4')
    const sample=layers[voice][1].takes.findIndex(name=>name.startsWith('m'))+1
    assert(sample>0)
    assert(cast(bank,part,{...part.notes[0],sample},1)[0].singer.startsWith('m'))
    assert.throws(()=>build({register:1,singer:'f4'}))
    assert.throws(()=>build({singer:'f999'}))
    assert.throws(()=>build({register:1.5}))
  }
  const pick=maxShift=>{
    const p=input([block('choir',[note(73,{layer:1})],{singer:'f4',register:2,maxShift,singers:1})]).parts[0]
    return cast(load('choir'),p,p.notes[0],0)[0]
  }
  assert.equal(pick(2).singer,'f4')
  const lower=input([block('choir',[note(60,{layer:1})],{singer:'f4',register:2,maxShift:1,singers:1})]).parts[0]
  assert.equal(cast(load('choir'),lower,lower.notes[0],0)[0].root,60)
  const gap=input([block('choir',[note(65,{layer:1})],{singer:'f4',maxShift:2,singers:1})]).parts[0]
  assert.notEqual(cast(load('choir'),gap,gap.notes[0],0)[0].singer,'f4')
  assert.throws(()=>input([block('bass',[],{register:1})]))
  assert.throws(()=>input([block('violin',[],{singer:'f4'})]))
})
test('new short banks use independent keys, wide curves and full fades',()=>{
  const parts=['harpsichord','shortbass','toms','metals','choirshort'].map(voice=>{
    const root=layers[voice][0].roots[0]
    return block(voice,[note(root,{t:0,d:.6}),note(root,{t:.29,d:.42,bend:[-1200,0,1200]})],{align:.86})
  })
  const score=input(parts,{ride:[[0,0],[.65,-96]]})
  for(const v of needed(score))load(v)
  const {report,master}=render(score,banks,{comparisons:false})
  assert(report.parts[0].notes[0].flags.some(flag=>flag.includes('Key released')))
  assert.equal(report.parts.length,parts.length)
  assert(rms(master[0].slice(0,5000))>1e-5)
  assert(rms(master[0].slice(-5000))<.00001)
  assert.throws(()=>input(parts,{ride:[[0,-97]]}))
  assert.throws(()=>input([block('choir',[note(70,{bend:[0,1201]})])]))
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
test('a blind listening copy embeds equal-length prints safely and only trims loudness',()=>{
  const score=input([block('violin',[note(63)])])
  const a=sine(440),b=a.map(ch=>ch.map(v=>v*.5))
  const make=audio=>({score,wav:Buffer.from(wave(audio,'Test',score))})
  const pair=[make(a),make(b)]
  const names=['One</script><script>bad()</script>','Two']
  const {html,info}=listeningCopy(pair,names)
  assert(!html.includes('bad()</script>'))
  assert(html.includes('Content-Security-Policy')&&!html.includes('src="./blind.js"'))
  assert(html.includes(pair[1].wav.toString('base64')))
  assert(Math.abs(info.gains[0]-.5)<.0001&&info.gains[1]===1)
  assert.throws(()=>listeningCopy(pair,['A','A']))
  assert.throws(()=>listeningCopy([pair[0],pair[0]],names),/identical/)
  assert.throws(()=>listeningCopy([pair[0],make(sine(330,2))],names),/corresponding score/)
  assert.throws(()=>listeningCopy([pair[0],make(stereo(RATE))],names),/audible/)
})

test('phrase casting retains a singer only at equal distance and respects selected recordings',()=>{
  const synthetic=[['A',59],['B',61],['C',64]].map(([singer,root])=>({layer:0,singer,root}))
  const notes=[59,60,61,60,64].map((p,i)=>note(p,{t:i*.5,d:.5}))
  const p=input([block('choir',notes,{roster:1,singers:1})],{},3).parts[0]
  const plan=phraseCast(p,synthetic)
  assert.deepEqual([...plan.values()].map(e=>[...e.seats.keys()][0]),['A','A','B','B','C'])
  assert.deepEqual(phraseCast(p,synthetic,2,4),new Map([[2,plan.get(2)],[3,plan.get(3)]]))
  assert.equal(phraseCast({...p,roster:0},synthetic),null)
  const bank=load('choir')
  p.notes[1].sample=1
  p.notes[3].join=0
  p.notes[4].singers=6;p.maxShift=2
  const castings=phraseCast(p,bank)
  assert.equal(castings.get(1).layers.get(0)[0].source,layers.choir[0].takes[0])
  assert.deepEqual(phraseCast(p,bank,3),new Map([...castings].slice(3)))
  assert(castings.get(4).layers.get(0).slice(1).every(s=>Math.abs(s.root-64)<=2))
  for(const invalid of [{roster:.5},{roster:2},{roster:false},{support:-.01},{support:1.01}])
    assert.throws(()=>input([block('choir',[note(60)],invalid)]))
  assert.throws(()=>input([block('violins',[note(60)],{roster:1})]))
  assert.throws(()=>input([block('violin',[note(60,{support:2})])]))
})

test('singers retain seats through a vowel blend and a change in section size',()=>{
  const notes=[0,1,2].map(i=>note(60,{t:i*.6,d:.6,singers:i===1?3:5,
    layer:i===2?1:0,...(i===1?{second:1,blend:[0,1]}:{})}))
  const p=input([block('choir',notes,{roster:1,seed:19})],{},2).parts[0]
  const {log}=perform(p,RATE*2,load('choir'))
  let returns=0
  for(let i=1;i<log.length;i++){
    const prior=new Map(log[i-1].players.map(v=>[v.singer,v.seat]))
    const current=new Map()
    for(const {singer,seat} of log[i].players){
      assert(singer&&Number.isFinite(seat))
      if(prior.has(singer)){assert.equal(prior.get(singer),seat);returns++}
      if(current.has(singer))assert.equal(current.get(singer),seat)
      current.set(singer,seat)
    }
    assert.equal(new Set(current.values()).size,current.size)
  }
  assert(returns>0)
  const old=perform({...p,roster:0},RATE*2,load('choir'))
  delete p.roster
  assert.deepEqual(perform(p,RATE*2,load('choir')).audio,old.audio)
})

test('legato support stays local and respects rests, fades, chords and explicit overrides',()=>{
  const notes=[note(67,{t:.1,d:.8,send:1}),note(69,{t:.9,d:.8,send:1})]
  const run=(edits={},support=.75,other=[])=>{
    const p=input([block('violins',[...other,notes[0],{...notes[1],...edits}],{support})],{},2).parts[0]
    return perform(p,RATE*2,load('violins'))
  }
  const a=run({},0),b=run(),info=b.log[1].connection
  assert(info&&Math.abs(info.correction)>0&&Math.abs(info.correction)<=4.5)
  assert(Math.abs(info.residual)<Math.abs(info.prior))
  assert.deepEqual(run({support:0}).audio,a.audio)
  assert.deepEqual(run({support:.75},0).audio,b.audio)
  for(const field of [{t:1},{shape:[0,1]},{join:0},{fader:[[0,-20]]},{g:0}])
    assert.equal(run(field).log[1].connection,undefined)
  const chord=run({},1,[note(58,{t:0,d:1.8}),note(62,{t:.01,d:.25})])
  assert.equal(chord.log[3].connection,undefined)
  for(const channels of ['audio','wet'])for(let i=0;i<2;i++){
    const x=a[channels][i],y=b[channels][i]
    assert.deepEqual(x.subarray(0,info.frame-info.radius),y.subarray(0,info.frame-info.radius))
    assert.deepEqual(x.subarray(info.frame+info.radius),y.subarray(info.frame+info.radius))
    assert.notDeepEqual(x,y)
  }
  assert.deepEqual(b.wet,b.audio)
})

test('rehearsal keeps the original take, tuning and sample phase across the playhead',()=>{
  const notes=Array.from({length:8},(_,i)=>note(60+i%3,{t:i*.65,d:.65,send:.7}))
  const score=input([block('choir',notes,{roster:1,seed:33,support:.75,singers:3}),
    block('violin',[note(68),note(69,{t:1,d:4,bend:[0,12,-5],fader:[[0,-1],[2,1],[4,0]]})]),
    block('horn',[note(48,{t:6})])],{},7)
  const snapshot=structuredClone(score)
  const opts={cursor:4.25,seconds:1}
  const {project,start,selection,context}=rehearse(score,opts.cursor,opts.seconds)
  const frames=Math.round(RATE*project.duration)
  assert.equal(start,2.25)
  assert.deepEqual(selection[2],[])
  const available={hall:load('hall')}
  for(const i of [0,1]){
    const p=score.parts[i],bank=available[p.voice]=load(p.voice)
    const full=perform(p,7*RATE,bank)
    const preview=perform(project.parts[i],frames,bank,{context:context[i]})
    for(const field of ['audio','wet'])if(full[field])for(let k=0;k<2;k++)
      assert.deepEqual(preview[field][k],full[field][k].slice(start*RATE,start*RATE+frames))
    for(const [j,x] of preview.log.entries()){
      const old=full.log[selection[i][j]]
      for(const field of ['root','offset','correction','d','source'])assert.equal(x[field],old[field])
      if(x.players)assert.deepEqual(x.players.map(v=>({...v,startFrame:v.startFrame+start*RATE})),old.players)
    }
  }
  const {report}=render(score,available,{rehearsal:opts})
  positionReport(report,start,selection)
  assert.deepEqual(report.parts[0].notes.map(n=>n.originalIndex),selection[0])
  assert.equal(report.parts[1].notes[0].t,1)
  assert.equal(report.frames,frames)
  assert.deepEqual(score,snapshot)
  assert.throws(()=>render(score,available,{rehearsal:{cursor:NaN,seconds:8}}))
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
