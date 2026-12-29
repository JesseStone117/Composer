import imageio_ffmpeg
from chamber import *
import subprocess
N=R*10
t=np.arange(N)/R
def ease(x):return .5-.5*np.cos(np.pi*np.clip(x,0,1))
voices=np.zeros((N,2))
def sing(note,start,end,vol,att,rel,offset=0,openness=.7):
 x=read('choir/chorus-male-'+note+'.wav')
 a,b=round(start*R),round(end*R)
 u=t[a:b]-start
 x=x[round(offset*R):round(offset*R)+len(u)]
 f=np.fft.rfftfreq(len(x),1/R)[:,None]
 dark=np.fft.irfft(np.fft.rfft(x,axis=0)/(1+(f/590)**4),n=len(x),axis=0)
 bright=openness*ease(u/(att+.08))*ease((end-start-u)/rel)
 y=dark+(x-dark)*bright[:,None]
 env=ease(u/att)*ease((end-start-u)/rel)*(.84+.16*np.sin(np.pi*u/(end-start)))
 voices[a:b]+=y*env[:,None]*vol/y.std()
sing('e3',.01,1.87,1,.29,.29,.04,.55)
sing('g3',1.61,2.84,1.04,.24,.22,.37)
sing('e3',2.64,3.49,.87,.18,.24,3.1)
sing('f3',3.30,4.67,1.06,.22,.38,.15,.88)
sing('a3',4.78,5.83,1.09,.2,.21,.01,.96)
sing('g3',5.65,6.69,1.02,.2,.21,3,.77)
sing('d3',6.53,7.15,.85,.15,.21,.21,.48)
sing('e3',6.96,8.72,1,.22,.64,4.13,.46)
sing('b2',.72,3.28,.36,.65,.5,.18,.4)
sing('a2',3.25,5.99,.47,.45,.54,.28,.61)
sing('b2',5.91,8.42,.45,.41,.58,4,.41)
rng=np.random.default_rng(84)
L=2**20
f=np.fft.rfftfreq(L,1/R)
def fft(x):return np.fft.rfft(x,L)
def back(x):return np.fft.irfft(x,L)
choir=np.zeros_like(voices)
for ch in range(2):
 h=0
 for rt,cut,g in [(4.35,1600,1),(2.3,5100,.53)]:
  noise=rng.normal(size=N)*ease((t-.031)/.051)*np.exp(-6.908*t/rt)
  h+=g*fft(noise)/(1+(f/cut)**2)
 h/=np.linalg.norm(back(h))
 x=voices[:,ch]*.83+voices[:,1-ch]*.17
 wet=back(fft(x)*h)[:N]
 eq=(1-1/(1+(f/88)**6))*(.57+.43/(1+(f/2600)**4))
 choir[:,ch]=back(fft(x+.86*wet*x.std()/wet.std())*eq)[:N]
choir*=ease((10-t)/.95)[:,None]
orch=read('Vesper.wav')
ff=imageio_ffmpeg.get_ffmpeg_exe()
for name,amount in [('Vesper-Chant',.92),('Cloister',0)]:
 mix=choir/choir.std()+amount*orch/orch.std()*(.18+.82*ease((t-.61)/3.14))[:,None]
 mix*=.86/abs(mix).max()
 with wave.open(name+'.wav','wb') as w:
  w.setparams((2,3,R,0,'NONE',''))
  w.writeframes(np.rint(mix*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
 subprocess.run([str(ff),'-loglevel','error','-y','-i',name+'.wav','-metadata','title='+name,'-metadata','comment=Male chorus adapted from Sonatina Symphonic Orchestra by Mattias Westlund and contributors, https://github.com/peastman/sso CC Sampling Plus 1.0 https://creativecommons.org/licenses/sampling+/1.0/','-b:a','320k',name+'.mp3'],check=True)
 print(name,read(name+'.wav').shape, np.round(20*np.log10(mix.reshape(10,-1).std(1)),1))
