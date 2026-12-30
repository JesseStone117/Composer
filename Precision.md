# Precision processing in Composer Studio

[Open Studio](https://composer.jessestone.dev/studio.html) · [The 37-stage audit](#the-37-stage-audit) · [Run the tests](#reproduce-the-tests)

## At the Last Crossing

[Listen to the original performance](https://composer.jessestone.dev/#piece=d81794f949ec8629b1839250a92d06b9) · [Blind test](https://composer.jessestone.dev/blind.html?piece=d81794f949ec8629b1839250a92d06b9) · [Start at the exposed choir](https://composer.jessestone.dev/blind.html?piece=d81794f949ec8629b1839250a92d06b9&at=80) · [Edit the orchestra](https://composer.jessestone.dev/studio.html?piece=d81794f949ec8629b1839250a92d06b9) · [Manuscript](scores/at-the-last-crossing.json) · [Render receipt](scores/at-the-last-crossing.proof.json) · [Download the production ZIP](https://composer.jessestone.dev/library/d81794f949ec8629b1839250a92d06b9.studio.zip)

The clarinet hesitates on two close notes before reaching up a fifth. At 0:22 the solo violin takes over, an octave higher. Around 0:44 the voices and low brass start to widen the sound. A brighter chord breaks through at 1:03. The first violins climb above the rest of the orchestra, then the strings fall away and the voices are exposed around 1:20. The clarinet comes back at 1:27. Listen for the change from F to F♯ in the last chord.

The 101.9-second score has 24 parts, 885 written notes, 102 marked melody notes, four vocal desks and 37 active inserts. It uses all 37 audited window lengths in their original list order with newly authored moves. The signal flow determines when each section, hall and master insert runs. The score carries no recorded mix, external stem, frozen map or code. The only recorded sounds available to the independent renderer are the stock instrument banks and room responses.

The four choral lines contain 92 written entries and 468 singer performances including the blended vowels. Each run computes 12,941,038 gain settings from the current sound, along with 357 hand-authored values and eight percussion targets in the manuscript. All 37 inserts produced a measurable change. The master measured −17.6 LUFS, a 14.4 LU loudness range and −2.3 dB true peak. No peak limiting was needed.

In the **blind test**, choose a passage and switch between A and B. The two performances share a clock. Select **Reveal results** to see which is which. Your choices and notes stay in this browser. Both MP3s measure −17.6 LUFS after encoding. The exposed choir from 1:19.9 to 1:26.5 has the largest relative change of the eleven sections. The difference between the matched WAVs in this passage measures −15.6 dB relative to the bypassed audio, compared with −25.8 dB in the opening. That measures the size of the change. Your preference is a separate judgment.

Open **Mix → Processing stages**. Try **Rehearse 8 s** near 1:15 and choose **Stages off**. The first switch prepares the other version. Listen again with **Master**, then inspect the text and maps for the changes you hear. For the complete file, wait for **Full performance** and select **Check master WAV**. Rehearsals have their own cut points and loudness, so their hashes differ from the full print.

```powershell
node render_studio.mjs scores/at-the-last-crossing.json private/Crossing --compare --bundle --ab
node verify_render.mjs scores/at-the-last-crossing.json private/Crossing.wav
```

The `--ab` flag also writes `Crossing-Stages-on.wav` and `Crossing-Stages-off.wav`. They use the same instruments, notes, hall, balance, and final controls. The second render removes the processing stages. Both listening copies use one constant gain per file to reach the same loudness. In Studio, prepare **Stages off** on a **Full performance** to make the same two matched exports available. The untrimmed **Master** remains the file that the verification step checks.

The second command requires Node 26 or later. The child process can read only the verifier, package metadata, performance code, manuscript, bank index and necessary stock banks. It has no network, write, child process, worker or add-on permission. The parent compares every byte of the rendered WAV, including metadata, with the expected master. The public MP3 is a listening copy. The expected WAV SHA-256 is `55dea1e2264e974c38e9627b6373b97dcba237347d1046fbf1102894daa391b9`.

The recording level used to match each take now uses a fixed calculation. On the first cross-check, two implementations of the logarithm gave slightly different levels for a bass singer. One byte of the final print differed. The fix applies to every instrument, and the two earlier published Studio demonstrations still reproduce their original masters.

### Publish a blind comparison with a new piece

```powershell
python -B studio.py scores/at-the-last-crossing.json private/Crossing --ab
node publish.mjs private/Crossing-Score.json private/Crossing.mp3 --public --ab --local private/example-library
```

Use a new ID and your normal publisher destination when publishing a new track. The last command above creates a local example. The same `--ab` option works with the SSH publisher. The receiver checks the alternate MP3 against its declared digest before publishing the catalog entry. The public score carries a small comparison descriptor. The alternate MP3 loads only on the comparison page. Composer removes the descriptor before handing the score to the editors or exporting a project. Both matched WAVs, the comparison descriptor and public listening copies are optional outputs. None is needed to render the score. A link to `blind.html?piece=ID&at=80` opens the passage containing second 80.

## Shape a performance by ear

1. In **Mix → Processing stages**, choose **Adaptive map**. Choose the section, hall return or master under **Apply to**. Set a short passage with **Start**, **End** and **Edge fade**. A section stage acts on its direct mix. The hall has its own return.
2. For a hard violin entrance try **Bow & attack** on Soloists. Start with a depth of −1.5 dB near 3 kHz, a window of 2048 samples and a memory of 80 ms. Under **Range**, switch to **Whole spectrum** to remove the overall bell weighting. Use **Rehearse 8 s** while editing. Listen for the leading edge of the note and the breath just before it.
3. Select **Stages off**. The first click renders the same score again without the ordered inserts. After that, switch to **Master** and back during playback. The two versions share a listening level. The players, seating, masking control, hall, stereo imaging, master fader, loudness and limiter settings remain in both. **Bypass** on a single stage is useful for isolating one decision. Only edits to the score affect the exported WAV.
4. Choose **Full performance**. The map preview shows cuts in teal and boosts in orange. The peak adjustment is the largest filter setting. The level shift describes the actual change in the signal. They can differ by several dB when a filter touches only a narrow band.
5. Keep a stage live to follow new notes. **Freeze map** renders the full score, keeping the calculated band gains in hundredths of a dB. The same stereo faders, amount, fades and time range still apply. **Undo** restores the live rule. Select a cell or enter an exact row and band. **Zoom to cell** and **Edit a range** work on the original settings even when the overview is downsampled.
6. **Studio score** writes JSON for self-contained rules and small grids, or a single `.cscore` with any required dense maps. **Full track** also carries the instrument banks, WAV, sampler and retained edit history, including maps used only by undo. The public player accepts full tracks, and Studio accepts all three formats. Choose **Check master WAV** after importing a full track to compare the new render with its saved WAV.

| Control | How it makes a decision |
| --- | --- |
| Prominent harmonics | Compares each band with two nearby shoulders and protects the leading edge. Negative depth tames a ringing partial. |
| Sustained sound | Emphasizes the body of a note while its energy is steady. |
| Bow & attack | Measures the rise above recent power. A small negative depth softens the front of a stroke. |
| Releases | Follows falling energy above the noise floor. |
| Level rider | Moves toward a fixed threshold or a drawn time and frequency target. Negative depth narrows the range. Use one band for a single broad fader. |
| Width & balance | Measures centre, sides and channel energy independently. Negative depth reduces left-right imbalance and approaches the desired side-to-centre ratio. |

The input is always the current signal at that point in the chain. Windows can have any length from 256 through 65,536 samples in multiples of eight. **Memory** controls the response time. **Contrast** determines how much difference triggers a full move. **Noise floor** limits the response to quiet passages. The map uses linear interpolation in dB between written coordinates. The faders below it add centre, side and balance offsets. A later stage remeasures the signal after earlier stages on the same bus.

For choir, **Player → Pitch shift limit** restricts the additional singers on each layer. Zero keeps the original casting behavior. The closest voice still sings when a pitch lies outside the chosen range. A manually pinned recording remains pinned. **Note → Mark as lead** carries a melody across desks in the public viewer and lead MIDI. The simple lead has one note at a time, pitches 36–93 and a minimum duration of 80 ms. When no notes are marked, the first sounding part supplies it. The full orchestral score retains every note.

## The 37-stage audit

The Prologue IV replay manifest calls the same general [MixCurve](mix_automation.py) processor 37 times after the instrumental balance and room mix. All 37 calls have strength 1. The labels describe the intention of each set of faders. They do not denote 37 separate instrument models. In that session the musical judgments encoded in the grids had been fitted to a recording. Studio can now apply the operation and generate new grids from its own players or from written goals. It cannot infer the original engineer's decisions from a blank score. No original audio, events, time axes, frequency axes or fitted corrections appear in this test.

**Every row** had a timing and window mismatch. The earlier browser implementation used four overlaps, a periodic Hann taper and a fixed reconstruction factor. Precision processing uses eight overlaps, a symmetric Hann taper, the exact transform length and sample-wise normalization at both edges. The new path also supports −80 dB cuts. Existing fast processors retain their sound.

**Bins** marks a window previously padded to the next power of two. Its frequency bins moved. **Size** marks a map beyond the old two-million-value limit. Each problem affected 28 rows, with different membership. Even the first map exceeded the individual ceiling. All 37 together exceed the old four-million-value total by a factor of 73.47.

Dimensions are time rows × bands × stored gains. **Split** means separate centre, sides and balance. **Shared** stores one series and runs the mid/side path with identical gains and zero balance. **Linked** uses the same multiplier directly on both channels.

The last two columns are the RMS difference in dB relative to the Python result, first for the stage alone and then after every stage up to that row. More negative is closer. The targets are below −120 dB for each isolated transfer and below −105 dB after each accumulated step. Each comparison uses a fresh deterministic stereo calibration signal, transient edges, different left and right channels and varying numerical controls. No similarity rating for a musical performance follows from these numbers.

| # | Saved stage label | Samples | Dimensions | Stereo | Additional gaps | Alone, dB | Through here, dB |
| ---: | --- | ---: | ---: | --- | --- | ---: | ---: |
| 1 | room10-detail | 12288 | 6430 × 165 × 3 | Split | Bins, Size | -140.20 | -140.20 |
| 2 | room10-attack | 4096 | 19286 × 129 × 3 | Split | Size | -139.96 | -136.91 |
| 3 | mastered10-image | 16384 | 4823 × 172 × 3 | Split | Size | -139.98 | -134.85 |
| 4 | mastered10-detail | 3072 | 25715 × 118 × 3 | Split | Bins, Size | -140.26 | -133.66 |
| 5 | air10-bow | 12288 | 6430 × 407 × 3 | Split | Bins, Size | -140.12 | -132.27 |
| 6 | air10-accent | 2048 | 38571 × 104 × 3 | Split | Size | -139.98 | -131.35 |
| 7 | focus | 8192 | 9644 × 372 × 3 | Split | Size | -139.87 | -130.53 |
| 8 | cleared | 1024 | 11194 × 1 × 3 | Split | — | -140.25 | -129.84 |
| 9 | dynamics-detail | 24576 | 3216 × 962 × 1 | Shared | Bins, Size | -140.12 | -129.36 |
| 10 | dynamics-bow | 6144 | 12858 × 354 × 1 | Shared | Bins, Size | -140.13 | -128.95 |
| 11 | dynamics-diction | 1536 | 51428 × 55 × 1 | Shared | Bins, Size | -140.25 | -128.66 |
| 12 | dynamics-body | 1024 | 11194 × 1 × 3 | Split | — | -140.38 | -128.09 |
| 13 | pressure-spin | 32768 | 2412 × 1322 × 1 | Shared | Size | -139.94 | -127.62 |
| 14 | pressure-carry | 9216 | 8573 × 627 × 1 | Shared | Bins, Size | -139.86 | -127.17 |
| 15 | pressure-rise | 2560 | 30857 × 152 × 1 | Shared | Bins, Size | -139.74 | -127.18 |
| 16 | pressure-stereo | 1024 | 11194 × 1 × 3 | Split | — | -140.39 | -126.65 |
| 17 | finish-1-partial | 10752 | 7348 × 1515 × 1 | Linked | Bins, Size | -139.99 | -126.40 |
| 18 | finish-1-voice | 5376 | 14695 × 1077 × 1 | Linked | Bins, Size | -139.99 | -126.13 |
| 19 | finish-1-stroke | 3136 | 25190 × 628 × 1 | Linked | Bins, Size | -139.39 | -125.67 |
| 20 | finish-1-balance | 768 | 44880 × 4 × 3 | Split | Bins | -140.66 | -125.48 |
| 21 | finish-2-partial | 10752 | 7348 × 1515 × 1 | Linked | Bins, Size | -139.98 | -125.17 |
| 22 | finish-2-voice | 5376 | 14695 × 1077 × 1 | Linked | Bins, Size | -140.03 | -124.90 |
| 23 | finish-2-stroke | 3136 | 25190 × 628 × 1 | Linked | Bins, Size | -139.41 | -124.42 |
| 24 | finish-2-balance | 768 | 44880 × 4 × 3 | Split | Bins | -140.62 | -124.27 |
| 25 | finish-3-partial | 10752 | 7348 × 1515 × 1 | Linked | Bins, Size | -139.97 | -123.98 |
| 26 | finish-3-voice | 5376 | 14695 × 1077 × 1 | Linked | Bins, Size | -139.96 | -123.71 |
| 27 | finish-3-stroke | 3136 | 25190 × 628 × 1 | Linked | Bins, Size | -139.33 | -123.28 |
| 28 | finish-3-balance | 768 | 44880 × 4 × 3 | Split | Bins | -140.72 | -123.08 |
| 29 | finish-4-partial | 9408 | 8398 × 1326 × 1 | Linked | Bins, Size | -139.27 | -122.70 |
| 30 | finish-4-voice | 5376 | 14695 × 1077 × 1 | Linked | Bins, Size | -140.05 | -122.46 |
| 31 | finish-4-stroke | 3584 | 22041 × 718 × 1 | Linked | Bins, Size | -139.97 | -122.55 |
| 32 | finish-4-balance | 768 | 44880 × 4 × 3 | Split | Bins | -140.61 | -122.39 |
| 33 | phrase-partial | 10368 | 7620 × 1461 × 1 | Linked | Bins, Size | -139.97 | -122.19 |
| 34 | phrase-voice | 5184 | 15239 × 1038 × 1 | Linked | Bins, Size | -139.90 | -122.04 |
| 35 | phrase-stroke | 2944 | 26833 × 591 × 1 | Linked | Bins, Size | -140.17 | -122.01 |
| 36 | phrase-envelope | 704 | 44880 × 4 × 3 | Split | Bins | -140.22 | -122.01 |
| 37 | phrase-release | 512 | 44880 × 4 × 3 | Split | — | -140.49 | -121.84 |

The worst single-stage difference was −139.27 dB. After all 37 the difference was −121.84 dB. The largest absolute sample error over the accumulated steps was 0.000000611 on a ±1 scale. Small floating-point differences remain between JavaScript and NumPy. A separate test compares two prints by the same Composer engine byte for byte. The audit covers the 37 calls in the saved console list. The earlier project's arrangement, source-specific casting, manual rides and final delivery instructions fall outside that list. They were not transferred into this performance.

### Reproduce the tests

The [workload file](web/map-workload.json) holds only stage labels, window lengths, row counts, band counts, stored channel counts and linked flags, measured from the console manifest and array headers. The short differential test uses all the original band counts and windows with nine independent test times. The capacity test uses every row, every band and every channel. It writes fresh variations to every cell, packs a portable project, checks the reopened matrices and runs the full chain on both channels of 224 seconds at 44.1 kHz. The two tests answer different questions.

```powershell
python -B test_precision.py --report
python -B -m unittest test_precision
node --test web/precision.test.mjs
$env:COMPOSER_MAP_STRESS='1'
node --test web/map-workload.test.mjs
```

On the development machine the full Node test processed 293,877,636 gains in 1,366,707 active frames. The score archive was 594,013,209 bytes. A separate Chrome run packed and reopened all 37 full-size matrices and rendered 9,878,400 stereo frames in Studio's real audio worker. Both tests used synthetic map values. A flat or bypassed stage stays unchanged. The test suite checks the off-grid boundaries, stereo balance, a frozen copy of every adaptive mode, damaged files, edit history and rehearsal clock alignment.

## Storage and limits

The [binary map](web/public/studio/matrix.js) stores a 24-byte header, double-precision axes and signed 16-bit gain values. A digest identifies immutable content. Edits remain sparse until the user saves a new map. A worker opens one map at a time. A live rule needs only the current row and its recent measurements. Arbitrary old maps and newly generated live rules have different storage requirements.

| Format | Limit and purpose |
| --- | --- |
| Inline JSON | 2,000,000 values per table and 4,000,000 per score. Import converts larger numeric grids within the 24 MiB JSON file limit when hundredths of a dB are lossless. |
| Dense `.cmap` | Up to 25,165,824 settings per map and 402,653,184 across a score including inline values. Up to 524,288 rows and 32,769 bands, subject to the cell limit. |
| MixCurve `.npz` | Reads the numeric compact format and losslessly representable standard float tables. Object arrays and arbitrary ZIP entries are rejected. Window and routing settings belong to the stage. |
| `.cscore` | Current score and its dense tables. Requires the matching stock instrument banks. The Node renderer also accepts this format. |
| `.composer` | Full track, including maps retained by history. Up to 960 MiB of maps including undo assets, within the overall 1,330 MiB content limit. Export a score to omit history. |

The shared library publisher takes a self-contained score with live rules or inline maps. Large frozen tables travel in portable files. Keep the editable live version for publishing. The examples use no map upload, fitting script or audio stem. Browser memory and available storage still affect the largest sessions.
