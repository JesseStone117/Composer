import numpy as np, wave,pathlib
R=44100
takes={}
def read(p):
 with wave.open(str(p)) as w:
  assert w.getframerate()==R and w.getnchannels()==2
  if w.getsampwidth()==2:return np.frombuffer(w.readframes(w.getnframes()),'<i2').reshape(-1,2)/32768
  a=np.frombuffer(w.readframes(w.getnframes()),np.uint8).reshape(-1,2,3)
  return (a @ np.array([1,256,65536])+8388608)%16777216/8388608-1
for p in pathlib.Path('takes').glob('*.wav'):
 x=read(p)
 k=('b' if p.name.startswith('BK') else 'h' if p.name.startswith('MO') else 'c' if p.name.startswith('sus') else 'a' if p.name.startswith('Viola') else 'v')+p.stem.split('_v1')[0].split('_')[-1]
 takes[k]=x
 if __name__=='__main__':
  y=x[R:4*R].mean(1)
  s=abs(np.fft.rfft(y*np.hanning(len(y))))
  print(k,round(len(x)/R,1),np.round(np.argsort(s)[-3:]/3,1),[round(20*np.log10(np.std(z)+1e-8)) for z in np.array_split(x,round(len(x)/R*2))])
