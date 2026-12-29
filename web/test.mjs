import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parse,move,resize,insert,end,midi} from './public/model.js'
import {scheduleNotes,unlock} from './public/sound.js'
import {randomBytes,createCipheriv,webcrypto} from 'node:crypto'
const data=JSON.parse(readFileSync(new URL('./public/crown.json',import.meta.url)))
const {notes,duration}=parse(data)
test('private study accepts only the score format and rejects the previous audio payload',async t=>{
  const key=randomBytes(32)
  const token=key.toString('base64url')
  const original=globalThis.fetch
  const needsCrypto=!globalThis.crypto
  if(needsCrypto)globalThis.crypto=webcrypto
  t.after(()=>{globalThis.fetch=original;if(needsCrypto)delete globalThis.crypto})
  function encrypted(payload){
    const iv=randomBytes(12)
    const c=createCipheriv('aes-256-gcm',key,iv)
    const body=Buffer.concat([iv,c.update(JSON.stringify(payload)),c.final(),c.getAuthTag()])
    globalThis.fetch=async path=>{
      assert.equal(path,'./study.bin?v=notes2')
      return new Response(body)
    }
  }
  const study={format:'composer-notes-2',title:'Study',duration,notes:notes.slice(0,2)}
  encrypted(study)
  assert.deepEqual(await unlock(token),{study:parse(study)})
  encrypted({...study,mix:'old audio'})
  await assert.rejects(unlock(token),/Unsupported study/)
  encrypted({...study,mix:'x'.repeat(5000)})
  await assert.rejects(unlock(token),/short score/)
})
test('the sampler gets the current note, offset and swell when entering a loop',()=>{
  const line=[{t:0,p:64,d:2,dynamics:[.55,1,.7]},{t:2,p:67,d:.4}]
  const events=[]
  scheduleNotes((...args)=>events.push(args),null,
    {notes:line,tone:'strings',first:.25,hi:2.25,rate:.5,boundary:5})
  assert.deepEqual(events[0],[null,'strings',64,5,3.5,1,.5,line[0].dynamics,4])
  assert.deepEqual(events[1],[null,'strings',67,8.5,.5,1,0,undefined,.8])
  assert.throws(()=>parse({duration:3,notes:[{...line[0],dynamics:[1,NaN]}]}))
})
test('complete lead is on the recording timeline',()=>{
  assert.equal(duration,216.6)
  assert.equal(notes.length,184)
  assert.equal(data.sections.length,9)
  assert.ok(end(notes.at(-1))>215)
})
test('pitch exchange leaves rhythm and original intact',()=>{
  const [edited,i]=move(notes,0,notes[1].t+.02,notes[0].p,duration)
  assert.equal(i,1)
  assert.deepEqual(edited.map(n=>n.t),notes.map(n=>n.t))
  assert.equal(edited[1].p,notes[0].p)
  assert.equal(edited[0].p,notes[1].p)
  assert.deepEqual(notes,data.notes)
})
test('shrinks, extends, splits and moves keep a single editable line',()=>{
  for(let i=0;i<notes.length;i++){
    const n=notes[i]
    const a=resize(notes,i,n.t,duration)
    const b=resize(notes,i,n.t+10,duration)
    const [c]=insert(notes,n.t+n.d/2,64,duration)
    const [d]=move(notes,i,n.t+.15,65,duration)
    for(const result of [a,b,c,d])parse({duration,notes:result})
  }
})
test('bad durations, overlapping phrases and bad pitches are rejected',()=>{
  for(const n of [{p:95},{d:-1},{t:NaN},{t:duration},{d:10}]){
    assert.throws(()=>parse({duration,notes:[{...notes[0],...n},notes[1]]}))
  }
})
test('MIDI preserves event times including leading rests and silence at end',()=>{
  const x=midi(notes,duration)
  assert.equal(Buffer.from(x.slice(0,4)).toString(),'MThd')
  assert.equal(new DataView(x.buffer).getUint32(18),x.length-22)
  let i=32,ms=0
  function wait(){
    let c,n=0
    do{c=x[i++];n=n*128+(c&127)}while(c&128)
    ms+=n
    return ms
  }
  for(const n of notes){
    assert.equal(wait(),Math.round(n.t*1000))
    assert.equal(x[i++],144)
    assert.equal(x[i++],n.p)
    i++
    assert.equal(wait(),Math.round(end(n)*1000))
    assert.equal(x[i],128)
    i+=3
  }
  assert.equal(wait(),duration*1000)
  assert.deepEqual(Array.from(x.slice(i)),[255,47,0])
})
