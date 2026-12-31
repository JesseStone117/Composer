import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {blank,validate,RATE,at,consonants} from './public/studio/score.js'
import {readScore} from './public/studio/manuscript.js'
import {perform,unpack,needed} from './public/studio/performance.js'
import {dynamicLayers} from './public/studio/dynamic-index.js'
import {dynamicSet,weight,slurCents,breathing,vibratoClock,phraseVibrato} from './public/studio/dynamics.js'
import {phraseRange} from './public/studio/curves.js'
import {rehearse} from './public/studio/rehearsal.js'
import {hasTiers} from './public/studio/sections.js'

const banks=new Map()
function load(id){
  if(!banks.has(id)){
    const b=readFileSync(new URL('public/studio/'+id+'.bin',import.meta.url))
    banks.set(id,unpack(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),id))
  }
  return banks.get(id)
}
function score(voice,part={},notes=[{p:72,t:.1,d:3.55}]){
  return validate({...blank('Breath',4),parts:[{voice,levelMatch:1,...part,notes}]})
}
const play=s=>perform(s.parts[0],Math.round(s.duration*RATE),load(s.parts[0].voice))
const power=(a,start=.45,end=1.67)=>{
  let sum=0,count=0
  for(const c of a)for(let i=Math.round(start*RATE);i<Math.round(end*RATE);i++){sum+=c[i]**2;count++}
  return 10*Math.log10(sum/count)
}
test('all added recordings have matched players and playable dynamic endpoints',()=>{
  assert.equal(Object.keys(dynamicLayers).length,18)
  for(const [id,arts] of Object.entries(dynamicLayers)){
    const bank=load(id)
    const names=new Set(bank.map(t=>t.source))
    assert.equal(names.size,bank.length)
    for(const [layer,art] of arts.entries()){
      assert.deepEqual(art.takes,bank.filter(t=>t.layer===layer).map(t=>t.source))
      const p=art.roots[art.roots.length>>1]
      const item=score(id,{intensity:[[0,0],[1,.5],[2,1]]},[{p,layer,t:0,d:3.8}])
      const {audio,log}=play(item)
      assert(audio.every(c=>c.every(Number.isFinite)),id)
      assert(power(audio,0,3.7)>-65,id)
      assert.ok(log[0].players.length>=2)
      for(const take of bank.filter(t=>t.layer===layer)){
        if(hasTiers(id)){
          const rows=dynamicSet(bank,item.parts[0],item.parts[0].notes[0],take,layer)
          assert.deepEqual(rows.map(r=>r.take.tier),take.singer?[0,1]:[0,.5,1])
          for(const x of rows){
            assert.equal(x.take.singer,take.singer)
            assert.equal(x.take.root,take.root)
            assert.equal(x.take.layer,layer)
          }
        }else{
          assert.ok(take.apex>0&&take.apex<1&&take.rise>=3&&take.fall>=3)
        }
      }
    }
    banks.delete(id)
  }
})
test('intensity is independent of volume, articulation and within-layer matching',()=>{
  for(const [voice,p] of [['violins',72],['violas',64],['celli',55],['horns',60],['iowaviolin',69],['solviolin',72],['choirflow',60]]){
    const print=(u,extra={},note={})=>play(score(voice,{dynamicSpan:14,intensity:[[0,u]],...extra},[{p,t:.1,d:2.2,...note}]))
    const quiet=print(0),strong=print(1)
    const delta=power(strong.audio)-power(quiet.audio)
    assert(Math.abs(delta-14)<4,voice+' delta '+delta)
    if(voice==='horns')continue
    assert.notEqual(quiet.log[0].source,strong.log[0].source,voice)
    const flat=print(1,{dynamicSpan:0})
    assert(Math.abs(power(strong.audio)-power(flat.audio)-7)<.001)
    assert.deepEqual(print(0,{}, {intensity:[1,1]}).audio,strong.audio)
    assert.deepEqual(print(1,{}, {intensity:[0,0]}).audio,quiet.audio)
  }
  const fixed=play(score('choirflow',{intensity:[[0,0],[3,1]]},[{p:48,t:.1,d:3.6,sample:2}]))
  assert.equal(fixed.log[0].players.length,1)
  assert.equal(fixed.log[0].source,dynamicLayers.choirflow[0].takes[1])
  const pin=play(score('violins',{intensity:[[0,0],[3,1]]},[{p:59,t:.1,d:3.6,take:59}]))
  assert.equal(pin.log[0].players.length,1)
  assert.equal(pin.log[0].root,59)
})
test('crossfade power, including exact silences at boundaries',()=>{
  for(const count of [2,3])for(let j=0;j<=100;j++){
    const w=Array.from({length:count},(_,i)=>weight(j/100,i,count))
    assert(Math.abs(w.reduce((a,v)=>a+v*v,0)-1)<1e-12)
    if(j===0||j===100)assert.equal(w.filter(v=>v>0).length,1)
  }
})
test('phrase curves follow the conductor, validate and survive excerpt rendering',()=>{
  const s=readScore({format:'composer-manuscript-1',title:'Phrase test',tempo:[[0,120]],beats:20,tail:1,
    parts:[{voice:'violins',intensity:[[0,.1],[8,1],[20,.1]],variation:.5,slur:.61,phrases:[[0,.7,'A4/8 B4/4 A4/8']]}]})
  assert.deepEqual(s.parts[0].intensity,[[0,.1],[4,1],[10,.1]])
  assert.deepEqual(s,validate(JSON.parse(JSON.stringify(s))))
  const {project,context}=rehearse(s,5,3)
  const start=context[0].origin
  assert.equal(at(project.parts[0].intensity,0,0),at(s.parts[0].intensity,start/RATE,0))
  const a=perform(project.parts[0],Math.round(project.duration*RATE),load('violins'),{context:context[0]})
  const full=play(s)
  assert.deepEqual(a.audio[0],full.audio[0].subarray(start,start+a.audio[0].length))
  for(const bad of [{intensity:[[0,1.1]]},{variation:-.2},{dynamicSpan:40},{crest:0},{slur:2},{breathCycle:40}]){
    assert.throws(()=>score('violins',bad))
  }
  assert.throws(()=>score('violins',{},[{p:69,t:0,d:1,intensity:[.1,2]}]))
})
test('vibrato integrates changing speed and stays continuous across a handoff',()=>{
  const p=score('solviolin',{vibratoRate:[[.5,4],[1.5,8],[3.5,5]],vibratoDepth:[[0,0],[1,11],[2,3]]}).parts[0]
  const clock=vibratoClock(p)
  assert.deepEqual([0,.5,1,1.5,3.5,4].map(clock),[0,2,4.5,8,21,23.5])
  const a=phraseVibrato(clock,p,{},.1,1.8,.76),b=phraseVibrato(clock,p,{},1.5,2,.76)
  for(let i=0;i<40;i++)assert(Math.abs(a.at(1.4+i*.01)-b.at(i*.01))<1e-10)
  assert.deepEqual(a.log.rate,[4,8])
  assert.deepEqual(b.log.depth,[3,7])
  assert.equal(phraseVibrato(clock,p,{vibrato:0},0,1,0).at(.55),0)
  assert.equal(vibratoClock({}),null)
  assert.equal(vibratoClock({vibratoDepth:[[0,5]],rate:6})(2),12)
  assert.equal(vibratoClock({vibratoRate:[[.25,7]]})(2),14)
  for(const bad of [{vibratoDepth:[[0,39]]},{vibratoDepth:[[0,-1]]},{vibratoRate:[[0,1.9]]},
    {vibratoRate:[[0,9.1]]},{vibratoRate:[[0,5],[0,4]]}])assert.throws(()=>score('solviolin',bad))
})
test('vibrato survives beat conversion and a rehearsal beginning inside a slur',()=>{
  const s=readScore({format:'composer-manuscript-1',title:'Legato test',tempo:[[0,120]],beats:20,tail:1,
    parts:[{voice:'solviolin',vibratoDepth:[[0,0],[6,9],[9,6],[16,3]],vibratoRate:[[0,4],[12,6],[20,5]],
      phrases:[[0,.7,'D5/6 E5/5 F5/9']]}]})
  assert.deepEqual(s.parts[0].vibratoRate,[[0,4],[6,6],[10,5]])
  const {project,context}=rehearse(s,6,3),start=context[0].origin
  const take=perform(project.parts[0],Math.round(project.duration*RATE),load('solviolin'),{context:context[0]})
  const all=play(s)
  for(const side of [0,1])assert.deepEqual(take.audio[side],all.audio[side].subarray(start,start+take.audio[side].length))
  assert.equal(all.log[0].vibratoMotion.depth[1],9)
  const still=play(score('solviolin')).audio[0]
  assert(play(score('solviolin',{vibratoDepth:[[0,8]]})).audio[0].some((v,i)=>v!==still[i]))
})
test('the calibration display follows the strongest take without moving the timing anchor',()=>{
  const phrase=score('solviolin',{intensity:[[0,.92],[3,1],[4,.47]]},[{p:86,t:0,d:4,g:.6}])
  const {log}=play(phrase),n=log[0]
  assert(n.players.length>1)
  for(const player of n.players)assert(Number.isFinite(player.peak)&&player.peak>=player.rms)
  const strongest=n.players.reduce((a,b)=>a.rms>=b.rms?a:b)
  assert.equal(n.calibrationTake.source,strongest.source)
  assert.equal(n.calibrationTake.correction,strongest.correction)
  assert.equal(strongest.dynamics.tier,1)
  assert.equal(n.startFrame,n.players[0].startFrame)
  assert.notEqual(n.calibrationTake.source,n.players[0].source)
})
test('editing a phrase preserves adjacent curves and pins both boundaries',()=>{
  const raw=[[1,4],[3,8],[5,2],[7,5],[11,3]]
  const copy=structuredClone(raw)
  const span=phraseRange(raw,2,2,7)
  assert.deepEqual(span.points,[[2,6],[3,8],[5,2],[7,5]])
  span.points[0][1]=0
  span.points[2][1]=9
  for(const values of [span.points,span.preset([2,4,6]),[]]){
    const edited=span.merge(values)
    for(let i=0;i<=120;i++){
      const t=i/10
      if(t<=2||t>=7)assert(Math.abs(at(edited,t,0)-at(raw,t,0))<1e-9)
    }
    assert(edited.every(([t],i)=>!i||t>edited[i-1][0]))
  }
  assert.deepEqual(raw,copy)
  const empty=phraseRange(undefined,5.4,3,5)
  assert.deepEqual(empty.merge([]),[[3,5.4],[5,5.4]])
})
test('slurs meet at the same pitch on either side and honor gaps and overrides',()=>{
  for(const step of [-2,-1,1,2])for(let i=0;i<=100;i++){
    assert(Math.abs(slurCents(i/100,step,1,false)-(100*step+slurCents(i/100,step,1,true)))<1e-10)
  }
  const run=(extra,gap=0)=>play(score('iowaviolin',{slur:1,join:100},
    [{p:69,t:0,d:.8},{p:71,t:.8+gap,d:.8,...extra}]))
  assert.equal(run({}).log[1].slur,1)
  assert.equal(run({slur:0}).log[1].slur,undefined)
  assert.equal(run({},.1).log[1].slur,undefined)
  assert.deepEqual(run({},.1).audio,run({slur:0},.1).audio)
})
test('independent repeated takes and breaths are deterministic and keep singer pairs together',()=>{
  const pp={singers:3,roster:1,register:1,intensity:[[0,0],[2,1],[4,.2]],
    variation:.4,breathCycle:2.5,stagger:1,seed:72}
  const run=part=>play(score('choirflow',part,[{t:.1,d:3.7,p:60,layer:2,second:0,blend:[0,.35,1]}]))
  const a=run(pp)
  assert.deepEqual(a.audio,run(pp).audio)
  assert.notDeepEqual(a.audio,run({...pp,seed:23}).audio)
  assert.notDeepEqual(a.audio,run({...pp,breathCycle:0}).audio)
  for(const layer of [0,2]){
    const seats=a.log[0].players.filter(x=>x.layer===layer)
    assert.equal(seats.length,6)
    for(let i=0;i<seats.length;i+=2){
      assert.equal(seats[i].singer,seats[i+1].singer)
      assert.equal(seats[i].startFrame,seats[i+1].startFrame)
      assert.equal(seats[i].seat,seats[i+1].seat)
    }
  }
  assert.equal(breathing({},0,()=>0),null)
})
test('choir rows prefer new people, share seats across dynamic pairs and preserve solo pins',()=>{
  const p={singers:2,roster:1,register:1,seed:123,scatter:0,intensity:[[0,.42],[4,.93]]}
  const n={p:60,t:.4,d:.88}
  const run=(part={},note={})=>play(score('choirflow',{...p,...part},[{...n,...note}]))
  assert.deepEqual(run(),run({choirRows:1,rowDepth:1}))
  for(const note of [{sample:1},{singers:1}]){
    assert.deepEqual(run({},note).audio,run({choirRows:4},note).audio)
  }
  const a=run({choirRows:3,rowDepth:1})
  assert.deepEqual(a,run({choirRows:3,rowDepth:1}))
  const entries=a.log[0].players
  assert.equal(entries.length,12)
  assert.equal(new Set(entries.map(e=>e.singer)).size,5)
  for(const j of [1,2,3]){
    const row=entries.filter(e=>e.row===j)
    assert.equal(row.length,4)
    assert.equal(new Set(row.map(e=>e.singer)).size,2)
    for(let i=0;i<4;i+=2){
      assert.equal(row[i].seat,row[i+1].seat)
      assert.equal(row[i].startFrame,row[i+1].startFrame)
      assert.equal(row[i].singer,row[i+1].singer)
      if(j>1)assert(row[i].startFrame>n.t*RATE)
    }
  }
  assert(power(a.wet,.43,1.21)>power(a.audio,.43,1.21))
  assert(Math.abs(power(a.audio,.43,1.21)-power(run().audio,.43,1.21))<4)
  const close=run({choirRows:3,rowDepth:0})
  assert.equal(close.wet,null)
  assert(close.log[0].players.every(e=>e.startFrame===n.t*RATE))
  assert.notDeepEqual(close.audio,a.audio)
})
test('diction is optional and recorded once per mouth through blends, links and excerpts',()=>{
  const bank=load('choirflow'),diction=load('diction')
  const notes=[{t:.43,p:60,d:1.01,onset:'st',second:2,blend:[0,.2,1],send:0},
    {t:1.44,p:62,d:.83,layer:2,coda:'s'},{t:2.71,p:60,d:.936,onset:'h',coda:'t'}]
  const p={register:1,roster:1,choirRows:2,singers:3,seed:130,diction:.8,intensity:[[0,.43],[4,.78]]}
  const s=score('choirflow',p,notes)
  assert.deepEqual(needed(s),['choirflow','diction','hall'])
  assert.deepEqual(readScore(JSON.parse(JSON.stringify(s))),s)
  assert.throws(()=>play(s),/diction bank/)
  const a=perform(s.parts[0],4*RATE,bank,{diction})
  const clean=play(score('choirflow',p,notes.map(({onset,coda,...rest})=>rest)))
  assert.deepEqual(play(score('choirflow',{...p,diction:0},notes)).audio,clean.audio)
  assert(a.audio.every(c=>c.every(Number.isFinite)))
  assert(a.audio[0].subarray(0,.33*RATE).some(v=>v!==0))
  assert(a.wet.every(c=>c.subarray(0,RATE).every(v=>v===0)))
  assert.deepEqual(a.audio[1].subarray(.66*RATE,1.82*RATE),clean.audio[1].subarray(.66*RATE,1.82*RATE))
  assert.equal(a.log[0].diction.onset.sources.length,6)
  assert.equal(a.log[1].diction.coda.sound,'s')
  assert(a.log[0].players.length>6)
  const {project,context}=rehearse(s,2.5,1.37)
  const clip=perform(project.parts[0],Math.round(project.duration*RATE),bank,{diction,context:context[0]})
  for(const key of ['audio','wet'])for(const j of [0,1]){
    const audio=clip[key][j],start=context[0].origin
    assert.deepEqual(audio,a[key][j].subarray(start,start+audio.length))
  }
})
test('unison pulls entries and releases together without collapsing seats or losing a consonant',()=>{
  const bank=load('choirbelt'),diction=load('diction')
  const part={seed:42,choirRows:3,rowDepth:.95,roster:1,register:1,singers:6,
    scatter:65,stagger:.8,detune:11,align:1}
  const n={p:50,t:.55,d:.39,onset:'st',coda:'s'}
  const run=(settings={},note={})=>{
    const s=score('choirbelt',{...part,...settings},[{...n,...note}])
    assert.deepEqual(readScore(JSON.parse(JSON.stringify(s))),s)
    return perform(s.parts[0],4*RATE,bank,{diction})
  }
  const loose=run(),tight=run({unison:1})
  assert.deepEqual(loose,run({unison:0}))
  assert.deepEqual(loose,run({unison:1},{unison:0}))
  assert.deepEqual(tight,run({},{unison:1}))
  const {coordination:c,players,diction:edges}=tight.log[0]
  assert.equal(c.voices,18)
  assert.equal(edges.onset.sources.length,18)
  assert.equal(edges.coda.sources.length,18)
  assert(c.entrance>1&&c.entrance<24)
  assert(c.release>1&&c.release<21)
  const seats=row=>row.log[0].players.map(v=>[v.source,v.row,v.seat,v.correction])
  assert.deepEqual(seats(tight),seats(loose))
  const end=ps=>ps.map(v=>v.startFrame+v.frames)
  const span=xs=>Math.max(...xs)-Math.min(...xs)
  assert(span(end(players))<.4*span(end(loose.log[0].players)))
  assert(tight.audio.every(x=>x.every(Number.isFinite)))
  assert.throws(()=>score('solflute',{unison:1}),/choir/)
  assert.throws(()=>score('tubular',{},[{p:62,t:0,d:1,unison:.4}]),/choir/)
  assert.throws(()=>score('choirbelt',{breathCycle:3}),/sustained/)
  assert.throws(()=>score('choirbelt',{unison:1.1}))
})
test('unison can change inside a sustained phrase and rehearse on its original clock',()=>{
  const notes=[{t:.64,p:60,d:.911,unison:.92,layer:1,onset:'t'},
    {t:1.551,p:62,d:.844,layer:1,second:2,blend:[0,.4,1],unison:.24},
    {t:2.71,p:60,d:.733,coda:'s',onset:'f'}]
  const s=score('choirflow',{unison:.84,singers:3,register:2,roster:1,choirRows:2,
    intensity:[[0,.27],[3,.83]]},notes)
  const bank=load('choirflow'),diction=load('diction')
  const a=perform(s.parts[0],4*RATE,bank,{diction})
  assert.equal(a.log[1].coordination.voices,6)
  assert(a.log[1].players.length>6)
  assert(a.log[1].join>0)
  const {project,context}=rehearse(s,2.55,1.36)
  const clip=perform(project.parts[0],Math.round(project.duration*RATE),bank,{diction,context:context[0]})
  for(const key of ['audio','wet'])for(const j of [0,1]){
    const audio=clip[key][j],start=context[0].origin
    assert.deepEqual(audio,a[key][j].subarray(start,start+audio.length))
  }
})
test('projected vowels contain single notes and tubular bells keep both recorded strengths',()=>{
  const belt=load('choirbelt'),bells=load('tubular')
  assert.equal(belt.length,220)
  assert.equal(new Set(belt.map(t=>t.singer)).size,19)
  assert(belt.every(t=>t.oneShot&&t.frames<.85*RATE&&t.trace.length===129))
  assert.equal(bells.length,18)
  for(const layer of [0,1]){
    const roots=bells.filter(t=>t.layer===layer).map(t=>t.root)
    assert.deepEqual(roots,[60,62,64,66,68,70,72,74,76])
    const take=play(score('tubular',{align:1},[{t:.18,p:62,d:3.51,layer}]))
    assert(take.audio.every(c=>c.every(Number.isFinite)))
    assert(power(take.audio,1,2)>-80)
    assert(!take.log[0].looped)
  }
})
test('every diction control has short, bounded recordings and a reachable anchor',()=>{
  const sounds=load('diction')
  assert.deepEqual(new Set(sounds.map(s=>s.sound)),new Set(Object.keys(consonants)))
  for(const key of Object.keys(consonants)){
    const takes=sounds.filter(s=>s.sound===key)
    assert(new Set(takes.map(s=>s.source)).size>=4)
    for(const s of takes){
      assert(s.channels===1&&s.frames<=.25*RATE)
      assert(s.anchor>=0&&s.anchor<s.frames)
      assert(s.left.every(Number.isFinite)&&s.left.some(v=>Math.abs(v)>.1))
      assert(Math.abs(s.left[0])<.0001&&Math.abs(s.left.at(-1))<.0001)
    }
  }
})
test('choir controls validate, keep attacks intact and send no sound for rests',()=>{
  for(const p of [{choirRows:1.5},{choirRows:5},{rowDepth:1.1},{diction:-.2}])assert.throws(()=>score('choir',p))
  for(const p of [{choirRows:2},{rowDepth:.6},{diction:0}])assert.throws(()=>score('horn',p),/choir/)
  for(const n of [{onset:'la'},{coda:'constructor'},{onset:null},{diction:2}])
    assert.throws(()=>score('choir',{},[{p:61,t:0,d:.3,...n}]))
  assert.throws(()=>score('violins',{},[{p:61,t:0,d:.3,coda:'s'}]),/diction/)
  const diction=load('diction')
  for(const voice of ['choir','choirshort','choirrise']){
    const notes=[{t:0,d:.15,p:60,g:0,onset:'st',coda:'d'},{t:1,d:.4,p:62,onset:'g',coda:'f'},
      {t:3.96,d:.04,p:60,onset:'p',coda:'s',diction:.3}]
    const s=score(voice,{choirRows:4,singers:3,rowDepth:.88},notes)
    const data=perform(s.parts[0],4*RATE,load(voice),{diction})
    assert(data.audio.every(c=>c.every(Number.isFinite)))
    assert(data.audio.every(c=>c.subarray(0,.7*RATE).every(v=>v===0)))
    assert(data.log[1].players.some(x=>x.row===4))
    if(voice==='choirshort')assert(data.log[1].players.every(x=>x.offset<.05))
  }
})
test('recorded legato is explicit, directional and available to solo violin prints and excerpts',()=>{
  const solo={bowLink:.8,slur:.53,join:122,support:.5,levelMatch:1,intensity:[[0,.32],[4,.8]]}
  const notes=[{p:76,t:0,d:1.5},{p:77,t:1.5,d:1.4},{p:76,t:2.9,d:1}]
  const s=score('solviolin',solo,notes)
  const links=load('bowlinks'),bow=load('solviolin')
  assert(links.length>=50)
  assert.deepEqual(needed(s),['solviolin','bowlinks','hall'])
  assert.throws(()=>perform(s.parts[0],4*RATE,bow),/transitions/)
  const run=part=>perform(part,4*RATE,bow,{links})
  const {audio,log}=run(s.parts[0])
  assert.equal(log[1].bowChange.root,76)
  assert.equal(log[1].bowChange.to,77)
  assert.equal(log[2].bowChange.to,76)
  assert(Math.abs(log[1].connection.residual)<3)
  assert(audio.every(c=>c.every(Number.isFinite)))
  const direct={...s.parts[0],bowLink:0}
  assert.deepEqual(needed({...s,parts:[direct]}),['solviolin','hall'])
  const normal=run(direct)
  assert.deepEqual(normal.audio[0].subarray(0,RATE),audio[0].subarray(0,RATE))
  assert.notDeepEqual(normal.audio[0],audio[0])
  const {project,context}=rehearse(s,2.7,1.2)
  const clip=perform(project.parts[0],Math.round(project.duration*RATE),bow,{links,context:context[0]})
  const begin=context[0].origin
  assert.deepEqual(clip.audio[0],audio[0].subarray(begin,begin+clip.audio[0].length))
  for(const change of [{t:1.6,d:1.3},{p:69},{bowLink:0},{g:0},{join:0}]){
    const adjusted=notes.map((n,i)=>i===1?{...n,...change}:n)
    const item=run(score('solviolin',solo,adjusted).parts[0])
    assert.equal(item.log[1].bowChange,undefined)
  }
  const held=run(score('solviolin',solo,[{p:67,t:0,d:3.75},...notes]).parts[0])
  assert(held.log.every(x=>!x.bowChange))
  const stereo=run(score('solviolin',solo,notes.map(n=>({...n,send:.5}))).parts[0])
  for(let i=0;i<4*RATE;i+=5)assert(Math.abs(stereo.wet[0][i] - stereo.audio[0][i]*.5)<1e-6)
})

test('recorded swells follow the requested apex and keep a stable fundamental',()=>{
  function check(crest){
    const result=play(score('choirrise',{singers:1,crest,stability:.87,scatter:0},
      [{t:0,p:72,d:4,layer:2,sample:dynamicLayers.choirrise[2].takes.findIndex(x=>x==='f7_long_messa_u_72')+1}]))
    const a=result.audio
    const loud=Array.from({length:40},(_,i)=>power(a,i*.1,(i+1)*.1))
    const centre=loud.indexOf(Math.max(...loud))/10
    assert(a[0].every(Number.isFinite))
    assert.equal(result.log[0].crest,crest)
    let best=0,period
    for(let lag=75;lag<=95;lag++){
      let corr=0
      for(let j=0;j<16000;j++)corr+=a[0][Math.round(centre*RATE)+j]*a[0][Math.round(centre*RATE)+j+lag]
      if(corr>best){best=corr;period=lag}
    }
    assert(Math.abs(period-84)<3,'C5 moved while shaping a swell')
    return centre
  }
  assert(check(.72)-check(.28)>1,'crescendo must move across the note')
})
