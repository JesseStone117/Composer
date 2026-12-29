import unittest
import numpy as np
from unittest.mock import patch
from pathlib import Path

from phrasing import Musicians
from performance import R, take, bank, CHAIRS

class InstrumentTests(unittest.TestCase):
    def test_no_cross_session_contamination(self):
        count=sum(map(len,bank.values()))
        a,b=Musicians(1),Musicians(1)
        self.assertEqual(count,sum(map(len,bank.values())))
        self.assertEqual(a.library,b.library)
        self.assertFalse(set(a.library)-set(CHAIRS))
        a.instruments.set('*',db=-6)
        self.assertFalse(b.instruments.rules)

    def test_precise_target_and_restoration(self):
        e=Musicians(1)
        rack=e.instruments
        name=e.choose('c',50)[1]
        rack.set('c',pitches=[50],during=[.25,.45],source=name.name,db=-4)
        for p,t in [(48,.26),(50,.24),(50,.45)]:
            self.assertEqual(rack.resolve('c',p,t,name),{})
        self.assertEqual(rack.resolve('c',50,.28,Path('else.wav')),{})
        with self.assertRaises(RuntimeError):
            with rack.use('c',db=-1,room=.3):
                self.assertEqual(rack.resolve('c',50,.25,name),dict(db=-1,room=.3))
                raise RuntimeError
        self.assertEqual(rack.resolve('c',50,.26,name),dict(db=-4))
        for kwargs in [dict(db=float('nan')),dict(width=4),dict(cents=2222),dict(during=[0,0]),
                       dict(curve=[1]),dict(prepare={'unknown':1}),dict(source='absent')]:
            with self.assertRaises(ValueError):rack.set('m',**kwargs)
        with self.assertRaises(ValueError):rack.set('absent',db=0)

    def test_patch_roundtrip(self):
        a,b=Musicians(1),Musicians(1)
        a.instruments.set('v',eq=[[600,-2,1]],prepare=dict(start=.05))
        with patch.object(Path,'write_text') as save:
            a.instruments.save('patch.json')
        with patch.object(Path,'read_text',return_value=save.call_args.args[0]):
            b.instruments.load('patch.json')
        self.assertEqual(a.instruments.rules,b.instruments.rules)

    def test_gain_and_room_on_all_paths(self):
        a,b=Musicians(3),Musicians(3)
        b.instruments.set('*',db=-6,room=0,delay_ms=10)
        for player in (a,b):
            player.play('J',65,.22,.3,.5)
            player.phrase('m',float,.81,'C3:.57',.5)
            player.resonance('!',0,1.8,.61,.2,0,.16,49,165,.1)
        self.assertEqual(len(a.log),3)
        self.assertTrue(a.send.any() and a.voices.any())
        self.assertFalse(b.send.any() or b.voices.any())
        np.testing.assert_allclose(b.dry[441:],a.dry[:-441]*10**(-6/20),atol=1e-6)

    def test_prepare_before_pitch_and_no_source_mutation(self):
        a,b=Musicians(2),Musicians(2)
        path=a.choose('c',50)[1]
        x=take('c',path)[0]
        before=x.copy()
        b.instruments.set('c',prepare=dict(start=.08,stop=.48,sustain=[.1,.34,.52,.055]),
                          cents=1200,eq=[(131,-.75,.9)])
        for engine in (a,b):engine.play('c',50,.32,1.19,.45)
        self.assertAlmostEqual(b.log[0][3],.46,places=3)
        self.assertGreater(a.log[0][3],1.0)
        self.assertTrue(np.isfinite(b.dry).all() and b.dry.any())
        np.testing.assert_array_equal(x,before)

if __name__=='__main__':unittest.main()
