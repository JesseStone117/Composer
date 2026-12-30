// The CLI and the web worker use the very same player, mixer and WAV writer.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {readScore} from './web/public/studio/manuscript.js'
import {check,toScore,RATE} from './web/public/studio/score.js'
import {unpack,needed} from './web/public/studio/performance.js'
import {render,wave,stagesOff,listeningGains,matchedWave} from './web/public/studio/render.js'
import {exportProject,openMappedScore} from './web/public/studio/project.js'

const [input,output,...args]=process.argv.slice(2)
check(input&&output,'node render_studio.mjs score.json output-prefix [--compare] [--ab] [--maps] [--bundle] [--stems]')
check(!args.includes('--stems')||!args.includes('--bundle'),'A recipe cannot replace audio from an external stem.')
const mapped=/\.cscore$/i.test(input)
const {score,matrices}=mapped?
  await openMappedScore(new Blob([readFileSync(input)]),{buffers:true}):
  {score:readScore(JSON.parse(readFileSync(input,'utf8').replace(/^\uFEFF/,'')))}
const banks={},originals={}
const base=new URL('./web/public/studio/',import.meta.url)
const index=JSON.parse(readFileSync(new URL('banks.json',base)))
const bytes=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)
for(const id of needed(score)){
  if(args.includes('--stems')&&id!=='hall')continue
  const bank=readFileSync(new URL(id+'.bin',base))
  check(createHash('sha256').update(bank).digest('hex')===index[id].sha256,'Check the '+id+' bank.')
  banks[id]=unpack(bytes(bank),id)
  if(args.includes('--bundle'))originals[id]=bank
}
const opts={matrices,maps:args.includes('--maps'),comparisons:args.includes('--compare')}
if(args.includes('--stems')){
  const n=Math.round(score.duration*RATE)
  opts.stems=score.parts.map((_,i)=>{
    const source=new Float32Array(bytes(readFileSync(output+'-'+i+'.f32')))
    check(source.length===2*n,'Incorrect recorded stem duration.')
    return [source.subarray(0,n),source.subarray(n)]
  })
}
const {master,dry,hall,report}=render(score,banks,opts)
mkdirSync(dirname(output),{recursive:true})
function save(suffix,data){writeFileSync(output+suffix,data)}
save('.wav',new Uint8Array(wave(master,score.title,score)))
if(dry){
  save('-Dry.wav',new Uint8Array(wave(dry,score.title+' · Players',score)))
  save('-Room.wav',new Uint8Array(wave(hall,score.title+' · Room',score)))
}
if(args.includes('--ab')){
  const other=render(stagesOff(score),banks,{comparisons:false,stems:opts.stems})
  const levels=listeningGains(report,other.report.final)
  const on=new Uint8Array(matchedWave(master,score,'master',levels))
  const off=new Uint8Array(matchedWave(other.master,score,'before',levels))
  save('-Stages-on.wav',on)
  save('-Stages-off.wav',off)
  const sha=data=>createHash('sha256').update(data).digest('hex')
  report.comparison={lufs:levels.target,masterGain:levels.master,on:sha(on),off:sha(off),
    score:sha(JSON.stringify(score)),master:sha(readFileSync(output+'.wav'))}
  console.log('Matched takes',levels.target.toFixed(2),'LUFS')
}
const doc=toScore(score)
if(opts.stems)delete doc.production
save('-Score.json',JSON.stringify(doc,null,2))
save('-Report.json',JSON.stringify(report))
if(args.includes('--bundle')){
  const assets={matrices,banks:new Blob(Object.keys(originals).sort().map(key=>originals[key])),
    sampler:new Blob([readFileSync(new URL('../tones/ensemble.bin',base))])}
  const file=await exportProject(score,master,assets)
  save('.composer',new Uint8Array(await file.arrayBuffer()))
}
console.log(score.title,report.frames+' frames',report.final.lufs.toFixed(2)+' LUFS',
  report.final.peak.toFixed(2)+' dBFS',report.control.maximum.toFixed(2)+' dB peak control')
for(const part of report.parts)console.log(part.name,part.notes.length+' notes',
  'masking',part.mask?.db.toFixed(2)??'0','resonance',part.ring?.db.toFixed(2)??'0')
for(const line of report.warnings)console.log(line)
if(report.control.maximum>2)for(const e of report.control.events.slice(0,3)){
  console.log('Peak reduction',e.db.toFixed(2)+' dB at '+e.t.toFixed(3)+' s')
}
