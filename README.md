# Composer

Open [Composer Studio](https://composer.jessestone.dev/studio.html) to write and mix a performance. The [Studio guide](Studio.md) includes the editable flute and harp duet and instructions for rendering it from the score.

Original orchestral scores in Python. Each part schedules individual recorded notes with its own timing, articulation, dynamics and stereo position. A shared hall response ties the sections together.

## Render The Hollow Crown

From the repository root on Windows with Python 3.11, run the following in PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe fetch_samples.py
.\.venv\Scripts\python.exe crown.py
```

The first download retrieves 135 samples (about 184 MB) from pinned GitHub revisions and verifies their SHA-256 checksums. Use `python fetch_samples.py --offline` to check a populated library. Renders work offline after setup.

The render writes a 24-bit stereo WAV at 44.1 kHz, a 320 kbps MP3 and a tab-separated event log alongside the code. Running a score again overwrites its own outputs. The MP3 encoder comes from imageio-ffmpeg.

## Scores

| Script | Output | Duration |
| --- | --- | --- |
| crown.py | The Hollow Crown | 3:36.6 |
| ashfall.py | Ashfall | 3:36.6 |
| vesper.py | Vesper (WAV) | 0:10 |
| chant.py | Vesper-Chant and Cloister (run vesper.py first) | 0:10 |
| render.py | Afterlight (WAV) | 0:10 |

## Working on the score

Start in [crown.py](crown.py). The four movements use a sparse opening, contrasting choral textures, a battle with short alternating attacks, and a closing string lament. At 1:48 the choir gathers, at 1:51 it begins its rhythmic calls, and at 2:40 the percussion falls away.

[cathedral.py](cathedral.py) maps instrument codes to samples and handles playback, envelopes, choral vowel shaping, reverb and mastering. Use `note(section, pitch, start, duration, gain, attack, release, shape)` positionally. Times are seconds. Pitch is a MIDI number for pitched parts and a sample selector or shift for effects. Positive shape pushes the emphasis later. Preserve the original names of downloaded samples because some mappings depend on filename order.

[hall.py](hall.py) preserves the earlier Ashfall engine. [Listening notes](Listening.md) describe the reference mix used to study dramatic pacing. The scores use original arrangements and do not read the reference recording.

## Sample credits

- [Versilian Studios Chamber Orchestra Community Edition](https://github.com/sgossner/VSCO-2-CE) by Sam Gossner and Simon Dalzell, sample cutting by Elan Hickler. [CC0](VSCO-LICENSE.txt) · [Source notes](VSCO-source.md)
- [Sonatina Symphonic Orchestra](https://github.com/peastman/sso) by Mattias Westlund and contributors. Male and female vowel samples are edited, layered and sequenced as a wordless choir. [CC Sampling Plus 1.0](Sonatina-LICENSE.txt) · [Source notes](Sonatina-source.md)

The library licenses apply to their respective samples. Audio, downloaded libraries, local environments and model files stay outside Git.
