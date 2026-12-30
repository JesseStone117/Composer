// Store only the changed stretch of JSON for adjacent edits. A one-point
// adjustment should not duplicate 44 staves in localStorage. A .composer
// export still contains the full validated state and every retained edit.
import {check,validate,editHistory} from './score.js'

function difference(a,b){
  const n=Math.min(a.length,b.length)
  let left=0,right=0
  while(left<n&&a.charCodeAt(left)===b.charCodeAt(left))left++
  while(left+right<n&&a.charCodeAt(a.length-1-right)===b.charCodeAt(b.length-1-right))right++
  return [left,right,b.slice(left,b.length-right)]
}
function patch(a,delta){
  check(Array.isArray(delta)&&delta.length===3,'Invalid local change.')
  const [left,right,text]=delta
  check(Number.isInteger(left)&&Number.isInteger(right)&&left>=0&&right>=0&&left+right<=a.length&&
    typeof text==='string'&&left+right+text.length<=32000000,'Invalid local change.')
  return a.slice(0,left)+text+a.slice(a.length-right)
}
export function workingCopy(score,{original,past,future}){
  const current=JSON.stringify(score)
  const stack=items=>{
    let last=current
    return items.slice().reverse().map(({json,pi,ni})=>{
      const delta=difference(last,json)
      last=json
      return [pi,ni,delta]
    })
  }
  return JSON.stringify({version:2,score,base:difference(current,JSON.stringify(original)),past:stack(past),future:stack(future)})
}
export function openCopy(text){
  const record=JSON.parse(text),score=validate(record.score)
  if(record.version!==2)return {score,original:validate(record.original),desk:editHistory(record.desk)}
  const current=JSON.stringify(record.score)
  const original=JSON.parse(patch(current,record.base))
  let bytes=0
  const stack=items=>{
    check(Array.isArray(items)&&items.length<=50,'Invalid local history.')
    let last=current
    return items.map(([pi,ni,delta])=>{
      const json=last=patch(last,delta)
      check((bytes+=json.length)<=64000000,'Local history too large.')
      return {json,pi,ni}
    }).reverse()
  }
  const desk=editHistory({original,past:stack(record.past),future:stack(record.future)})
  return {score,original:desk.original,desk}
}
