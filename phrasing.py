"""A manual beat grid with sung phrasing for Composer's sampled players."""
from dataclasses import dataclass

import numpy as np

from ensemble import Ensemble
from bow_transfer import check_transfer, transfer
from performance import R, take, TUNE, CHAIRS, ease, short
from workbench import pitch


@dataclass(frozen=True)
class Meter:
    """Bar lengths are in seconds. Beats can cross bar lines, including pickups."""
    start: float
    lengths: tuple
    beats: int = 6

    def __post_init__(self):
        if (not np.isfinite(self.start) or not self.lengths or not isinstance(self.beats,int)
            or self.beats <= 0 or any(not np.isfinite(x) or x<=0 for x in self.lengths)):
            raise ValueError('A meter needs positive bar lengths')

    def __call__(self, beat):
        bar, local = divmod(beat, self.beats)
        bar = int(bar)
        if bar < 0:
            return self.start + beat*self.lengths[0]/self.beats
        if bar >= len(self.lengths):
            return self.start+sum(self.lengths)+(beat-len(self.lengths)*self.beats)*self.lengths[-1]/self.beats
        return self.start+sum(self.lengths[:bar])+local*self.lengths[bar]/self.beats


def notes(text, transpose=0):
    """A token is a pitch (or dash), a duration in beats and an optional emphasis."""
    result=[]
    for word in text.split():
        if word=='|':
            continue
        name,length,*extra=word.split(':')
        n=pitch(name)
        d=float(length)
        amp=float(extra[0]) if extra else 1.
        if not np.isfinite(d+amp) or d<=0 or amp<0 or len(extra)>1:
            raise ValueError(word)
        if n and not 1<=n+transpose<=127:
            raise ValueError('Bad register')
        result.append((n+transpose if n else 0,d,amp))
    if not result:
        raise ValueError('Empty phrase')
    return result


class Musicians(Ensemble):
    """Sustained lines have one expressive arc and specific note connections."""
    def __init__(self,duration,seed=729):
        super().__init__(duration)
        self.rng=np.random.default_rng(seed)

    def phrase(self,k,m,beat,text,gain,*,shift=0,pan=None,send=None,
               curve=(.65,.98,1,.79,.46),attack=.22,release=.49,link=.13,
               pressure=None,link_repeats=False,handoff=None):
        """Shape a whole line with curve and each stroke with pressure.

        Pressure values are evenly spaced over a note's musical duration.
        The crossfade uses the first/last value outside that interval.
        Set link_repeats to change bows without restarting a repeated pitch
        from silence. Rests still break the line. Set handoff={} to shape
        how each pair shares bow pressure during the existing overlap.
        """
        score=notes(text,shift)
        if handoff is not None:
            check_transfer(handoff)
        if k in short or k not in self.library:
            raise ValueError('Choose a sustained part for a phrase')
        if (not len(curve) or not np.isfinite(curve).all() or min(curve)<0
            or min(attack, release)<=0 or link<0):
            raise ValueError('Invalid dynamics or articulation')
        if pressure is not None:
            pressure=np.asarray(pressure,dtype=float)
            if (pressure.ndim!=1 or len(pressure)<2 or not np.isfinite(pressure).all()
                    or np.any(pressure<0)):
                raise ValueError('Pressure needs at least two finite, nonnegative values')
        ends=np.r_[0,np.cumsum([d for _,d,_ in score])]
        nudge=self.rng.normal(0,.011,len(ends))
        marks=np.array([m(beat+b) for b in ends])+nudge
        if min(np.diff(marks))<.045:
            raise ValueError('Phrase too fast for legato')
        shape=np.linspace(marks[0],marks[-1],len(curve))
        before=0.
        pending=None
        for j,(n,_,accent) in enumerate(score):
            if not n:
                if pending is not None:
                    self.sink(k,*pending[:3])
                    pending=None
                before=0.
                continue
            t0,t1=marks[j:j+2]
            after=0.
            if (j+1<len(score) and score[j+1][0]
                    and (link_repeats or score[j+1][0]!=n)):
                after=min(link,.29*(t1-t0),.29*(marks[j+2]-t1))
            current=self._sustain(k,n,t0,t1,gain*accent,before,after,attack,release,
                                  pan,send,shape,curve,pressure,defer=handoff is not None)
            if handoff is not None:
                if pending is not None:
                    if before and current is not None:
                        i,a,_,previous=pending
                        offset,b,_,_=current
                        overlap=i+len(a)-offset
                        if 8<=overlap<=min(len(a),len(b)):
                            a[-overlap:],b[:overlap]=transfer(
                                a[-overlap:],b[:overlap],R,n-previous,**handoff)
                    self.sink(k,*pending[:3])
                pending=current
            before=after
        if pending is not None:
            self.sink(k,*pending[:3])
        return beat+ends[-1]

    def _sustain(self,k,n,t0,t1,level,before,after,attack,release,pan,send,shape,curve,pressure=None,*,defer=False):
        root,path=self.instruments.select(k,n,t0,self.choose(k,n))
        patch=self.instruments.resolve(k,n,t0,path)
        x,normal,onset=self.instruments.sample(k,path,take(k,path),patch)
        tuning=TUNE.get((k,root),0)
        rate=2**((n-root+.01*(self.rng.normal(0,1.65)-tuning))/12)
        if patch: rate*=2**(patch.get('cents',0)/1200)
        pickup=before or min(.26,.41*attack,onset/rate)
        end=after or .29*release
        start=t0-pickup
        span=t1+end-start
        # The samples differ greatly in the amount of bow noise before the pitch settles.
        skip=onset+self.rng.uniform(.24,1.51) if before else max(0,onset-rate*pickup-.016)
        count=min(round(span*R),int((len(x)-4)/rate))
        if count<882:raise ValueError('A connected bow needs at least 20 ms of audio')
        skip=min(skip,max(0,(len(x)-count*rate-4)/R))
        if 'pitch_path' in patch:
            pos=self.instruments.positions(patch,count,rate,skip*R,len(x))
            count=len(pos)
            if count<882:raise ValueError('Pitch path leaves less than 20 ms of audio')
            t=np.arange(count)/R
        else:
            t=np.arange(count)/R
            pos=skip*R+t*R*rate
        ix=pos.astype('i')
        y=x[ix]+(x[ix+1]-x[ix])*(pos-ix).astype('f')[:,None]
        amp,seat,_,depth,*_=CHAIRS[k]
        # Control exceptionally bright resonant notes without flattening bow movement.
        block=y[:len(y)//882*882].reshape(-1,882,2)
        power=np.mean(block**2,axis=(1,2))
        bright=np.mean(np.diff(block,axis=1)**2,axis=(1,2))
        loud=np.sqrt(np.percentile(power+12*bright,64))
        norm=normal*np.clip(loud/max(normal,1e-8),.39,2.0)**.86
        # Join adjacent notes with a common transition centre. Breathe at rests.
        a=ease(t/(2*before if before else min(attack+pickup,.59*span)))
        b=ease((count/R-t)/(2*after if after else min(release,.66*span)))
        env=np.sqrt(a*b)*np.interp(t+start,shape,curve)
        if before and after:
            env*=1-.046*np.sin(np.pi*t/span)**2
        if pressure is not None:
            # Anchor the gesture to the beat. Including pickup and crossfade
            # time here would move the accent whenever the link changes.
            env*=np.interp(t-pickup,np.linspace(0.,t1-t0,len(pressure)),pressure)
        p=seat if pan is None else pan
        y*=(env*level*amp/max(norm,1e-8))[:,None]*np.sqrt([1-p,1+p])
        i=round(start*R)
        i,y,depth=self.instruments.apply(patch,i,y,depth if send is None else send,cue=round(t0*R))
        if i+count<=0 or i>=len(self.dry):
            return
        y=y[max(0,-i):min(len(y),len(self.dry)-i)]
        i=max(0,i)
        if not defer:
            self.sink(k,i,y,depth)
        self.log.append((round(i/R,4),k,n,round(len(y)/R,4),round(level,4),path.as_posix()))
        if defer:
            return i,y,depth,n

    def choose(self,k,n):
        return min(self.library[k],key=lambda item:abs(item[0]-n))
