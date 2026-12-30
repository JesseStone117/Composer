# Playing dynamics in Studio

[The First Thaw](scores/the-first-thaw.json) is a 15-second study for a solo violin, a violin section and five choir lines. Start with the solo. The choir holds back the third of the chord until 5.74 s. At 7.59 s the violin rises a semitone and the singers open their vowels underneath it. The solo settles back to D as the voices fade.

## Shape a phrase

1. Choose **Violin · IRCAM** under **Player**. Add two connected notes a semitone apart. Use a legato overlap near 100 ms and raise **Recorded legato** to 0.6. Listen again with the control at zero.
2. Choose **Draw intensity**. Use **Swell** and move the high point slightly past the start of the second note. The horizontal axis follows performance time. The **pp**, **mf** and **ff** marks correspond to 0, 0.5 and 1.
3. Set **Dynamic range** to 0 dB to listen to the change of playing style alone. Raise it to 15 dB to hear the volume change too. Use the fader to place the part in the mix. **Level matching** reduces level differences between recordings made at the same intensity.
4. Choose **Note** and select **Playing intensity** for an exception. **Reset** restores the part curve. Leave a single recording unpinned to let Studio use the other dynamics recorded at the same pitch.
5. Open **Inspect** to check which takes, intensities and recorded transitions contributed. Try the same line in **Players** and **Master**. Take variation uses a stable seed, so an unchanged score gives a repeatable performance.

## Let the singers lead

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
