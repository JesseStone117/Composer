import tempfile
import unittest
from pathlib import Path

import numpy as np
from mix_automation import MixCurve


class AutomationTests(unittest.TestCase):
    rate = 16000

    def setUp(self):
        self.x = np.random.default_rng(46).normal(0., .08, (32113,2)).astype('f')
        self.half = MixCurve([0], [0], [[[-6.0206,-6.0206,0.]]])

    def test_flat_filter_alignment_and_boundaries(self):
        for n in (0,1,43,2194,8192,32113):
            x = self.x[:n]
            result = self.half.apply(x, self.rate, window=1024)
            np.testing.assert_allclose(result, .5*x, atol=2e-7)
            self.assertFalse(np.shares_memory(result,x))

    def test_stereo_and_timing(self):
        mono = np.tile(self.x[:,0:1], (1,2))
        curve = MixCurve([0,.79,1.21,1.8], [400], [[[0,-6,0]], [[0,-6,0]], [[-6.0206,6,0]], [[-6.0206,6,0]]])
        y = curve.apply(mono,self.rate,window=1024)
        np.testing.assert_allclose(y[:10000],mono[:10000],atol=4e-7)
        np.testing.assert_allclose(y[-10000:],.5*mono[-10000:],atol=4e-7)
        stereo = mono*np.array([1,-1])
        widened = curve.apply(stereo,self.rate,window=1024)
        np.testing.assert_allclose(widened[-10000:],stereo[-10000:]*10**.3,atol=1.2e-6)
        np.testing.assert_allclose(widened.mean(1),0.,atol=1e-8)
        balance = MixCurve([0],[0],[[[0.,0.,12.0412]]])
        y = balance.apply(mono, self.rate)
        np.testing.assert_allclose(y,mono*np.array([.5,2]),atol=1.1e-6)

    def test_band_selectivity_round_trip_and_strength(self):
        t = np.arange(self.rate)/self.rate
        x = np.sin(t[:,None]*2*np.pi*[125,2000])
        g = [0,0,0]
        a = [12.0412,12.0412,0]
        curve = MixCurve([1],[0,250,1200,6000],[[g,g,a,a]])
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'automation.npz'
            curve.save(path)
            restored = MixCurve.load(path)
        y = restored.apply(x,self.rate,window=1024,strength=.5)
        np.testing.assert_allclose(y[1024:-1024], (x*[1,2])[1024:-1024],atol=2e-5)
        np.testing.assert_array_equal(curve.apply(self.x,self.rate,strength=0), self.x)
        np.testing.assert_array_equal(restored.apply(x*0,self.rate),0)

    def test_compact_control_format_is_lossless(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'mix.npz'
            values = np.random.default_rng(4).integers(-2400,2401,(17,9,3)) / 100.
            values[0,0,0] = -80.
            values[1,0,0] = 24.
            curve = MixCurve(np.arange(17),np.arange(9)*40,values)
            curve.save(path,compact=True)
            restored = MixCurve.load(path)
            np.testing.assert_array_equal(restored.gains_db,curve.gains_db)
            np.testing.assert_array_equal(restored.times,curve.times)
            np.testing.assert_array_equal(restored.hz,curve.hz)
            with self.assertRaises(ValueError):
                self.half.save(path,compact=True)
            np.savez(path,times=[0],hz=[1],centidb_deltas=np.zeros((1,1,3)))
            with self.assertRaises(ValueError):
                MixCurve.load(path)

    def test_linked_compact_round_trip(self):
        with tempfile.TemporaryDirectory() as d:
            full, single = Path(d)/'full.npz', Path(d)/'single.npz'
            # Each plane exceeds DEFLATE's 32 KiB lookback, as in a full score.
            grid = np.random.default_rng(3).integers(-650,650,(200,250)) / 100.
            grid[:2,0] = [-80,24]
            curve = MixCurve.linked(np.arange(200)/100, np.arange(250)*32, grid)
            curve.save(full, compact=True)
            curve.save(single, compact=True, linked=True)
            self.assertLess(single.stat().st_size, full.stat().st_size*.65)
            with np.load(single, allow_pickle=False) as data:
                self.assertEqual(data['centidb_deltas'].shape,(2,1,200,250))
            a, b = MixCurve.load(full), MixCurve.load(single)
            for attr in ('times','hz','gains_db'):
                np.testing.assert_array_equal(getattr(curve,attr), getattr(b,attr))
            for linked in (True,False):
                np.testing.assert_array_equal(a.apply(self.x,self.rate,linked=linked),
                                              b.apply(self.x,self.rate,linked=linked))

    def test_linked_render_preserves_channel_relationships(self):
        curve = MixCurve.linked([0,.25,1.7],[100,2000],[[3,-3],[1,4],[-3,0]])
        for n in (0,1,43,512,32113):
            x = self.x[:n]
            for strength in (0.,.67,1.):
                args = dict(window=1024,strength=strength)
                y = curve.apply(x,self.rate,linked=True,**args)
                np.testing.assert_allclose(y,curve.apply(x,self.rate,**args),atol=4e-7)
                self.assertFalse(np.shares_memory(y,x))
        for ratio in (-1,0,1):
            x = self.x[:,:1]*np.array([1,ratio])
            y = curve.apply(x,self.rate,linked=True)
            np.testing.assert_array_equal(y[:,1],ratio*y[:,0])

    def test_reject_invalid_linked_curves(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'mix.npz'
            for gains in ([1,1,.01], [1,1.01,0]):
                curve = MixCurve([0],[0],[[gains]])
                with self.assertRaises(ValueError):
                    curve.apply(self.x,self.rate,linked=True)
                with self.assertRaises(ValueError):
                    curve.save(path,compact=True,linked=True)
            with self.assertRaises(ValueError):
                MixCurve.linked([0],[1],[[[0,0,0]]])
            with self.assertRaises(ValueError):
                self.half.save(path,linked=True)
            with self.assertRaises(ValueError):
                self.half.save(path,compact=True,linked=True)
            np.savez(path,times=[0],hz=[1],centidb_deltas=np.zeros((2,2,1,1),'u1'))
            with self.assertRaises(ValueError):
                MixCurve.load(path)

    def test_invalid_controls(self):
        self.assertFalse(self.half.gains_db.flags.writeable)
        for t,hz,g in [([1,1],[40],np.zeros((2,1,3))),([0],[40,30],np.zeros((1,2,3))),
                      ([0],[1],[0,1,2]),([0],[1],[[[0,np.nan,0]]]),([0],[-1],[[[1,1,1]]]),
                      ([0],[200],[[[30,1,1]]]),([0],[1],[[[0,0,-50]]])]:
            with self.assertRaises(ValueError):
                MixCurve(t,hz,g)
        for kwargs in [{'window':10},{'window':1021},{'strength':-1},{'strength':np.nan}]:
            with self.assertRaises(ValueError):
                self.half.apply(self.x, self.rate, **kwargs)
        for x in (self.x[:,0], self.x.astype('i'), self.x+np.nan):
            with self.assertRaises(ValueError):
                self.half.apply(x, self.rate)
        with self.assertRaises(ValueError):
            MixCurve([0],[19000],[[[0,0,0]]]).apply(self.x, self.rate)


if __name__ == '__main__':
    unittest.main()
