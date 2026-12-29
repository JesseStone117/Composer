from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np
from instrument_rack import attack_frame
from performance import Performance, R


class AttackClockTests(unittest.TestCase):
    def test_threshold_and_last_partial_block(self):
        a=np.zeros((1605,2), 'f')
        a[320:400,0]=.05
        a[1600:,1]=1
        self.assertEqual(attack_frame(a,8000,-14),1600)
        self.assertEqual(attack_frame(a,8000,-35),320)
        self.assertIsNone(attack_frame(a*0,8000))
        self.assertIsNone(attack_frame(a[:0],8000))
        for threshold in [0, np.nan, -50, -np.inf, True]:
            with self.assertRaises(ValueError):
                attack_frame(a,8000,threshold)

    def test_attack_follows_cue_after_pitch_crop_and_jitter(self):
        e=Performance(2.)
        e.clock=lambda t:t*.9
        e.library={'p': [(60,Path('pluck.wav'))]}
        e.instruments.set('p',sync_attack_db=-14,delay_ms=7)
        calls=[]
        e.sink=lambda k,i,y,depth:calls.append((i,y))
        take=np.zeros((R,2),dtype='f')
        take[round(.157*R):]=.64
        with patch('performance.take',return_value=(take,.35,.157)):
            for n in [60,62,66,65,60]:
                e.play('p',n,.5,.48,.48,offset=.03)
        for at,wave in calls:
            self.assertEqual(at+attack_frame(wave,R,-14),round(.45*R)+round(.007*R))
            self.assertLess(at,round(.41*R))
        self.assertEqual(len(calls),5)

    def test_sync_is_opt_in_and_silence_keeps_its_time(self):
        e=Performance(.1)
        x=np.zeros((160,2),'f')
        self.assertEqual(e.instruments.apply({'sync_attack_db':-11},5,x,.2,cue=49)[0],5)
        self.assertEqual(e.instruments.apply({'db':-1},5,x+1.,.2,cue=49)[0],5)
        with self.assertRaises(ValueError):
            e.instruments.set('*',sync_attack_db=-72)


if __name__=='__main__':
    unittest.main()
