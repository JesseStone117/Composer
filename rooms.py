"""Stereo convolution paths for the Usina del Arte hall and St Albans Lady Chapel."""
from pathlib import Path
import subprocess
import imageio_ffmpeg
import numpy as np
from performance import R, ease, bell_curve

CREDITS = (
    'Orchestral samples from VSCO 2 CE (CC0) and Sonatina Symphonic Orchestra '
    'by Mattias Westlund and contributors (arranged and edited notes, '
    'https://github.com/peastman/sso CC Sampling Plus 1.0 https://creativecommons.org/licenses/sampling+/1.0/). '
    'Trimmed, filtered and resampled OpenAIR responses used for convolution '
    '(CC BY 4.0 https://creativecommons.org/licenses/by/4.0/). '
    'Usina del Arte Symphony Hall, www.untref.edu.ar, Leandro Rodiño, Alejandro Bidondo, Nahuel Cacavelos '
    'https://webfiles.york.ac.uk/OPENAIR/IRs/usina-del-arte-symphony-hall/ . '
    'Lady Chapel, St Albans Cathedral, www.openairlib.net, Audiolab, University of York, '
    'Marcin Gorzel, Gavin Kearney, Aglaia Foteinou, Sorrel Hoare and Simon Shelley '
    'https://webfiles.york.ac.uk/OPENAIR/IRs/lady-chapel-st-albans-cathedral/ .'
)
SIZE=2**18
HOP=SIZE//2
F=np.fft.rfftfreq(SIZE,1/R)

def response(stem,delay,bottom,top,level):
    path=Path('players')/(stem+'.wav')
    data=subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-i',str(path),
                                  '-ar',str(R),'-ac','2','-f','f32le','-'])
    raw=np.frombuffer(data,'<f4').reshape(-1,2)
    # Remove the measured direct arrival. The players already supply that signal.
    direct=abs(raw).max(1).argmax()
    start=round(delay*R)
    x=raw[direct:direct+HOP-start]
    t=np.arange(len(x))/R
    w=ease((t-.002)/.009)*ease((t[-1]-t)/.137)
    h=np.zeros((HOP,2))
    h[start:start+len(x)]=x*w[:,None]
    spec=np.fft.rfft(h,SIZE,axis=0)
    # Broad spectral correction keeps the room's colour while containing strong modes.
    bins=np.geomspace(42,18000,30)
    power=np.mean(abs(spec)**2,axis=1)
    rms=np.sqrt([np.mean(power[(F>b*.79)&(F<b*1.26)]) for b in bins])
    curve=np.interp(F,bins,rms)
    band=np.median(rms[(bins>380)&(bins<3200)])
    spec *= (level/band * (band/np.maximum(.16*band,curve))**.72 /
             np.sqrt((1+(bottom/(F+.01))**6)*(1+(F/top)**6)))[:,None]
    spec/=np.maximum(1,abs(spec)/(level*2.65))
    return spec

def low_reflections(audio,amount=.3,*,low=48,high=190):
    """Return a stereo mix with a measured low-register room return.

    Use the recorded difference between the two ears to add lateral energy.
    The centre signal is unchanged. The band limits are in Hz. The amount
    controls the return gain, not the direct level or the sub-bass level.
    """
    if (audio.ndim!=2 or audio.shape[1]!=2 or audio.dtype.kind!='f' or
        not np.isfinite(audio).all() or not 0<=amount<=1 or not 25<=low<high<=500):
        raise ValueError('Expected finite stereo audio, gain 0–1 and a band within 25–500 Hz')
    result=audio.copy()
    if not len(audio) or amount==0:return result
    ir=response('usina_main_s1_p2',.026,28,620,1.)
    side=(ir[:,0]-ir[:,1])*.5
    # Reduce the influence of strong room modes. Preserve relative timing
    # and avoid large boosts at the nulls of the stereo response.
    slope=1/np.sqrt((1+(low/(F+.01))**10)*(1+(F/high)**10))
    transfer=side/np.sqrt(.14**2+abs(side)**2)*slope
    # Keep convolution causal and shorter than the overlap-add padding.
    taps=np.fft.irfft(transfer,SIZE)[:HOP]
    taps[:512]*=ease(np.linspace(0,1,512))
    taps[-2048:]*=ease(np.linspace(1,0,2048))
    transfer=np.fft.rfft(taps,SIZE)*amount
    for i in range(0,len(audio),HOP):
        mid=audio[i:i+HOP].mean(axis=1)
        wet=np.fft.irfft(np.fft.rfft(mid,SIZE)*transfer,SIZE)
        n=min(SIZE,len(audio)-i)
        result[i:i+n,0]+=wet[:n]
        result[i:i+n,1]-=wet[:n]
    return result

def mix(dry,orchestra,voices):
    left=response('usina_main_s1_p2',.012,154,10400,1.03)
    right=response('usina_main_s2_p3',.016,154,10400,1.03)
    chapel=response('stalbans_a_ortf',.027,216,7350,1.10)
    # Two stage positions for the instruments. The more distant choir also feeds the hall.
    eq=10**((-3.45*bell_curve(F,550,.67)-1.25*bell_curve(F,195,.57)
             +1.52*bell_curve(F,7160,.88)+1.27*bell_curve(F,66,.65))/20)
    result=np.zeros_like(dry)
    for i in range(0,len(dry),HOP):
        span=slice(i,i+HOP)
        front=np.fft.rfft(dry[span],SIZE,axis=0)
        choir=np.fft.rfft(voices[span],SIZE,axis=0)
        hall=np.fft.rfft(orchestra[span],SIZE,axis=0)+.29*choir
        for c in range(2):
            side=hall[:,0]*left[:,c]*(.93 if c==0 else .53)
            side+=hall[:,1]*right[:,c]*(.53 if c==0 else .93)
            side+=chapel[:,c]*(.84*choir[:,c]+.27*choir[:,1-c])
            block=np.fft.irfft((front[:,c]+side)*eq,SIZE)
            length=min(len(result)-i,SIZE-1024)
            result[i:i+length,c]+=block[:length]
            if i:
                result[i-1024:i,c]+=block[-1024:]
    return result

def tag_wave(filename,title,credits=CREDITS):
    """Embed the recording attributions with the uncompressed master."""
    def chunk(tag,data):
        return tag+len(data).to_bytes(4,'little')+data+(b'\0' if len(data)%2 else b'')
    with open(filename,'r+b') as fp:
        assert fp.read(4)==b'RIFF'
        fp.seek(0,2)
        fp.write(chunk(b'LIST',b'INFO'+chunk(b'INAM',title.encode()+b'\0')+
                       chunk(b'ICMT',credits.encode()+b'\0')))
        length=fp.tell()
        fp.seek(4)
        fp.write((length-8).to_bytes(4,'little'))
