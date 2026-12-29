import imageio_ffmpeg
from chamber import *
import subprocess,re,functools
rng=np.random.default_rng(934)
N=round(216.6*R)
mix=np.zeros((N,2),'f')
bank={}
def register(k,pattern,notes,folder='abbey'):
 files=sorted(pathlib.Path(folder).glob(pattern+'.wav'))
 assert len(files)==len(notes),(k,files)
 bank[k]=list(zip(notes,files))
register('b','BKC*',[34,38,31])
bank['b'].append((28,next(pathlib.Path('takes').glob('BK*'))))
register('c','sus*',[47,36,50,40,53,43],'takes')
register('a','Viola*',[69,59,62,52,65,55],'takes')
register('v','Vln*',[69,59,72,62,66],'takes')
register('V','VlnEns_sus*',[69,72,62,76,79])
register('r','VlnEns_Trem*',[69,72,62])
register('h','MO*',[57,50],'takes')
register('H','MO*',[57,60,50,53,43])
register('t','tenor*',[46,50,41,53])
register('m','chorus*',[45,57,47,59,48,60,50,52,53,43,55],'choir')
register('w','chorus*',[69,72,76,67])
register('l','LD*',[69,60])
register('o','PS*',[55])
register('p','KS*',[69,48,38,62,55])
for i in '12':register(i,'spic*RR'+i,[57,47,60,50,53])
register('d','bdrum*',[0,1,2])
register('g','gong*',[1,0])
register('x','crash*',[0])
register('i','Timpani1*',[0,1])
register('u','Timpani2*',[0])
@functools.lru_cache(None)
def source(path):
 x=read(path).astype('f')
 rms=np.sqrt(np.mean(x[:len(x)//2205*2205].reshape(-1,4410)**2,axis=1))
 return x,np.max(rms),np.percentile(rms,70)
def ease(x):return .5-.5*np.cos(np.pi*np.clip(x,0,1))
events=[]
def note(k,n,s,d,g,att=.35,rel=.46,shape=0):
 hit=k in 'dgxi12pJKLNTUYZQ!@%&'
 root,path=min(bank[k],key=lambda q:abs(q[0]-n))
 x,pk,avg=source(path)
 rate=2**((n-root+rng.normal(0,.022 if not hit else .044))/12)
 if k in 'di':rate*=rng.uniform(.92,1.015)
 start=max(0,round((s+rng.normal(0,.008 if hit else .022))*R))
 dur=min(round(d*R),N-start,int((len(x)-3)/rate))
 offset=0 if hit else rng.uniform(0,min(.95,max(0,(len(x)-dur*rate-3)/R)))
 pos=np.arange(dur)*rate+offset*R
 idx=pos.astype(int)
 y=x[idx]+(x[idx+1]-x[idx])*(pos-idx)[:,None]
 if k in 'mw' and d<1.3:
  # Color the choral onset from the vowel itself, then taper into a darker release.
  freq=np.fft.rfftfreq(dur,1/R)[:,None]
  spec=np.fft.rfft(y,axis=0)
  bright=np.fft.irfft(spec*(1+1.12*np.exp(-((freq-1400)/820)**2)),dur,axis=0)
  dark=np.fft.irfft(spec/(1+(freq/760)**4),dur,axis=0)
  open_time=rng.uniform(.055,.125)
  aperture=ease(np.arange(dur)/R/open_time)*ease(np.arange(dur)[::-1]/R/(d*.47))
  y=dark+(bright-dark)*aperture[:,None]
  breath=np.fft.irfft(spec*np.exp(1j*rng.uniform(-np.pi,np.pi,spec.shape))*(freq/2100)**2/(1+(freq/3500)**5),dur,axis=0)
  y+=breath*(.185*avg/max(breath.std(),1e-8))*np.exp(-np.arange(dur)[:,None]/(R*.038))
 t=np.arange(dur)/R
 if hit:att=.002
 env=ease(t/min(att,d*.46))*ease((dur/R-t)/min(rel,d*.48))
 if not hit:env*=np.interp(t/d,[0,.32,.72,1],[.82-shape,.94-.55*shape,1+.43*shape,.78+shape])
 pan={'J':-.27,'K':-.29,'N':-.17,'L':-.2,'Y':.17,'Z':.14,'Q':-.32,'v':-.32,'V':-.26,'a':.12,'c':.26,'b':.09,'t':.2,'h':-.18,'H':-.16,'p':-.32,'o':.21,'l':-.15,'1':.23,'2':.23,'w':-.13}.get(k,0)+rng.uniform(-.055,.055)
 mix[start:start+dur]+=y*(env*g*rng.uniform(.94,1.055)/(pk if hit else .77*avg+.23*pk))[:,None]*np.sqrt([1-pan,1+pan])
 events.append((s,k,n,d,g,path.name))

for rr,keys in zip('12',['JLTY','KNUZ']):
 for key,pattern,roots in zip(keys,['VlnEns','MOHorn','tenortbn','Sum_SH'],[[69,59,72,62,76,66,79],[46,57,60,50,53],[46,58,41,53],[70,60,63,65,67]]):
  register(key,pattern+'*rr'+rr,roots,'vault')
register('Q','glock*',[84,96,79],'vault')
register('!','bdrum*',[0],'vault')
register('@','susp_hit*',[0],'vault')
register('%','susp_FX*',[0],'vault')
register('&','gong_scrape*',[0],'vault')
bank['w']+=list(zip([71,74,77,79],sorted(pathlib.Path('vault').glob('chorus*'))))
def finish():
 np.savetxt('The-Hollow-Crown-notes.tsv',sorted(events),fmt='%s',delimiter='\t',header='seconds section midi_or_hit duration gain sample')
 print(len(events),'events',flush=True)
 L=2**19
 block=L//2
 f=np.fft.rfftfreq(L,1/R)
 t=np.arange(block)/R
 out=np.zeros_like(mix)
 for ch in range(2):
  h=0
  for rt,cut,g in [(4.2,1650,1),(2.26,5700,.53)]:
   noise=rng.normal(size=block)*ease((t-.021)/.05)*np.exp(-6.908*t/rt)
   h+=g*np.fft.rfft(noise,L)/(1+(f/cut)**2)
  h/=np.linalg.norm(np.fft.irfft(h))
  for delay,amp in [(.025,.16),(.041,.13),(.069,.11)]:
   h+=amp*np.exp(-2j*np.pi*f*(delay+rng.uniform(-.004,.004)))
  eq=(1-1/(1+(f/32)**6))*(.78+.22/(1+(f/2900)**2))/(1+(f/14900)**6)
  for i in range(0,N,block):
   x=mix[i:i+block]
   z=np.fft.rfft(x[:,ch],L)+.56*h*np.fft.rfft(.76*x[:,ch]+.24*x[:,1-ch],L)
   out[i:i+L,ch]+=np.fft.irfft(z*eq)[:N-i]
 out[-R*2:]*=ease(np.linspace(1,0,2*R))[:,None]
 out[:2000]*=ease(np.linspace(0,1,2000))[:,None]
 rms=np.sqrt(np.mean(out.reshape(-1,4410,2)**2,axis=(1,2)))
 sm=np.convolve(rms,np.hanning(41)/20,'same')
 out*=np.interp(np.arange(N)/4410,np.arange(len(sm)),(1+(sm/1.65)**2)**(-.21))[:,None]
 out=.88*np.tanh(out/np.percentile(abs(out),99.996)*1.28)
 print('dB',np.round(20*np.log10([x.std() for x in np.array_split(out,44)])))
 with wave.open('The-Hollow-Crown.wav','wb') as w:
  w.setparams((2,3,R,0,'NONE',''))
  for a in np.array_split(out,50):w.writeframes(np.rint(a*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
 ff=str(imageio_ffmpeg.get_ffmpeg_exe())
 subprocess.run([ff,'-v','error','-y','-i','The-Hollow-Crown.wav','-metadata','title=The-Hollow-Crown','-metadata','comment=Chorus adapted from Sonatina Symphonic Orchestra by Mattias Westlund and contributors, https://github.com/peastman/sso CC Sampling Plus 1.0 https://creativecommons.org/licenses/sampling+/1.0/','-b:a','320k','The-Hollow-Crown.mp3'],check=True)
