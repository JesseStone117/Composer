"""Offline checks for the sung phrases and the underlying parts of VII."""
import unittest
import numpy as np

from phrasing import Meter, Musicians, notes
from crown_vii import CALL, ANSWER, BASS, RETURN, CLOSE, LENGTHS, bars
from workbench import Session


class PhrasingTests(unittest.TestCase):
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
