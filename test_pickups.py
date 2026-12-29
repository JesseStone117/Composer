"""Regression checks for trim points, recorded pickups and attack placement."""
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import numpy as np

from performance import Performance, R

class Pickups(TestCase):
    def event(self, offset, instrument='w', attack=.05, length=.4, cut=.15):
        class Stable:
            def normal(self,*args): return 0.
            def uniform(self,lo,hi): return (lo+hi)*.5
        p=Performance(2)
        p.clock=float
        p.rng=Stable()
        p.library={instrument:[(63,Path('fixture.wav'))]}
        part=[]
        p.sink=lambda k,i,y,send: part.append((i/R,len(y)/R,y))
        # Fixed-amplitude fixture, no pitch change. The measured pickup is
        # supplied separately so this tests scheduling, independent of analysis.
        wave=np.ones((R,2),'f')
        with patch('performance.take',return_value=(wave,1.,cut)):
            p.play(instrument,63,.65,length,1.,offset=offset,attack=attack,
                   arc=(.65,length,[0,1],[1,1]))
        return part[0]

    def test_remaining_lead(self):
        self.assertAlmostEqual(self.event(.10)[0],.60,places=4)
        self.assertAlmostEqual(self.event(.15)[0],.65,places=4)
        self.assertAlmostEqual(self.event(.30)[0],.65,places=4)
        self.assertAlmostEqual(self.event(None)[0],.554,places=4)

    def test_explicit_offset_respects_envelope(self):
        _,_,slow=self.event(.28,attack=.21)
        _,_,fast=self.event(.28,attack=.09)
        self.assertLess(slow[int(R*.1),0],.6*fast[int(R*.1),0])

    def test_offset_near_end_never_rewinds(self):
        t,d,y=self.event(.88)
        self.assertAlmostEqual(t,.65,places=4)
        self.assertAlmostEqual(d,.12,delta=.0003)
        self.assertLess(float(y[-1].max()),1e-5)

    def test_short_notes_use_remaining_pickup(self):
        self.assertAlmostEqual(self.event(.20,'T')[0],.65,places=4)
        self.assertAlmostEqual(self.event(.10,'T')[0],.60,places=4)
        self.assertAlmostEqual(self.event(None,'T')[0],.52,places=4)

    def test_invalid_offsets(self):
        for value in (-1, float('nan'),float('inf'),1.1):
            with self.assertRaises(ValueError): self.event(value)
