import {unpack,playingBanks} from './performance.js'
import {validate} from './score.js'
import {render} from './render.js'

const banks={}
self.onmessage=({data:{request,raw,assets,matrices,freeze,before,rehearsal}})=>{
  try{
    const input=validate(raw)
    for(const key of playingBanks(input)){
      // Only instruments sounding inside a rehearsal are transferred.
      if(!rehearsal||assets[key])banks[key]??=unpack(assets[key],key)
    }
    const progress=message=>self.postMessage({request,message})
    if(before){
      const {master,report}=render(input,banks,{progress,comparisons:false,rehearsal})
      self.postMessage({request,before:master,level:report.final.lufs,peak:report.final.peak},master.map(x=>x.buffer))
      return
    }
    const capture=Number.isInteger(freeze)?{index:freeze}:null
    const result=render(input,banks,{progress,matrices,capture,rehearsal})
    const transfers=[...result.master,...result.hall,...result.dry].map(array=>array.buffer)
    if(capture){
      if(!capture.buffer)throw Error('Render an active adaptive stage on an audible section to keep its map.')
      transfers.push(capture.buffer)
    }
    self.postMessage({request,result,freeze,frozen:capture?.buffer},transfers)
  }catch(err){self.postMessage({request,error:err.message})}
}
