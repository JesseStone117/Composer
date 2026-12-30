import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {packTrack, unpackTrack, verifyStudio} from './public/bundle.js'

const hash = data => createHash('sha256').update(data).digest('hex')
const bytes = async blob => new Uint8Array(await blob.arrayBuffer())
const state = {
  version:1, origin:'local',
  score:{
    title:'Violet · 冬 ❄', duration:45.32999819235009,
    notes:[{t:0.12811386625121,d:1.163702465803751,p:58,part:'Cello',dynamics:[0,.731,1]}],
    sections:[{t:1.105372116699,name:'Shifting'}],
    orchestra:[{id:'upper-choir-1',name:'𝄞',notes:[
      {p:28,t:0,d:.0001345500902,g:.0004424116},
      {p:28,t:0,d:3.233300011,g:2.943850009465881},
    ]}],
    future:{fraction:Number.MIN_VALUE, pan:-0, maximum:Number.MAX_VALUE, position:[1,0,null]},
  },
  draft:[{p:40,t:.20,d:.12}], history:[[],[{t:.001,p:57,d:.5}]],
  view:{loop:[.45,3.71], compact:false},
}
const mix = new Blob(['123456789'])
const studio = new Blob([Uint8Array.of(80,75,3,4,0,255,127,137,23,0)])
const sampler = new Blob([Uint8Array.of(255,0,0,1,2,3,255)])

test('portable score, edits and all binary assets round-trip without precision loss',async()=>{
  const spec={state,mix,sampler,studio}
  const track=await packTrack(spec)
  const result=await unpackTrack(track)
  assert.deepEqual(result.state,state)
  assert.notEqual(result.state,state)
  assert.notEqual(result.state.score.notes,result.state.draft)
  for(const name of ['mix','sampler','studio']) {
    assert.ok(result[name] instanceof Blob)
    assert.deepEqual(await bytes(result[name]),await bytes(spec[name]))
  }
  assert.equal(result.studio.type,'application/zip')
  assert.equal(result.mix.type,'audio/mpeg')
  assert.equal(result.sampler.type,'application/octet-stream')
  assert.deepEqual(await bytes(await packTrack(result)),await bytes(track))
})

test('each combination of optional assets is self-contained',async()=>{
  for(let mask=0;mask<8;mask++) {
    const spec={state,mix:mask&1?mix:null,sampler:mask&2?sampler:null,studio:mask&4?studio:null}
    const file=await packTrack(spec)
    const restored=await unpackTrack(file)
    assert.deepEqual(restored.state,state)
    for(const name of ['mix','sampler','studio']) {
      assert.equal(restored[name]?.size,spec[name]?.size)
      if(!spec[name])assert.equal(restored[name],null)
    }
  }
})

test('full Crown arrangement survives a transfer with its separate draft',async()=>{
  const score=JSON.parse(readFileSync(new URL('./public/crown.json',import.meta.url),'utf8'))
  const draft=score.notes.map(n=>({...n,p:n.p===76?77:n.p}))
  const original={score,draft}
  const file=await packTrack({state:original})
  assert.deepEqual((await unpackTrack(file)).state,original)
  assert.equal(score.orchestra.flatMap(p=>p.notes).length,623)
})

test('ZIP central directory resolves all stored entries and checksums',async()=>{
  const archive=Buffer.from(await bytes(await packTrack({state,mix,sampler,studio})))
  const end=archive.length-22
  assert.equal(archive.readUInt32LE(end),0x06054b50)
  assert.equal(archive.readUInt16LE(end+10),5)
  const files=new Map()
  let pos=archive.readUInt32LE(end+16)
  assert.equal(pos+archive.readUInt32LE(end+12),end)
  while(pos<end) {
    assert.equal(archive.readUInt32LE(pos),0x02014b50)
    assert.equal(archive.readUInt16LE(pos+10),0)
    const len=archive.readUInt16LE(pos+28)
    const name=archive.toString('utf8',pos+46,pos+46+len)
    const local=archive.readUInt32LE(pos+42)
    const first=local+30+len
    const size=archive.readUInt32LE(pos+24)
    assert.equal(archive.readUInt32LE(local),0x04034b50)
    assert.equal(archive.readUInt32LE(local+18),size)
    assert.equal(archive.toString('utf8',local+30,first),name)
    files.set(name,{data:archive.subarray(first,first+size),crc:archive.readUInt32LE(pos+16)})
    pos+=46+len
  }
  assert.deepEqual([...files.keys()],['manifest.json','track.json','mix.mp3','sampler.bin','studio.zip'])
  assert.equal(files.get('mix.mp3').crc,0xcbf43926)
  const manifest=JSON.parse(files.get('manifest.json').data.toString('utf8'))
  for(const item of manifest.files) {
    const file=files.get(item.name)
    assert.equal(file.crc,item.crc32)
    assert.equal(hash(file.data),item.sha256)
    assert.equal(file.data.length,item.size)
  }
})

test('edited or truncated payloads, directories, flags, paths and offsets are rejected',async()=>{
  const whole=await packTrack({state,mix,sampler,studio})
  const archive=Buffer.from(await bytes(whole))
  const end=archive.length-22, central=archive.readUInt32LE(end+16)
  for(const cut of [0,7,43,98,central,archive.length-1])await assert.rejects(unpackTrack(whole.slice(0,cut)))
  await assert.rejects(unpackTrack(new Blob([whole,'suffix'])))
  const json=archive.indexOf('Violet')
  const mp3=archive.indexOf('123456789')
  assert(json>0&&mp3>0)
  for(const i of [0,6,8,18,26,30,48,json,mp3,central-4,central,central+20,central+42,end,end+16]) {
    const damaged=Buffer.from(archive)
    damaged[i]^=1
    await assert.rejects(unpackTrack(new Blob([damaged])))
  }
  const badPath=Buffer.from(archive)
  badPath.write('../evil',mp3-7)
  await assert.rejects(unpackTrack(new Blob([badPath])))
})

test('the large-file digester agrees with native SHA-256 at each padding boundary',async()=>{
  const block=4*1024**2
  const input=Buffer.alloc(block*2+64)
  for(let i=0;i<input.length;i++)input[i]=(i*157+Math.floor(i/4096))&255
  for(const n of [1,55,56,63,64,block,block+1,block+55,block+56,block+63,block*2,block*2+64]) {
    const body=input.subarray(0,n)
    const file=new Blob([body])
    const good={size:n,sha256:hash(body)}
    assert.equal(await verifyStudio(file,good),true)
    await assert.rejects(verifyStudio(file,{...good,size:n-1}))
    await assert.rejects(verifyStudio(file,{...good,sha256:'0'.repeat(64)}))
  }
})

test('only bounded slices of a large asset are read during export and import',async()=>{
  const max=4*1024**2
  const slices=[]
  class DiskBlob extends Blob {
    slice(a,b,type) {
      const fragment=super.slice(a,b,type)
      return new DiskBlob([fragment],{type})
    }
    async arrayBuffer() {
      slices.push(this.size)
      assert(this.size<=max)
      return super.arrayBuffer()
    }
  }
  const file=new DiskBlob([new Uint8Array(max*2+97)])
  const wrapped=await packTrack({state,studio:file})
  const fromDisk=await unpackTrack(new DiskBlob([wrapped]))
  assert.equal(fromDisk.studio.size,file.size)
  assert.equal(slices.filter(v=>v===max).length,4)
})

test('invalid state, empty data and non-Blob input fail explicitly',async()=>{
  const cycle={...state}
  cycle.self=cycle
  let evaluated=false
  for(const invalid of [null,{},cycle,{score:0,draft:undefined},{score:null,draft:[NaN]},
                        {...state,extra:new Date()},{...state,struct:new Array(3)},
                        {...state,[Symbol()]:123},Object.defineProperty({...state},'hidden',{value:123}),
                        {...state,get computed(){evaluated=true;return 123}},
                        JSON.parse('{"score":{},"draft":[],"__proto__":{}}')]) {
    await assert.rejects(packTrack({state:invalid}))
  }
  assert.equal(evaluated,false)
  for(const binary of [undefined, 1, '', {}, new Blob()]) {
    await assert.rejects(unpackTrack(binary))
    await assert.rejects(verifyStudio(binary))
  }
  for(const binary of [true,new Blob(),'https://example.net/session']) {
    await assert.rejects(packTrack({state,mix:binary}))
  }
})

test('oversize inputs fail before their first read',async()=>{
  // Dense maps share the original budget for one mix, score, sampler, ZIP and banks.
  // Allow the ZIP headers, directory and 16 KiB manifest, then exceed by one.
  class Oversize extends Blob {
    get size(){return (100+64+32+750+384)*1024**2+16384+2048+1}
    slice(){assert.fail('read an oversized file')}
  }
  const huge=new Oversize()
  await assert.rejects(unpackTrack(huge),/size limit/)
  for(const key of ['mix','sampler','studio','banks','maps']) {
    await assert.rejects(packTrack({state,[key]:huge}),/MiB/)
  }
})
