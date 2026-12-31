// Re-render a native manuscript or score under an explicit read allowlist.
// This tests the dependencies of trusted Composer code. It is not a sandbox
// for running third-party plug-ins. No renderer-specific hooks are accepted.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {readScore} from './web/public/studio/manuscript.js'
import {needed,unpack} from './web/public/studio/performance.js'
import {isChoir} from './web/public/studio/sections.js'
import {render,wave} from './web/public/studio/render.js'

const [source,expected,receipt,...extra]=process.argv.slice(2)
assert(source&&expected&&!extra.length,
  'Use node verify_render.mjs score.json expected.wav [receipt.json]')
const files=['manuscript','score','sections','takes','dynamic-index','dynamics','bow-links','diction','performance','players','ensemble','balance','matrix','follow','transform','precision','console','dsp','rehearsal','render']
  .map(key=>key+'.js')
const base=fileURLToPath(new URL('./web/public/studio/',import.meta.url))
const verifier=fileURLToPath(import.meta.url)
const digest=data=>createHash('sha256').update(data).digest('hex')
const read=file=>readFileSync(file,'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
const strict=expected==='--isolated'
const input=read(source),raw=JSON.parse(input)
assert(['composer-manuscript-1','composer-studio-score-1'].includes(raw.format),
  'Pass a native manuscript or score. A session with a recorded mix is ineligible.')
const score=readScore(raw)
const ids=needed(score).sort()
const names=[...files,'banks.json',...ids.map(key=>key+'.bin')]

if(strict){
  assert(process.permission,'Use the normal invocation to establish permissions.')
  for(const capability of ['fs.write','net','child','worker','addons'])
    assert(!process.permission.has(capability),'Unexpected permission '+capability)
  assert(!process.permission.has('fs.read')&&!process.permission.has('fs.read',join(base,'unlisted.wav')))
  const manifest=JSON.parse(read(join(base,'banks.json')))
  const banks={},bankChecksums={},engine={}
  for(const name of files)engine[name]=digest(read(join(base,name)))
  for(const key of ids){
    const data=readFileSync(join(base,key+'.bin'))
    const sha256=digest(data)
    assert.equal(sha256,manifest[key].sha256,key)
    assert.equal(data.length,manifest[key].bytes,key)
    banks[key]=unpack(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),key)
    bankChecksums[key]={sha256,bytes:data.length,takes:banks[key].length}
  }
  const {master,report}=render(score,banks,{comparisons:false})
  assert.equal(report.source,'score and instrument banks')
  assert(!report.warnings.some(x=>x.startsWith('Nothing audible')))
  const pcm=new Uint8Array(wave(master,score.title,score))
  const notes=report.parts.flatMap(p=>p.notes)
  const vocals=report.parts.filter(p=>isChoir(score.parts[p.index].voice)).flatMap(p=>p.notes)
  const result={
    format:'composer-render-check-1',title:score.title,inputFormat:raw.format,source:report.source,
    scoreSha256:digest(input),expandedScoreSha256:digest(JSON.stringify(score)),
    node:process.version,permissions:{read:'verifier, package metadata, engine, input score, bank index and listed banks',
      write:false,network:false,children:false,workers:false,addons:false},
    rate:report.rate,frames:report.frames,parts:report.parts.length,notes:notes.length,
    choirEntries:vocals.length,singerPerformances:vocals.reduce((n,e)=>n+e.players.length,0),
    stagesProcessed:report.chain.filter(t=>!t.bypass&&t.frames).length,
    mapCells:(score.master.chain??[]).reduce((n,item)=>n+(item.map?.values.length??0),0),
    targetCells:(score.master.chain??[]).reduce((n,item)=>n+(item.goals?.values.length??0),0),
    generatedSettings:report.chain.reduce((n,item)=>n+(item.mode==='follow'?item.settings??0:0),0),
    measuredChanges:report.chain.filter(t=>Number.isFinite(t.residualDb)).length,
    stages:report.chain.slice().sort((a,b)=>a.index-b.index).map(t=>{
      const spec=score.master.chain[t.index]
      return {number:t.index+1,name:t.name,output:t.scope,method:spec.follow?.kind??t.mode,
        window:spec.window,frames:t.frames,settings:t.settings,peakAdjustmentDb:t.peak,
        changeRelativeToInputDb:t.residualDb}
    }),
    level:{lufs:report.final.lufs,peakDbfs:report.final.peak,limiterDb:report.control.maximum},
    warnings:report.warnings,wavBytes:pcm.byteLength,wavSha256:digest(pcm),engine,banks:bankChecksums
  }
  process.stdout.write(JSON.stringify(result))
}else{
  assert(Number(process.versions.node.split('.')[0])>=26,'Use Node 26+ for the restricted network check.')
  const project=realpathSync(source)
  assert(/\.json$/i.test(project)&&/\.wav$/i.test(expected),'Supply a JSON score and WAV.')
  const allowed=[verifier,fileURLToPath(new URL('./web/package.json',import.meta.url)),project,
    ...names.map(file=>join(base,file))]
  for(const path of allowed){
    assert(!/[*\r\n]/.test(path)&&resolve(path)===realpathSync(path),'Use regular input files.')
  }
  // The expected master and receipt paths are known only to this parent.
  const result=spawnSync(process.execPath,['--permission',...allowed.map(file=>'--allow-fs-read='+file),
    verifier,project,'--isolated'],{encoding:'utf8',windowsHide:true,env:{},maxBuffer:4*1024**2})
  if(result.error)throw result.error
  assert.equal(result.status,0,result.stderr)
  const proof=JSON.parse(result.stdout)
  assert.equal(proof.wavSha256,digest(readFileSync(expected)),'The independent WAV differs from the supplied master.')
  proof.matchesMaster=true
  if(receipt){
    assert(/\.json$/i.test(receipt),'Use a new .json file for the receipt.')
    writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
  }
  console.log('Verified identical 24-bit WAV',proof.wavSha256)
  console.log(proof.parts,'parts,',proof.notes,'notes,',proof.stagesProcessed,'active stages,',ids.length,'banks')
}
