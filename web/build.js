import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import {createHash} from 'node:crypto'
import { parse } from './public/model.js'
import {instruments} from './public/studio/score.js'

for (const path of ['index.html','app.js','model.js','sound.js','art.js','style.css','sampler.js','orchestra.js','bundle.js','session.js',
    'tones/ensemble.bin','tones/credits.txt','crown.mix','crown.json','logo.svg','credits.txt','blind.html','blind.js',
    'studio.html','studio/credits.txt','studio/room.css',
    ...['history','adaptive','dense','mapstore','mapfile','maps','mixer','rehearsal','manuscript','sections','takes','dynamic-index','dynamics','bow-links','diction','players','ensemble','matrix','follow','transform','precision','console','balance','banks','curves','desk','dsp','inspector','performance','project','render','score','timeline','worker']
      .map(name=>'studio/'+name+'.js')]) {
  if (!statSync('public/'+path).size) throw Error(path + ' is empty')
  if (path.endsWith('.js')) execFileSync(process.execPath,['--check','public/'+path])
}
const crown = parse(JSON.parse(readFileSync('public/crown.json','utf8')))
const banks=JSON.parse(readFileSync('public/studio/banks.json','utf8'))
for(const id of [...Object.keys(instruments),'bowlinks','diction','hall']){
  const data=readFileSync('public/studio/'+id+'.bin')
  if(data.length!==banks[id]?.bytes||createHash('sha256').update(data).digest('hex')!==banks[id].sha256)
    throw Error('Damaged Studio bank '+id)
}
console.log('Composer ready ·',crown.notes.length,'lead notes in',crown.duration,'seconds')
