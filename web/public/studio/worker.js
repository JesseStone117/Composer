import {unpack,playingBanks} from './performance.js'
import {validate} from './score.js'
import {render} from './render.js'

const banks={}
self.onmessage=({data:{request,raw,assets}})=>{
  try{
    const input=validate(raw)
    for(const key of playingBanks(input))banks[key]??=unpack(assets[key],key)
    const progress=message=>self.postMessage({request,message})
    const result=render(input,banks,{progress})
    const transfers=[...result.master,...result.hall,...result.dry].map(array=>array.buffer)
    self.postMessage({request,result},transfers)
  }catch(err){self.postMessage({request,error:err.message})}
}
