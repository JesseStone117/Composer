import {parse,isPieceId} from './model.js'
import {verifyStudio} from './bundle.js'
import {matrixIndex,mapLength} from './studio/matrix.js'
import {validate as production,editHistory} from './studio/score.js'

// A local id is an address in this browser only. Keep the published id in
// the data, never as an import destination or as a URL to fetch on import.
export function snapshot(track,view,hasStudio){
  return {
    version:1,origin:track.origin,score:track.original,draft:track.draft,
    history:[track.undo,track.redo],view,hasMix:!!track.bytes,hasStudio,
    ...(track.desk?{desk:track.desk}:{})
  }
}

function check(ok,message='Invalid editor data in this track.'){
  if(!ok)throw Error(message)
}
const between=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi
const whole=(v,lo,hi)=>Number.isInteger(v)&&between(v,lo,hi)

// All restoration paths go through the same checks. Never spread a raw
// imported object into the runtime score or call a field on an import.
export function restoreTrack(id,{state,mix,studio,sampler,banks,maps}){
  check(state?.version===1,'Unsupported Composer track version.')
  const {origin,score:raw,draft,view:v,history}=state
  check(typeof origin==='string'&&(origin==='study'||origin==='crown'||isPieceId(origin)||
    /^draft-[a-z0-9-]{1,80}$/.test(origin)))
  check(sampler instanceof Blob&&sampler.size>0&&state.hasMix===!!mix&&state.hasStudio===!!studio&&
    (!mix||mix instanceof Blob&&mix.size>0)&&(!studio||studio instanceof Blob&&studio.size>0)&&
    (!(isPieceId(origin)||origin==='crown')||mix)&&!(origin==='study'&&mix),
    'A required track recording or attachment is missing.')
  check(raw&&typeof raw.title==='string'&&typeof raw==='object'&&!('mix' in raw)&&
    (raw.description===undefined||typeof raw.description==='string')&&
    (raw.instrument===undefined||['strings','harp'].includes(raw.instrument)),'Invalid original score.')
  const clean=parse(raw)
  if(raw.production!==undefined){
    const p=production(raw.production)
    check(p.duration===clean.duration&&p.title===clean.title&&banks instanceof Blob&&banks.size>0,
      'Missing or mismatched Studio instruments or score.')
  }else check(!banks&&!state.desk)
  const desk=editHistory(state.desk)
  const expectedMaps=raw.production?matrixIndex(raw.production,desk).reduce((n,s)=>n+mapLength(s),0):0
  check(expectedMaps?maps instanceof Blob&&maps.size===expectedMaps:!maps,'Dense maps are missing or inconsistent.')
  const {duration}=clean
  check(raw.sections===undefined||Array.isArray(raw.sections)&&raw.sections.length===clean.sections.length&&
    raw.sections.every(s=>typeof s.name==='string'),'Invalid track sections.')
  check(Array.isArray(history)&&history.length===2&&history.every(Array.isArray)&&
    history[0].length+history[1].length<=90,'Invalid undo history.')
  const lead=notes=>parse({duration,notes}).notes
  const draftNotes=lead(draft)
  const [undo,redo]=history.map(stack=>stack.map(lead))
  check(v&&['strings','harp'].includes(v.instrument)&&
    (v.mode==='melody'||v.mode==='reference'&&(origin==='study'||mix))&&
    ['0.5','0.75','1','1.25','1.5'].includes(v.speed)&&['0','.05','.1','.25','.5'].includes(v.snap)&&
    between(v.volume,0,1)&&between(v.lastVolume,.01,1)&&
    between(v.position,0,duration)&&typeof v.loop==='boolean'&&typeof v.compact==='boolean'&&
    between(v.span,Math.min(1.6,duration),duration)&&between(v.left,0,duration-v.span+.00001)&&
    whole(v.rows,15,58)&&whole(v.top,35+v.rows,93)&&whole(v.selected,-1,draftNotes.length-1)&&
    between(v.scroll,0,2_000_000))
  check(v.region===null||Array.isArray(v.region)&&v.region.length===2&&between(v.region[0],0,duration)&&
    between(v.region[1],v.region[0]+.1,duration),'Invalid loop range.')
  check(v.inspected===null||Array.isArray(v.inspected)&&v.inspected.length===2&&
    whole(v.inspected[0],0,(clean.orchestra?.length??0)-1)&&
    whole(v.inspected[1],0,clean.orchestra[v.inspected[0]].notes.length-1),'Invalid selected orchestra note.')
  return {...clean,id,origin,original:raw,description:raw.description||'',instrument:raw.instrument,desk,
    draft:draftNotes,undo,redo,view:v,local:{mix,studio,sampler,...(banks?{banks}:{}),...(maps?{maps}:{})},bytes:mix?()=>mix.arrayBuffer():null}
}

// Only a missing descriptor means a legacy recording. Never silently
// downgrade a full export when the linked production data fails to load.
export async function publishedStudioInfo(id){
  if(!isPieceId(id))return null
  const base='./library/'+id+'.studio.'
  const response=await fetch(base+'json',{cache:'no-store'})
  if(response.status===404)return null
  const message='Studio data unavailable. Retry the full export.'
  check(response.ok&&Number(response.headers.get('Content-Length'))<=65536,message)
  const descriptor=await response.json()
  check(Number.isSafeInteger(descriptor?.size)&&descriptor.size>0&&descriptor.size<=750*1024*1024&&
    /^[0-9a-f]{64}$/.test(descriptor.sha256),message)
  return descriptor
}
export async function publishedStudio(id){
  const descriptor=await publishedStudioInfo(id)
  if(!descriptor)return null
  const message='Studio data unavailable. Retry the full export.'
  const archive=await fetch('./library/'+id+'.studio.zip',{cache:'no-store'})
  check(archive.ok&&(!archive.headers.has('Content-Length')||
    Number(archive.headers.get('Content-Length'))===descriptor.size),message)
  const blob=await archive.blob()
  await verifyStudio(blob,descriptor)
  return blob
}

// The library reads small cards only. Opening a card reads the saved state
// and blobs. A new import is atomic. Later edits never rewrite audio or ZIPs.
let db
function database(){
  return db??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('composer-tracks',1)
    request.onupgradeneeded=()=>{
      for(const table of ['cards','scores','assets'])request.result.createObjectStore(table)
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const connection=request.result
      connection.onversionchange=()=>{connection.close();db=null}
      resolve(connection)
    }
  }).catch(err=>{db=null;throw err})
}
async function transaction(tables,mode,run){
  const connection=await database()
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction(tables,mode)
    tx.onabort=()=>reject(tx.error||Error('Could not save this track locally.'))
    try{
      const requests=run(...tables.map(name=>tx.objectStore(name)))
      tx.oncomplete=()=>resolve(requests.map(r=>r.result))
    }catch(err){tx.abort();reject(err)}
  })
}
export async function localCards(){
  const [cards]=await transaction(['cards'],'readonly',cards=>[cards.getAll()])
  return cards.sort((a,b)=>b.created-a.created)
}
export async function loadLocal(id){
  const [state,assets]=await transaction(['scores','assets'],'readonly',(scores,assets)=>[scores.get(id),assets.get(id)])
  return restoreTrack(id,{state,...assets})
}
export async function storeImport(track,state){
  const {id,origin,title,duration,description,local}=track
  const card={id,origin,title,duration,description,created:Date.now()}
  await transaction(['cards','scores','assets'],'readwrite',(cards,scores,assets)=>[
    cards.add(card,id),scores.add(state,id),assets.add(local,id)
  ])
}
export async function storeEdits(track){
  const state=snapshot(track,track.view,!!track.local.studio)
  await transaction(['scores'],'readwrite',scores=>[scores.put(state,track.id)])
}
