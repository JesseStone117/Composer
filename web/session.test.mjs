import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {packTrack,unpackTrack} from './public/bundle.js'
import {parse,resize,move,insert,end} from './public/model.js'
import {samplerIndex} from './public/sampler.js'
import {loadPiece} from './public/sound.js'
import {snapshot,restoreTrack,publishedStudio,publishedStudioInfo} from './public/session.js'

const makeNote=(t,p)=>({t,p,d:.4567890123456789,part:'Lead',dynamics:[.6,1,.7]})
const piece='ac'.repeat(16)
function fixture(){
  const original={title:'Score',format:'composer-piece-1',description:'Version one',duration:10,
    sections:[{name:'Start',t:0},{name:'End',t:8.90123456789}],notes:[makeNote(.01234567890123,59)],
    orchestra:[{id:'first-violin',name:'Violin',notes:[{p:83,d:.8,t:1.234567890123,g:.915354,articulation:'sustain'}]}],
    custom:{marker:'retained on export'}}
  const view={instrument:'harp',mode:'reference',speed:'0.75',snap:'.05',volume:0,lastVolume:.63,
    loop:true,region:[.2,1.33456789],position:.234567890123456,span:8,left:.12,top:79,rows:19,
    selected:0,compact:true,inspected:[0,0],scroll:142}
  const track={origin:piece,original,draft:[makeNote(.5123456,69)],bytes:true,
    undo:[original.notes],redo:[[makeNote(.25,67)]]}
  return {state:snapshot(track,view,true),mix:new Blob(['encoded mix']),studio:new Blob(['studio']),
    sampler:new Blob(['instruments'])}
}
test('a changed full score reopens privately and exports with identical bytes',async()=>{
  const initial=fixture()
  const file=await packTrack(initial)
  const imported=await unpackTrack(file)
  const local=restoreTrack('draft-1',imported)
  assert.equal(local.id,'draft-1')
  assert.equal(local.origin,piece)
  assert.deepEqual(local.notes,initial.state.score.notes)
  assert.deepEqual(local.orchestra[0].notes[0].t,1.234567890123)
  assert.deepEqual(local.undo[0],initial.state.score.notes)
  assert.deepEqual(local.redo[0],[makeNote(.25,67)])
  assert.deepEqual(local.view,initial.state.view)
  const state=snapshot(local,local.view,!!local.local.studio)
  const next=await packTrack({state,...local.local})
  assert.deepEqual(await next.arrayBuffer(),await file.arrayBuffer())
  const first=await local.bytes()
  structuredClone(first,{transfer:[first]})
  assert.deepEqual(await local.bytes(),await initial.mix.arrayBuffer())
  const duplicate=restoreTrack('draft-2',imported)
  local.draft[0].dynamics[0]=.1
  assert.equal(duplicate.draft[0].dynamics[0],.6)
})
test('blank melody and study can round-trip without a mix or studio data',()=>{
  for(const origin of ['draft-local','study']){
    const data=fixture()
    const state=data.state
    data.mix=data.studio=null
    state.hasStudio=state.hasMix=false
    state.origin=origin
    state.score={title:'Study',duration:10,notes:[],instrument:'strings'}
    state.view={...state.view,mode:origin==='study'?'reference':'melody',selected:-1,inspected:null}
    state.draft=[]
    const local=restoreTrack('draft-local2',data)
    assert.deepEqual(snapshot(local,local.view,false),state)
  }
})
test('grid edits respect more precise imported boundaries',()=>{
  const notes=[makeNote(.01234567890123,62),makeNote(.75037458,66),{...makeNote(1.701234567,76),d:.2}]
  const resized=resize(notes,0,1,3)
  const [inserted]=insert(notes,.6,70,3)
  const [moved]=move(notes,2,.6,70,3)
  for(const line of [resized,inserted,moved])assert.doesNotThrow(()=>parse({duration:3,notes:line}))
  assert.equal(end(resized[0]),resized[1].t)
  assert.equal(end(resized[1]),end(notes[1]))
  assert.equal(end(inserted[1]),notes[1].t)
  assert.equal(moved[1].t,notes[1].t-notes[2].d)
  assert.equal(moved[1].d,notes[2].d)
  assert.equal(moved[2].t,notes[1].t)
  assert.equal(inserted[0].d,notes[0].d)
  assert.equal(inserted[2].t,notes[1].t)
})
test('invalid view, recordings, lead, orchestra and history are rejected before storage',()=>{
  for(const mutate of [
    data=>data.sampler=null,data=>data.mix=null,data=>data.studio=null,
    ({state:s})=>s.version=9,({state:s})=>s.origin='../public',
    ({state:s})=>s.view.speed='-1',({state:s})=>s.view.instrument='unknown',
    ({state:s})=>s.view.span=0,({state:s})=>s.view.region=[5,5],
    ({state:s})=>s.view.selected=1,({state:s})=>s.view.inspected=[2,0],
    ({state:s})=>s.view.rows=0,({state:s})=>s.view.volume=1.1,
    ({state:s})=>s.history[1][0][0].dynamics=[1,2],
    ({state:s})=>s.history[0]=new Array(91).fill([]),
    ({state:s})=>s.draft[0].t=-2,({state:s})=>s.score.sections[1].t=11,
    ({state:s})=>s.score.orchestra[0].notes[0].g=-1
  ]){
    const data=fixture()
    mutate(data)
    assert.throws(()=>restoreTrack('draft-1',data),Error,String(mutate))
  }
})
test('the shipped sampler index is valid and hostile offsets or counts fail early',()=>{
  const bank=readFileSync(new URL('./public/tones/ensemble.bin',import.meta.url))
  const {index}=samplerIndex(Uint8Array.from(bank).buffer)
  assert.ok(index.length>=2)
  for(const rows of [[],[['strings',60,0,0,4]],[[{},4,0,0,1],...index],
    [...index,['harp',60,0,300,1e10]],[['strings',60,0,-1,10],...index]]){
    const encoded=Buffer.from(JSON.stringify(rows))
    const header=Buffer.alloc(4)
    header.writeUInt32LE(encoded.length)
    const malformed=Buffer.concat([header,encoded,Buffer.from('mp3')])
    assert.throws(()=>samplerIndex(Uint8Array.from(malformed).buffer))
  }
})
test('published metadata keeps source precision and sidecars require an exact digest',async t=>{
  const originalFetch=globalThis.fetch
  t.after(()=>{globalThis.fetch=originalFetch})
  const raw=fixture().state.score
  const audio=Buffer.from('mix audio')
  globalThis.fetch=async()=>Response.json({...raw,mix:audio.toString('base64')})
  const loaded=await loadPiece(piece)
  assert.deepEqual(loaded.original,raw)
  assert.deepEqual(loaded.score.notes,parse(raw).notes)
  assert.equal(loaded.score.notes[0].t,raw.notes[0].t)
  assert.deepEqual(Buffer.from(loaded.bytes()),audio)

  const archive=Buffer.from('production ZIP')
  const descriptor={size:archive.length,sha256:createHash('sha256').update(archive).digest('hex')}
  const paths=[]
  globalThis.fetch=async url=>{
    paths.push(url)
    return url.endsWith('.json')?Response.json(descriptor):new Response(archive)
  }
  assert.equal(await publishedStudio('draft-local'),null)
  assert.equal(await publishedStudio('study'),null)
  assert.equal(await publishedStudio('crown'),null)
  assert.deepEqual(paths,[])
  assert.deepEqual(await publishedStudioInfo(piece),descriptor)
  assert.deepEqual(paths.splice(0),['./library/'+piece+'.studio.json'])
  const blob=await publishedStudio(piece)
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),archive)
  assert.deepEqual(paths,['./library/'+piece+'.studio.json','./library/'+piece+'.studio.zip'])
  descriptor.sha256='a'.repeat(64)
  await assert.rejects(publishedStudio(piece))
  globalThis.fetch=async()=>new Response(null,{status:503})
  await assert.rejects(publishedStudio(piece))
  globalThis.fetch=async()=>new Response(null,{status:404})
  assert.equal(await publishedStudio(piece),null)
})
