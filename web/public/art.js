import {isPieceId} from './model.js'
const paths={
 sliders:'M4 5h7m4 0h5M4 12h2m4 0h10M4 19h10m4 0h2M13 3v4M8 10v4m8 3v4',
 link:'M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l2-2',
 search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0m-2 6 6 6',
 sort:'M4 6h16M4 12h11M4 18h6',
 folder:'M3 19h17a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H11L9 4H4a2 2 0 0 0-2 2v12a1 1 0 0 0 1 1Z M2 10h19',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 down:'m6 9 6 6 6-6',up:'m6 15 6-6 6 6',left:'m15 6-6 6 6 6',right:'m9 6 6 6-6 6',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9.3 9a2.8 2.8 0 1 1 4.4 2.4Q12 12.2 12 14m0 3h.01',
 file:'M5 2h10l5 5v15H5z M14 2v6h6M9 12h7m-7 4h5',
 keys:'M3 5h18v14H3zM9 13v6m6-6v6M8 5v8h2V5m4 0v8h2V5',
 copy:'M9 8h11v13H9zM6 16H3V3h12v2',
 wave:'M2 10v4m4-7v10m4-14v18m4-15v12m4-10v8m4-6v4',
 music:'M9 17V6l12-3v12M9 17a3.5 2.7 0 1 1-7 0 3.5 2.7 0 1 1 7 0M21 15a3.5 2.7 0 1 1-7 0 3.5 2.7 0 1 1 7 0',
 strings:'M13 8 19 2m-2 1 3 3m-9 7 8-8M5 14c-4 1-3 4-1 6s6 2 6-1q0-3 3-3c4 0 3-4 1-6s-6-3-6 0q0 3-3 4M5 17l2 2',
 back:'M5 5v14M19 5 9 12l10 7z',
 play:'M6.3 4.4a1.1 1.1 0 0 1 1.7-1L20 11a1.2 1.2 0 0 1 0 2L8 20.6a1.1 1.1 0 0 1-1.7-1Z',
 pause:'M6 4h4v16H6zM14 4h4v16h-4z',
 loop:'m16 2 4 4-4 4M20 6H7a4 4 0 0 0-4 4v2m5 10-4-4 4-4m-4 4h13a4 4 0 0 0 4-4v-2',
 volume:'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-9q5 6 0 12',
 mute:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
 undo:'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3',
 redo:'M15 4l6 6-6 6m6-6H10a6 6 0 0 0-6 6v3',
 cut:'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l13 13M8 16 21 3',
 trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
 reset:'M3 10a9 9 0 1 1 1 7M3 4v6h6',
 magnet:'M3 4v9a9 9 0 0 0 18 0V4h-5v9a4 4 0 1 1-8 0V4zM3 9h5m8 0h5',
 minus:'M5 12h14',plus:'M5 12h14M12 5v14',fit:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5',
 x:'M5 5l14 14M19 5 5 19',check:'m4 13 5 5L20 6',arrow:'M3 12h17m-6-6 6 6-6 6',
 pointer:'m4 3 16 8-7 2-2 7Z M14 14l6 6',dot:'M5 12h.01M12 12h.01M19 12h.01'
}
export function icon(id){
 return '<svg viewBox="0 0 24 24" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round" '+
 (['play','pause'].includes(id)?'fill="currentColor"':'fill="none" stroke="currentColor" stroke-width="1.8"')+'><path d="'+paths[id]+'"/></svg>'
}
let sequence=0
export function cover(id){
 const n='cover'+sequence++
 const seed=isPieceId(id)?parseInt(id.slice(0,6),16):0
 const skies=[['#1b1831','#ed9668','#4a2943'],['#152239','#81bdce','#294663'],
  ['#37263c','#e5b58c','#6b4260'],['#182b37','#95c8af','#254955'],
  ['#291e32','#e18285','#592c49'],['#221d43','#b3a1e6','#40356c']]
 const [sky,fog,rock]=isPieceId(id)?skies[seed%skies.length]:
  id==='study'?['#5f2b28','#ffc27e','#462631']:id==='crown'?['#213045','#bcd5d4','#233345']:['#483056','#e1bad4','#382343']
 const line=(y,amount,phase)=>Array.from({length:161},(_,i)=>{
   const h=Math.sin(i*.09+phase+seed)+.67*Math.cos(i*.246+seed)+.27*Math.cos(i*.65+seed)+.17*Math.sin(i*2.72)
   return i+' '+(y+h*amount+Math.sin(i*.038+phase+seed)*14).toFixed(1)
 }).join(' ')
 return '<svg viewBox="0 0 160 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><linearGradient id="'+n+'" x2="0" y2="1"><stop stop-color="'+sky+'"/><stop offset=".59" stop-color="'+fog+'"/><stop offset="1" stop-color="'+rock+'"/></linearGradient>'+
 '<rect width="160" height="160" fill="url(#'+n+')"/><circle cx="92" cy="69" r="45" stroke="#ffeecc" opacity=".4" fill="none"/><circle cx="92" cy="69" r="32" fill="'+(id==='study'?'#ffdf9c':'#ffebc6')+'"/>'+
 [0,1,2,3,4].map(i=>'<polygon points="0 160 '+line(78+i*11,5+i*.8,i+1)+' 160 160" fill="'+(i===4?'#10121c':rock)+'" opacity="'+(.26+i*.16)+'"/>').join('')+
 '<path fill="#17151d" d="M32 120v-29l3-8 1 5 3-23 2 19 3 4 2-3 2-25 2 22 5 11v12l16 17z"/>'+
 '<path d="M113 43l5 2 5-4m-14 13 3 1 3-2m-12-16 3 1 2-2" fill="none" stroke="'+rock+'"/></svg>'
}
