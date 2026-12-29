import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parse } from './public/model.js'

for (const path of ['index.html','app.js','model.js','sound.js','art.js','style.css','sampler.js','orchestra.js','bundle.js','session.js',
    'tones/ensemble.bin','tones/credits.txt','crown.mix','crown.json','logo.svg','credits.txt','blind.html','blind.js']) {
  if (!statSync('public/'+path).size) throw Error(path + ' is empty')
  if (path.endsWith('.js')) execFileSync(process.execPath,['--check','public/'+path])
}
const crown = parse(JSON.parse(readFileSync('public/crown.json','utf8')))
console.log('Composer ready ·',crown.notes.length,'lead notes in',crown.duration,'seconds')
