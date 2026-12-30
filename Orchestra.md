# Writing for the orchestra in Composer

See [Connected playing](Phrasing.md) for legato support, choir casting, faithful rehearsal takes and offline blind listening tests.

The newer [precision guide](Precision.md) includes [At the Last Crossing](https://composer.jessestone.dev/#piece=d81794f949ec8629b1839250a92d06b9), adaptive and dense maps, editing instructions and the 37-stage audit.

[Listen to The Names We Carried](https://composer.jessestone.dev/#piece=9296f592a6c24b4932754ce16bf13daf) · [Edit all 44 parts](https://composer.jessestone.dev/studio.html?piece=9296f592a6c24b4932754ce16bf13daf) · [Manuscript](scores/the-names-we-carried.json) · [Render receipt](scores/the-names-we-carried.proof.json) · [Production ZIP](https://composer.jessestone.dev/library/9296f592a6c24b4932754ce16bf13daf.studio.zip)

## Listen for the handoffs

The opening violin reaches past the tonic, then leans back into it. The flute, oboe and horn pick up fragments of the line about thirty seconds in. Eight wordless vocal parts arrive with the orchestra, then stand exposed after the bell around 1:09. The high violin stretches the opening idea across the second crest. At 1:51 the bass moves to C under the voices. After the orchestra falls away the original call returns quietly. Listen for the last change of harmony on the harp.

The 144.773-second performance uses 44 parts, 2,063 written events, 24 instrument choices and one measured room bank. The 299 vocal entries produce 1,127 individual singer performances. A layer blend can involve two groups of voices on one written note. Eleven timed processors run in the mix. Every note, choice of take, expression curve, mix setting and stage is in the score or in the documented defaults of the shared renderer.

## Make a change in the browser

1. Open the performance above. The public player streams the finished mix. **Orchestra → Studio** loads the complete score. Entering Studio from **My melody** starts a new working copy of only the lead.
2. Choose **Compact** and use the part menu to go to **Soprano I**. Seek to 1:10. Select **Rehearse 8 s**. The worker loads the sounding parts and allows two seconds of lead-in for the room. Playback, measurements and selection remain on the piece's clock.
3. Select a note. Change **Vowel**, **Blend into**, or **Expression → Articulation blend**. Choose **Specific recording** to hear a single singer instead of rotating through the section. **Player** controls the maximum singers per layer, tuning spread, onset spread, vibrato reduction and release stagger. The choir sings recorded vowels. There is no speech synthesis or lyric model.
4. Move to the violin. **Player** sets the default bow pressure, bow contact and legato. Under **Note**, adjust the handoff, release, bend and slide into the next pitch. Joined notes meet within 12 ms. A rest starts a new attack. **Use player settings** clears local overrides. **Inspect** shows which recordings were selected.
5. On the harp, **Attack matching** compares short windows at the pluck against the calibrated body level. It leaves the first 4 dB of difference alone, then reduces an unusually loud take as a whole. It also works for recorded hits and short string articulations. **Inspect** shows the amount.
6. Use **Hold edits** for several changes, then **Render**. **From cursor** moves a rehearsal to another passage. A rehearsal has its own loudness, shortened boundary notes and a partial hall tail. Only **Full performance** enables a final master or full track export.
7. Choose **Export → Full track** to take the score, undo history, instrument banks, sampler and WAV to another machine. This example is about 325 MB. **Studio score** contains just the expanded editable instructions. It needs matching banks. **Open** accepts either file and also accepts the original manuscript. Local edits leave the public recording untouched.

## How the mix is routed

Each part is performed, seated and analysed. Competing notes and persistent resonances inform limited per-band adjustments. Priority is a phrase control. The measured hall receives independent sends from these players. Direct audio and sends share the section fader, pan, tone and stereo width. The section send trim changes only the hall feed.

**Mix → Section mixer** can route and solo eight families. The initial routes are strings, woodwinds, brass, voices, percussion, harp and bells, soloists, and other. A player can move to any bus. Section inserts process the direct sum. Hall inserts process the convolved return. Master inserts process their sum after stereo imaging and before final level and peak control. Stages on a given destination run in list order. Stages on different destinations follow the signal flow.

**Mix → Processing stages** allows up to 64 stages. Start with one band, change its frequency and width, then draw the gain over time. A detector can follow attacks, sustained bodies, loud or quiet material, or a persistent resonance. Tone applies continuously. Set the time interval and edge fade, link stereo or set centre, sides and balance separately. Bypass and reorder stages to audition choices.

**New map** starts a flat time-frequency surface. Select a cell to change gain. Adding a time or frequency interpolates the existing values. Unlink stereo to edit three channels. **Import map** and **Save map** exchange plain JSON with increasing `times` in seconds, `hz` in Hz and time-major `values` in dB. A cell has one linked gain or three interleaved values for centre, sides and right-minus-left balance. The graph spaces cells evenly for selection. The mixer interpolates at the actual coordinates. Windows run from 256 to 65,536 samples in multiples of eight. The original fast mode pads non-power-of-two windows. Choose Precision for the exact transform length. Adaptive stages measure the current performance.

## Write a manuscript in beats

The optional `composer-manuscript-1` format is plain JSON. The [reader](web/public/studio/manuscript.js) expands it to the same [validated performance](web/public/studio/score.js) used by the editor. A small example follows.

```json
{
  "format": "composer-manuscript-1",
  "title": "Handoff exercise",
  "beats": 8,
  "tempo": [[0,68],[4,74],[8,56]],
  "tail": 3,
  "sections": [[0,"Call"],[4,"Answer"]],
  "themes": {"call":"D4/1.5 A4/0.5 G4 F4"},
  "parts": [
    {"voice":"principal","name":"Call","bow":0.55,"phrases":[
      [0,[0.41,0.64,0.32],"call",{"edits":{"1":{"slide":-9}}}]
    ]},
    {"voice":"clarinet","name":"Answer","phrases":[
      [4,[0.49,0.61,0.26],"call",{"transpose":-7,"gate":0.94}]
    ]},
    {"voice":"harp","attackMatch":0.75,"phrases":[
      [0,0.38,"D3+A3/4 G2+D3/4",{"roll":0.035,"ring":1.3}]
    ]}
  ]
}
```

- Start the tempo map at beat zero with pairs of beat and beats per minute. The conductor linearly interpolates **seconds per beat**, then integrates it. Note entrances and releases follow the same changing clock. `tail` adds seconds for the room.
- A phrase is `[startBeat, strength, notesOrTheme, optionalSettings]`. Strength may be a number or evenly spaced points interpolated over the phrase. Spaces separate tokens. A standalone `|` marks a bar visually. Use `r` for a rest, `+` for a chord, and `C#4/0.5*0.8@1!` for a half-beat note at 80% strength on the second layer with an attack accent. Duration defaults to one beat. Layer indices start at zero.
- A part's `style` supplies reusable phrase settings. `transpose` is in semitones, `scale` scales beat lengths, `gate` scales sounding duration, `repeat` counts repetitions, `step` is their beat spacing and `stress` cycles through gain multipliers. `roll`, `ring` and `nudge` are in seconds. Negative rolls reverse the written chord order.
- `edits` overrides zero-based played notes within the phrase, including individual chord pitches across repetitions. Rests consume time without taking an index. `shape`, `bend`, `tone` and `blend` use evenly spaced values. `fader` uses seconds from the note's start and dB. The note inspector exposes the expanded values.
- Part, bus, EQ and master automation and stage start and end positions in a manuscript use beats. Stage fades, per-note time overrides and map axes remain in seconds. All timeline positions in the expanded score use seconds. Attack, release, timing offset (`shift`), handoff and legato (`join`) use milliseconds. Tuning uses cents.
- Instrument IDs and boundaries appear in [sections.js](web/public/studio/sections.js) and [score.js](web/public/studio/score.js). [takes.js](web/public/studio/takes.js) lists layers, recorded roots and sample names. `take` chooses a recorded MIDI root. `sample` selects a specific one-based recording within the layer. Zero selects automatic rotation. `seed` makes casting reproducible.

## Reproduce the print

Use a checkout of this revision. The packed banks are in Git. Rendering a native score needs Node only. The independent check uses Node 26 or newer for network permissions.

```powershell
node render_studio.mjs scores/the-names-we-carried.json private/Names --compare --bundle
node verify_render.mjs scores/the-names-we-carried.json private/Names.wav private/Names.proof.json
```

The verifier starts a separate Node process with an explicit read list for the verifier, package metadata, Studio engine, input score, bank manifest and required banks. Network access, writes, add-ons, workers and child processes are disabled in that process. It generates the WAV in memory. The parent alone opens the expected WAV and compares the entire file by SHA-256. The receipt records the input, expanded score, engine, bank and WAV hashes. Use a fresh receipt filename. This is a reproducibility check for trusted code, not a way to run third-party code.

The expected WAV has 6,384,506 stereo frames at 44.1 kHz, 24-bit PCM. Its SHA-256 is `0d4a2d0d6f356527a522d8b227abc1c36f70c8cdbdc6d68f4442b990dc75a8b8`. In Studio choose **Mix check → Check master WAV** to see the current hash. Directly opening a Studio `.composer` export also lets the page compare the fresh print with the imported WAV. The worker receives only the score and banks. A change to WAV metadata also changes the digest. The published MP3 is a separate lossy listening copy.

The test below exercises a 224-second, 44-part workload with 1,814 artificial events, 480 vocal entries and 37 timed passes. It uses only counts as a capacity benchmark. No old performance, melody, audio, timing or fitted map is loaded. Capacity and reproducibility are distinct from artistic quality or equivalence to any earlier recording.

```powershell
$env:COMPOSER_STRESS='1'
node --test web/orchestra.test.mjs
```

## Sources

The [credits](web/public/studio/credits.txt) identify the isolated VSCO 2 CE notes, VocalSet long tones and OpenAIR room responses. The optional rebuilding procedure is in [Studio.md](Studio.md). The [vocal manifest](players/vowels.json) pins individual byte ranges, sizes and checksums. A repository checkout already contains the playable banks. Raw source downloads are only needed to rebuild them.
