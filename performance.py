"""Phrase-based playback for The Hollow Crown III, using the existing sample library."""
import csv
import functools
import subprocess
import wave

import imageio_ffmpeg
import numpy as np
from stage import bank, short, sample, R, ease
from instrument_rack import InstrumentRack

short.update(('i','u'))

# Trim the parts before they reach the room. Lead instruments change from cue to cue.
# Section, gain, stereo position, width, send, HP corner, upper-mid trim, air
CHAIRS = {}
for group, *settings in [
    ('b',       .99, .07,.52,.14, 31, -6, 0),
    ('c vc',    .73, .44,.83,.43, 64, -1, 3),
    ('ct',      .65, .33,.87,.42, 88,  0, 2),
    ('a va',    .74, .15,.94,.49,120, -1, 2),
    ('v V vn',  .77,-.46,.94,.56,180, -1, 2),
    ('solo',    .64,-.21,.52,.43,182, -3, 1),
    ('r',       .77,-.28,1.0,.42,200, -1, 2),
    ('cl ob l', .66, .09,.55,.48,135, -1, 2),
    ('o',       .66, .11,.55,.48, 52, -1, 2),
    ('H h',     .73,-.33,.57,.48,100, -1, 2),
    ('tr',      .54, .32,.64,.54,198, -3, 0),
    ('t',       .74, .30,.61,.41, 76, -2, 0),
    ('m',       .64, .24,.99,.61,103,  1, 3),
    ('w',       .71,-.13,.98,.65,210, -1, 2),
    ('p',       .78,-.50,.64,.57, 68,  1, 3),
    ('Q',       .58, .33,.71,.76,292, -4, 0),
    ('1 2',     .53, .55,.72,.25, 79, -2, 2),
    ('J K',     .62,-.55,.89,.31,180, -2, 1),
    ('pz',      .72, .32,.62,.23, 70,  2, 3),
    ('L N',     .68,-.32,.72,.36,104, -2, 1),
    ('T U',     .74, .38,.73,.33, 80, -2, 1),
    ('Y Z',     .47, .27,.67,.42,210, -3, 1),
    ('ti i u',  .78,-.23,.55,.25, 48,  1, 2),
    ('d !',    1.01, .00,.69,.17, 29,  0, 3),
    ('g & %',   .74, .27,.97,.53, 74,  0, 2),
    ('x @',     .81, .47,.92,.43,207, -2, 3),
    ('sn',      .75, .39,.64,.25,128,  1, 2),
]:
    for part in group.split():
        CHAIRS[part] = settings

# Correct persistent tuning differences. Keep natural vibrato and pitch drift.
TUNE = {('solo',60):21, ('ct',40):-14, ('vc',64):-19, ('vn',79):-7, ('vn',83):7}
for k, offsets in [('m',[15,13,13,-8,-6,11,-5,3,-10,17,-11]),
                   ('w',[9,10,-10,-9,8,8,-9,-11])]:
    TUNE.update({(k,n):v for (n,_),v in zip(bank[k],offsets)})

def bell_curve(f,center,octaves):
    return np.exp(-.5*(np.log2((f+1)/center)/octaves)**2)

def timed(t):
    # A common conductor. Give transitions a little extra space, lean into downbeats.
    anchors=[0,10,16,21,26,33,38,41,44,48,51,56,61,63,65,69,75,79,81,86,88,91,
             96,99,106,111,115,120,123,126,131,135,138.94,142,148,152,157,159.35,
             164,170,175,179,184,189,194,199,203,208,211,215,217]
    shifts=[0,.08,-.15,.23,0,.21,.13,0,-.07,.14,-.03,.14,-.06,.05,.17,0,
            .19,.33,.14,-.02,0,-.05,.09,.23,.12,0,-.06,.07,0,.02,-.11,.10,
            0,.11,-.1,.12,-.09,0,.15,.09,-.11,.05,.25,.13,-.04,.15,.19,-.08,0,0,0]
    return float(t + np.interp(t,anchors,shifts) + .029*np.sin(t*2.11) + .014*np.sin(t*3.39))

@functools.lru_cache(None)
def take(k,path):
    """Measure a whole take once, including its attack and natural dynamic range."""
    x=sample(path)
    _,_,width,_,lo,trim,air=CHAIRS[k]
    frames = len(x)
    size = 1 << (frames+2047).bit_length()
    f=np.fft.rfftfreq(size,1/R)
    eq = trim*bell_curve(f,2450,.8) + air*bell_curve(f,7650,.8)
    eq -= 1.4*bell_curve(f,475,.56)
    if k=='b':
        eq -= 9.0*bell_curve(f,202,.94)
        if 'E0' in path.name or 'A#0' in path.name:
            eq += 11*bell_curve(f,48,.48)
    if k in ('d','!'):
        eq += 5.3*bell_curve(f,62,.83) - 2.8*bell_curve(f,151,.61)
    if k in ('m','w'):
        eq += 2*bell_curve(f,1330,.56)
    if k in ('1','2','J','K'):
        eq -= 2.6*bell_curve(f,790,.64)
    eq = 10**(eq/20) / np.sqrt(1+(lo/(f+.1))**8)
    y=np.fft.irfft(np.fft.rfft(x,size,axis=0)*eq[:,None],axis=0)[:frames].astype('f')
    mid=y.mean(1)
    side=(y[:,0]-y[:,1])*.5
    if side.std() > mid.std()*1.18:
        mid += .44*side
    y[:,0],y[:,1]=mid+width*side,mid-width*side
    rms=np.sqrt(np.mean(y[:frames//882*882].reshape(-1,1764)**2,axis=1))
    level = rms.max() if k in short else np.percentile(rms,73)
    lead_in=np.argmax(rms > .38*level)*.02
    return y,level,lead_in

def reflections(n, side, rng):
    """Early mirror paths to a spaced pair, followed by a frequency-dependent decay."""
    t=np.arange(n//2)/R
    f=np.fft.rfftfreq(n,1/R)
    h=np.zeros(n//2)
    # Floor, stage shell, side walls, gallery and ceiling paths in metres.
    for loc in [-5.2,-2.9,1.8,4.4]:
        direct=np.hypot(loc-side*.79,10)
        for x,y,z,gain in [(loc,10,4.7,.18),(loc,16,0,.26),(loc,10,11,.27),
                           (-27-loc,10,0,.34),(27-loc,10,0,.34),(loc,10,25,.24),
                           (-27-loc,17,8,.19),(27-loc,17,8,.19),(loc,41,6,.24)]:
            length = np.linalg.norm([x-side*.79,y,z])
            delay = (length-direct)/343
            h[round(delay*R)] += gain*(direct/length)**.64*.56
    resp=np.fft.rfft(h,n)/np.sqrt(1+(f/6900)**4)
    for rt,low,hi,gain in [(2.26,100,510,.92),(3.34,460,3800,1.18),(2.02,3200,11500,1.18)]:
        field=rng.normal(size=len(t))*ease((t-.031)/.068)*np.exp(-6.91*t/rt)
        filt=np.sqrt((1-1/(1+(f/low)**6))/(1+(f/hi)**6))
        resp += gain*filt*np.fft.rfft(field,n)/np.linalg.norm(field)
    resp *= 1/np.sqrt(1+(146/(f+.01))**6)
    return resp / np.maximum(1,abs(resp)/2.18)

def concert(dry,send):
    n=2**18
    f=np.fft.rfftfreq(n,1/R)
    rng=np.random.default_rng(4527)
    out=np.zeros_like(dry)
    # Keep bass and wood articulation apart. Leave an open top for key and bow noise.
    eq=10**((-3.4*bell_curve(f,595,.64) - .91*bell_curve(f,174,.62)
             + 1.35*bell_curve(f,7100,.8) + 1.4*bell_curve(f,66,.65))/20)
    for c in range(2):
        ir=reflections(n,2*c-1,rng)
        for i in range(0,len(dry),n//2):
            block=slice(i,i+n//2)
            wet=.8*send[block,c]+.31*send[block,1-c]
            mix=np.fft.rfft(dry[block,c],n)+np.fft.rfft(wet,n)*ir
            y=np.fft.irfft(mix*eq,n)
            usable=min(n-1024,len(out)-i)
            out[i:i+usable,c]+=y[:usable]
            if i:
                out[i-1024:i,c]+=y[-1024:]
    return out

class Performance:
    clock = staticmethod(timed)
    credits = ('Choir adapted from Sonatina Symphonic Orchestra, Mattias Westlund and contributors, '
               'https://github.com/peastman/sso CC Sampling Plus 1.0 https://creativecommons.org/licenses/sampling+/1.0/')
    mixdown = staticmethod(concert)
    library = bank

    def room_bus(self, part):
        return self.send

    def __init__(self,duration=216.6):
        if not np.isfinite(duration) or duration<=0:
            raise ValueError('Duration must be positive')
        self.dry=np.zeros((int(np.ceil(duration*10))*4410,2),'f')
        self.send=np.zeros_like(self.dry)
        self.rng=np.random.default_rng(160741)
        self.log=[]
        self.sink=self.place
        self.instruments=InstrumentRack(self,R)

    def place(self,k,i,y,depth):
        """Route a completed take, or let a session capture it for a comparison."""
        self.dry[i:i+len(y)]+=y
        self.room_bus(k)[i:i+len(y)]+=y*depth

    def play(self,k,n,start,dur,gain,attack=.135,release=.22,shape=0,pan=None,
             send=None,offset=None,reverse=False,join=0,leave=0,arc=None):
        """Play one event. An explicit offset is in seconds of the prepared take.

        Only compensate for pickup audio that remains after the requested cut.
        If the take runs out, end the note instead of silently backing up the cut.
        """
        if offset is not None and (not np.isfinite(offset) or offset<0):
            raise ValueError('Sample offset must be finite and nonnegative')
        rng=self.rng
        hit=k in short
        volume,pos,_,space,*_=CHAIRS[k]
        pos=(pos if pan is None else pan)+rng.uniform(-.036,.036)
        choices=self.library[k]
        if k=='ti' and n<44:
            choices=[choices[len(self.log)%2]]
        root,path=self.instruments.select(k,n,start,min(choices,key=lambda p:abs(p[0]-n)))
        patch=self.instruments.resolve(k,n,start,path)
        source,level,onset=self.instruments.sample(k,path,take(k,path),patch)
        if reverse:
            source=source[::-1]
        cents=TUNE.get((k,root), -9 if k=='p' else -7 if k in ('J','K') else 0)
        rate=2**((n-root+.01*(rng.normal(0,2.25)-cents))/12)
        if patch: rate*=2**(patch.get('cents',0)/1200)
        cue=self.clock(start)
        start_time=cue+rng.normal(0,.008 if hit else .016)
        length=self.clock(start+dur)-self.clock(start)
        explicit=offset is not None and not join
        remaining=max(0.,onset-(offset or 0.))
        if hit:
            extra=0 if reverse or k in ('@','!','%','&') else min(.13,remaining/rate)
            attack=attack if reverse else .002
            length+=extra
            start_time-=extra
            offset=offset or 0
        else:
            if join:
                offset=onset+rng.uniform(.33,2.9)
                attack=join*2
                start_time-=join
                length+=join
            else:
                # Preserve the recorded pickup. Quiet ensemble takes can need over a second.
                pickup=min(remaining/rate,.32, .24*dur)
                start_time-=pickup
                length+=pickup
                offset=max(0,onset-rate*pickup-.035) if offset is None else offset
                if not explicit and attack<.28: attack=min(.09,attack)
            if leave:
                length+=leave
                release=2*leave
        available=len(source)-4-(offset*R if explicit else 0)
        count=min(round(length*R),int(available/rate))
        if count<2: raise ValueError('Take or event is too short')
        if not explicit:
            offset=min(offset,max(0,(len(source)-count*rate-4)/R))
        if 'pitch_path' in patch:
            phase=self.instruments.positions(patch,count,rate,offset*R,len(source))
            count=len(phase)
            if count<2:raise ValueError('Pitch path exceeds the take')
            time=np.arange(count)/R
        else:
            time=np.arange(count)/R
            phase=offset*R + time*rate*R
        idx=phase.astype(int)
        y=source[idx]+(source[idx+1]-source[idx])*(phase-idx).astype('f')[:,None]
        # Partial gain compensation only. Retain the changing pressure within a take.
        if not hit:
            local=y.std()
            level=level*(np.clip(local/level,.46,1.48)**.72)
        u=time/(count/R)
        span=count/R if explicit else length
        a=ease(time/min(attack,.6*span))
        z=ease((count/R-time)/min(release,.67*span))
        env=(np.sqrt(a) if join else a)*(np.sqrt(z) if leave else z)
        if arc:
            # The intensity curve is shared by all connected bows in this phrase.
            env*=np.interp((time+start_time-arc[0])/arc[1],arc[2],arc[3])
        elif not hit:
            env*=np.interp(u,[0,.24,.68,1],[.90-shape,.97-.67*shape,1+.28*shape,.73+.3*shape])
        y*=(env*volume*gain*rng.uniform(.96,1.04)/(level+1e-8))[:,None]*np.sqrt([1-pos,1+pos])
        i=round(start_time*R)
        i,y,depth=self.instruments.apply(patch,i,y,space if send is None else send,cue=round(cue*R))
        if i>=len(self.dry) or i+count<=0:
            return
        y=y[max(0,-i):min(count,len(self.dry)-i)]
        i=max(i,0)
        self.sink(k,i,y,depth)
        self.log.append((round(i/R,4),k,n,round(len(y)/R,4),round(gain,4),path.as_posix()))

    def line(self,part,start,volume,phrase,attack=.12,overlap=.105,shape=0,
             send=None,pan=None,curve=None):
        """Connected legato. Rests mark new attacks, punctuation and changes of bow."""
        length=sum(x[1] for x in phrase)
        if curve is None:
            curve=[.8-shape,.94-shape*.5,1.04,.92,1.04+.27*shape,.73]
        arc=self.clock(start),self.clock(start+length)-self.clock(start),np.linspace(0,1,len(curve)),curve
        join=0
        for j,(pitch,d,*accent) in enumerate(phrase):
            after=phrase[j+1] if j+1<len(phrase) else (0,0)
            slur=after[0] and after[0]!=pitch
            leave=min(.73*overlap,.29*d,.29*after[1]) if slur else 0
            if pitch:
                self.play(part,pitch,start,d+(0 if leave else .16),volume*(accent[0] if accent else 1),
                          attack,.16+min(.63,d*.24),pan=pan,send=send,join=join,leave=leave,arc=arc)
            join=leave if pitch else 0
            start+=d

    def resonance(self,k,index,start,duration,level,shift,skip,low,high,pan,peak=.52):
        """Use the ringing part of a cymbal, drum or gong without repeating its strike."""
        path=self.library[k][index][1]
        x=sample(path)
        patch=self.instruments.resolve(k,index,start,path)
        if patch.get('prepare'):
            x,_,_=self.instruments.sample(k,path,(x,1.,0.),patch)
        count=round(duration*R)
        t=np.arange(count)
        phase=skip*R+t*2**((shift+patch.get('cents',0)/100)/12)
        if not len(phase) or phase[0]<0 or phase[-1]+2>=len(x):
            raise ValueError(f'Resonance exceeds available take {path}')
        idx=phase.astype(int)
        y=x[idx]+(x[idx+1]-x[idx])*(phase-idx)[:,None]
        size=1 << (count+1024).bit_length()
        f=np.fft.rfftfreq(size,1/R)
        keep=1/np.sqrt((1+(low/(f+.01))**8)*(1+(f/high)**8))
        y=np.fft.irfft(np.fft.rfft(y,size,axis=0)*keep[:,None],axis=0)[:count]
        # Compensate some of the natural decay so the next phrase can emerge inside it.
        y*=(ease(t/count/peak)*ease((1-t/count)/(1-peak))*(.48+t/count))[:,None]
        y*=np.sqrt([1-pan,1+pan])*level/np.max([b.std() for b in np.array_split(y,round(duration*6))])
        at=round(self.clock(start)*R)
        at,y,depth=self.instruments.apply(patch,at,y,.13 if high<200 else .57)
        if at>=len(self.dry) or at+len(y)<=0:
            return
        y=y[max(0,-at):min(len(y),len(self.dry)-at)]
        at=max(0,at)
        self.sink(k,at,y,depth)
        self.log.append((round(at/R,4),'ring-'+k,shift,round(len(y)/R,4),level,path.as_posix()))

    def render(self,name,title,*,master=None):
        """Use master={} for a static-gain export with optional mastering controls."""
        with open(name+'-notes.tsv','w',newline='') as fp:
            writer=csv.writer(fp,delimiter='\t')
            writer.writerow(['cue','part','pitch_or_index','seconds','gain','source'])
            writer.writerows(sorted(self.log))
        print(len(self.log),'events',flush=True)
        out=self.mixdown(self.dry,self.send)
        if master is not None:
            from mastering import export_master
            return export_master(name,out,R,title,self.credits,**master)
        head=min(4000,len(out))
        tail=min(R,len(out))
        out[:head]*=ease(np.linspace(0,1,head))[:,None]
        out[-tail:]*=ease(np.linspace(1,0,tail))[:,None]
        if not np.any(out):
            raise ValueError('The score contains no audible events')
        # Gain riding with a slow response. A separate look-ahead stage handles peaks.
        rms=np.sqrt(np.mean(out.reshape(-1,4410,2)**2,axis=(1,2)))
        sm=np.convolve(np.pad(rms,(10,10)),np.hanning(21)/10,'valid')
        ride=(1+(sm/1.55)**2)**(-.22)
        out*=np.interp(np.arange(len(out))/4410,np.arange(len(sm)),ride)[:,None]
        out*=.13/out.std()
        peaks=abs(out).reshape(-1,441,2).max((1,2))
        gr=np.minimum(1,.84/np.maximum(peaks,1e-6))
        for i in range(1,len(gr)): gr[i]=min(gr[i],.915*gr[i-1]+.085)
        for i in range(len(gr)-2,-1,-1): gr[i]=min(gr[i],gr[i+1]+.17)
        gr=np.minimum(gr,np.r_[gr[0],gr[:-1]])
        out*=np.interp(np.arange(len(out))/441,np.arange(len(gr)),gr)[:,None]
        print('Peak',abs(out).max(),'5s RMS',np.round(20*np.log10([x.std() for x in np.array_split(out,44)])))
        assert np.isfinite(out).all() and abs(out).max()<1
        with wave.open(name+'.wav','wb') as fp:
            fp.setparams((2,3,R,0,'NONE',''))
            for chunk in np.array_split(out,60):
                fp.writeframes(np.rint(chunk*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-i',name+'.wav',
                        '-metadata','title='+title,'-metadata','comment='+self.credits,
                        '-b:a','320k',name+'.mp3'],check=True)
