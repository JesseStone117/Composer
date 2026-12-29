from chamber import *
N=10*R
mix=np.zeros((N,2))
def ease(t):return .5-.5*np.cos(np.pi*np.clip(t,0,1))
def play(k,start,end,level,attack,release,offset=0,shift=0,peak=.55):
 x=takes[k]
 t=np.arange(round((end-start)*R))/R
 pos=(offset+t*2**(shift/12))*R
 assert pos[-1]<len(x)
 y=np.stack([np.interp(pos,np.arange(len(x)),c) for c in x.T],axis=1)
 u=t/(end-start)
 env=ease(t/attack)*ease((end-start-t)/release)*(.72+.28*np.sin(np.pi*(u+.5-peak)))
 pan={'b':.04,'h':-.10,'c':.19,'a':.035,'v':-.23}[k[0]]
 i=round(start*R)
 mix[i:i+len(t)]+=y*env[:,None]*level/np.std(x[R:5*R])*np.sqrt([1-pan,1+pan])

play('bE0',0,8.68,1.18,.43,1.55,1.08)
play('cE1',0,8.59,1.04,.48,1.32,.14)
play('cB1',.04,3.79,.83,.57,.94)
play('aG2',.18,3.86,.64,.79,.86,.54)
play('hD2',.44,3.42,.42,1.35,.82,.32)
play('vC4',.46,3.9,.57,1.68,.82,4.15,-1)
play('cF2',2.87,6.33,.82,.91,.72,.34)
play('aF3',3.1,6.3,.52,1.24,.73,.62)
play('hA2',2.53,6.28,.78,1.57,.91,.44)
play('vC4',3.13,5.25,.81,.88,.68,.67)
play('vA3',4.59,6.72,.91,.84,.72,1.75)
play('cB1',5.73,8.46,.88,.69,1.32,4.06)
play('aG2',5.63,8.43,.72,.79,1.2,3.41)
play('aB2',5.81,8.52,.6,.74,1.3,2.14)
play('hD2',5.65,8.29,.58,.87,1.21,5.15,2)
play('vF#3',5.99,8.66,.87,.73,1.39,2.8)
# diffuse stereo hall, shorter decay at high frequencies
rng=np.random.default_rng(741)
L=2**20
f=np.fft.rfftfreq(L,1/R)
t=np.arange(3*R)/R
def fft(x):return np.fft.rfft(x,L)
def back(x):return np.fft.irfft(x,L)
for ch in range(2):
 h=0
 for rt,cut,g in [(3.85,1700,1),(1.68,6100,.44)]:
  noise=rng.normal(size=len(t))*ease((t-.018)/.045)*np.exp(-6.908*t/rt)
  h+=g*fft(noise)/(1+(f/cut)**2)
 h/=np.linalg.norm(back(h))
 for delay,amp in [(.023,.17),(.036,.13),(.051,.11),(.068,.09)]:
  h+=amp*np.exp(-2j*np.pi*f*(delay+rng.uniform(-.003,.003)))
 dry=fft(mix[:,ch])
 wet=fft(.72*mix[:,ch]+.28*mix[:,1-ch])*h
 eq=(1-1/(1+(f/31)**6))*(.53+.47/(1+(f/2450)**2))/(1+(f/14400)**6)
 mix[:,ch]=back((dry+.72*wet)*eq)[:N]
mix*=ease((N-1-np.arange(N))/R/.84)[:,None]
mix*=.86/abs(mix).max()
with wave.open('Vesper.wav','wb') as w:
 w.setparams((2,3,R,0,'NONE',''))
 w.writeframes(np.rint(mix*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
z=read('Vesper.wav')
print(z.shape,abs(z-mix).max(),np.corrcoef(z.T),np.round(20*np.log10(np.std(z.reshape(20,-1),axis=1)),1))
