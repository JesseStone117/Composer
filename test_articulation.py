"""End-to-end checks for the note joins and separate choir lanes."""
import csv
from pathlib import Path
import tempfile
import unittest

import numpy as np

from bow_transfer import transfer, check_transfer
from vocal_take import sing
from orchestra_score import orchestra
from phrasing import Musicians
from performance import R
from parts_midi import export_parts
from test_parts_midi import verify


class SingerTests(unittest.TestCase):
    def setUp(self):
        self.sr = 16000
        t = np.arange(2*self.sr)/self.sr
        self.note = (.29*np.sin(2*np.pi*440*t)).astype('f')

    def test_preserves_attack_and_release_skips_middle(self):
        x = self.note.copy()
        x[6500:24500] = 0
        x[-5000:] *= .37
        a = sing(x,self.sr,69,69,.42,start=.02,release=1.97,join=.5)
        self.assertEqual(a.shape, (6720,))
        self.assertGreater(a[350:1800].std(),.18)
        self.assertLess(a[-1700:-350].std(),.085)
        self.assertGreater(a[-1700:-350].std(),.06)
        self.assertLess(abs(np.diff(a)).max(),.065)
        self.assertEqual(a[0],0.)
        self.assertEqual(a[-1],0.)

    def test_tail_at_last_frame_and_off_center_join(self):
        before = self.note.copy()
        kw = dict(start=.005,release=2.,blend=.021,join=.48,cents=(3.,-4.,9.))
        x = sing(self.note,self.sr,69,72,.278,**kw)
        y = sing(self.note,self.sr,69,72,.278,**kw)
        np.testing.assert_array_equal(before,self.note)
        np.testing.assert_array_equal(x,y)
        self.assertEqual(len(x),round(.278*self.sr))
        self.assertTrue(np.isfinite(x).all())

    def test_trace_relaxes_the_sample_motion_instead_of_adding_vibrato(self):
        # The source was recorded 50 cents sharp.
        y = np.sin(2*np.pi*440*2**(50/1200)*np.arange(2*self.sr)/self.sr)
        trace = [(0.,50.),(2.,50.)]
        dry = sing(y,self.sr,69,69,1.,start=.125,trace=trace)
        steered = sing(y,self.sr,69,69,1.,start=.125,trace=trace,retain=0.)
        self.assertEqual(np.argmax(abs(np.fft.rfft(dry))),453)
        self.assertEqual(np.argmax(abs(np.fft.rfft(steered))),440)

    def test_join_does_not_cancel_out_of_phase_vowels(self):
        y = sing(self.note,self.sr,69,69,.36,start=.15,release=1.607,join=.62)
        start = round(.36*.62*self.sr)
        self.assertGreater(y[start-100:start+100].std(),.181)
        self.assertLess(abs(y).max(),.31)

    def test_reject_invalid_source_or_trace(self):
        for kw in (dict(start=-1.),dict(start=1.99),dict(start=.1,retain=-1.),
                   dict(start=.1,trace=[(.1,0),(.1,-1)]),dict(start=.3,release=.2),
                   dict(start=.1,cents=(0,np.inf)),dict(start=.1,pressure=[])):
            with self.subTest(kw=kw), self.assertRaises(ValueError):
                sing(self.note,self.sr,69,69,.3,**kw)
        with self.assertRaises(ValueError):
            sing(self.note[:,None],self.sr,69,69,.1,start=.1)


class BowTests(unittest.TestCase):
    def setUp(self):
        t=np.arange(4410)/R
        self.left=np.column_stack([np.sin(2*np.pi*350*t)]*2).astype('f')
        self.right=np.column_stack([np.sin(2*np.pi*550*t)]*2).astype('f')
        self.left*=np.cos(np.linspace(0,np.pi/2,len(t)))[:,None]
        self.right*=np.sin(np.linspace(0,np.pi/2,len(t)))[:,None]

    def test_pressure_compensates_a_bump_in_the_sum(self):
        curve=(1+.5*np.sin(np.linspace(0,np.pi,len(self.left)))**2)[:,None]
        a,b=self.left*curve,self.right*curve
        x,y=transfer(a,b,R,7,settle=.94,reach_cents=0.)
        self.assertLess((x+y)[1850:2550].std(),(a+b)[1850:2550].std()*.89)
        np.testing.assert_equal(a[[0,-1]],x[[0,-1]])
        np.testing.assert_equal(b[[0,-1]],y[[0,-1]])

    def test_silence_and_same_note_do_not_invent_a_slide(self):
        a=np.zeros_like(self.left)
        x,y=transfer(a,a,R,0,reach_cents=60.)
        self.assertFalse(x.any() or y.any())
        u,v=transfer(self.left,self.right,R,0,settle=0.,reach_cents=60.)
        np.testing.assert_equal(u,self.left)
        np.testing.assert_equal(v,self.right)

    def test_never_mutates_stereo_frames(self):
        a,b=self.left.copy(),self.right.copy()
        l,r=transfer(a,b,R,-3,reach_cents=29.,center=.4,contact=.71)
        self.assertEqual((l.dtype,l.shape),(a.dtype,a.shape))
        np.testing.assert_equal(a,self.left)
        np.testing.assert_equal(b,self.right)
        self.assertGreater(np.max(abs(l-a)),.01)
        self.assertGreater(np.max(abs(r-b)),.01)
        np.testing.assert_equal(l[:,0],l[:,1])

    def test_phrase_keeps_clock_rest_and_separate_players(self):
        def play(control):
            e=Musicians(3.,seed=22)
            out=[]
            e.sink=lambda k,i,y,d:out.append((i,y.copy()))
            e.phrase('vn',float,.35,'C5:.55 Db5:.53 -:.49 A4:.52',.3,
                     handoff=control,link=.09,release=.12)
            return e.log,out
        plain,raw=play(None)
        revised,output=play(dict(center=.39,reach_cents=15.,lift_db=-.49))
        self.assertEqual(plain,revised)
        self.assertEqual(len(output),3)
        self.assertEqual([n for n,y in output],[n for n,y in raw])
        np.testing.assert_array_equal(output[2][1],raw[2][1])
        self.assertGreater(np.max(abs(output[0][1]-raw[0][1])),1e-6)
        self.assertGreater(np.max(abs(output[1][1]-raw[1][1])),1e-6)
        self.assertLess(output[1][0]+len(output[1][1]),output[2][0])

    def test_bad_options_and_unmatched_overlap(self):
        for kw in (dict(pressure=23),dict(center=0.),dict(settle=True),dict(contact=float('nan'))):
            with self.assertRaises(ValueError):
                check_transfer(kw)
        with self.assertRaises(ValueError):
            transfer(self.left,self.right[:-1],R,0)


class DeskTests(unittest.TestCase):
    def test_divided_voices_export_independently(self):
        with tempfile.TemporaryDirectory() as folder:
            base=Path(folder)/'score'
            with base.with_suffix('.tsv').open('w',newline='') as f:
                w=csv.writer(f,delimiter='\t')
                w.writerow(['cue','part','pitch_or_index','seconds','gain','source'])
                for part in ['w','sop1','sop2','sop3','sop4','mezzo','m','chorTen','chorBass']:
                    w.writerow([.085,part,71,.371,.06,'test.wav'])
            lanes=orchestra(base.with_suffix('.tsv'),1.5)
            self.assertEqual(len(lanes),9)
            self.assertEqual(len({a['id'] for a in lanes}),9)
            doc={'title':'Voices','duration':1.5,'orchestra':lanes,
                 'notes':[{'t':.085,'p':71,'part':'Choir','d':.371}], 'sections':[]}
            paths=export_parts(doc,base)
            verify(doc,paths)


if __name__=='__main__':
    unittest.main()
