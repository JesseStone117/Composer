"""Session-local, non-destructive settings for Composer's sampled players."""
from contextlib import contextmanager
from copy import deepcopy
import json
from pathlib import Path

import numpy as np
from colour import colour, validate
from takesmith import prepare

def bounded(name,x,lo,hi):
    if isinstance(x,bool) or not isinstance(x,(int,float)) or not lo<=x<=hi:
        raise ValueError(f'{name} must be between {lo} and {hi}')
    return x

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
        if 'harmonics_db' in dsp:
            gains=dsp.pop('harmonics_db')
            if not isinstance(gains,(list,tuple)) or len(gains)>8:
                raise ValueError('Use up to eight harmonic gains starting at the fundamental')
            for g in gains:bounded('harmonic gain',g,-12,12)
        for name,lo,hi in [('db',-90,18),('cents',-1200,1200),('delay_ms',-250,250),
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

    def resolve(self,k,pitch,at,path):
        fields={}
        for rule in self.rules:
            if rule['players']!='*' and k not in rule['players'].split():continue
            if rule['source'] and path.name!=rule['source']:continue
            if rule['pitches'] is not None and pitch not in rule['pitches']:continue
            span=rule['during']
            if span is not None and not span[0]<=at<span[1]:continue
            fields.update(rule)
        for name in ('players','during','source','pitches'): fields.pop(name,None)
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

    def apply(self,settings,i,y,depth):
        """Shape a note after its own dynamics, before room sends and capture."""
        if not settings:return i,y,depth
        dsp=settings.copy()
        dsp.pop('prepare',None)
        dsp.pop('cents',None)
        i+=round(dsp.pop('delay_ms',0)*self.rate/1000)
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
        y*=10**(db/20)*np.sqrt([1-balance,1+balance])
        if curve is not None:
            y*=np.interp(np.linspace(0.,1.,len(y)),np.linspace(0.,1.,len(curve)),curve)[:,None]
        if rise: y[:rise]*=np.sin(np.linspace(0,np.pi/2,min(len(y),rise)))[:,None]
        if fall: y[-fall:]*=np.sin(np.linspace(np.pi/2,0,min(len(y),fall)))[:,None]
        return i,y,depth
