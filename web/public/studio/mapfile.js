// Read the restricted numeric archive written by MixCurve.save. Reject
// arbitrary ZIP members, objects, pickle, unbounded inflation and extra data.
import {createMatrix,readMatrix,MAP_LIMIT} from './matrix.js'
const limit=MAP_LIMIT*4+6*1024*1024
function expect(ok,message='Choose a numeric Composer MixCurve archive.'){
  if(!ok)throw Error(message)
}
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^(n&1?0xedb88320:0)
  return n
})
async function inflate(data,n,method,crc32){
  expect(n<=limit&&(method===0||method===8))
  const output=new Uint8Array(n)
  if(method===8){
    const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    let pos=0
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        expect(pos+value.length<=n)
        output.set(value,pos);pos+=value.length
      }
      expect(pos===n)
    }finally{await reader.cancel()}
  }else{
    expect(n===data.length)
    output.set(data)
  }
  let crc=-1
  for(let i=0;i<n;i++)crc=(crc>>>8)^crcTable[(crc^output[i])&255]
  expect((~crc>>>0)===crc32,'A map array failed its checksum.')
  return output
}
const text=new TextDecoder('utf-8',{fatal:true})
function npy(bytes){
  const v=new DataView(bytes.buffer)
  expect(v.getUint32(0)===0x934e554d&&v.getUint16(4)===0x5059&&v.getUint16(6)===0x0100)
  const start=10+v.getUint16(8,true)
  expect(start<=1024&&start%8===0&&start<bytes.length)
  const match=/^\{'descr': '(<f8|<f4|\|u1)', 'fortran_order': False, 'shape': \(([0-9, ]{2,60})\), \}\s*$/.exec(text.decode(bytes.subarray(10,start)))
  expect(match)
  const dims=match[2].trim().replace(/,$/,'').split(',').map(Number)
  const T={'<f8':Float64Array,'<f4':Float32Array,'|u1':Uint8Array}[match[1]]
  expect(dims.every(n=>Number.isInteger(n)&&n>0&&n<=524288)&&
    dims.reduce((a,b)=>a*b,T.BYTES_PER_ELEMENT)===bytes.length-start)
  return {dims,value:new T(bytes.buffer,start)}
}
export async function fromMixCurve(buffer){
  const v=new DataView(buffer),u=new Uint8Array(buffer),end=buffer.byteLength-22
  const short=i=>v.getUint16(i,true),word=i=>v.getUint32(i,true)
  expect(end>=0&&buffer.byteLength<=limit&&word(end)===0x06054b50&&word(end+4)===0&&
    short(end+8)===3&&short(end+10)===3&&!short(end+20))
  const directory=word(end+16),arrays=new Map()
  let p=directory,local=0,total=0
  expect(directory+word(end+12)===end)
  for(let i=0;i<3;i++){
    expect(p+46<=end&&word(p)===0x02014b50&&!short(p+8)&&!short(p+34)&&word(p+42)===local)
    const method=short(p+10),crc=word(p+16),packed=word(p+20),size=word(p+24)
    const length=short(p+28),name=text.decode(u.subarray(p+46,p+46+length))
    expect(['times.npy','hz.npy','gains_db.npy','centidb_deltas.npy'].includes(name)&&!arrays.has(name))
    expect(!short(p+30)&&!short(p+32)&&word(local)===0x04034b50&&short(local+8)===method&&
      !short(local+6)&&word(local+14)===crc&&short(local+26)===length&&
      text.decode(u.subarray(local+30,local+30+length))===name)
    const extra=short(local+28),header=local+30+length
    if(extra){
      expect(extra===20&&short(header)===1&&short(header+2)===16&&
        v.getBigUint64(header+4,true)===BigInt(size)&&v.getBigUint64(header+12,true)===BigInt(packed))
    }else expect(word(local+18)===packed&&word(local+22)===size)
    const start=header+extra
    local=start+packed;total+=size
    expect(local<=directory&&total<=limit)
    arrays.set(name,npy(await inflate(u.subarray(start,local),size,method,crc)))
    p+=46+length
  }
  expect(p===end&&local===directory)
  const t=arrays.get('times.npy'),h=arrays.get('hz.npy')
  expect(t?.dims.length===1&&h?.dims.length===1&&t.value instanceof Float64Array&&h.value instanceof Float64Array)
  const rows=t.value.length,bands=h.value.length,delta=arrays.get('centidb_deltas.npy')
  const raw=delta??arrays.get('gains_db.npy'),c=delta?raw.dims[1]:3
  const grid=createMatrix(rows,bands,c),stride=bands*c,units=grid.units
  grid.times.set(t.value);grid.hz.set(h.value)
  if(delta){
    expect(raw.value instanceof Uint8Array&&raw.dims.join()=== [2,c,rows,bands].join())
    for(let k=0;k<c;k++)for(let t=0;t<rows;t++)for(let j=0;j<bands;j++){
      const offset=(k*rows+t)*bands+j,i=(t*bands+j)*c+k
      const low=raw.value[offset],high=raw.value[offset+units.length]
      const value=(((low|(high<<8))<<16)>>16)+(t?units[i-stride]:0)
      if(value< -8000||value>3600)throw Error('Invalid gain delta.')
      units[i]=value
    }
  }else{
    expect(raw.value instanceof Float32Array&&raw.dims.join()===[rows,bands,3].join())
    for(let i=0;i<units.length;i++){
      const db=raw.value[i],unit=Math.round(db*100)
      expect(Math.fround(unit/100)===db&&unit>=-8000&&unit<=3600,
        'Dense maps use hundredths of a dB. Save finer values as an inline JSON map.')
      units[i]=unit
    }
  }
  return readMatrix(grid.buffer).buffer
}
export function compactGrid(raw){
  expect(raw&&typeof raw==='object'&&Object.keys(raw).length===3&&
    Array.isArray(raw.times)&&Array.isArray(raw.hz)&&Array.isArray(raw.values))
  const {times,hz,values}=raw
  const channels=values.length/(times.length*hz.length)
  const m=createMatrix(times.length,hz.length,channels)
  for(const axis of [times,hz])expect(axis.every(Number.isFinite))
  m.times.set(times);m.hz.set(hz)
  for(let i=0;i<values.length;i++){
    const db=values[i],u=Math.round(db*100)
    expect(Number.isFinite(db)&&u>=-8000&&u<=3600&&(u/100===db||Math.fround(u/100)===db),
      'A large map requires values in hundredths of a dB. Fine settings can stay in a smaller JSON grid.')
    m.units[i]=u
  }
  return readMatrix(m.buffer).buffer
}

export async function mapFile(file,available=2000000){
  expect(file.size<=limit,'Choose a smaller map.')
  if(/\.npz$/i.test(file.name))return fromMixCurve(await file.arrayBuffer())
  if(/\.cmap$/i.test(file.name))return readMatrix(await file.arrayBuffer()).buffer
  expect(/\.json$/i.test(file.name)&&file.size<=24*1024*1024,'Choose a .cmap, .npz, or a JSON map under 24 MiB.')
  const grid=JSON.parse(await file.text())
  return grid?.values?.length>Math.min(2000000,available)?compactGrid(grid):grid
}
