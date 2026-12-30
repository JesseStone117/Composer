"""Extract independent single vowels from VocalSet long-tone exercises.

Julia Wilkins, Prem Seetharaman, Alison Wahl and Bryan Pardo. CC BY 4.0.
https://zenodo.org/records/1442513 · see web/public/studio/credits.txt
"""
import json
from pathlib import Path
import numpy as np
from orchestra_banks import load, taper, RATE

ART={'straight_a':'Ah','forte_a':'Open ah','forte_e':'Eh','straight_o':'Oh','straight_u':'Oo'}

def track(audio, hop=441):
    h, size = hop, 3072
    x = audio[:,0].astype(np.float64)
    frames = np.lib.stride_tricks.sliding_window_view(x,size)[::h]
    autocorr=[]
    for i in range(0,len(frames),120):
        f = np.fft.rfft(frames[i:i+120]*np.hanning(size),4096)
        autocorr.append(np.fft.irfft(f.real**2+f.imag**2)[:,:590])
    r = np.concatenate(autocorr)
    energy = r[:,0].copy()
    r /= np.maximum(energy[:,None], 1e-12)
    maxima = (r[:,1:-1]>r[:,:-2]) & (r[:,1:-1]>r[:,2:])
    maxima[:,:49]=False
    lag = 1+np.argmax(maxima*r[:,1:-1],axis=1)
    rows = np.arange(len(frames))
    left,peak,right = r[rows,lag-1],r[rows,lag],r[rows,lag+1]
    delta = .5*(left-right)/np.minimum(-1e-9,left-2*peak+right)
    midi = 69+12*np.log2(RATE/(440*np.maximum(1,lag+delta)))
    return (rows*h+size//2)/RATE, midi, energy, peak

def sustained(audio, analysis, root, name):
    t,midi,power,peak=analysis
    in_tune = (np.abs(midi-root)<2.05)&(peak>.53)&(power>max(power)*.0008)
    held = np.convolve(in_tune.astype('f'),np.ones(13),'same')>=8
    edges=np.diff(np.r_[False,held,False].astype(int))
    pairs=list(zip(np.flatnonzero(edges>0),np.flatnonzero(edges<0)))
    if not pairs:return
    a,b=max(pairs,key=lambda p:p[1]-p[0])
    if b-a<114:return
    a+=4
    b=min(a+370,b-6)
    ok=in_tune[a:b]
    idx=np.arange(b-a)
    pitch=np.interp(idx,idx[ok],midi[a:b][ok])
    centre=np.median(pitch)
    if abs(centre-root)>1.3:return
    lo,hi=round(t[a]*RATE),round(t[b-1]*RATE)
    x=audio[lo:hi].copy()
    x[:256]*=np.linspace(0.,1.,256)[:,None]
    taper(x)
    # The mean is separate from the contour. A singer can keep the natural
    # vibrato, or a player can rein it in on a particularly close chord.
    natural=int(round(centre))
    dev=100*(pitch-centre)
    spectrum=abs(np.fft.rfft(x[:,0]*np.hanning(len(x))))**2
    freqs=np.fft.rfftfreq(len(x),1/RATE)
    f=440*2**((centre-69)/12)
    fundamental=np.sum(spectrum[abs(freqs-f)<.09*f])
    art=ART[name.split('_long_')[1]]
    key=name+'_'+str(root)
    return x,dict(root=natural,source=key,singer=name.split('_')[0],art=art,
        onset=0,attack=0,level=round(float(20*np.log10(np.std(x))),3),
        cents=round(float(100*(centre-natural)),2),
        spread=round(float(np.subtract(*np.percentile(dev,[90,10]))/2),2),
        trace=np.clip(np.rint(dev),-195,195).astype(int).tolist(),
        fundamental=round(float(np.sqrt(fundamental/spectrum.sum())),3),
        treble=round(float(10*np.log10(np.sum(spectrum[freqs>2600])/spectrum.sum()+1e-10)),2))

def choir(manifest='players/vowels.json'):
    takes=[]
    sources=json.loads(Path(manifest).read_bytes())
    for path,record in sorted(sources.items()):
        x=load(path,record[-1])
        analysis=track(x)
        for root in [48,60,65,72,77]:
            take=sustained(x,analysis,root,Path(path).stem)
            if take is not None:
                takes.append(take)
    for art in ART.values():
        section=[m for x,m in takes if m['art']==art]
        print(art,len(section),'takes',len({m['singer'] for m in section}),'singers',
              sorted({m['root'] for m in section}))
    return {'choir':takes}

if __name__=='__main__':
    from orchestra_banks import save
    save(choir())
