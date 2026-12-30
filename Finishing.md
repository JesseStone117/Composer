# Mixing and export in Composer

For calibration, phrase controls and a complete mix driven by the score and isolated parts, start with the [Studio workflow](Studio.md). The controls below are also available to Python performances.

Keep a print of the performance before mastering. Compare it at matched loudness with the final mix. An incorrect attack belongs in the score or the player. An imbalance between desks belongs in the faders. Use the stereo controls for a problem that is still audible when the parts are performing the right notes.

## Preserve the dynamics of a performance

Call `players.render('take', 'Title', master={})` to use the static-gain master and the usual event log. Omitting the `master` keyword retains the existing render path. To cut engine padding, set `master={'duration': seconds}`. Supply a duration that fits within the rendered audio.

To master a stereo mix directly, pass a floating-point array shaped like `(frames, 2)` and its native integer sample rate. Keep the sample and room credits with the exported music.

```python
from mastering import export_master, measure_file
from rooms import CREDITS

paths = export_master(
    'take', mix, 44100, 'Title', CREDITS,
    gain_db=0., ceiling_db=-1.5, peak_release=.025,
    fade_in=.005, fade_out=.015, mp3_rate=48000,
)
for path in paths:
    print(path, measure_file(path))
```

The WAV retains its native sample rate and has 24-bit PCM samples. The MP3 is encoded at 320 kbps. The optional MP3 rate accepts 32000, 44100 or 48000 Hz. A sample rate conversion rounds to the closest frame of the new clock. MP3 readers can differ in how they treat encoder padding, so use the WAV as the timing reference.

Without `peak_release`, the master applies one gain to the whole performance, reducing it if necessary to respect `ceiling_db`. Setting a release of .005–.25 seconds selects a linked stereo peak guard with a short look-ahead. The ceiling limits sample peaks. Check the oversampled true peak on the encoded file and leave extra headroom if needed. `measure_file` reports integrated loudness in LUFS, range in LU and true peak in dBTP.

## Move the stereo balance over time

`MixCurve` stores plain control values. Supply a strictly increasing time axis in seconds, a frequency axis in Hz, and three dB values per point. The first controls the mono sum, the second controls the difference between the channels and the third specifies the right-minus-left gain. Controls interpolate in dB and hold their first and last positions outside the defined range.

```python
import numpy as np
from mix_automation import MixCurve

db = np.zeros((4, 4, 3), dtype='f')
db[1:3, 2:, 1] = 1.25
curve = MixCurve([0., 5., 8., 10.], [0., 350., 1100., 12500.], db)
audition = curve.apply(mix, 44100, window=8192, strength=.75)
curve.save('width.npz', compact=True)
recalled = MixCurve.load('width.npz')
```

This widens the upper register between five and eight seconds with a gradual approach and return. Equal mid and side gains with zero balance give ordinary stereo EQ. Check mono after a width change. An empty instrument track stays silent through every stage.

Shorter windows follow quick attacks. Longer windows separate nearby low pitches but can spread a transient. Windows run from 256 to 65536 frames in multiples of eight. Use `strength=0` for a bypass comparison. Output is a new float32 array of the same length. No normalization or limiting happens here.

Compact files store differences between successive fader positions as hundredths of a dB. Save in the default format for finer resolution. A compact save rejects values that would change precision.

## Apply the same EQ to both channels

Use one grid to bring out the upper register for a phrase while keeping the stereo balance at each frequency. The rows below give the gain at 0, 5 and 8 seconds. The columns control 250 Hz and 3 kHz.

```python
tone = MixCurve.linked([0., 5., 8.], [250., 3000.], [[0., 0.], [0., 1.25], [0., 0.]])
tone.save('tone.npz', compact=True, linked=True)
recalled = MixCurve.load('tone.npz')
audition = recalled.apply(mix, 44100, window=8192, linked=True)
```

On save, `linked=True` stores a single series. On playback, it applies a shared multiplier directly to the left and right channels. Both operations require equal mid and side gains and zero balance. Record the playback choice with the window and strength in your mix recipe. Leave that choice unchanged when repacking an older session so the render stays sample-exact.

## Move a score into a DAW

```powershell
python -B parts_midi.py Take-Score.json Take
```

Supply a Composer note document with `duration`, `sections`, `notes` and `orchestra` arrays as applicable. To add orchestra lanes to a lead document, set `score['orchestra'] = orchestra_score.orchestra('Take-notes.tsv', score['duration'])` in Python. The function `parts_midi.export_parts(score, 'Take')` accepts that dictionary directly.

- `Take-Lead.mid` contains the editable melody and section markers.
- `Take-Parts.mid` has a conductor track and one track for each performance lane. The note durations include logged pickups, releases and deliberate overlaps. General MIDI program numbers and velocity are suggestions for auditioning the parts.
- Both files use a one-millisecond grid at 500 ticks per quarter and a fixed 120 BPM. That grid preserves the performed clock, including rests and the tail. It does not describe the original meter.
- Repeated simultaneous pitches receive independent channels or ports so an earlier release cannot end the next note. On larger scores, route the tracks to individual instruments in the DAW. Some players ignore MIDI port changes.
- Sample offsets, continuous tuning, room responses and the mix are part of the Composer session. Use that session or the audio master to judge the sound.

Run `python -B -m unittest test_mix_automation test_mastering test_parts_midi` for the export tests. See [instrument controls](Instruments.md) for articulation and note timing.
