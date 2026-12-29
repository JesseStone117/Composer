"""The Hollow Crown VII. A lament in six, for the Composer players."""
import numpy as np
import argparse
import subprocess
import imageio_ffmpeg
from phrasing import Musicians, Meter
from performance import R
from workbench import audition
import rooms

CALL='B4:1:.76 | C5:1.5 G4:.5:.85 F#4:2 B4:2:1.08 | E4:3.5:.84'
ANSWER='-:.9 F#4:.6:.66 G4:1:.79 | E5:2.75:.88 D5:1.25 B4:2 | C5:1.5 B4:.5 A4:1 F#4:2'
RETURN='B4:1:.75 | C5:1.5 G4:.5 F#4:2 B4:2 | E4:2 G4:1 A4:3'
CLOSE='G4:1.5 F#4:.5 E4:1.5 D#4:2.5:.81 | E4:5.2'
BASS='E3:4 B2:2 | C3:5 E3:1 | G3:2.75 F#3:1.25 E3:2 | D3:4 B2:2 | C3:5 B2:1 | A2:4 E3:2 | B2:3.5 F#3:2.5 | E3:5.6'
LENGTHS=(2.96,3.02,2.8,3.18,2.92,2.86,3.42,3.58)

def duet(e,m,k='v',g=.59):
    e.phrase(k,m,-1,CALL+' '+ANSWER,g,pan=-.19,send=.48,link=.107,
        curve=[.43,.86,.93,.67,.48,.77,1.05,.79,.54])
    e.phrase(k,m,23,RETURN+' '+CLOSE,g,pan=-.19,send=.48,link=.112,
             curve=[.39,.92,.74,.63,1.03,.86,.67,.51,.17])
    e.phrase('c',m,0,BASS,.314,pan=.22,send=.42,attack=.42,release=.91,link=.18,
             curve=[.48,.79,.72,.92,.72,.85,.78,.71,.28])

def study():
    e=Band(28)
    duet(e,Meter(1.44,LENGTHS))
    audition('Crown-VII-Duet.mp3',[rooms.mix(e.dry,e.send,e.voices)],rooms.CREDITS)

def bars(start, end, *weights):
    return Meter(start,tuple(np.array(weights)*(end-start)/sum(weights)))


def harp(e,m,at,pattern,gain=.38):
    for t,p,g in pattern:
        e.play('p',p,m(at+t),5.47,gain*g,pan=-.32,send=.62,release=2.59)


def light(e,t,p,g):
    e.play('p',p-12,t,5.81,.72*g,release=2.42,pan=-.14,send=.63)
    e.play('Q',p,t+.02,6.34,.116*g,release=2.95,pan=.24,send=.87)


def opening(e):
    m=bars(1,23.45,3.85,3.62,3.83,3.56,3.82,3.77)
    q=e.phrase
    light(e,m(0),83,.34)
    light(e,m(3.25),84,.21)
    q('v',m,2,'B4:10',.119,attack=2.23,release=2.68,send=.88,pan=.14)
    q('c',m,4,'E3:8 D3:5 C3:6',.26,attack=1.68,release=1.29,link=.28,
      curve=(.21,.68,.8,.91,.47))
    harp(e,m,9,[(0,55,.9),(1.55,54,.83),(5,47,.96)],.27)
    q('flute',m,11,'B4:1 C5:1.5 G4:.5 F#4:3.5',.26,attack=.39,release=.77,
      curve=(.28,.68,.96,.63,.18),send=.73,pan=-.18)
    q('b',m,16,'C2:7 B1:9',.46,attack=1.45,release=1.88,link=.33,
      curve=(.31,.68,.85,1.08,.24))
    q('ct',m,21,'B2:9',.11,attack=1.6,release=1.3)
    e.resonance('!',0,11.23,10.52,.29,-13,.42,33,112,0,.61)
    e.play('g',-5,m(24),7.91,.37,release=4.2)
    e.play('drums',1,m(24.2),4.66,1.01,release=3.18)
    q('h',m,25,'F#3:4 E3:1.6 D#3:4.3',.26,attack=.78,release=.98,pan=.1,send=.59)
    q('r',m,29,'B4:8',.16,attack=1.41,release=1.52,pan=-.41)


def statement(e):
    m=bars(23.45,48.63,*LENGTHS)
    duet(e,m,'v',.55)
    # When the lower line turns upwards the bass carries on down.
    harp(e,m,0,[(0,40,1),(.47,47,.66)],.34)
    e.phrase('b',m,11.7,'G2:5.8 F#2:6.5 E2:6',.37,attack=.89,link=.21,release=1.39)
    e.phrase('a',m,17.73,'A3:4.2 B3:2 E4:6.1',.205,attack=.68,release=1.47,pan=.04)
    harp(e,m,24,[(0,48,.9),(.21,55,.71),(1.87,59,.73)],.28)
    e.phrase('h',m,29.5,'C4:6.5 B3:6',.29,attack=1.21,release=1.08,link=.29,pan=-.25)
    e.phrase('b',m,30,'A1:6 B1:6 E2:8',.56,attack=.64,release=1.95,link=.24,
             curve=(.41,.89,.72,1.07,.57))
    e.play('@',-1,m(34.72),6.58,.203,release=2.28,pan=.55)
    # The choir moves in while the last violin pitch is still present.
    e.phrase('w',m,41.4,'B4:8',.39,attack=1.24,release=1.55,send=.73)
    e.play('drums',0,m(42),3.47,.94,release=1.95)


def ascent(e):
    m=bars(48.63,70.8,2.81,2.71,2.6,2.83,2.64,2.41,2.65,3.39)
    q=e.phrase
    # A second melody rises over the first one's descent.
    q('va',m,-1,'G3:1 | A3:3 B3:1 C4:2 | E4:3 D4:1 C4:2 | B3:4 G3:2 | A3:3 F#3:3',.47,
      curve=(.47,.89,1.04,.79,.83,.44),pan=.11,link=.17)
    q('c',m,0,'F#3:6 E3:6 D3:6 C3:3 B2:3',.51,attack=.48,link=.28,release=.67)
    q('v',m,4.4,'E4:1.6 | G4:4 A4:2 | B4:3 A4:1 G4:2 | E4:3 F#4:3',.42,
      attack=.71,release=.57,pan=-.31)
    harp(e,m,6,[(0,48,.83),(1.41,55,.74),(3.85,59,.74)],.31)
    q('b',m,12,'G1:6 A1:3 B1:3 C2:6',.53,attack=.85,release=.84,link=.28)
    q('m',m,19,'E3:2 D#3:3 | E3:5 G3:1 | F#3:4 D3:2 | E3:7.5',.62,
      attack=.56,send=.77,curve=(.41,.74,.79,.62,1.1,.37))
    q('vn',m,23,CALL+' -:2.5',.59,link=.14,pan=-.28,curve=(.46,.83,1.15,.78,.61,.27))
    q('b',m,30,'D2:6 E2:7 C2:5',.74,attack=.35,link=.22,release=.96)
    q('c',m,24,'C3:4 G3:2 | D3:3 A3:3 | B3:4 G3:3 E3:5',.48,link=.2)
    # Dissonant ninth suspended through the bar line, resolving after the bass.
    q('w',m,32,'A4:2 B4:2 | F#5:2.5 E5:3.5 | D5:1 B4:4.6',.87,
      curve=(.21,.69,1,.88,.58,.15),send=.78,attack=.63,link=.21,release=1.39)
    q('v',m,34,'B4:1 C5:1 G5:4 F#5:2 E5:5.6',.47,attack=.46,link=.16,release=1.23)
    e.play('@',0,m(28),6.97,.389,pan=.49,release=2.78)
    e.play('d',1,m(36),4.36,1.66,release=2.67)
    e.play('g',-3,m(36.2),7.61,.49,release=3.84)


def shadow(e):
    m=bars(70.8,98.65,3.85,3.46,3.64,3.43,3.14,3.14,3.22,3.65)
    q=e.phrase
    # One borrowed chord changes the colour of the opening semitone.
    q('b',m,-1,'C2:6 Bb1:7 A1:6',.48,attack=.94,link=.29,release=1.74)
    q('c',m,0,'E3:3 F3:3 D3:3.5 C3:2.5 C#3:3 E3:3',.44,attack=.74,release=1.14)
    q('m',m,1,'G3:4.5 -:1.5 F3:3.5 E3:1.5',.28,attack=.79,release=1.21,send=.79)
    e.resonance('g',1,70.8,7.46,.23,-5,1.1,107,1480,.47,.52)
    harp(e,m,11.8,[(0,45,.72),(.32,52,.53),(2.2,57,.71),(4.73,64,.51)],.368)
    q('flute',m,12,'E5:3.5 C#5:1.5 D5:1 | A4:3 F4:2 E4:1 | D4:5',.42,
      attack=.65,release=1.15,send=.64,curve=(.31,.92,.75,.82,.44,.16))
    q('a',m,17,'A3:7 B3:5 C4:4',.31,attack=.92,link=.29,release=1.18)
    q('c',m,17.5,'D3:5.5 E3:1 F3:4 G3:2 E3:6',.47,link=.16,attack=.67)
    q('v',m,22,'F4:1 G4:1 | A4:2 B4:1 C5:2.5 A4:.5 | G4:3 F4:1 E4:2 | F#4:5',.58,
      curve=(.29,.78,1.07,.66,.77,.52,.35),attack=.48)
    q('b',m,23.8,'D2:6.2 C2:6 B1:6 E2:7.2',.68,attack=.82,release=1.72,link=.29)
    q('horn',m,29,'G3:1 C4:3 B3:1 G3:2 | F#3:4 D#3:2 | E3:5',.57,
      attack=.32,link=.17,release=.79,curve=(.48,.91,.61,.73,1.02,.32))
    q('r',m,33,'B4:8.5',.36,attack=1.68,release=.86)
    q('w',m,35,'C5:2 B4:2 A4:3 G4:5.3',.47,attack=.66,release=1.29,send=.74)
    e.play('ti',47,m(36),2.61,.82,release=1.05)
    e.play('ti',42,m(39),2,.51,release=1)
    e.play('!',-2,m(40.3),4.58,1.24,release=2.73)
    e.play('metal',0,m(42),4.73,.34,release=2.6)
    e.play('g',-7,m(42),7.67,.48,release=3.31)


def first(e):
    opening(e)
    statement(e)
    ascent(e)
    shadow(e)


def undercurrent(e):
    m=bars(98.65,112.35,3.95,3.58,3.43,3.04)
    q=e.phrase
    # Let the pulse be heard in an empty register before the voices return.
    q('c',m,-2,'B2:8 C3:3 B2:3 A2:3 F#2:3 B2:5.6',.39,
      attack=.89,link=.26,curve=(.68,.51,.37,.64,.8,.98,.47))
    light(e,m(1.5),83,.185)
    q('r',m,2,'B4:10',.149,attack=1.79,release=2.2,pan=.32,send=.73)
    q('a',m,6,'E4:5 D#4:3 F#4:3 B3:4.3',.24,attack=.71,release=1.19)
    q('b',m,12,'A1:6 B1:5.8',.47,attack=1.31)
    for beat,n,g in [(12,45,.43),(15,52,.32),(17.5,54,.28),(18,47,.54),(21,54,.51),(22.5,47,.43)]:
        e.play('pz',n,m(beat),1.28,g,release=.61)
    q('m',m,16,'F#3:2 B2:5.4',.4,attack=.53,release=.67,send=.72)
    e.play('@',0,m(16),5.82,.34,release=1.86,pan=-.41)


def steps(e,m,bar,root,other,gain,pattern):
    """Handwritten accents, shared pulse. Vary which bow gets the offbeat."""
    t=bar*6
    for j,(beat,up,weight) in enumerate(pattern):
        n=(root,other)[up]
        part=('p1','p2')[(j+bar)%2] if weight<.88 else ('1','2')[(bar+j)%2]
        e.play(part,n,m(t+beat),.58,gain*weight,release=.29,pan=.31,send=.29)


def procession(e):
    m=bars(112.35,136.72,3.52,3.24,3.1,3.02,2.91,2.83,2.79,2.96)
    q=e.phrase
    # Two unequal groups. The choir carries one syllable across the join.
    q('b',m,0,'E2:6 D2:6 C2:6 B1:5.5',.49,attack=.31,release=.65,link=.19)
    q('m',m,-.52,'B2:.52 E3:3 -:1.5 F#3:1.5 | G3:2.25 F#3:3.25',.62,
      curve=(.49,1.08,.73,.59,1.05,.39),send=.75,attack=.16)
    q('w',m,2.4,'B4:3.6 A4:3 -:1.5 D5:1.5 | E5:3 B4:2 C5:1 | B4:4.7',.59,
      curve=(.49,.71,.52,.91,1,.62,.38),attack=.24,send=.74)
    q('m',m,12,'E3:2 G3:2 E3:1 -:1 | D#3:3 F#3:2',.54,send=.71,attack=.19)
    q('horn',m,10,'A3:2 | G3:4 E3:2 | F#3:3 B3:2',.45,attack=.26,pan=-.32)
    q('v',m,17,'B4:1 D#5:3 C5:1.5 B4:1.5 | G4:3 F#4:1 E4:2',.49,
      curve=(.4,.92,.84,.61,.47,.18))
    down=[(0,0,1),(2,1,.69),(3,0,.89),(4.5,1,.61)]
    reply=[(0,0,.97),(1.5,0,.58),(2.5,1,.73),(4,0,.93),(5,1,.72)]
    roots=[(40,47),(38,45),(36,43),(47,54),(40,47),(43,50),(45,52),(41,48)]
    for j,(r,f) in enumerate(roots):
        pattern=down if j in (0,2,4) else reply
        if j==0:
            pattern=[(0,0,.84),(3,1,.61),(4.5,1,.44)]
        if j==3:
            pattern=[(0,0,1),(2,1,.7),(3,0,1),(4,1,.62),(5,0,.81),(5.5,1,.61)]
        if j==7:
            pattern=[(0,0,1),(1,1,.59),(2,0,.89),(3,1,.68),(4,0,.82)]
        steps(e,m,j,r,f,.88+j*.036,pattern)
        if j not in (1,3,5):
            e.play('ti',r,m(6*j),1.68,1.04+j*.067,release=.92)
        if j in (0,4,7):
            e.play('d',1 if j<7 else 2,m(6*j),2.74,1.65+j*.14,release=1.71)
        if j in (1,3,6):
            e.play('ti',f,m(j*6+3),1.14,.78+j*.037,release=.66)
    q('b',m,24,'E1:6 G1:6 A1:6 F1:5.4',.74,attack=.32,link=.26)
    q('vn',m,23,CALL+' '+ANSWER,.81,attack=.17,link=.128,pan=-.31,
      curve=(.68,.96,.84,.52,.44,1.12,.97,.76,.39))
    q('horn',m,23.7,'E3:3.3 B3:3 | G3:2 B3:2 D4:2 | C4:5.5',.58,pan=-.17,
      curve=(.64,1,.68,.41,.86,.42))
    q('m',m,31,'D3:2 E3:3 | A3:3 E3:2 -:1 | F3:4.5',.69,attack=.29,send=.72)
    q('w',m,35,'C5:1 E5:4 D5:1 C5:1 A4:4.6',.65,attack=.23,send=.74)
    q('bone',m,41.8,'F2:4.5',.58,attack=.53,release=.49)
    e.play('metal',0,m(24),4.69,.45,release=2.6)
    e.play('!',-1,m(43),3.17,1.57,release=2.1)
    e.play('g',-5,m(42),6.31,.78,release=3.71)


def fall(e):
    m=bars(136.72,161.12,3.51,3.27,3.09,3.05,2.94,2.82,2.75,2.97)
    q=e.phrase
    # A quiet restatement of the first interval. The downbeat comes late.
    q('a',m,-.51,'B3:2.51 C4:1.5 G3:1.5',.38,attack=.26,release=.51,pan=.16)
    q('b',m,-1,'B1:6.2',.49,attack=.41,release=.81)
    q('ct',m,1,'F#3:4.45',.29,attack=1.07,release=.36)
    e.resonance('!',0,m(0),5.56,.71,-11,.27,35,160,0,.72)
    e.play('d',2,m(6),3.84,2.81,release=2.6)
    e.play('x',0,m(6),4.26,.81,release=2.46,pan=.36)
    e.play('g',-5,m(6),6.41,.83,release=3.13)
    q('b',m,6,'E1:6 C2:6 D2:6 G1:6 A1:6 B1:6 E2:7',.97,attack=.16,release=1.96,
      curve=(1.13,.78,.94,.81,.86,1.12,.95,.34),link=.16)
    q('bone',m,6,'E2:3 B2:3 | C3:3 G2:2 -:1 | D3:3 A2:2',.48,attack=.21,
      curve=(1.02,.69,.94,.56,.71,.33))
    q('m',m,6,'E3:3.5 -:1 B2:1.5 | C3:4 E3:2 | F#3:3 A3:2 -:1 | B3:3 G3:3',.93,
      attack=.125,release=.42,send=.69,curve=(1.14,.53,.78,1.08,.64,.92,.98,.43))
    q('w',m,9,'B4:3 | C5:1.5 G4:.5 F#4:2 B4:2 | A4:4 F#4:2 | G4:3 B4:2.7',.91,
      attack=.18,release=.47,link=.15,send=.69,curve=(.37,.81,.95,.74,.52,1,.62))
    q('vn',m,11,'G4:1 | E5:3 D5:1 C5:2 | F#5:3 E5:1 D5:2 | B4:3 D5:1 G5:2 | E5:4.1',.78,
      link=.16,pan=-.35,curve=(.33,.82,.63,.94,.71,1,.64,.24))
    q('horn',m,22,'A3:2 | B3:4 D4:2 | C4:3 B3:2 A3:1 | F#3:3 D#3:2',.62,
      attack=.18,pan=-.29,curve=(.31,.84,.9,1.02,.69,.41))
    # Bring the pulse forward, then let the high voices sing through it.
    for j,(root,fifth) in enumerate([(40,47),(36,43),(38,45),(43,50),(45,52),(47,54)],1):
        steps(e,m,j,root,fifth,.98,
              [(0,0,1),(1.5,1,.62),(3,0,.95),(4,1,.6),(5,0,.79)] if j%2
              else [(0,0,.94),(1,1,.59),(2,0,.76),(3.5,1,.72),(4,0,.89)])
        e.play('ti',root,m(j*6),1.58,1.47,release=.81)
        if j in (1,3,5,6):
            e.play('ti',fifth,m(j*6+3),1.36,1.24,release=.69)
        if j in (1,4,6):
            e.play('d',1,m(j*6+3),1.73,1.39,release=.96)
    q('m',m,30,'A3:3 E3:2 -:1 | F#3:2 D#3:2 B2:2 | E3:4',.92,attack=.23,send=.73)
    q('w',m,29,'B4:1 | C5:3 E5:3 | D#5:4 B4:2 | E5:5.1',.96,attack=.18,link=.15,
      send=.74,curve=(.39,.94,.74,1.06,1.14,.82,.26))
    q('r',m,34,'F#5:7.7',.39,attack=1.27,release=.48)
    q('vn',m,35,'F#5:1 | G5:2 F#5:1 D#5:1 B4:2 | E5:8.5',.82,
      attack=.19,release=2.86,curve=(.41,.97,1.12,.88,.61,.19))
    e.play('@',0,m(34),5.74,.57,release=1.94)
    e.play('!',0,m(40.1),3.76,1.97,release=2.28)
    e.play('d',2,m(42),3.43,2.93,release=2.51)
    e.play('metal',0,m(42),4.47,.68,release=2.58)
    e.play('g',-6,m(42),6.66,.69,release=3.88)
    q('c',m,42,'B2:11.4',.475,attack=.23,release=2.81)


def home(e):
    q=e.phrase
    m=bars(161.12,188.36,3.61,3.64,3.8,3.82,3.24,3.07,2.86,3.2)
    # The bell only strikes once here. The reply is the cellist's.
    light(e,m(3.2),83,.275)
    q('a',m,1,'G3:10.5',.19,attack=2.02,release=1.76,send=.73)
    q('c',m,6,'B3:1.5 C4:2 G3:1 F#3:4 -:2.5 B3:1.5 E3:5',.441,link=.166,
      curve=(.29,.78,.9,.6,.42,.75,.31),attack=.48,release=.91,pan=.09)
    harp(e,m,7.41,[(0,48,.86),(.5,55,.62),(4.76,50,.66),(6.06,57,.47)],.38)
    q('v',m,10,'D4:4 E4:3 B3:6.5',.191,attack=1.38,link=.28,release=1.92)
    # First hint of major. Opposite motion around the held B.
    q('b',m,15.8,'G1:9.2 A1:5 B1:6 C2:6.2',.426,attack=1.37,link=.28,
      curve=(.24,.71,.57,.79,.82,.54),release=1.41)
    q('a',m,20.3,'B3:3.7 C4:2 E4:4 F#4:3 D4:3 E4:6',.269,pan=.32,attack=.66,link=.188)
    q('flute',m,22.1,'F#4:.8 G4:1.1 | E5:3 D5:1 B4:2 | A4:3 F#4:2.35',.42,link=.136,
      pan=-.11,send=.57,attack=.3,release=1.05,curve=(.32,.8,1.06,.72,.49,.16))
    harp(e,m,24,[(0,45,1),(.47,52,.78),(2.47,59,.55)],.29)
    q('c',m,30,'F#3:3 B2:3 | C3:4 G3:2 | A3:3 F#3:2 D#3:1',.378,link=.19,attack=.37)
    q('v',m,35,'B4:1 | C5:1.5 G4:.5 F#4:2 B4:2 | A4:2 G4:1 F#4:2.4',
      .53,link=.112,curve=(.3,.78,.61,.83,.92,.44))
    q('h',m,41,'E3:1 | F#3:3 B3:3.3',.342,attack=.68,link=.22,pan=-.23)
    q('b',m,42,'B1:5.9',.533,attack=.42,release=.74)

    m=bars(188.36,215.93,3.33,3.25,3.03,3.05,2.96,3.24,3.55,5.16)
    # G major opens where the minor would have been. In the fourth bar
    # the cello and viola lower E to E flat over a held C.
    q('v',m,-.68,'G4:.68:.65 | B4:3.5 A4:1.5 G4:1 | D5:4 B4:1 A4:1 | G4:2 B4:1 E5:3 | D5:3 C5:2 B4:1',
      .592,pan=-.29,link=.187,curve=(.48,.81,.69,.98,.59,.92,1.03,.62,.43))
    q('c',m,0,'G3:6 | F#3:4 D3:2 | E3:6 | Eb3:4 F3:2',.447,link=.19,attack=.43,release=.72)
    q('b',m,0,'G1:6 D2:6 C2:11.6',.47,attack=1.28,link=.32,
      curve=(.56,.83,.8,.87,.61))
    q('a',m,4,'D4:2 F#4:3 A4:3 G4:5 E4:1 Eb4:5.5',.274,pan=.26,link=.22,attack=.67,release=.89)
    harp(e,m,0,[(0,43,1),(.31,50,.69),(1.34,59,.45)],.38)
    q('w',m,10,'A4:2 G4:3.5 B4:2.5 C5:4 G4:2',.385,send=.83,attack=1.05,link=.22,
      curve=(.17,.51,.81,.93,.59,.32))
    # The second answer is a sixth above its pickup again. Hold the ninth
    # through the arrival, then leave the last step to a quieter bow.
    q('vn',m,23,'B4:1 | G5:3 F#5:1 E5:2 | C5:1.5 B4:.5 A4:2 E5:2 | D#5:2.5 B4:1.5 F#5:2 | E5:5.38',
      .733,pan=-.31,attack=.32,link=.184,release=1.86,
      curve=(.22,.92,1.11,.86,.61,.89,.74,.93,.53,.09))
    q('c',m,24,'E3:4 G3:2 | A3:2 E3:4 | F#3:3 D#3:3 | E3:5.66',.5,link=.227,release=1.83)
    q('b',m,24,'C2:6 A1:6 B1:6 E2:4.79',.51,link=.33,attack=.65,release=2.17)
    q('h',m,23.7,'G3:4.3 B3:2 | C4:3 A3:3 | B3:3 F#3:3 | G3:4.38',.415,
      pan=-.16,send=.58,attack=.68,link=.17,release=1.86,curve=(.47,.94,.77,.61,.86,.17))
    q('a',m,25,'E4:3 G4:2 | E4:3 C4:3 | B3:4 A3:2 | B3:4.77',.34,link=.24,
      pan=.29,release=1.86)
    harp(e,m,24,[(0,48,1),(.24,55,.65),(.56,64,.62)],.389)
    # A low pluck on the return, without a cymbal, swell or new choir.
    harp(e,m,42,[(0,40,.88),(.52,47,.56),(1.09,59,.4)],.26)


class Band(Musicians):
    def choose(self,k,n):
        # Keep the quieter double bass takes across the break between strings.
        if k=='b' and n<34:
            return next(pair for pair in self.library[k] if pair[0]==34)
        return super().choose(k,n)

    def place(self,k,i,y,depth):
        # Preserve bow movement and soften hard upper partials. Let the
        # recorded room carry a larger share of the sustained upper parts.
        if k in ('v','vn','a','va','w','m','c','flute','horn','h'):
            fraction={'vn':.41,'v':.36,'c':.23,'m':.24,'w':.29}.get(k,.21)
            smooth=np.hanning(19).astype('f')
            smooth/=smooth.sum()
            for channel in range(2):
                x=y[:,channel]
                if len(x)>=len(smooth):
                    x+=fraction*(np.convolve(x,smooth,'same')-x)
            if k in ('v','vn','m','w'):
                depth*=1.17
        super().place(k,i,y,depth)

    def mixdown(self,dry,send):
        mix=super().mixdown(dry,send)
        # Reduce the combined low end of basses, timpani and drum only
        # during the procession and battle. Keep the cello return untouched.
        section=mix[109*R:162*R]
        if len(section):
            filtered=subprocess.check_output([
                imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-f','f32le','-ar',str(R),
                '-ac','2','-i','-','-af','bass=f=125:g=-4:width_type=q:w=0.71',
                '-f','f32le','-'],input=section.astype('<f4').tobytes())
            lean=np.frombuffer(filtered,'<f4').reshape(section.shape)
            weight=np.interp(109+np.arange(len(section))/R,
                             [109,115,130,137,142,158,162],[0,.32,.44,.65,1,1,0])
            section+=(lean-section)*weight[:,None]
        # A slow ride with space for the natural dynamics between downbeats.
        points=[(0,1.1),(17,.89),(22,1.13),(34,1.14),(48,1.01),(66,.96),(73,1.08),
                (82,1.19),(92,.95),(100,1.18),(114,1.08),(131,1.04),(138,1.01),(141,.97),
                (147,.8),(153,.85),(157,1.07),(161,1.01),(169,1.27),(181,1.15),
                (189,1.02),(202,1.04),(210,.99),(215,1.18)]
        for i in range(0,len(mix),R):
            y=mix[i:i+R]
            time=(i+np.arange(len(y)))/R
            side=(y[:,0]-y[:,1])*.5
            amount=np.interp(time,[0,38,80,102,113,143,157,172,199,216],
                                  [.11,.17,.18,.23,-.08,-.07,.03,.23,.21,.19])
            y[:,0]+=side*amount
            y[:,1]-=side*amount
            y*=np.interp(time,*zip(*points))[:,None]
        return mix


def score(e):
    first(e)
    undercurrent(e)
    procession(e)
    fall(e)
    home(e)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--duet',action='store_true')
    if parser.parse_args().duet:
        study()
    else:
        e=Band(216.6)
        score(e)
        name='Hollow-Crown-VII'
        title='The Hollow Crown VII — A Lament in Six'
        e.render(name,title)
        rooms.tag_wave(name+'.wav',title)
