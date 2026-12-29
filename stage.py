"""Orchestral playback with instrument-specific seating, transient alignment and room sends."""
import csv
import functools
import subprocess
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np

from cathedral import bank as legacy, read, R


def pit(pattern, keys):
    paths = sorted(Path('pit').glob(pattern + '.wav'))
    if len(paths) != len(keys):
        raise ValueError(f'Check samples for {pattern} with fetch_samples.py')
    return list(zip(keys, paths))


bank = dict(legacy)
bank.update({
    'solo': pit('LLVln*', [69,60,72,64,76,55,67,79]),
    'ob': pit('Oboe*', [70,62,74,65]),
    'cl': pit('DCClar*', [58,62,53,65]),
    'tr': pit('Sum_SH*', [70,57,60,63,74,67]),
    'vc': pit('susvib*', [57,47,60,50,64,53,43,67]),
    'va': pit('ViolaEns*', [69,59,62,52,65,55]),
    'vn': pit('VlnEns*', [83,86,76,79]) + legacy['V'][:3],
    'ct': pit('trem*', [57,47,50,40,53]),
    'pz': pit('pizz*', [57,47,60,50,40,53,43]),
    'sn': pit('snare*', [0,1,2,3]),
    'p': legacy['p'] + pit('KSHarp*', [45,59,72,52,76]),
    # The lowest two modal peaks of a real kettle are not an exact harmonic pair.
    'ti': [(41.49,p) for _,p in legacy['i']] + pit('Timpani*',[46.55,49.18,52.4,54.1]),
})
for rr in '12':
    bank[rr] = legacy[rr] + pit('spic*RR'+rr, [36,40,43])

# pan, width, reverb send, minimum frequency, presence boost in dB
seats = {}
for names, seat in [
    ('b', (.05,.30,.08,31,1)),
    ('c vc ct', (.36,.47,.25,46,2)),
    ('a va', (.21,.44,.28,100,2)),
    ('v V vn r', (-.39,.72,.38,177,.25)),
    ('solo', (-.18,.31,.42,170,-1.6)),
    ('cl l ob o', (.11,.32,.28,118,0)),
    ('h H L N', (-.30,.39,.23,82,1)),
    ('T U t', (.28,.44,.28,63,-1)),
    ('tr Y Z', (.17,.38,.32,150,-2.8)),
    ('p Q', (-.42,.46,.43,54,-1)),
    ('m', (.16,.67,.37,82,3)),
    ('w', (-.12,.67,.43,220,2)),
    ('J K', (-.49,.47,.18,155,2)),
    ('1 2 pz', (.4,.39,.14,54,2)),
    ('d !', (0,.26,.09,27,2)),
    ('ti u i', (-.12,.32,.14,49,1.5)),
    ('sn', (.36,.36,.21,94,1)),
    ('g x @ % &', (.14,.67,.34,63,-1.5))
]:
    for name in names.split():
        seats[name] = seat
short = set('1 2 J K T U L N Y Z ti sn pz p Q d ! x @ % & g'.split())
lead = dict.fromkeys('JK', .083)
lead.update(dict.fromkeys('12', .061))
lead.update(dict.fromkeys('LNTUYZ', .031))
lead.update({'p':.033, 'sn':.024, 'ti':.013, 'x':.073, 'd':.067})


def ease(z):
    return .5 - .5*np.cos(np.pi*np.clip(z,0,1))


@functools.lru_cache(None)
def sample(path):
    return read(path).astype('f')


def tone(x, low, presence, voice, color):
    # Use zero padding to avoid a discontinuity between the start and end.
    count = len(x)
    n = 1 << (count+4095).bit_length()
    f = np.fft.rfftfreq(n,1/R)
    curve = (1 - 1/(1 + (f/low)**6))
    curve *= 10**((presence*np.exp(-.5*((f-3000)/1510)**2)
                    - 1.9*np.exp(-.5*((f-420)/232)**2))/20)
    if low == 31:
        curve *= .21+.79/(1+(f/117)**6)
    if voice:
        curve *= 1 + .42*np.exp(-.5*((f-1350)/470)**2)
    if color:
        # Broad changes to the vowel resonances, with no new pitched source.
        curve *= .51+1.18*np.exp(-.5*((f-815)/196)**2)+.93*np.exp(-.5*((f-1290)/260)**2)
        curve += .6*np.exp(-.5*((f-2820)/455)**2)
    return np.fft.irfft(np.fft.rfft(x, n, axis=0)*curve[:,None],axis=0)[:count].astype('f')


def room(signal, rng):
    # One short hall. Limit each frequency band's gain so long tones keep their color.
    size = 2**18
    hop = size//2
    f = np.fft.rfftfreq(size, 1/R)
    t = np.arange(hop)/R
    out = np.zeros_like(signal)
    for channel in range(2):
        h = 0
        for rt, cutoff, gain in [(3.42,3280,1),(1.66,8800,.34)]:
            noise = rng.normal(size=hop)*ease((t-.027)/.034)*np.exp(-6.908*t/rt)
            h += gain*np.fft.rfft(noise,size)/np.linalg.norm(noise)/(1+(f/cutoff)**4)
        h /= np.maximum(1,abs(h)/1.7)
        for delay, amp in [(.016,.27),(.029,.21),(.05,.13),(.08,.09)]:
            h += amp*np.exp(-2j*np.pi*f*(delay+rng.uniform(-.002,.002)))
        h *= (1-1/(1+(f/195)**4))
        for i in range(0,len(signal),hop):
            x = signal[i:i+hop]
            send = .76*x[:,channel]+.24*x[:,1-channel]
            wet = 1.53*np.fft.irfft(np.fft.rfft(send,size)*h)
            out[i:i+size,channel] += wet[:len(out)-i]
    return out


class Stage:
    def __init__(self, duration=216.6):
        self.dry = np.zeros((round(duration*R),2),'f')
        self.send = np.zeros_like(self.dry)
        self.rng = np.random.default_rng(1648)
        self.log = []

    def play(self,k,n,start,dur,gain,attack=.135,release=.22,shape=0,
             pan=None,send=None,offset=None,bend=0,reverse=False):
        rng = self.rng
        hit = k in short
        voice = k in ('m','w')
        pos,width,depth,low,presence = seats[k]
        choices = bank[k]
        # The G and D recordings have the cleanest fundamental for pedal lines.
        if k == 'b':
            choices = [v for v in choices if v[0] == (31 if n <= 32 else 38)]
            gain *= 1.54
        root, path = min(choices,key=lambda q:abs(q[0]-n))
        x = sample(path)
        if reverse:
            x = x[::-1]
        if k == 'ti' and root<42:
            path = legacy['i'][len(self.log)%2][1]
            x = sample(path)
        if k == 'd' and n==1:
            advance = 0
        else:
            advance = 0 if reverse else lead.get(k,0)
        start_i = max(0,round((start-advance+rng.normal(0,.005 if hit else .013))*R))
        # Correct the median pitch offset of the most exposed recordings.
        cents = {('solo',60):23,('m',47):10,('w',67):-13,('w',72):10,
                 ('w',76):-9,('w',79):-12,('ct',40):-14}.get((k,root), -9 if k=='p' else 0)
        rate = 2**((n-root-cents*.01+rng.normal(0,.016))/12)
        if offset is None:
            # Preserve the bow or tongue onsets except for connected phrases.
            offset = 0 if hit or k in ('tr','H','t','ob','solo') else rng.uniform(.24,1.25)
        count = min(round((dur+advance)*R),int((len(x)-4)/rate),len(self.dry)-start_i)
        assert count > 0
        offset = min(offset, max(0,(len(x)-count*rate-4)/R))
        time = np.arange(count)/R
        u = time/(count/R)
        phase = (offset+rate*time)*R
        if bend:
            phase -= rate*R*.042*bend*.05776*(1-np.exp(-time/.042))
        idx = phase.astype(int)
        y = x[idx]+(x[idx+1]-x[idx])*(phase-idx)[:,None]
        # Give the listener a stable center even with widely spaced microphones.
        mid = y.mean(1)
        side = (y[:,0]-y[:,1])*.5
        if side.std()>mid.std()*1.25:
            mid = mid+.54*side
        y = np.stack([mid+width*side,mid-width*side],1)
        y = tone(y,low,presence,voice,k=="m" and dur<1.1)
        if voice and dur<1.1:
            # An aspirated onset derived from the sample's own high frequencies.
            ln = min(count,4096)
            spec = np.fft.rfft(y[:ln],axis=0)
            f = np.fft.rfftfreq(ln,1/R)[:,None]
            breath = np.fft.irfft(spec*np.exp(1j*rng.uniform(0,6.28,spec.shape))*
                                   (f/1800)**2/(1+(f/4300)**4),ln,axis=0)
            y[:ln] += 1.18*breath*y.std()/(breath.std()+1e-8)*np.exp(-time[:ln,None]/.035)
        rms = np.sqrt(np.mean(y[:count//882*882].reshape(-1,1764)**2,axis=1))
        level = np.max(rms) if hit else .65*np.percentile(rms,78)+.35*np.max(rms)
        if hit and not reverse:
            attack = .002
        env = ease(time/min(attack,dur*.5))*ease((count/R-time)/min(release,dur*.56))
        if not hit:
            env *= np.interp(u,[0,.21,.68,1],[.87-shape,.99-shape*.65,1+shape*.30,.82+shape*.4])
        p = (pos if pan is None else pan)+rng.uniform(-.028,.028)
        if k in ('vn','V','va','vc','H','tr','solo','v','h','ob','cl','l') and dur>1:
            env *= .64+.36*np.sin(u*np.pi)**.78
        y *= np.sqrt([1-p,1+p])*(env*gain*rng.uniform(.967,1.035)/(level+1e-8))[:,None]
        self.dry[start_i:start_i+count]+=y
        self.send[start_i:start_i+count]+=y*(depth if send is None else send)
        self.log.append((round(start,4),k,n,round(count/R,4),round(gain,4),path.as_posix()))

    def sweep(self,k,at,duration,gain,pitch,end_pitch,lo,hi,pan=0,reverse=False,peak=.53,skip=0,index=0):
        """Revoice recorded percussion and bowed gestures with a moving playback rate."""
        path = bank[k][index][1]
        raw = sample(path)
        n = round(duration*R)
        t = np.arange(n)/n
        ratio = 2**((pitch+(end_pitch-pitch)*ease(t))/12)
        idx = np.cumsum(ratio)
        if reverse:
            idx = idx[::-1]
        idx += skip*R
        if idx.max() > len(raw)-2:
            raise ValueError((path,idx.max()/R,len(raw)/R))
        pos = idx.astype(int)
        x = raw[pos]+(raw[pos+1]-raw[pos])*(idx-pos)[:,None]
        f = np.fft.rfftfreq(n,1/R)
        filt = (1-1/(1+(f/lo)**6))/(1+(f/hi)**6)
        x = np.fft.irfft(np.fft.rfft(x,axis=0)*filt[:,None],n,axis=0)
        x *= (ease(t/peak)*ease((1-t)/(1-peak)))[:,None]
        x *= gain/np.max(np.sqrt(np.mean(x[:n//2205*2205].reshape(-1,4410)**2,axis=1))+1e-8)
        x *= np.sqrt([1-pan,1+pan])
        i = round(at*R)
        self.dry[i:i+n]+=x
        self.send[i:i+n]+=x*(.59 if hi>300 else .08)
        self.log.append((at,'sweep-'+k,pitch,duration,gain,path.as_posix()))

    def render(self, name, title):
        with open(name+'-notes.tsv','w',newline='') as fp:
            writer=csv.writer(fp,delimiter='\t')
            writer.writerow(['cue','part','pitch_or_index','seconds','gain','source'])
            writer.writerows(sorted(self.log))
        print(len(self.log),'events',flush=True)
        out = self.dry+room(self.send,self.rng)
        out[:2000]*=ease(np.linspace(0,1,2000))[:,None]
        out[-R:]*=ease(np.linspace(1,0,R))[:,None]
        # Slow gain riding followed by a soft ceiling only on the loudest peaks.
        rms=np.sqrt(np.mean(out.reshape(-1,4410,2)**2,axis=(1,2)))
        sm=np.convolve(rms,np.hanning(25)/12,'same')
        ride=(1+(sm/1.75)**2)**(-.19)
        out*=np.interp(np.arange(len(out))/4410,np.arange(len(sm)),ride)[:,None]
        out*=.93/np.percentile(abs(out),99.985)
        out/=(1+(abs(out)/.89)**8)**.125
        print('5s RMS',np.round(20*np.log10([x.std() for x in np.array_split(out,44)])))
        assert np.isfinite(out).all()
        with wave.open(name+'.wav','wb') as fp:
            fp.setparams((2,3,R,0,'NONE',''))
            for chunk in np.array_split(out,60):
                fp.writeframes(np.rint(chunk*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
        credits = ('Choir adapted from Sonatina Symphonic Orchestra, Mattias Westlund and contributors, '
                   'https://github.com/peastman/sso CC Sampling Plus 1.0 https://creativecommons.org/licenses/sampling+/1.0/')
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-i',name+'.wav',
                        '-metadata','title='+title,'-metadata','comment='+credits,
                        '-b:a','320k',name+'.mp3'],check=True)
