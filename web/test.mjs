import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parse,move,resize,insert,end,midi} from './public/model.js'
const data=JSON.parse(readFileSync(new URL('./public/crown.json',import.meta.url)))
const {notes,duration}=parse(data)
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
