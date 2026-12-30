// Large gain maps are separate immutable numeric assets. The JSON score stores
// a content hash, dimensions and sparse edits, never paths or executable code.
// A renderer opens one matrix at a time. All numbers are little-endian.
export const MAP_LIMIT=24*1024*1024      // gain settings in one table
export const MIX_LIMIT=384*1024*1024     // total settings in active stages
export const ARCHIVE_LIMIT=960*1024*1024 // bytes including undo states
const MAGIC=0x50414d43 // CMAP
const VERSION=1,HEADER=24
const requireMap=(ok,message='Invalid Studio map.')=>{if(!ok)throw Error(message)}

export function mapLength({rows,bands,channels}){
  requireMap(Number.isInteger(rows)&&rows>0&&rows<=524288&&
    Number.isInteger(bands)&&bands>0&&bands<=32769&&[1,3].includes(channels),
    'Check the dimensions of the dense map.')
  const cells=rows*bands*channels
  requireMap(cells<=MAP_LIMIT,'This map is too large. Use fewer bands or shorten the stage.')
  return HEADER+8*(rows+bands)+cells*2
}
export function matrixSpec(raw){
  requireMap(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).every(k=>
    ['rows','bands','channels','id','edits','origin'].includes(k)))
  mapLength(raw)
  const {rows,bands,channels,id,edits,origin}=raw
  requireMap(typeof id==='string'&&/^[a-f0-9]{64}$/.test(id))
  const spec={rows,bands,channels,id}
  if(origin!==undefined){
    requireMap(Number.isFinite(origin)&&origin>=0&&origin<=360)
    spec.origin=origin
  }
  if(edits!==undefined){
    requireMap(Array.isArray(edits)&&edits.length<=65536,'Save a new map before adding more changes.')
    let last=-1
    spec.edits=edits.map(pair=>{
      requireMap(Array.isArray(pair)&&pair.length===2)
      const [i,db]=pair
      requireMap(Number.isInteger(i)&&i>last&&i<rows*bands*channels&&Number.isInteger(db)&&db>=-8000&&db<=3600)
      last=i
      return [i,db]
    })
  }
  return spec
}

const littleEndian=new Uint8Array(new Uint16Array([1]).buffer)[0]===1
export function createMatrix(rows,bands,channels){
  const size=mapLength({rows,bands,channels})
  const buffer=new ArrayBuffer(size)
  new Uint32Array(buffer,0,6).set([MAGIC,VERSION,rows,bands,channels,0])
  return views(buffer)
}
function views(buffer,spec){
  requireMap(littleEndian,'Studio maps need a little-endian device.')
  requireMap(buffer instanceof ArrayBuffer&&buffer.byteLength>=HEADER)
  const [tag,v,rows,bands,channels,flags]=new Uint32Array(buffer,0,6)
  requireMap(tag===MAGIC&&v===VERSION&&!flags&&buffer.byteLength===mapLength({rows,bands,channels}))
  if(spec)requireMap(spec.rows===rows&&spec.bands===bands&&spec.channels===channels,
    'Map dimensions disagree with the score.')
  const times=new Float64Array(buffer,HEADER,rows)
  const hz=new Float64Array(buffer,HEADER+rows*8,bands)
  const units=new Int16Array(buffer,HEADER+(rows+bands)*8)
  return {buffer,rows,bands,channels,times,hz,units}
}
export function readMatrix(buffer,spec){
  const map=views(buffer,spec)
  for(const [axis,max] of [[map.times,361],[map.hz,22050]]){
    for(let i=0;i<axis.length;i++)requireMap(axis[i]>=0&&axis[i]<=max&&(!i||axis[i]>axis[i-1]),
      'Map axes must increase and stay in range.')
  }
  const v=map.units
  for(let i=0;i<v.length;i++)if(v[i]<-8000||v[i]>3600)throw Error('Check the gain range in the map.')
  return map
}
export function editedMatrix(buffer,spec){
  const map=readMatrix(buffer,spec)
  if(spec.edits?.length){
    // Worker blobs are private copies. A Node caller can also provide a
    // reusable ArrayBuffer, so keep changes separate from its original.
    const result=views(buffer.slice(0))
    for(const [at,value] of spec.edits)result.units[at]=value
    return result
  }
  return map
}
export function matrixFor(spec,matrices){
  const file=matrices?.get(spec.id)
  requireMap(file,'This project needs its dense maps. Open the complete score or full track.')
  const buffer=file instanceof Blob?new FileReaderSync().readAsArrayBuffer(file):file
  return editedMatrix(buffer,spec)
}

export function matrixIndex(score,desk){
  const assets=new Map()
  let size=0
  function collect(score){
    for(const stage of score.master?.chain??[]){
      if(!stage.matrix)continue
      const m=matrixSpec(stage.matrix),existing=assets.get(m.id)
      if(existing){
        requireMap(m.rows===existing.rows&&m.bands===existing.bands&&m.channels===existing.channels)
        continue
      }
      size+=mapLength(m)
      requireMap(size<=ARCHIVE_LIMIT,'Too much map history. Save a score without the undo history.')
      assets.set(m.id,m)
    }
  }
  collect(score)
  if(desk){
    collect(desk.original)
    for(const step of [...desk.past,...desk.future])collect(JSON.parse(step.json))
  }
  return [...assets.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
}

export async function stamp(buffer){
  const {rows,bands,channels}=readMatrix(buffer)
  const hash=await crypto.subtle.digest('SHA-256',buffer)
  const id=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
  return {id,rows,bands,channels}
}
export async function unpackMatrices(blob,score,desk,{buffers=false}={}){
  const assets=matrixIndex(score,desk),out=new Map()
  requireMap((blob?.size??0)===assets.reduce((n,m)=>n+mapLength(m),0),'Missing or unexpected map data.')
  let pos=0
  for(const spec of assets){
    const file=blob.slice(pos,pos+mapLength(spec))
    const bytes=await file.arrayBuffer(),found=await stamp(bytes)
    requireMap(found.id===spec.id&&found.rows===spec.rows&&found.bands===spec.bands&&found.channels===spec.channels,
      'The dense map has changed since this project was saved.')
    out.set(spec.id,buffers?bytes:file)
    pos+=file.size
  }
  return out
}
export function packMatrices(files,score,desk){
  const assets=matrixIndex(score,desk)
  if(!assets.length)return null
  return new Blob(assets.map(spec=>{
    const data=files?.get(spec.id)
    requireMap(data&&(data.size??data.byteLength)===mapLength(spec),'The project is missing a dense map.')
    return data
  }),{type:'application/octet-stream'})
}
