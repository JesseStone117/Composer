// A .composer file is a classic ZIP with stored entries. Only the two JSON
// files are interpreted. Audio, the sampler and the studio ZIP stay as Blobs.
import {ARCHIVE_LIMIT} from './studio/matrix.js'
const MiB = 1024 * 1024
const BLOCK = 4 * MiB
const schema = [
  ['state',   'track.json',  64 * MiB, 'application/json'],
  ['mix',     'mix.mp3',    100 * MiB, 'audio/mpeg'],
  ['sampler', 'sampler.bin', 32 * MiB, 'application/octet-stream'],
  ['studio',  'studio.zip', 750 * MiB, 'application/zip'],
  ['wave',    'mix.wav',    100 * MiB, 'audio/wav'],
  ['banks',   'studio.bin', 384 * MiB, 'application/octet-stream'],
  ['maps',    'maps.bin',   ARCHIVE_LIMIT, 'application/octet-stream'],
]
const MAX_MANIFEST = 16384
// Keep the existing overall file limit. Dense maps share the project
// budget with the other assets. A WAV replaces the MP3.
const MAX_CONTENT = schema.reduce((n,[key,,limit])=>n+(['wave','maps'].includes(key)?0:limit),0)
const MAX_TRACK = MAX_CONTENT+MAX_MANIFEST+2048
const VERSION = 'composer-track-1'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal:true})
const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const isState = obj => record(obj) && Object.hasOwn(obj, 'score') && Object.hasOwn(obj, 'draft')
const hex = n => n.toString(16).padStart(8, '0')
function ensure(ok, message = 'This track is incomplete or damaged. Choose an unmodified .composer file.') {
  if (!ok) throw new Error(message)
}

// Reject unsupported state instead of silently losing e.g. an undefined
// field or an infinite gain. Ordinary numbers use shortest round-trip JSON.
// JSON.stringify normally changes a signed zero to an unsigned zero.
function stateBytes(state) {
  ensure(isState(state), 'A track needs its original score and editable draft.')
  const invalid = 'The track state must contain plain JSON values.'
  const parents = new Set()
  function encode(x, depth) {
    ensure(depth < 64 && !parents.has(x), 'This track contains circular or deeply nested data.')
    if (typeof x === 'number') {
      ensure(Number.isFinite(x), invalid)
      return Object.is(x, -0) ? '-0' : String(x)
    }
    if (x === null || typeof x === 'string' || typeof x === 'boolean') return JSON.stringify(x)
    ensure(typeof x === 'object', invalid)
    const array = Array.isArray(x)
    ensure(array || [Object.prototype, null].includes(Object.getPrototypeOf(x)), invalid)
    const keys = Reflect.ownKeys(x)
    if (array) ensure(keys.pop() === 'length' && keys.length === x.length, invalid)
    parents.add(x)
    const parts = keys.map((key,i) => {
      ensure(typeof key === 'string' && key !== '__proto__' && (!array || key === String(i)), invalid)
      const field = Object.getOwnPropertyDescriptor(x, key)
      ensure(field?.enumerable && Object.hasOwn(field, 'value'), invalid)
      const name = array ? '' : JSON.stringify(key)+':'
      return name + encode(field.value, depth+1)
    })
    parents.delete(x)
    return (array ? '[' : '{') + parts.join(',') + (array ? ']' : '}')
  }
  return encoder.encode(encode(state, 0))
}

const crcTable = Uint32Array.from({length:256}, (_,k) => {
  for (let i=0; i<8; i++) k = (k >>> 1) ^ (k & 1 ? 0xedb88320 : 0)
  return k
})
function crc(bytes, value = 0xffffffff) {
  for (let i=0; i<bytes.length; i++) value = (value >>> 8) ^ crcTable[(value ^ bytes[i]) & 255]
  return value
}

// Web Crypto has no incremental digest. For large files use the same standard
// SHA-256 transform blockwise so the studio sessions stay on disk. The final
// length word accounts for files over 512 MiB. Node tests compare this with
// the native implementation at chunk and padding boundaries.
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
])
function digestBlocks(state, bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const w = new Uint32Array(64)
  for (let at=0; at<bytes.byteLength; at+=64) {
    for (let i=0; i<16; i++) w[i] = view.getUint32(at+4*i)
    for (let i=16; i<64; i++) {
      const x = w[i-15], y = w[i-2]
      const u = (x>>>7 | x<<25) ^ (x>>>18 | x<<14) ^ x>>>3
      const v = (y>>>17 | y<<15) ^ (y>>>19 | y<<13) ^ y>>>10
      w[i] = w[i-16] + u + w[i-7] + v
    }
    let a=state[0], b=state[1], c=state[2], d=state[3]
    let e=state[4], f=state[5], g=state[6], h=state[7]
    for (let i=0; i<64; i++) {
      const s0 = (a>>>2 | a<<30) ^ (a>>>13 | a<<19) ^ (a>>>22 | a<<10)
      const s1 = (e>>>6 | e<<26) ^ (e>>>11 | e<<21) ^ (e>>>25 | e<<7)
      const t1 = h + s1 + ((e&f) ^ (~e&g)) + K[i] + w[i]
      const t2 = s0 + ((a&b) ^ (a&c) ^ (b&c))
      h=g; g=f; f=e; e=(d+t1)>>>0
      d=c; c=b; b=a; a=(t1+t2)>>>0
    }
    state[0]+=a; state[1]+=b; state[2]+=c; state[3]+=d
    state[4]+=e; state[5]+=f; state[6]+=g; state[7]+=h
  }
}

const checks = new WeakMap()
async function checksum(blob) {
  // Blob contents are immutable. Never store any bytes in this cache.
  if (checks.has(blob)) return checks.get(blob)
  const sha = new Uint32Array([
    0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
  ])
  let value = 0xffffffff, sha256
  for (let pos=0; pos<blob.size; pos+=BLOCK) {
    const bytes = new Uint8Array(await blob.slice(pos, pos+BLOCK).arrayBuffer())
    ensure(bytes.length === Math.min(BLOCK, blob.size-pos))
    value = crc(bytes, value)
    if (blob.size <= BLOCK && globalThis.crypto?.subtle) {
      const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
      sha256 = Array.from(new Uint8Array(hash), v=>v.toString(16).padStart(2,'0')).join('')
      break
    }
    const rem = bytes.length % 64
    digestBlocks(sha, bytes.subarray(0, bytes.length-rem))
    if (pos+bytes.length === blob.size) {
      const tail = new Uint8Array(rem < 56 ? 64 : 128)
      tail.set(bytes.subarray(bytes.length-rem))
      tail[rem] = 128
      const view = new DataView(tail.buffer)
      view.setUint32(tail.byteLength-8, Math.floor(blob.size/0x20000000))
      view.setUint32(tail.byteLength-4, blob.size*8)
      digestBlocks(sha, tail)
      sha256 = Array.from(sha, hex).join('')
    }
  }
  ensure(sha256)
  const result = {crc32:(~value)>>>0, sha256}
  checks.set(blob, result)
  return result
}

export async function verifyStudio(blob, descriptor) {
  const issue = 'Studio archive is missing or changed. Retry the full export.'
  ensure(blob instanceof Blob && blob.size > 0 && blob.size <= schema[3][2] &&
         descriptor?.size === blob.size && isHash(descriptor.sha256), issue)
  ensure((await checksum(blob)).sha256 === descriptor.sha256, issue)
  return true
}


// Creating and validating headers use one canonical layout. Imported offsets
// are never followed. Names must be the literal whitelist, with no flags,
// paths, metadata, alternate streams, duplicate entries or compressed data.
function header(entry, offset) {
  const central = offset !== undefined
  const size = central ? 46 : 30
  const bytes = new Uint8Array(size + entry.name.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true)
  if (central) {
    view.setUint16(4, 20, true)
    view.setUint32(42, offset, true)
  }
  const p = central ? 6 : 4
  view.setUint16(p, 20, true)
  view.setUint16(p+8, 33, true) // 1980-01-01
  view.setUint32(p+10, entry.crc32, true)
  view.setUint32(p+14, entry.size, true)
  view.setUint32(p+18, entry.size, true)
  view.setUint16(p+22, entry.name.length, true)
  bytes.set(encoder.encode(entry.name), size)
  return bytes
}
function directory(entries) {
  const tail = new Uint8Array(entries.reduce((n, e) => n + 46 + e.name.length, 22))
  const view = new DataView(tail.buffer)
  let offset=0, position=0
  for (const entry of entries) {
    const h = header(entry, offset)
    tail.set(h, position)
    position += h.length
    offset += 30 + entry.name.length + entry.size
  }
  view.setUint32(position, 0x06054b50, true)
  view.setUint16(position+8, entries.length, true)
  view.setUint16(position+10, entries.length, true)
  view.setUint32(position+12, position, true)
  view.setUint32(position+16, offset, true)
  return {tail, offset}
}
function manifestEntry(bytes) {
  return {name:'manifest.json', size:bytes.length, crc32:(~crc(bytes))>>>0}
}
function metadata(files) {
  return encoder.encode(JSON.stringify({format:VERSION, files}))
}
function validSize(file, n) {
  ensure(Number.isSafeInteger(n) && n>0 && n<=file[2],
    file[1]+' must contain data and fit in '+file[2]/MiB+' MiB.')
}

export async function packTrack({state, mix=null, studio=null, sampler=null, banks=null, maps=null}) {
  const wave=mix?.type==='audio/wav'?mix:null
  const values = {state:new Blob([stateBytes(state)]), mix:wave?null:mix, sampler, studio, wave, banks, maps}
  for(const row of schema)if(values[row[0]]!==null)validSize(row,values[row[0]].size)
  ensure(Object.values(values).reduce((n,b)=>n+(b?.size??0),0)<=MAX_CONTENT,
    'Full track exceeds the size limit. Export a score with maps to keep the current settings.')
  const files = [], parts = []
  for (const row of schema) {
    const [key,name] = row
    const blob = values[key]
    if (blob === null) continue
    ensure(blob instanceof Blob, 'Expected a Blob for '+name+'.')
    const entry = {name, size:blob.size, ...await checksum(blob)}
    files.push(entry)
    parts.push(header(entry), blob)
  }
  const bytes = metadata(files)
  const first = manifestEntry(bytes)
  const {tail} = directory([first, ...files])
  return new Blob([header(first), bytes, ...parts, tail], {type:'application/zip'})
}

async function read(blob, at, count) {
  const bytes = new Uint8Array(await blob.slice(at, at+count).arrayBuffer())
  ensure(bytes.length === count)
  return bytes
}
function identical(actual, expected) {
  ensure(actual.length === expected.length && actual.every((v,i)=>v===expected[i]))
}
function parseJSON(bytes) {
  try {
    return JSON.parse(decoder.decode(bytes))
  } catch {
    throw new Error('The track contains unreadable JSON.')
  }
}
function validateFiles(manifest, bytes) {
  ensure(manifest?.format===VERSION, 'This file uses an unsupported Composer track format.')
  const files = manifest.files
  ensure(Array.isArray(files) && files.length>=1 && files.length<=schema.length)
  let last = -1
  const entries = []
  for (const item of files) {
    ensure(record(item))
    const {name, size, crc32, sha256} = item
    const index = schema.findIndex(file=>file[1]===name)
    ensure(index>last && (last!==-1 || index===0))
    validSize(schema[index], size)
    ensure(Number.isInteger(crc32) && crc32>=0 && crc32<=0xffffffff && isHash(sha256))
    entries.push({name, size, crc32, sha256})
    last=index
  }
  ensure(entries.reduce((n,e)=>n+e.size,0)<=MAX_CONTENT)
  identical(bytes, metadata(entries))
  ensure(!(entries.some(e=>e.name==='mix.mp3')&&entries.some(e=>e.name==='mix.wav')))
  return entries
}

export async function unpackTrack(blob) {
  ensure(blob instanceof Blob && blob.size>43 && blob.size<=MAX_TRACK,
    'Choose a complete Composer track within the supported size limit.')
  const local = await read(blob, 0, 43)
  const head = new DataView(local.buffer)
  ensure(head.getUint32(0,true)===0x04034b50, 'Choose a .composer file exported by Composer.')
  const n = head.getUint32(18, true)
  ensure(n>0 && n<=MAX_MANIFEST)
  const bytes = await read(blob, local.length, n)
  const first = manifestEntry(bytes)
  identical(local, header(first))
  const files = validateFiles(parseJSON(bytes), bytes)
  const {tail,offset} = directory([first,...files])
  ensure(offset+tail.length===blob.size)
  identical(await read(blob, offset, tail.length), tail)

  const out = {state:null, mix:null, sampler:null, studio:null}
  let at = local.length+n
  for (const entry of files) {
    const [key,,,type] = schema.find(file=>file[1]===entry.name)
    const h = header(entry)
    identical(await read(blob, at, h.length), h)
    at += h.length
    const asset = blob.slice(at, at+entry.size, type)
    const {crc32,sha256} = await checksum(asset)
    ensure(crc32===entry.crc32 && sha256===entry.sha256, entry.name+' is damaged. Import a clean export.')
    if (key==='state') {
      const raw = new Uint8Array(await asset.arrayBuffer())
      const state = parseJSON(raw)
      identical(raw, stateBytes(state))
      out.state = state
    } else out[key==='wave'?'mix':key] = asset
    at += entry.size
  }
  return out
}
