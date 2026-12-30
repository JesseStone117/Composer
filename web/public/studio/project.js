import {packMatrices,unpackMatrices} from './matrix.js'
import {readScore} from './manuscript.js'
import {packTrack,unpackTrack} from '../bundle.js'
import {restoreTrack} from '../session.js'
import {samplerBlob} from '../sampler.js'
import {toScore,validate,check} from './score.js'
import {packBanks,readBanks} from './banks.js'
import {wave} from './render.js'

export function stateFor(raw){
  const score=toScore(raw)
  const view={instrument:'strings',mode:'reference',speed:'1',snap:'.05',volume:.8,lastVolume:.8,
    position:0,loop:false,compact:false,span:score.duration,left:0,rows:26,top:82,selected:-1,
    scroll:0,region:null,inspected:null}
  return {version:1,origin:'draft-studio',score,draft:score.notes,
    history:[[],[]],view,hasMix:true,hasStudio:false}
}
export async function exportProject(raw,master,assets={}){
  const state=stateFor(raw)
  if(assets.desk)state.desk=assets.desk
  const mix=new Blob([wave(master,state.score.title,state.score.production)],{type:'audio/wav'})
  const banks=assets.banks??await packBanks(state.score.production)
  const sampler=assets.sampler??await samplerBlob()
  const maps=packMatrices(assets.matrices,state.score.production,assets.desk)
  const data={state,mix,banks,sampler,maps}
  restoreTrack('draft-studio',data)
  return packTrack(data)
}
// A .cscore is score-only. It includes dense gains without a WAV, banks or history.
export async function exportScore(raw,matrices){
  const score=validate(raw)
  const maps=packMatrices(matrices,score)
  if(!maps)return new Blob([JSON.stringify(score,null,2)],{type:'application/json'})
  return packTrack({state:{version:'composer-mapped-score-1',score,draft:[]},maps})
}
export async function openMappedScore(file,options){
  const data=await unpackTrack(file)
  check(data.state.version==='composer-mapped-score-1'&&data.maps&&!data.mix&&!data.sampler&&!data.banks&&!data.studio,
    'Choose a Composer score with maps.')
  const score=validate(data.state.score)
  return {score,matrices:await unpackMatrices(data.maps,score,null,options)}
}
export async function importProject(file){
  if(file.name?.toLowerCase().endsWith('.cscore'))return openMappedScore(file)
  if(file.name?.toLowerCase().endsWith('.json')){
    check(file.size<=24*1024*1024,'Choose a smaller Studio score.')
    const parsed=JSON.parse(await file.text())
    const score=readScore(parsed)
    check(!score.master.chain?.some(s=>s.matrix),'Open the .cscore that holds these dense maps.')
    return {score}
  }
  const data=await unpackTrack(file)
  const track=restoreTrack('draft-studio',data)
  check(track.original.production,'This is an older track. Open it in the library to work with its lead.')
  await readBanks(data.banks,track.original.production)
  const matrices=await unpackMatrices(data.maps,track.original.production,track.desk)
  return {score:validate(track.original.production),desk:track.desk,matrices,
    checkWave:data.mix?.type==='audio/wav'?data.mix:null}
}
