"""Offline checks for the sung phrases and the underlying parts of VII."""
import unittest
import numpy as np

from phrasing import Meter, Musicians, notes
from crown_vii import CALL, ANSWER, BASS, RETURN, CLOSE, LENGTHS, bars
from workbench import Session


class PhrasingTests(unittest.TestCase):
    def test_pressure_articulates_each_bow_without_moving_attacks(self):
        def render(pressure):
            e=Musicians(3,seed=36)
            out=[]
            e.sink=lambda k,i,y,d:out.append((i,y))
            e.phrase('v',float,.3,'C5:.65 B4:.61 A4:.45',.6,curve=[1.,1.],
                     attack=.04,release=.08,link=.07,pressure=pressure)
            return out
        flat=render(None)
        shaped=render([1.,.5,1.])
        self.assertEqual(len(shaped),3)
        for (a,x),(b,y) in zip(flat,shaped):
            self.assertEqual(a,b)
            self.assertEqual(x.shape,y.shape)
            self.assertGreater(np.linalg.norm(x),0.)
            self.assertLess(np.linalg.norm(y),np.linalg.norm(x)*.91)
        # A flat profile must preserve the exact legacy waveform.
        for (_,x),(_,y) in zip(flat,render([1.,1.])):
            np.testing.assert_array_equal(x,y)

    def test_rebow_across_same_pitch_and_stop_at_rest(self):
        e=Musicians(4)
        e.phrase('c',float,.4,'C3:.8 C3:.65 -:.7 C3:.8',.42,
                 link=.09,link_repeats=True,pressure=[.8,1.05,.88])
        first,second,third=e.log
        self.assertAlmostEqual(first[0]+first[3]-second[0],.18,places=3)
        self.assertGreater(third[0]-second[0]-second[3],.4)
        # Allow for the actual release tail, pickup and rounding of the log.
        gap_start=round((second[0]+second[3]+.001)*44100)
        gap_end=round((third[0]-.001)*44100)
        self.assertEqual(abs(e.dry[gap_start:gap_end]).max(),0.)

    def test_invalid_pressure_never_schedules_notes(self):
        e=Musicians(1)
        for p in ([],[1],[-1,1],[1,float('inf')],[[1,1]],[float('nan'),0]):
            with self.assertRaises(ValueError):
                e.phrase('c',float,0,'C3:.3',.2,pressure=p)
        self.assertEqual(e.log,[])

    def test_handoffs(self):
        m=bars(23.45,48.63,*LENGTHS)
        self.assertAlmostEqual(m(48),48.63)
        self.assertLess(m(-1),m(0))
        self.assertGreater(m(48.5),m(48))
        self.assertAlmostEqual(m(1.5),m(0)+.25*(m(6)-m(0)))
        def span(text):
            return sum(d for _,d,_ in notes(text))
        self.assertAlmostEqual(-1+span(CALL+' '+ANSWER),23)
        self.assertAlmostEqual(23+span(RETURN+' '+CLOSE),47.2)
        self.assertAlmostEqual(span(BASS),47.6)

    def test_spelling(self):
        self.assertEqual(notes('E4:2 Eb4:.5 | -:1 D#4:.5:.76',-12),
                         [(52,2,1),(51,.5,1),(0,1,1),(51,.5,.76)])
        for text in ['B4:0','E4:nan','D#4:3:-.3','G4:3:1:2','']:
            with self.assertRaises(ValueError):
                notes(text)
        with self.assertRaises(ValueError):
            Meter(0,(1,-2))

    def test_stable_handoff_and_rest(self):
        e=Musicians(6)
        m=Meter(.4,(3,3))
        session=Session(e)
        session.compare('opening',
             lambda s:s.phrase('c',m,0,'C3:2 -:3 G3:3',.35),
             lambda s:s.phrase('c',m,0,'C3:2 D3:3 G3:3',.35))
        session.commit({'opening':'A'})
        self.assertTrue(np.isfinite(e.dry).all())
        self.assertEqual([row[2] for row in e.log],[48,55])
        self.assertEqual(abs(e.dry[2*44100:2*44100+8820]).max(),0)
        self.assertGreater(e.dry.std(),.001)
        with self.assertRaises(ValueError):
            e.phrase('Q',m,0,'C4:1',.53)


if __name__=='__main__':
    unittest.main()
