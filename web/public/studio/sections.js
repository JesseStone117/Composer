import {layers as original} from './takes.js'
import {dynamicLayers} from './dynamic-index.js'
const layers={...original,...dynamicLayers}

// New banks are additive. The first six IDs retain their original microphones,
// layers and defaults so earlier performances still print identically.
export const groups={strings:'Strings',winds:'Woodwinds',brass:'Brass',choir:'Voices',
  percussion:'Percussion',harp:'Harp & bells',solo:'Soloists',other:'Other'}
const row=(label,family,lo,hi,attack,release,join,hp)=>({label,family,lo,hi,attack,release,join,hp})
export const sections={
  principal:row('Solo violin · full range','solo',55,96,68,210,92,128),
  violins:  row('Violins','strings',55,90,70,196,122,126),
  violas:   row('Violas','strings',48,79,78,214,128,98),
  celli:    row('Cellos','strings',36,74,87,241,133,48),
  bass:     row('Double bass','strings',28,54,81,265,120,31),
  shortbass:row('Double bass · spiccato','strings',28,49,1,84,0,27),
  harpsichord:row('Harpsichord','harp',36,88,1,103,0,47),
  clarinet: row('Clarinet','winds',50,83,49,151,69,94),
  bassoon:  row('Bassoon','winds',34,68,62,160,69,40),
  piccolo:  row('Piccolo','winds',76,97,47,130,49,263),
  transverse:row('Flute · sustained','winds',60,76,59,160,64,134),
  oboes:    row('Oboe · sustained','winds',58,78,62,136,64,126),
  horns:    row('Horns','brass',37,71,79,210,95,51),
  trumpet:  row('Trumpet','brass',54,84,43,164,64,99),
  trombone: row('Tenor trombone','brass',35,64,64,230,86,48),
  tuba:     row('Tuba','brass',28,57,84,240,83,29),
  choir:    row('Choir','choir',41,83,144,252,152,64),
  choirshort:row('Choir · short vowels','choir',44,81,3,66,0,66),
  choirbelt:row('Choir · belted accents','choir',44,76,7,70,0,65),
  tubular:row('Tubular bells','harp',56,80,1,940,0,64),
  timpani:  row('Timpani','percussion',36,57,1,264,0,35),
  bassdrum: row('Concert bass drum','percussion',36,36,1,350,0,24),
  toms:     row('Tenor & hand drums','percussion',41,64,1,186,0,26),
  metals:   row('Clash, suspended & tambourine','percussion',49,57,1,195,0,96),
  snare:    row('Snare drum','percussion',38,38,1,98,0,85),
  cymbal:   row('Cymbals','percussion',49,49,1,460,0,145),
  gong:     row('Gong','percussion',52,52,1,618,0,39),
  glock:    row('Glockenspiel','harp',74,99,1,348,0,205),
  choirflow:row('Chamber choir · soft to strong','choir',44,81,148,265,127,65),
  choirrise:row('Chamber choir · recorded swells','choir',44,81,62,138,98,65),
  iowaviolin:row('Violin · Iowa','solo',55,89,69,201,97,116),
  iowacello:row('Cello · Iowa','solo',36,81,81,230,110,49),
  solviolin:row('Violin · IRCAM','solo',55,100,62,208,90,117),
  solviola:row('Viola · IRCAM','solo',48,96,74,226,112,93),
  solcello:row('Cello · IRCAM','solo',36,84,83,234,120,49),
  solbass:row('Double bass · IRCAM','solo',28,72,93,255,120,30),
  solhorn:row('Horn · IRCAM','brass',31,77,84,229,76,47),
  soltrumpet:row('Trumpet · IRCAM','brass',54,86,50,180,60,92),
  soltrombone:row('Trombone · IRCAM','brass',34,72,70,225,76,47),
  soltuba:row('Tuba · IRCAM','brass',30,65,82,236,90,32),
  solclarinet:row('Clarinet · IRCAM','winds',50,91,59,179,69,88),
  solbassoon:row('Bassoon · IRCAM','winds',34,75,62,169,68,43),
  soloboe:row('Oboe · IRCAM','winds',58,93,48,153,55,123),
  solflute:row('Flute · IRCAM','winds',59,98,52,178,59,128),
  solsax:row('Alto saxophone · IRCAM','winds',49,81,57,178,73,90),
  solaccordion:row('Accordion · IRCAM','other',28,100,70,174,52,32)
}
export const groupOf=v=>sections[v]?.family??({violin:'solo',cello:'strings',harp:'harp',
  oboe:'winds',flute:'winds',horn:'brass'})[v]
export const isChoir=v=>groupOf(v)==='choir'
export const isViolin=v=>['violin','principal','iowaviolin','solviolin','violins'].includes(v)
export const hasTiers=v=>Object.hasOwn(dynamicLayers,v)&&v!=='choirrise'
export const hasPair=v=>['violin','principal','violins','violas','celli','horns','trumpet','trombone'].includes(v)
// Starting spans in dB. Editable independently of microphone calibration.
export const naturalSpan=v=>({violin:12,principal:12,violins:10,violas:18,celli:14,
  horns:12,trumpet:16,trombone:8,choirflow:10,choirrise:10,iowaviolin:15,iowacello:14,
  solviolin:23,solviola:19,solcello:19,solbass:23,solhorn:15,soltrombone:20,soltrumpet:22,
  soltuba:24,solflute:24,soloboe:16,solclarinet:26,solbassoon:18,solsax:15,solaccordion:19}[v]??12)
export const singersOf=(voice,register=0)=>{
  if(!isChoir(voice))return []
  const initials=['','m','f'][register]
  const names=layers[voice].flatMap(l=>l.takes.map(name=>name.split('_')[0]))
  return [...new Set(names)].filter(id=>id.startsWith(initials)).sort((a,b)=>
    a[0]===b[0]?Number(a.slice(1))-Number(b.slice(1)):a[0]<b[0]?-1:1)
}
export const isBow=v=>groupOf(v)==='strings'||['violin','principal','iowaviolin','iowacello',
  'solviolin','solviola','solcello','solbass'].includes(v)
export const layerNames=v=>layers[v]?.map(l=>l.name)??(v==='violin'?['Piano','Forte']:['Sustain'])
export const layerSpec=(v,n)=>layers[v]?.[n]
export const isShort=(v,n)=>v==='harp'||!!layerSpec(v,n)?.shot
export const unpitched=new Set(['bassdrum','snare','cymbal','gong','metals','toms'])
export const allRoots=Object.fromEntries(Object.entries(layers).map(([v,a])=>
  [v,[...new Set(a.flatMap(x=>x.roots))].sort((a,b)=>a-b)]))
export const familyOrder=Object.keys(groups)
export const groupFor=p=>p.bus??groupOf(p.voice)
export const LIMIT=64
