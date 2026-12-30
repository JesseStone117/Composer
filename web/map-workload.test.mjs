// Full dimensions from the archived console headers. Never open a recording,
// score, fitted gain or original axis. Fill each table with fresh test values.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {validate,blank,RATE} from './public/studio/score.js'
import {createMatrix,stamp} from './public/studio/matrix.js'
import {exportScore,openMappedScore} from './public/studio/project.js'
import {processChain} from './public/studio/console.js'
const workload=JSON.parse(readFileSync(new URL('./map-workload.json',import.meta.url)))

test('dense maps · 37 full-size tables, project round-trip, all 224 seconds', {
  skip:process.env.COMPOSER_MAP_STRESS!=='1'
},async()=>{
  const duration=224,source=blank('Calibration',duration)
  const files=new Map()
  let seed=8461
  function noise(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  let count=0
  const stages=[]
  for(const [name,window,rows,bands,channels,linked] of workload){
    const {buffer,units,times,hz}=createMatrix(rows,bands,channels)
    for(let i=0;i<rows;i++)times[i]=i*duration/(rows-1)
    for(let i=0;i<bands;i++)hz[i]=i*22050/Math.max(bands-1,1)
    for(let i=0;i<units.length;i++)units[i]=Math.floor(noise()*51)-25
    const matrix=await stamp(buffer)
    matrix.edits=[[0,-97],[units.length-1,83]]
    stages.push({name,window,mode:'grid',linked,fade:0,matrix})
    files.set(matrix.id,new Blob([buffer]))
    count+=units.length
  }
  assert.equal(count,293877636)
  source.master.chain=stages
  const score=validate(source)
  const packed=await exportScore(score,files)
  console.log('Full score packed',packed.size,'bytes')
  files.clear()
  const restored=await openMappedScore(packed,{buffers:true})
  assert.deepEqual(restored.score,score)
  assert.equal(restored.matrices.size,37)
  const signal=[0,1].map(()=>Float32Array.from({length:duration*RATE},()=>.1*(noise()-.5)))
  const report=[]
  processChain(signal,restored.score.master,'master',report,console.log,{matrices:restored.matrices})
  assert.equal(report.length,37)
  assert.equal(report.reduce((a,row)=>a+row.settings,0),count)
  for(const row of report){
    assert.equal(row.frames,Math.ceil(duration*RATE/row.hop)+1)
    assert.ok(row.peak>0&&Number.isFinite(row.residualDb)&&row.residualDb<0)
  }
  for(const channel of signal)assert.ok(channel.every(Number.isFinite))
  console.log('Measured',count,'settings,',report.reduce((n,x)=>n+x.frames,0),'active frames')
  console.log('Stereo planar digest',createHash('sha256').update(signal[0]).update(signal[1]).digest('hex'))
})
