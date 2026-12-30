// The JSON working copy can reference immutable assets by digest. Commit
// their data first, so a quota failure leaves the previous save usable.
import {matrixIndex,stamp} from './matrix.js'

const local=new Set()
let opened
function db(){
  return opened??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('composer-studio-maps',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('files')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
async function access(id,file){
  const store=await db()
  return new Promise((resolve,reject)=>{
    const tx=store.transaction('files',file?'readwrite':'readonly')
    const table=tx.objectStore('files')
    const req=file?table.put(file,id):table.get(id)
    tx.oncomplete=()=>resolve(req.result)
    tx.onabort=()=>reject(tx.error)
  })
}
export async function recover(files,score,desk){
  for(const m of matrixIndex(score,desk)){
    if(files.has(m.id))continue
    const file=await access(m.id)
    if(!file||(await stamp(await file.arrayBuffer())).id!==m.id)
      throw Error('A saved map is missing. Open the exported .cscore or full track.')
    files.set(m.id,file)
    local.add(m.id)
  }
}
export async function persist(files,score,desk){
  for(const {id} of matrixIndex(score,desk)){
    if(local.has(id))continue
    const file=files.get(id)
    if(!file)throw Error('Missing gain table.')
    await access(id,file)
    local.add(id)
  }
}

export async function register(files,buffer){
  const spec=await stamp(buffer)
  files.set(spec.id,new Blob([buffer],{type:'application/octet-stream'}))
  return spec
}
