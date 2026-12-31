# Playing dynamics in Studio

[The First Thaw](scores/the-first-thaw.json) is a 15-second study for a solo violin, a violin section and five choir lines. Start with the solo. The choir holds back the third of the chord until 5.74 s. At 7.59 s the violin rises a semitone and the singers open their vowels underneath it. The solo settles back to D as the voices fade.

## The full minute

[Listen to the full version](https://composer.jessestone.dev/#piece=6e2793e6790a2e46373dfef7263705b4) or [open it in Studio](https://composer.jessestone.dev/studio.html?piece=6e2793e6790a2e46373dfef7263705b4). The solo violin keeps the opening eight notes of the study. Two cellos enter the conversation. Follow **One voice** at 31.37 s, where a single singer brings the melody back. The violin climbs an octave above its opening register. Listen for the F♯ in the choir near 50 s that turns D minor into D major.

1. Pick **Solo violin → Player → Vibrato depth**. Under **Edit range**, choose **Daylight** at 49.32 s. The playhead moves to the start of the section. The two square points hold the curve steady at the edges. Try **Bloom**, then **Undo**.
2. Choose **Vibrato rate** in the lane menu. Try **Quicken**. Depth controls the added pitch movement, while rate controls how fast it moves. The player keeps its place in the vibrato cycle across connected bows and rehearsal starts. Use a light touch on takes that already have vibrato.
3. Use **Straighten** to connect the two boundary values directly. For an existing lane, edits retain its points outside the range. Creating a new lane activates it for the part. Choose **Full piece** to move boundary values or reset the lane.
4. On a single note, **Added vibrato** takes priority over the depth curve and uses the player's delay. **Use phrase vibrato** restores the curve. A depth curve sets the timing directly, so draw zero where a phrase should begin without extra vibrato.
5. In **Inspect**, compare the recordings under the high D. The calibration readout uses the strongest take by RMS. Each recording lists its own RMS and peak before the part fader, room and master.

## Shape a phrase

1. Choose **Violin · IRCAM** under **Player**. Add two connected notes a semitone apart. Use a legato overlap near 100 ms and raise **Recorded legato** to 0.6. Listen again with the control at zero.
2. Choose **Draw intensity**. Use **Swell** and move the high point slightly past the start of the second note. The horizontal axis follows performance time. The **pp**, **mf** and **ff** marks correspond to 0, 0.5 and 1.
3. Set **Dynamic range** to 0 dB to listen to the change of playing style alone. Raise it to 15 dB to hear the volume change too. Use the fader to place the part in the mix. **Level matching** reduces level differences between recordings made at the same intensity.
4. Choose **Note** and select **Playing intensity** for an exception. **Reset** restores the part curve. Leave a single recording unpinned to let Studio use the other dynamics recorded at the same pitch.
5. Open **Inspect** to check which takes, intensities and recorded transitions contributed. Try the same line in **Players** and **Master**. Take variation uses a stable seed, so an unchanged score gives a repeatable performance.

## Let the singers lead

Select a choir in **Player**. **Singers** sets the maximum number of different voices per vowel in a row. **Choir rows** adds up to four rows in total. The cast uses available singers in the requested range before reusing any recordings. Each pass has its own seat, timing, tuning motion and vowel transition. A repeated recording still belongs to the same person. **Row depth** controls the travel time, tone and hall level of the rear rows. One row is the default. Set Singers to one or pin a recording to keep an entrance in a single row.

In **Note**, use **Before vowel** and **End sound** to place a breath or consonant. Leave about a quarter second before a long opening breath. **Diction level** in Player controls the balance across a part. A note can override it. Zero silences the gestures while keeping the sung vowels. Try a soft St on the first note, a bare vowel across the middle and a quiet S on release. Put the same syllable on just a few parts when many voices sing together.

Manuscripts and Studio scores use `choirRows` (1–4) and `rowDepth` (0–1, default 0.7) on the part. Optional note fields `onset` and `coda` accept `h` for breath, or `s`, `st`, `t`, `f`, `p`, `d`, `g`. The `diction` amount ranges from 0 to 1 and defaults to 0.6. Use the performance report to inspect rows, singer IDs and the recorded gestures. The optional diction bank travels in portable projects that use these sounds.

The diction bank contains unpitched sounds only. See the [recording credits](web/public/studio/credits.txt) and [sample cuts](diction_bank.py). To rebuild it, run `python -B diction_bank.py mini_speech_commands.zip VOCALSET_CACHE` with the [TensorFlow subset](https://www.tensorflow.org/tutorials/audio/simple_audio) and the VocalSet cache described below.

**Chamber choir · soft to strong** connects a singer's quiet and strong recordings at the same pitch and vowel. Each of the five vowels can move to a second vowel independently of the intensity curve. **Breath interval** staggers brief dips in individual voices on long notes. It does not add inhale samples.

**Chamber choir · recorded swells** uses real crescendos and diminuendos sung on a single pitch (*messa di voce*). Place **Swell peak** between 12% and 88% of the note. Studio stretches the two sides of the recorded gesture separately while preserving pitch. A playing intensity curve here adds level shaping. Try leaving the curve empty first.

## What the recordings cover

- **Iowa** supplies violin and cello. **IRCAM** supplies violin, viola, cello, double bass, flute, oboe, clarinet, bassoon, alto saxophone, horn, trumpet, trombone, tuba and accordion. These 16 players use 294 matched three-level sets. Studio interpolates between adjacent levels with equal-power weights.
- The two chamber choirs contain 150 soft/strong pairs and 150 sung swells across five vowels. A part may use several singers. Recordings blended for one singer count separately in the performance report.
- The 60 **Recorded legato** samples cover rising and falling semitones and whole steps. The player uses one only for a sufficiently long, isolated join with a matching direction within three semitones of the recorded pitch. Wider leaps, rests, overlapping chord tones and unsupported pitches keep the ordinary articulation. **Slur** models continuous pitch motion separately.
- Some earlier players have paired soft and strong sustains. Drawing an intensity curve activates those pairs where available. A fixed recording, manual articulation blend or unpaired pitch keeps its own timbre. Instruments with a single dynamic use the curve for level.
- The [credits](web/public/studio/credits.txt) identify the sources, contributors, adaptations and licenses. Studio requests only the banks a performance needs.

## Score controls

| Field | Applies to | Meaning |
| --- | --- | --- |
| `intensity` | Part | Increasing `[seconds, value]` points with values from 0 to 1 |
| `intensity` | Note | 2–64 evenly spaced values from 0 to 1 over this note |
| `vibratoDepth` | Part | Increasing `[seconds, cents]` points, 0–38 cents of added movement |
| `vibratoRate` | Part | Increasing `[seconds, Hz]` points, 2–9 cycles per second |
| `dynamicSpan` | Part | Level difference in dB between endpoints, 0–36 |
| `variation` | Part | Seeded variation in timing, tuning and strength, 0–1 |
| `slur` | Part or note | Connected pitch movement, 0–1 |
| `bowLink` | Violin part or incoming note | Recorded transition amount, 0–1 |
| `breathCycle` | Sustained choir part | Interval in seconds, 1.2–24, zero disables it. Shorter positive values use 1.2 |
| `crest` | Recorded swell part or note | Fraction of note duration at the sung peak, 0.12–0.88 |

## Reproduce the study

Use Node 26 for the permission-limited verification. The packed recordings are in the checkout. These commands run from the repository root.

```sh
node render_studio.mjs scores/the-first-thaw.json "private/The First Thaw" --bundle
node verify_render.mjs scores/the-first-thaw.json "private/The First Thaw.wav"
```

The [receipt](scores/the-first-thaw.proof.json) lists the engine and bank hashes. The verifier renders with read access limited to the score, engine and named assets, then the parent compares the result to the master. No reference audio, external mix or custom processor is needed. Studio can open the JSON or the self-contained `.composer` project. The WAV includes the full 15 seconds at 44.1 kHz and 24 bits.

## Reproduce the full version

The [minute-long score](scores/the-first-thaw-full.json) contains every part and automation curve. The [verification receipt](scores/the-first-thaw-full.proof.json) covers the 2,646,000-frame stereo master. Both commands use the same engine as the browser.

```sh
node render_studio.mjs scores/the-first-thaw-full.json "private/The First Thaw - Full Version" --bundle
node verify_render.mjs scores/the-first-thaw-full.json "private/The First Thaw - Full Version.wav"
```

## Rebuild the banks

This is optional. Use a dedicated local directory in place of `CACHE`. The collector retrieves the licensed source exercises and notes. Keep the cache outside the repository. The builders verify [source hashes](players/dynamics.json) before replacing their bank files. They require Python 3.11, NumPy and imageio-ffmpeg.

```sh
python collect_dynamics.py CACHE singers
python collect_dynamics.py CACHE tiny
python collect_dynamics.py CACHE iowa
python collect_dynamics.py CACHE bridges
python dynamics_banks.py CACHE voices
python dynamics_banks.py CACHE sol
python dynamics_banks.py CACHE iowa
python bow_links.py CACHE
node --test web/dynamics.test.mjs web/studio.test.mjs
```
