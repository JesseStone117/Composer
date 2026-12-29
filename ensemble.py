"""Independent players for a handwritten score, without a specific piece’s doubling or tempo."""
from pathlib import Path
import numpy as np
from performance import Performance, CHAIRS, TUNE, bank, short
import rooms

class Ensemble(Performance):
    credits=rooms.CREDITS

    def __init__(self, duration, *, clock=float):
        self.clock=clock
        super().__init__(duration)
        self.voices=np.zeros_like(self.send)
        self.library={key:list(items) for key,items in bank.items()}
        self.counts={}
        def group(k,base,pattern,notes):
            paths=sorted(Path('players').glob(pattern+'.wav'))
            assert len(paths)==len(notes), (pattern,paths)
            self.library[k]=list(zip(notes,paths))
            CHAIRS[k]=CHAIRS[base]
            if base in short:
                short.add(k)
        group('horn','h','MOHorn_sus*',[46,57,60,50])
        group('bone','t','tenortbn_sus*',[46,39,50,53])
        group('flute','l','LDFlute*',[69,72,64])
        group('reed','ob','Oboe*',[70,62,65])
        group('softVc','c','susvib*',[57,60,64,67])
        group('highV','v','VlnEns_sus*',[83,86])
        group('snares','sn','snare*',[0,1,2])
        group('drums','d','bdrum*',[0,1,2])
        group('metal','x','crash*',[0])
        group('edge','x','susp*',[0])
        group('trumpet','tr','Sum_SH*',[70,57,60,63,67])
        for i,parts in enumerate(('1JLT','2KNU'),1):
            for base,pat,notes in zip(parts,['spic*RR','VlnEns_Spic*rr','MOHorn_stac*rr','tenortbn_stac*rr'],
                [[57,47,36,60,50,40,53,43],[69,59,83,72,62,76,66,79],[57,60,50,53],[46,58,41,53]]):
                group('p'+base,base,pat+str(i),notes)
        for k,base,pattern in [('deskV','v','1st-violins-sus'),('deskA','va','violas-sus'),
                ('deskC','c','celli-sus'),('deskB','b','basses-sus'),('principal','vc','cello'),
                ('cor','ob','cor_anglais'),('tenor','m','chorus-male'),('alto','w','chorus-female')]:
            def note(path):
                name=path.stem.split('-')[-1]
                return 12*(int(name[-1])+1)+'c d ef g a b'.index(name[0])+int('#' in name)
            group(k,base,pattern+'-*',[note(p) for p in sorted(Path('players').glob(pattern+'-*.wav'))])
        self.library['c']+=self.library['softVc']
        self.library['v']+=bank['V'][3:]+self.library['highV']
        self.library['m']+=self.library['tenor']
        self.library['w']+=self.library['alto']
        TUNE.update({('m',46):12,('m',49):9,('m',51):-5,('m',54):8,('w',75):11,
                     ('w',78):8,('w',73):10,('w',68):6,('deskV',76):-6})

    def room_bus(self,part):
        return self.voices if part in ('m','w') else self.send

    def mixdown(self,dry,send):
        return rooms.mix(dry,send,self.voices)
