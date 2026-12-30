# Composer Studio

[Listen to The First Thaw · Full Version](https://composer.jessestone.dev/#piece=6e2793e6790a2e46373dfef7263705b4) or [open the ten parts in Studio](https://composer.jessestone.dev/studio.html?piece=6e2793e6790a2e46373dfef7263705b4). The [guide to the full minute](Dynamics.md#the-full-minute) walks through the solo violin's return, phrase editing and continuous vibrato.

[Shape dynamics and recorded legato](Dynamics.md) with **The First Thaw**, a 15-second violin and chamber choir study. The guide covers the intensity editor, individual singers and swells, playable ranges of the recorded transitions and the independent render check.

[Listen to The Names We Carried](https://composer.jessestone.dev/#piece=9296f592a6c24b4932754ce16bf13daf) or [open the 44-part score](https://composer.jessestone.dev/studio.html?piece=9296f592a6c24b4932754ce16bf13daf). The [orchestral guide](Orchestra.md) covers the players, beat notation, section mixer, timed processors and independent render check. Use the library to listen immediately. Studio builds a fresh performance from the score.

[Listen to The Light You Left On](https://composer.jessestone.dev/#piece=1c0abf20e4b7f177d4ce998eaa283320) or [open its editable performance](https://composer.jessestone.dev/studio.html?piece=1c0abf20e4b7f177d4ce998eaa283320). The [score](scores/the-light-you-left-on.json) is the complete production recipe for this original 20-second flute and harp duet. No finished recording, external mastering plug-in or track-specific fitting script enters the renderer.

## Make a performance

1. Open **Studio** from the library and choose **New**. Set a title and length. Pick an instrument on the **Player** tab. **Add part** creates an independent line with its own seating and mix.
2. Double-click a lane or use **Add note**. Select a note to set its pitch, start, duration and strength. A connected line uses adjacent boundaries within 12 ms. A gap leaves space for the next attack. Dragging a note changes its pitch and time.
3. Use **Note** for pressure, pitch movement, brightness, recorded pitch, offset and articulation. The violin offers distinct soft and strong recorded bows. Under **Player**, set the default legato, attack and release. Use a breath gap on winds and preserve existing vibrato before adding more.
4. Use **Phrases** to draw level, tone, pan, room send and priority through time. During the duet's first answer the flute steps back and the harp gains priority. Change one point and audition it in context. The note editor also accepts exact values.
5. Use **Mix** to control the hall, masking, resonances, level, dynamics, bass centering and stereo width. In the equalizer, set frequency and Q, then draw gain for the centre, sides or left/right difference. Until you separate the sides they follow the centre.
6. Switch between **Players**, **Hall** and **Master** during playback. Players includes take preparation and seating. Hall adds balance corrections and measured reflections. Master adds the final tone, image, loudness and peak controls. Listening uses a common loudness. The WAV keeps the actual master level. Check mono and solo the exposed entrances.
7. Under **Peak reduction**, click a timestamp to hear the passage starting 350 ms before the attack. The meter shows up to three peaks. The exported report lists up to six under `control.events`, with positions in seconds and gain reduction in dB. Peaks less than 120 ms apart share one entry.
8. Use **Inspect** for each note's selected recording, tuning, articulation and timing. Click a diagnostic to listen just before the issue. The green and amber traces show the strongest attenuation requests for masking and resonances. They can overlap. The report records the actual final maps when rendered with `--maps`.
9. **Export → Full track** preserves the editable performance, recordings used by its instruments, master WAV, melody sampler and Studio undo history. Open that file with **Studio → Open** or **Library → Import track**. **Studio score** is a smaller JSON recipe for the same renderer and banks. Older releases with a printed mix open as a lead sketch. Their original orchestration remains in the library.

Opening a Studio performance from the score's **Orchestra** view preserves every part. Starting from **My melody** makes a working copy of just that line. Each device saves edits locally. Revert recovers the original. Local edits never update a public piece.

## Render from the repository

The shared renderer runs in a browser worker or in Node. Use Node 22 or newer for the command line. The packed banks are included. For a WAV, score, measurements, matched comparison files and self-contained track, run the following from the repository root.

```powershell
node render_studio.mjs scores/the-light-you-left-on.json private/Light --compare --bundle
```

With the dependencies in `requirements.txt`, the Python wrapper also writes credited 320 kbps MP3, MIDI and oversampled loudness checks. It never remasters the WAV.

```powershell
python -B studio.py scores/the-light-you-left-on.json private/Light --compare --bundle --maps
```

The first lane supplies the editable monophonic lead. The orchestra and Studio data retain overlaps and all other notes. The optional `--archive ID` produces a data-only public companion for [publishing](Publishing.md). A new performance needs a library upload only. An engine change needs a release.

## How the controls work

- **Calibration.** `studio_banks.py` estimates the pitch centre and variation over several frames using up to eight harmonics. It also measures onset, level, fundamental contribution and treble. The player compensates for the chosen recording and keeps its original pitch movement. Seat stability removes the correlated microphone imbalance from the stereo difference signal without changing the mono sum.
- **Articulation.** Timing and shape arrays specify the player's motion. Curves in a note are evenly spaced from start to finish. Phrase automation is a series of time and value pairs in seconds. Long notes can extend the recorded sustain with crossfades. Inspect flags this, large pitch shifts, overlapping solo lines and excessive added vibrato. Plucking the same harp string damps its previous vibration.
- **Balance.** The mixer measures 37 quarter-octave bands at 1,024-frame intervals. Priority only creates space when the other part is actually sounding in a competing band. Resonance control protects low harmonics predicted from the score. The combined smoothed reduction is limited to 4 dB per band. This is a continuous correction pass, independent of the earlier reference-matching experiments.
- **Room.** Two measured stereo responses from the Usina del Arte hall receive the seated players. Pan, send, delay and decay remain independent. Shorten a final note if the room is still loud at the cut.
- **Master.** The final stage uses linked gain, independent mid/side automation, gated K-weighted loudness, gentle compression and a look-ahead sample peak guard. The browser meter reports sample peaks. The Python export checks decoded true peaks for both formats.
- **Diagnostics.** The renderer reports decisions and measurements. It cannot decide whether a melody is moving. Start with the exposed parts, choose a musical destination and compare different readings at a common loudness.

### Short strokes, voices and fades

- Select **Double bass · spiccato**, **Harpsichord**, **Tenor & hand drums** or **Clash, suspended & tambourine** in Player for detached attacks. Repeating a harpsichord key damps only the preceding note on that string.
- **Attack alignment** advances the quiet lead-in on short recordings so the stroke lands near the note start. It works per player or per note. A note setting of zero overrides the player. The written end stays fixed. Inspect shows the measured advance. The maximum is 180 ms. At the start of the piece Composer trims only the part of that advance that would precede time zero.
- Choose **Choir · short vowels** for detached entrances and **Choir** for sustained lines. Set **Voice range** and **Preferred singer** under Player. Set the singer count to one to keep a soloist. An explicit note sample wins. When the preferred singer lacks a vowel or exceeds the pitch limit, Composer falls back to an available voice. The automatic limit for a preferred singer is one octave.
- **Mark as lead** keeps the entrance of each marked note when consecutive starts are at least 80 ms apart. Overlaps shorten the preceding note only in the single-line melody view and its MIDI export. The full score, orchestra MIDI and audio retain every overlap. At a shared onset the first eligible marked note wins.
- Under **Note → Expression → Pitch bend**, select the octave range to draw a long slide. Smaller movements keep the two-semitone view. A bend that exceeds this view opens at full range.
- The master volume curve reaches −96 dB. Place its last point after the last audible room decay for a fade to silence.

Studio supports 1–64 parts, 1–360 seconds, 32 instrument choices, eight section buses, 32 EQ bands and up to 64 processing stages. For long scores choose **Rehearse 8 s** or **Rehearse 18 s** to hear a passage. Use **Hold edits** to batch changes and return to **Full performance** for the final export. Long or dense sessions require more browser memory and render time. Bank and room [credits](web/public/studio/credits.txt) ship with the app.

For an existing Python orchestration, `studio.mix_stems(score, stems, maps=True)` accepts one aligned 44.1 kHz floating-point stereo array per part. Supply unmastered, isolated parts and the corresponding note events. Set the nearest player family for the high-pass corner. The function applies seating, masking, hall and master processing to the performances already in the arrays. It returns the mix and report. Use `dict(studio.linked_maps(report))` for editable [MixCurve](Finishing.md) objects. These curves are an interchange approximation at the old engine's time boundaries. Keep the source parts for this workflow. A JSON recipe alone cannot rebuild an externally supplied stem.

## Verify or rebuild

```powershell
python -B fetch_samples.py --orchestra --offline
python -B studio_banks.py
python -B orchestra_banks.py
python -B -m unittest test_studio_engine test_studio
node --test web/studio.test.mjs web/orchestra.test.mjs web/session.test.mjs web/bundle.test.mjs web/test.mjs test_library.mjs
```

Omit `--offline` to populate a missing source library. The bank builder checks the source manifests and writes release assets. The web build verifies the packed bank sizes and hashes. A project checks those hashes before reading embedded banks. Keep the renderer revision with long-term archives. A different bank release should preserve the old index for old tracks.
