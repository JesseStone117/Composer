import tempfile
import subprocess
import imageio_ffmpeg
import unittest
import wave
from pathlib import Path

import numpy as np

from mastering import export_master, measure_file, prepare_master


class MasteringTests(unittest.TestCase):
    rate = 44100
    def setUp(self):
        t = np.arange(100029)/self.rate
        self.audio = np.sin(t[:,None]*2*np.pi*[440.,660.])*.1
        self.audio[:50000] *= .1

    def test_static_gain_and_ceiling(self):
        x = self.audio
        y = prepare_master(x, self.rate, gain_db=30, ceiling_db=-6, fade_in=0., fade_out=0.)
        self.assertAlmostEqual(float(abs(y).max()),10**(-6/20),places=6)
        np.testing.assert_allclose(y, x*(10**(-6/20)/.1), atol=3e-6)
        np.testing.assert_array_equal(prepare_master(x,self.rate,fade_in=0,fade_out=0),x.astype('f'))
        for kwargs in [{'duration': 4},{'duration':0.},{'duration':np.nan},
                       {'gain_db':np.inf},{'ceiling_db':1},{'fade_in':-1}]:
            with self.assertRaises(ValueError):
                prepare_master(x,self.rate,**kwargs)
        for invalid in [x*0,x+np.nan,x[:,0],x[:0]]:
            with self.assertRaises(ValueError):
                prepare_master(invalid,self.rate)

    def test_sample_count_credits_and_mp3_decoding(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/'Test mix'
            wav,mp3 = export_master(p, self.audio, self.rate, 'Test mix', 'Credited',
                                    duration=1.8793, gain_db=2.34)
            with wave.open(str(wav),'rb') as rd:
                self.assertEqual(rd.getnframes(),round(1.8793*self.rate))
                self.assertEqual((rd.getnchannels(),rd.getsampwidth(),rd.getframerate()),(2,3,self.rate))
            self.assertIn(b'Credited',wav.read_bytes())
            self.assertIn(b'Credited',mp3.read_bytes())
            a,b = map(measure_file,[wav,mp3])
            self.assertAlmostEqual(a['lufs'],b['lufs'],delta=.6)
            self.assertLess(a['true_peak_db'],-13.)
            self.assertLess(b['true_peak_db'],-13.)

    def test_mp3_rate_change_rounds_to_nearest_frame(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/'Delivery'
            with self.assertRaises(ValueError):
                export_master(p,self.audio,self.rate,'Test','Credits',mp3_rate=49000)
            self.assertFalse(p.with_suffix('.wav').exists())
            # Rounding up here would cause the encoder to add a short extra packet.
            samples = 7409
            wav,mp3 = export_master(p,self.audio[:samples],self.rate,'Test','Credits',mp3_rate=48000)
            with wave.open(str(wav)) as rd:
                self.assertEqual((rd.getframerate(),rd.getnframes()),(self.rate,samples))
            data = subprocess.check_output([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-i',
                                            str(mp3),'-ac','1','-f','s16le','-'])
            self.assertEqual(len(data)//2, round(samples * 48000 / self.rate))

    def test_local_peak_control_is_linked_and_does_not_flatten_quiet_sections(self):
        x = np.full((5009,2), [.12,-.06])
        x[[0,823,844,3062,-1]] = [2.,-1.]
        y = prepare_master(x,self.rate,ceiling_db=-9.,peak_release=.015,fade_in=0,fade_out=0)
        np.testing.assert_array_equal(y[1600:2400],x[1600:2400].astype('f'))
        np.testing.assert_allclose(y[:,0],-2*y[:,1])
        self.assertAlmostEqual(float(abs(y).max()),10**(-9/20),places=6)
        with self.assertRaises(ValueError):
            prepare_master(x,self.rate,peak_release=-1)


if __name__=='__main__':
    unittest.main()
