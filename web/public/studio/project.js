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
  const data={state,mix,banks,sampler}
  restoreTrack('draft-studio',data)
  return packTrack(data)
}
export async function importProject(file){
  if(file.name?.toLowerCase().endsWith('.json')){
    check(file.size<=24*1024*1024,'Choose a smaller Studio score.')
    const parsed=JSON.parse(await file.text())
    return {score:readScore(parsed)}
  }
  const data=await unpackTrack(file)
  const track=restoreTrack('draft-studio',data)
  check(track.original.production,'This is an older track. Open it in the library to work with its lead.')
  await readBanks(data.banks,track.original.production)
  return {score:validate(track.original.production),desk:track.desk,
    checkWave:data.mix?.type==='audio/wav'?data.mix:null}
}
