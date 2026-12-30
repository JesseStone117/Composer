# Connected playing in Composer

Open an existing [Studio score](https://composer.jessestone.dev/studio.html?piece=d81794f949ec8629b1839250a92d06b9) or import a local project. Both new controls start off. A saved performance keeps the settings that produced it.

## Work on a phrase

1. In the timeline, bring the next sustained note to the end of the previous one. Set a nonzero join under **Player → Articulation and breath**. Leave a gap for a breath or a separate attack.
2. If the middle of a transition swells or drops unexpectedly, try **Legato support** at 0.5. The renderer compares short windows in the recorded sounds on either side, then applies one smooth gain curve across the join. The room send follows the same curve. The centre adjustment is limited to ±4.5 dB.
3. Under **Note → Timing, tuning and articulation**, set support to zero on an incoming note to keep a deliberate dip. **Use player settings** clears the note overrides. **Inspect** shows the adjustment and the deviation before and after.
4. With a choir selected, try **Choir casting → Keep singers**. If samples are equally close in pitch, the renderer gives preference to returning singers. They retain their seat and tuning offset across connected notes and vowel blends. The pitch shift limit, manual sample choice, written pitch and pan still apply. A new phrase starts a fresh cast.
5. Choose an 8 or 18 second rehearsal to work on a passage. The player now keeps the take number, phase of a held note and previous casting choices from the complete score. The excerpt still has its own hall lead-in, filter history, balance and loudness measurement. Use **Full performance** to check the finished mix.

Legato support ignores short articulations, explicit fades to silence, overlapping chord tones, very short transitions and large differences between surrounding notes. It can smooth a level change. A recorded bow change, consonant, or connected syllable still requires suitable source material.

## Score fields

| Field | Values | Meaning |
| --- | --- | --- |
| `part.support` | 0–1 | Fraction of the measured level difference to correct, before the safety limit |
| `note.support` | 0–1 | Override for the transition into this note |
| `part.roster` | 0 or 1 | Rotate per note or favor continuity, choir only |

The fields travel with a manuscript, Studio score and full project. The mix report includes `connection` with frame, radius, prior level deviation, centre adjustment and residual in dB. With casting enabled, individual vocal takes include their singer, layer and position in the ensemble before pan automation. No score stores precomputed join corrections.

## Reproduce the listening test

The control is [At the Last Crossing](scores/at-the-last-crossing.json). In Studio, enable **0.75** support for six bowed parts and the four choir parts. Enable **Keep singers** for those four choir parts. Leave everything else as written. For the same changes from a terminal, run the following in the repository root with unused output names.

```sh
node -e "const fs=require('node:fs'),s=JSON.parse(fs.readFileSync('scores/at-the-last-crossing.json')); for(const p of s.parts){if(['principal','celli','violas','violins','bass','choir'].includes(p.voice))p.support=.75; if(p.voice==='choir')p.roster=1} fs.writeFileSync('Connected.json',JSON.stringify(s),{flag:'wx'})"
python studio.py scores/at-the-last-crossing.json Original
python studio.py Connected.json Connected --bundle
node verify_render.mjs Connected.json Connected.wav Verification.json
node measure_phrasing.mjs scores/at-the-last-crossing.json
node measure_phrasing.mjs Connected.json
node blind_print.mjs Original Connected Listen.html "Original settings" "Legato support and consistent singers"
```

The verifier renders with file access limited to the engine, project and stock banks. Its render process has no network, child process or file write access. The outer process compares the entire 24-bit WAV. Reopen the full project in Studio and use **Mix → Check master WAV** to check the browser result. A byte-for-byte match establishes reproducibility under the tested engine and bank versions.

**Listen.html** contains two full 24-bit prints and the same comparison player used on the site. It works offline. The tool checks the sample format and duration against each score, measures integrated loudness and applies one fixed playback gain per take. The first score supplies the section markers. Each round randomly assigns A and B once. Switch with A or B, record a choice or tie, and reveal the settings when ready. Use the opening for context and the exposed voices near 1:20 for a closer listen. Preferences are saved only in the listening browser when local storage is available. The labels stay concealed during playback but can be read in the file source.

## Observed on this score

The two native scores expand to the same 885 events, 24 parts, 37 processing stages and mix after removing the 14 optional player settings. The original print stayed byte-identical with those settings absent. Both prints measured −17.57 LUFS to two decimal places.

| Dry player measurement | Original | With controls |
| --- | ---: | ---: |
| Mean absolute deviation at 286 bowed joins | 1.30 dB | 0.50 dB |
| Mean absolute deviation at 57 choir joins | 1.49 dB | 0.61 dB |
| Dips larger than 4 dB across both groups | 7 | 0 |
| Same vocalist on consecutive notes | 112 of 188 | 156 of 188 |
| Returning vocalists assigned a different seat | 83 | 0 |
| Mean absolute pitch shift for incoming voices | 2.50 semitones | 2.50 semitones |

The read-only measurement command checks dry bowed and vocal parts individually, including muted parts. It compares the centre of each join with the average dB level of two 55 ms windows outside its overlap. The centre window covers 42% of the overlap up to 60 ms. It excludes joins under 40 ms, notes shorter than 175 ms, silent notes and near-silent neighbours. It counts voices in the dominant vowel at each boundary. The maximum possible return count is the smaller section size at that boundary. This describes continuity on one score. It does not rate expression, realism or musical quality.
