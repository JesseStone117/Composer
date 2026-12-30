import {validate,check} from './score.js'
import {needed} from './performance.js'

const cache=new Map(),loading=new Map()
let manifest
const url=name=>new URL(name,import.meta.url)
async function index(){
  manifest??=fetch(url('banks.json')).then(r=>{
    check(r.ok,'Studio instruments are unavailable.')
    return r.json()
  }).catch(err=>{manifest=undefined;throw err})
  return manifest
}
async function verify(bytes,info,name){
  check(bytes.byteLength===info.bytes,'Incomplete '+name+' bank.')
  const sha=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  check(Array.from(sha,v=>v.toString(16).padStart(2,'0')).join('')===info.sha256,
    'The '+name+' recordings have changed. Check this file and the Studio version.')
  return bytes
}
export async function loadBank(name){
  if(cache.has(name))return cache.get(name)
  if(!loading.has(name))loading.set(name,download(name).finally(()=>loading.delete(name)))
  return loading.get(name)
}
async function download(name){
  const files=await index()
  check(Object.hasOwn(files,name),'Unknown instrument.')
  const path=url(name+'.bin')
  path.searchParams.set('v',files[name].sha256.slice(0,16))
  const r=await fetch(path)
  check(r.ok,'Could not load the '+name+' recordings.')
  const data=await verify(await r.arrayBuffer(),files[name],name)
  cache.set(name,data)
  return data
}
export async function packBanks(raw){
  const names=needed(validate(raw)).sort()
  return new Blob(await Promise.all(names.map(loadBank)),{type:'application/octet-stream'})
}
// The index fixes both lengths and SHA-256s. An import cannot specify a path,
// a bank URL, a byte count or executable content.
export async function readBanks(blob,raw,files=null){
  const keys=needed(validate(raw)).sort()
  const table=files??await index()
  let at=0
  const loaded=[]
  for(const name of keys){
    const meta=table[name]
    const data=await blob.slice(at,at+meta.bytes).arrayBuffer()
    loaded.push([name,await verify(data,meta,name)])
    at+=meta.bytes
  }
  check(at===blob.size,'Extra data in the Studio instruments.')
  for(const [name,value] of loaded)cache.set(name,value)
  return loaded
}
