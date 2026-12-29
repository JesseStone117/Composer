"""Exercise bow articulation without an installed instrument bank."""
from pathlib import Path
import tempfile
import unittest

import numpy as np
from bowing import bowing
from instrument_rack import InstrumentRack


class BowTests(unittest.TestCase):
    rate = 12000
    def setUp(self):
        t = np.arange(2*self.rate) / self.rate
        self.fixture = np.column_stack([np.sin(t*2*np.pi*f) for f in (180,3200)]).astype('f')

    def test_motion_follows_speed_above_split(self):
        y = bowing(self.fixture, self.rate, hz=12., jitter=0., depth_db=4.,
                   body=0., split_hz=850., alternate=0.)
        env = np.std(y.reshape(200, -1, 2), axis=1)
        self.assertGreater(env[:,1].std(), 8.*env[:,0].std())
        match = np.abs(np.fft.rfft(env[:,1]))
        self.assertEqual(1+np.argmax(match[1:]), 24)
        np.testing.assert_allclose(y[[0,-1]], self.fixture[[0,-1]], atol=1e-6)

    def test_reproducible_stereo_and_no_change_to_take(self):
        paired = np.tile(self.fixture[:,0:1], (1,2))
        saved = paired.copy()
        a = bowing(paired, self.rate, end_hz=16., seed=2)
        b = bowing(paired, self.rate, end_hz=16., seed=2)
        c = bowing(paired, self.rate, end_hz=16., seed=4)
        np.testing.assert_array_equal(a,b)
        np.testing.assert_array_equal(a[:,0],a[:,1])
        np.testing.assert_array_equal(paired,saved)
        self.assertGreater(np.std(a-c), .01)
        for n in (0,1,2,12,30,len(a)):
            out = bowing(paired[:n], self.rate, depth_db=0.)
            np.testing.assert_array_equal(out, paired[:n])
            self.assertFalse(np.shares_memory(out, paired))

    def test_rack_round_trip_and_bounds(self):
        class Engine:
            library = {'ct': [(48, Path('sample.wav'))]}
        rack = InstrumentRack(Engine(), self.rate)
        for invalid in (3., {'hz': 0}, {'depth_db': 13}, {'end_hz': np.inf},
                        {'jitter': np.nan}, {'body': -1}, {'seed': True},
                        {'alternate': .9}, {'split_hz': 6000}, {'wobble': 1}):
            with self.assertRaises(ValueError):
                rack.set('ct', bowing=invalid)
        settings = dict(hz=11., body=.4, seed=32, end_hz=13.25)
        rack.set('ct', bowing=settings)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/'desk.json'
            rack.save(p)
            rack.clear()
            rack.load(p)
        patch = rack.resolve('ct',48,0.,Path('sample.wav'))
        at,a,send = rack.apply(patch,500,self.fixture,.3)
        self.assertEqual((at, send), (500,.3))
        np.testing.assert_array_equal(a, bowing(self.fixture, self.rate, **settings))

if __name__ == '__main__':
    unittest.main()
