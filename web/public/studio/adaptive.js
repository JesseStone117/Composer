import {mapEditor} from './maps.js'
import {RATE,followers,followLimits} from './score.js'
import {layout} from './follow.js'
import {MAP_LIMIT} from './matrix.js'
import {element,button,picker,editNumber} from './curves.js'

const help={
  partials:'Compare each harmonic to nearby frequencies. Negative depth softens peaks after the attack.',
  attack:'Follow sounds that rise above their recent level. Use a small cut to soften hard bow changes.',
  sustain:'Shape the body of a note while it holds steady. The attack and release are left alone.',
  tail:'Follow notes as they decay. Raise depth to let the end of a phrase linger.',
  level:'Follow the threshold in each band. Negative depth brings loud and quiet passages closer together. Set one band to ride the entire section.',
  image:'Negative depth moves the sides toward the width target and gently corrects left and right imbalance.'
}
const hint=text=>element('p','hint',text)
const field=(parent,label,input)=>{
  const box=element('label','',label)
  box.append(input);parent.append(box)
}
export function adaptivePanel(s,ui,item){
  const {dst,group,row}=ui,{change}=s,f=item.follow
  const set=(key,v)=>change(()=>{f[key]=v})
  const grid=group(dst)
  field(grid,'Follow',picker('Follow',Object.entries(followers),f.kind,v=>change(()=>{
    if(v!=='level')delete item.goals
    f.kind=v
    if(v==='image')item.linked=false
    if(v==='partials'&&f.bands<3)f.bands=96
  })))
  field(grid,'Range',picker('Frequency range',[['focus','Around centre'],['full','Whole spectrum']],
    f.full?'full':'focus',v=>set('full',v==='full')))
  dst.append(hint(help[f.kind]))
  const vals=group(dst,'compact')
  for(const [key,name,unit,step] of [['depth','Depth','dB',.1],['memory','Memory','ms',1],
    ['sensitivity','Contrast','dB',.5],['floor','Noise floor','dB',1],['width','Width target','dB',1]]){
    if(key==='width'&&f.kind!=='image')continue
    const [lo,hi]=followLimits[key]
    field(vals,name+' · '+unit,editNumber(name,f[key],lo,hi,step,x=>set(key,x)))
  }
  if(f.kind==='level')field(vals,'Threshold · dB',editNumber('Rider threshold',item.threshold,-96,0,1,x=>
    change(()=>item.threshold=x)))
  const bandGrid=group(dst)
  field(bandGrid,'Bands',editNumber('Adaptive bands',f.bands,f.kind==='partials'?3:1,item.window/2+1,1,x=>
    change(()=>{f.bands=Math.round(x);if(f.bands===1)f.full=true})))
  field(bandGrid,'Spacing',picker('Band spacing',[['ear','Finer lows'],['linear','Equal Hz']],f.scale,x=>set('scale',x)))
  if(f.kind==='level'){
    const goal=button(item.goals?'Use fixed threshold':'Draw level targets',()=>change(()=>{
      s.mapTime=s.mapHz=0
      if(item.goals)delete item.goals
      else{
        const hz=f.bands===1?[0]:[80,320,1250,5000,16000]
        item.goals={times:[item.start,item.end],hz,values:Array(2*hz.length).fill(item.threshold)}
      }
    }))
    dst.append(row(goal))
    if(item.goals)mapEditor(s,ui,item,true)
  }
  const {rows}=layout(item,Math.round(s.score.duration*RATE))
  const count=rows*f.bands*(f.kind==='image'?3:1)
  const freeze=button('Freeze map',s.freeze,'slim outline')
  freeze.disabled=item.bypass||!item.amount||count>MAP_LIMIT||!rows
  dst.append(row(freeze,element('small','',count.toLocaleString()+' gain settings')))
  dst.append(hint(count>MAP_LIMIT?'This map can run live. To freeze, choose fewer bands or a shorter passage.':
    'Freezing renders the whole piece and keeps the map as editable numbers. Later notes will use those same adjustments. Undo returns to live analysis.'))
}

export function stageReadout(s,ui,index,item){
  const box=element('div','stageMeasure')
  ui.dst.append(box)
  s.updateStage=()=>{
    if(!box.isConnected)return
    const log=s.report?.origin===undefined?s.report?.chain?.find(x=>x.index===index):null
    box.replaceChildren()
    if(item.bypass)return
    if(!log){
      if(item.mode==='follow'||item.matrix||item.precision)box.append(hint('Render the full performance to inspect the adjustments.'))
      return
    }
    if(!log.preview){box.append(hint('Largest adjustment · '+log.peak.toFixed(2)+' dB'));return}
    const {width,height,centidb}=log.preview
    const grid=element('canvas','chart stageHeat')
    grid.setAttribute('aria-label','Measured gain changes over time')
    grid.width=960;grid.height=144
    const ctx=grid.getContext('2d')
    for(let i=0;i<width;i++)for(let j=0;j<height;j++){
      const v=centidb[j*width+i]
      ctx.fillStyle=v<0?'#53c9bc':'#ffad73'
      ctx.globalAlpha=Math.min(1,Math.abs(v)/Math.max(30,100*log.peak))
      ctx.fillRect(i*960/width,(height-1-j)*144/height,960/width+.1,144/height+.1)
    }
    const peak=log.peak.toFixed(2)+' dB peak',shift=(log.changeDb>0?'+':'')+log.changeDb.toFixed(2)+' dB level'
    box.append(ui.row(element('h3','','Map activity'),ui.spacer(),element('small','',peak+' · '+shift)),grid,
      hint(log.rows.toLocaleString()+' rows × '+log.bands.toLocaleString()+' bands · '+
        log.hop+' samples per step. Teal cuts, orange boosts. The chart shows map values before the faders.'))
  }
  // The inspector builds directly into the live controls node.
  s.updateStage()
}
