// Build a portable, private listening test from two Composer prints.
// No server, external audio, library upload or extra audio processing.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {RATE,gain,check} from './web/public/studio/score.js'
import {readScore} from './web/public/studio/manuscript.js'
import {measure} from './web/public/studio/balance.js'

function master({wav,score}){
  const {duration,sections,title}=readScore(score)
  const n=Math.round(duration*RATE)
  check(wav.length>=44+n*6&&wav.toString('ascii',0,4)==='RIFF'&&wav.readUInt32LE(4)+8===wav.length&&
    wav.toString('ascii',8,16)==='WAVEfmt '&&wav.readUInt32LE(16)===16&&wav.readUInt16LE(20)===1&&
    wav.readUInt16LE(22)===2&&wav.readUInt32LE(24)===RATE&&wav.readUInt16LE(32)===6&&
    wav.readUInt16LE(34)===24&&wav.toString('ascii',36,40)==='data'&&wav.readUInt32LE(40)===6*n,
    'Choose a 24-bit stereo Composer master and its corresponding score.')
  const audio=[new Float32Array(n),new Float32Array(n)]
  for(let j=0;j<n;j++)for(let c=0;c<2;c++)audio[c][j]=wav.readIntLE(44+j*6+c*3,3)/8388608
  const {lufs,peak}=measure(audio)
  check(Number.isFinite(lufs)&&lufs>-70,'Both performances must be audible.')
  return {duration,sections,title,lufs,peak,hash:createHash('sha256').update(wav.subarray(44,44+n*6)).digest('hex')}
}

export function listeningCopy(prints,labels){
  check(prints.length===2&&labels.length===2&&labels.every(label=>typeof label==='string'&&
    label.trim()&&label.length<=100)&&labels[0].trim()!==labels[1].trim(),'Give the two versions distinct names.')
  const tracks=prints.map(master),{duration,sections}=tracks[0]
  check(duration===tracks[1].duration,'The scores need the same duration.')
  check(tracks[0].hash!==tracks[1].hash,'The two masters contain identical samples.')
  const level=Math.min(...tracks.map(t=>t.lufs-Math.max(0,t.peak+.5)))
  const gains=tracks.map(t=>gain(level-t.lufs))
  const names=tracks.map(t=>t.title)
  const id=createHash('sha256').update(JSON.stringify([tracks.map(t=>t.hash),labels])).digest('hex')
  const info={id,level,gains,duration,sections,names,labels}
  const metadata=JSON.stringify(info).replaceAll('<','\\u003c')
  const assets=prints.map(({wav},i)=>'<script type="application/octet-stream" id="recording-'+i+'">'+
    wav.toString('base64')+'</script>').join('\n')
  const file=name=>readFileSync(new URL('./web/public/'+name,import.meta.url),'utf8')
  const player=file('blind.js'),template=file('blind.html')
  const slot='<script src="./blind.js" type="module"></script>'
  check(template.includes(slot)&&!/<\/script/i.test(player),'Update the listening template before exporting.')
  const policy="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  const html=template.replace('<link rel="icon" href="./logo.svg">','<meta http-equiv="Content-Security-Policy" content="'+policy+'">')
    .replace(/<p><a href="\.\/"[^>]*>Open the Composer library<\/a><\/p>/,'')
    .replace(slot,()=>'<script type="application/json" id="listening-copy">'+metadata+'</script>\n'+assets+
      '\n<script type="module">\n'+player+'\n</script>')
  check(html.includes('Content-Security-Policy'),'Missing offline policy.')
  return {html,info}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [a,b,output,...labels]=process.argv.slice(2)
  check(output&&/\.html$/i.test(output)&&labels.length===2,
    'Usage: node blind_print.mjs first-base second-base comparison.html "First version" "Second version"')
  const prints=[a,b].map(base=>({wav:readFileSync(base+'.wav'),score:JSON.parse(readFileSync(base+'-Score.json','utf8'))}))
  const {html,info}=listeningCopy(prints,labels)
  writeFileSync(output,html,{flag:'wx'})
  console.log(output,info.duration.toFixed(2)+' s',info.level.toFixed(3)+' LUFS',info.sections.length+' sections')
}
