from samples import *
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
 pan={'c':.19,'a':.035,'v':-.23}[k[0]]
 i=round(start*R)
 mix[i:i+len(t)]+=y*env[:,None]*level/np.std(x[R:5*R])*np.sqrt([1-pan,1+pan])
# low strings
play('cE1',0,3.58,1,.4,.86)
play('cB1',.14,3.26,.48,.82,.83)
play('cC1',2.58,6.23,.97,.74,.84,.42)
play('cG1',5.37,8.87,1.08,.75,1.46,.12)
play('cD2',5.54,8.65,.63,.68,1.22,.38)
# held inner parts
play('aG2',0,5.88,.48,.67,1.25,.25)
play('aB2',.03,8.74,.61,.82,1.55,.57)
play('aE2',2.42,6.13,.60,.94,.81,.83)
play('vD3',.08,8.68,.46,1.19,1.58,.41)
# high line
play('vF#3',.31,3.43,.8,.94,.54,.58)
play('vF#3',2.89,4.91,.86,.51,.49,3.84,1)
play('vA3',4.39,6.66,.92,.52,.63,1.82)
play('vF#3',6.01,8.92,1,.63,1.63,5.05,1,.38)
# diffuse stereo hall, shorter decay at high frequencies
rng=np.random.default_rng(741)
L=2**20
f=np.fft.rfftfreq(L,1/R)
t=np.arange(3*R)/R
def fft(x):return np.fft.rfft(x,L)
def back(x):return np.fft.irfft(x,L)
for ch in range(2):
 h=0
 for rt,cut,g in [(2.95,1450,1),(1.68,6100,.44)]:
  noise=rng.normal(size=len(t))*ease((t-.018)/.045)*np.exp(-6.908*t/rt)
  h+=g*fft(noise)/(1+(f/cut)**2)
 h/=np.linalg.norm(back(h))
 for delay,amp in [(.023,.17),(.036,.13),(.051,.11),(.068,.09)]:
  h+=amp*np.exp(-2j*np.pi*f*(delay+rng.uniform(-.003,.003)))
 dry=fft(mix[:,ch])
 wet=fft(.72*mix[:,ch]+.28*mix[:,1-ch])*h
 eq=(1-1/(1+(f/46)**6))*(.53+.47/(1+(f/2450)**2))/(1+(f/14400)**6)
 mix[:,ch]=back((dry+.49*wet)*eq)[:N]
mix*=ease((N-1-np.arange(N))/R/.84)[:,None]
mix*=.86/abs(mix).max()
with wave.open('Afterlight.wav','wb') as w:
 w.setparams((2,3,R,0,'NONE',''))
 w.writeframes(np.rint(mix*8388608).astype('<i4').view('u1').reshape(-1,4)[:,:3].tobytes())
z=read('Afterlight.wav')
print(z.shape,abs(z-mix).max(),np.corrcoef(z.T),np.round(20*np.log10(np.std(z.reshape(20,-1),axis=1)),1))
