"""Session-local, non-destructive settings for Composer's sampled players."""
from contextlib import contextmanager
from copy import deepcopy
import json
from pathlib import Path

import numpy as np
from colour import colour, validate
from bowing import bowing, validate_bowing
from takesmith import prepare

def bounded(name,x,lo,hi):
    if isinstance(x,bool) or not isinstance(x,(int,float)) or not lo<=x<=hi:
        raise ValueError(f'{name} must be between {lo} and {hi}')
    return x

def attack_frame(audio,rate,threshold_db=-14):
    """First audible 2 ms block relative to the loudest block in the first 350 ms.

    The linked stereo gate is measured on a fully shaped take. Return None
    for silence so a silent event keeps its original schedule.
    """
    bounded('attack threshold',threshold_db,-48,-1)
    if not isinstance(rate,(int,float)) or not 8000<=rate<=384000:
        raise ValueError('Expected a sample rate between 8000 and 384000 Hz')
    x=np.asarray(audio)
    if x.ndim!=2 or x.shape[1]!=2 or x.dtype.kind!='f':
        raise ValueError('Expected a floating point stereo take')
    x=x[:round(rate*.35)].astype('d',copy=False)
    if not len(x):return None
    if not np.isfinite(x).all():raise ValueError('Nonfinite take')
    stride=round(rate*.002)
    starts=np.arange(0,len(x),stride)
    energy=np.add.reduceat(np.einsum('ij,ij->i',x,x),starts)
    energy[-1]*=stride/(len(x)-starts[-1])
    peak=energy.max()
    if not peak:return None
    return int(starts[np.argmax(energy>=peak*10**(threshold_db/10))])

def _check_path(name,points,rate):
    if not isinstance(points,(tuple,list)) or not 2<=len(points)<=16:
        raise ValueError(f'{name} needs 2–16 timed points')
    previous=-1
    for item in points:
        if not isinstance(item,(tuple,list)) or len(item)!=2:
            raise ValueError(f'Each {name} point needs a position and value')
        at,value=item
        bounded('position',at,0,1)
        if at<=previous:raise ValueError('Points must be strictly increasing')
        previous=at
        if name=='pitch_path':bounded('pitch offset in cents',value,-100,100)
        else:validate(rate,eq=value)

def _moving_eq(audio,rate,points):
    # Crossfade zero-phase responses, keeping the original stereo phase.
    # Empty bands mean dry. Never run one keyframe through the previous one.
    t=np.linspace(0.,1.,len(audio))
    result=np.zeros_like(audio)
    positions=[at for at,bands in points]
    for i,(at,bands) in enumerate(points):
        knots=positions[max(i-1,0):i+2]
        weights=np.interp(t,knots,[float(k==at) for k in knots],
                          left=float(i==0),right=float(i==len(points)-1))
        weights*=weights*(3.-2.*weights)
        sample=colour(audio,rate,eq=bands) if bands else audio
        result+=sample*weights[:,None]
    return result

class InstrumentRack:
    """Rules in score order. Later values override only controls they specify."""
    def __init__(self,engine,rate):
        self.engine=engine
        self.rate=rate
        self.rules=[]
        self._cache={}

    def clear(self):
        self.rules.clear()
        self._cache.clear()

    def set(self,players,*,during=None,pitches=None,source=None,**settings):
        """Target a space-separated list of players or '*'. Times are onset seconds."""
        names=players.split()
        if not names or (names!=['*'] and any(k not in self.engine.library for k in names)):
            raise ValueError(f'Unknown player in {players!r}')
        if during is not None:
            if len(during)!=2 or not np.isfinite(during).all() or during[0]>=during[1]:
                raise ValueError('Expected a nonempty onset interval in seconds')
        if pitches is not None:
            if not pitches or not np.isfinite(pitches).all():
                raise ValueError('Expected pitches or percussion indices')
        if source is not None and not any(path.name==source for k,items in self.engine.library.items()
                if names==['*'] or k in names for _,path in items):
            raise ValueError(f'Unknown take {source!r}')
        dsp=dict(settings)
        if 'bowing' in dsp:
            validate_bowing(dsp.pop('bowing'),self.rate)
        if 'take_from' in dsp:
            root=dsp.pop('take_from')
            bounded('recorded pitch',root,0,127)
            if source is not None or '*' in names or any(
                    not any(n==root for n,_ in self.engine.library[k]) for k in names):
                raise ValueError('Choose an available recorded pitch for each named player without a source filter')
        for name in ('pitch_path','tone_path'):
            if name in dsp:_check_path(name,dsp.pop(name),self.rate)
        if 'harmonics_db' in dsp:
            gains=dsp.pop('harmonics_db')
            if not isinstance(gains,(list,tuple)) or len(gains)>8:
                raise ValueError('Use up to eight harmonic gains starting at the fundamental')
            for g in gains:bounded('harmonic gain',g,-12,12)
        for name,lo,hi in [('db',-90,18),('cents',-1200,1200),('delay_ms',-250,250),
                           ('sync_attack_db',-48,-1),
                           ('balance',-1,1),('room',0,3),('attack_s',0,30),('release_s',0,30)]:
            if name in dsp: bounded(name,dsp.pop(name),lo,hi)
        if 'curve' in dsp:
            values=dsp.pop('curve')
            if not isinstance(values,(tuple,list)) or not 2<=len(values)<=128:
                raise ValueError('Supply 2–128 evenly spaced expression points')
            for g in values: bounded('expression',g,0,4)
        if 'prepare' in dsp:
            opts=dsp.pop('prepare')
            if not isinstance(opts,dict) or set(opts)-{'start','stop','reverse','fade_in','fade_out','stretch','sustain'}:
                raise ValueError('Unexpected sample preparation settings')
            if 'stretch' in opts: bounded('stretch',opts['stretch'],.1,10)
            if opts.get('sustain') is not None:
                if len(opts['sustain'])!=4: raise ValueError('Expected four sustain times')
                bounded('sustain extension',opts['sustain'][2],0,120)
        validate(self.rate,**dsp)
        self.rules.append(deepcopy(dict(players=players,during=during,pitches=pitches,
                                        source=source,**settings)))
        return self

    @contextmanager
    def use(self,players,**kwargs):
        """Apply settings to one call or passage, then restore the previous rules."""
        before=self.rules.copy()
        try:
            yield self.set(players,**kwargs)
        finally:
            self.rules[:]=before

    def save(self,path):
        Path(path).write_text(json.dumps(dict(format='composer-rack-1',rules=self.rules),indent=2),
                              encoding='utf-8')

    def load(self,path):
        data=json.loads(Path(path).read_text(encoding='utf-8'))
        if (not isinstance(data,dict) or data.get('format')!='composer-rack-1'
                or not isinstance(data.get('rules'),list) or any(not isinstance(r,dict) for r in data['rules'])):
            raise ValueError('Expected a Composer instrument preset')
        other=InstrumentRack(self.engine,self.rate)
        for rule in data['rules']: other.set(**rule)
        self.clear()
        self.rules.extend(other.rules)
        return self

    def _matching(self,k,pitch,at):
        for rule in self.rules:
            if rule['players']!='*' and k not in rule['players'].split():continue
            if rule['pitches'] is not None and pitch not in rule['pitches']:continue
            span=rule['during']
            if span is not None and not span[0]<=at<span[1]:continue
            yield rule

    def select(self,k,pitch,at,default):
        """Choose a recorded pitch without changing the score or shared library."""
        for rule in self._matching(k,pitch,at):
            if 'take_from' in rule:
                default=next(item for item in self.engine.library[k] if item[0]==rule['take_from'])
        return default

    @staticmethod
    def positions(settings,count,rate,offset,frames):
        """Sample positions for a pitched reading. Keep the envelope on the score clock."""
        times,values=zip(*settings['pitch_path'])
        cents=np.interp(np.linspace(0.,1.,count),times,values)
        pos=np.empty(count)
        pos[0]=offset
        pos[1:]=offset+np.cumsum(rate*np.exp2(cents[:-1]/1200.))
        return pos[:np.searchsorted(pos,frames-1)]

    def resolve(self,k,pitch,at,path):
        fields={}
        for rule in self._matching(k,pitch,at):
            if rule['source'] and path.name!=rule['source']:continue
            fields.update(rule)
        for name in ('players','during','source','pitches','take_from'): fields.pop(name,None)
        # Resolve after all matching rules so a later fine-tuning change moves
        # the entire filter bank. Unpitched sample indices have no note centre.
        gains=fields.pop('harmonics_db',())
        if gains and k not in {'d','drums','!','x','metal','edge','sn','snares','@','%','g','&','i','u'} and 1<=pitch<=127:
            hz=440*2**((pitch-69+fields.get('cents',0)/100)/12)
            bands=[(hz*i,g,min(8.,4.5+i*.8)) for i,g in enumerate(gains,1)
                   if g and 10<=hz*i<self.rate/2]
            if bands:fields['_partials']=bands
        return fields

    def sample(self,k,path,base,settings):
        options=settings.get('prepare')
        if not options:return base
        key=(k,path,id(base[0]),json.dumps(options,sort_keys=True))
        if key not in self._cache:
            x,level,onset=base
            y=prepare(x,self.rate,**options)
            if len(y)<.04*self.rate:raise ValueError('Choose at least 40 ms for a Composer take')
            # Re-measure the pickup after cutting or reversing a recording.
            stride=round(self.rate*.010)
            power=np.mean(y[:len(y)//stride*stride].reshape(-1,stride*2)**2,axis=1)
            if not power.max():raise ValueError('Prepared take is silent')
            onset=float(np.argmax(power>min(level**2,power.max())*.38**2))*stride/self.rate
            if len(self._cache)>=16:self._cache.pop(next(iter(self._cache)))
            self._cache[key]=(y,level,onset)
        return self._cache[key]

    def apply(self,settings,i,y,depth,*,cue=None):
        """Shape a note after its own dynamics, before room sends and capture."""
        if not settings:return i,y,depth
        dsp=settings.copy()
        dsp.pop('prepare',None)
        dsp.pop('cents',None)
        dsp.pop('pitch_path',None)
        motion=dsp.pop('tone_path',None)
        strokes=dsp.pop('bowing',None)
        delay=round(dsp.pop('delay_ms',0)*self.rate/1000)
        sync=dsp.pop('sync_attack_db',None)
        depth*=dsp.pop('room',1.)
        db=dsp.pop('db',0)
        balance=dsp.pop('balance',0)
        curve=dsp.pop('curve',None)
        rise=round(dsp.pop('attack_s',0)*self.rate)
        fall=round(dsp.pop('release_s',0)*self.rate)
        partials=dsp.pop('_partials',())
        if partials:
            eq=list(dsp.get('eq',()))
            if len(eq)+len(partials)<=8:dsp['eq']=eq+partials
            else:y=colour(y,self.rate,eq=partials)
        # Shape before balance so reducing stereo width does not undo placement.
        y=colour(y,self.rate,**dsp) if dsp else y.copy()
        if motion:y=_moving_eq(y,self.rate,motion)
        if strokes is not None:y=bowing(y,self.rate,**strokes)
        y*=10**(db/20)*np.sqrt([1-balance,1+balance])
        if curve is not None:
            y*=np.interp(np.linspace(0.,1.,len(y)),np.linspace(0.,1.,len(curve)),curve)[:,None]
        if rise: y[:rise]*=np.sin(np.linspace(0,np.pi/2,min(len(y),rise)))[:,None]
        if fall: y[-fall:]*=np.sin(np.linspace(np.pi/2,0,min(len(y),fall)))[:,None]
        if sync is not None:
            offset=attack_frame(y,self.rate,sync)
            if offset is not None:i=(i if cue is None else cue)-offset
        return i+delay,y,depth
