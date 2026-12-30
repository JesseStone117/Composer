import {layers} from './takes.js'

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
  timpani:  row('Timpani','percussion',36,57,1,264,0,35),
  bassdrum: row('Concert bass drum','percussion',36,36,1,350,0,24),
  snare:    row('Snare drum','percussion',38,38,1,98,0,85),
  cymbal:   row('Cymbals','percussion',49,49,1,460,0,145),
  gong:     row('Gong','percussion',52,52,1,618,0,39),
  glock:    row('Glockenspiel','harp',74,99,1,348,0,205)
}
export const groupOf=v=>sections[v]?.family??({violin:'solo',cello:'strings',harp:'harp',
  oboe:'winds',flute:'winds',horn:'brass'})[v]
export const isBow=v=>groupOf(v)==='strings'||v==='violin'||v==='principal'
export const layerNames=v=>layers[v]?.map(l=>l.name)??(v==='violin'?['Piano','Forte']:['Sustain'])
export const layerSpec=(v,n)=>layers[v]?.[n]
export const isShort=(v,n)=>v==='harp'||!!layerSpec(v,n)?.shot
export const allRoots=Object.fromEntries(Object.entries(layers).map(([v,a])=>
  [v,[...new Set(a.flatMap(x=>x.roots))].sort((a,b)=>a-b)]))
export const familyOrder=Object.keys(groups)
export const groupFor=p=>p.bus??groupOf(p.voice)
export const LIMIT=64
