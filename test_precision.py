"""Cross-check Studio's precision inserts against the original general EQ.

Only window dimensions, routing flags and channel counts come from the
workload. Both renderers receive the same newly generated noise and controls.
Run python -B test_precision.py --report for measurements for every stage.
"""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np

from mix_automation import MixCurve

ROOT = Path(__file__).resolve().parent
WORKLOAD = json.loads((ROOT/'web/map-workload.json').read_text('utf8'))
RATE = 44100
JS = """
import {readFileSync} from 'node:fs'
import {stage} from './web/public/studio/score.js'
import {mixStage} from './web/public/studio/console.js'
import {createMatrix,stamp} from './web/public/studio/matrix.js'
const {stages,audio}=JSON.parse(readFileSync(0,'utf8'))
const data=Buffer.from(audio,'base64')
const z=new Float32Array(data.buffer,data.byteOffset,data.byteLength/4)
const n=z.length/2,raw=[z.slice(0,n),z.slice(n)]
let chain=raw.map(x=>x.slice())
for(const payload of stages){
  const {times,hz,values}=payload.map
  const m=createMatrix(times.length,hz.length,values.length/(times.length*hz.length))
  m.hz.set(hz);m.times.set(times)
  for(let i=0;i<values.length;i++)m.units[i]=Math.round(values[i]*100)
  const matrix=await stamp(m.buffer)
  const assets={matrices:new Map([[matrix.id,m.buffer]])}
  const spec=stage({...payload,map:undefined,matrix},n/44100)
  const signal=raw.map(x=>x.slice())
  for(const x of [signal,chain]){
    const report=mixStage(x,spec,0,assets)
    if(!report.frames||!report.peak)throw Error('Inactive stage')
    for(const track of x)process.stdout.write(Buffer.from(track.buffer))
  }
}
"""


def calibration():
    rng = np.random.default_rng(54013)
    # Off-clock length, impulses at both ends and uncorrelated channels.
    signal = rng.normal(0, .032, (44101, 2)).astype('<f4')
    signal[0] = (.52, -.26)
    signal[-1] = (-.28, .39)
    signal[6000:14000] *= .002
    signal[20000:21000, 0] = signal[20000:21000, 1]
    curves, stages = [], []
    for name, window, _, cols, channels, linked in WORKLOAD:
        times = [0., .001, .097, .26751, .338, .6013, .805, .99, 1.]
        hz = [0.] if cols == 1 else np.linspace(0, 1, cols)**1.37*22050
        controls = rng.integers(-300, 301, (len(times), cols, channels))/100.
        make = MixCurve.linked if channels == 1 else MixCurve
        curves.append(make(times, hz, controls[..., 0] if channels == 1 else controls))
        stages.append(dict(name=name, mode='grid', linked=linked, precision=True,
                           fade=0, window=window,
                           map=dict(times=times, hz=list(hz), values=controls.flatten().tolist())))
    request = dict(audio=base64.b64encode(signal.T.copy().tobytes()).decode(), stages=stages)
    data = subprocess.run(['node', '--input-type=module', '-e', JS], cwd=ROOT, check=True,
                          input=json.dumps(request).encode(), stdout=subprocess.PIPE).stdout
    results = np.frombuffer(data, '<f4').reshape(len(stages), 2, 2, -1).transpose(0, 1, 3, 2)
    assert results.shape == (37, 2, *signal.shape)

    def null_db(a, b):
        ratio = np.mean((a.astype('d')-b)**2)/np.mean(b.astype('d')**2)
        return 10*np.log10(max(1e-30, ratio))

    chain = signal.copy()
    for row, curve, (single, total) in zip(WORKLOAD, curves, results):
        name, window, _, _, _, linked = row
        golden = curve.apply(signal, RATE, window=window, linked=linked)
        chain = curve.apply(chain, RATE, window=window, linked=linked)
        yield (name, float(np.max(abs(single-golden))), null_db(single, golden),
               float(np.max(abs(total-chain))), null_db(total, chain))


class Precision(unittest.TestCase):
    def test_browser_can_read_our_numeric_npz_without_rounding(self):
        script = """
        import {readFileSync} from 'node:fs'
        import assert from 'node:assert/strict'
        import {fromMixCurve} from './web/public/studio/mapfile.js'
        import {readMatrix} from './web/public/studio/matrix.js'
        const b=Uint8Array.from(readFileSync(process.argv[1]))
        const {times,hz,units,channels}=readMatrix(await fromMixCurve(b.buffer))
        b[84]^=3
        await assert.rejects(fromMixCurve(b.buffer))
        console.log(JSON.stringify([[...times],[...hz],[...units],channels]))
        """
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'curve.npz'
            for compact, linked in [(False, False), (True, False), (True, True)]:
                rng = np.random.default_rng(4215)
                cells = rng.integers(-2400, 2401, (13, 20, 3))
                gains = cells/100.
                if linked:
                    curve = MixCurve.linked(np.arange(13), np.arange(20), gains[..., 0])
                    cells = cells[..., :1]
                else:
                    curve = MixCurve(np.arange(13), np.arange(20), gains)
                curve.save(path, compact=compact, linked=linked)
                result = subprocess.check_output(['node', '--input-type=module', '-e', script,
                                                  str(path)], cwd=ROOT)
                t, hz, units, channels = json.loads(result)
                self.assertEqual(t, list(range(13)))
                self.assertEqual(hz, list(range(20)))
                self.assertEqual(channels, cells.shape[-1])
                self.assertEqual(units, cells.flatten().tolist())

    def test_every_window_and_the_accumulated_chain(self):
        for name, peak, residual, cumulative_peak, cumulative in calibration():
            with self.subTest(stage=name):
                self.assertLess(peak, 2e-6)
                self.assertLess(residual, -120)
                self.assertLess(cumulative_peak, 2e-5)
                self.assertLess(cumulative, -105)


if __name__ == '__main__':
    if '--report' in sys.argv:
        for i, (name, peak, db, cp, cdb) in enumerate(calibration(), 1):
            print(f'{i:02d} {name:20} {peak:.3g} {db:.2f} {cp:.3g} {cdb:.2f}')
    else:
        unittest.main()
