# Composer melody editor

## Studio

### Unison voices and tubular bells

Select **Choir · belted accents** for a short sung attack. Choose **Open ah**, **Oh** or **Eh** on each note. To sustain a long vowel, write a second part with **Chamber choir · soft to strong**. You can change dynamics through the phrase there. The belted recordings play once.

**Unison timing** is available on the player and on individual notes. Start around 0.8 on the closest singers and 0.4 farther back. The slider tightens entries, consonants and releases without retuning the voices. **Entry spread** sets the original timing range. **Row depth** still controls distance and room sound. **Attack alignment** compensates for the lead-in on individual short recordings. After rendering, select a note and open **Inspect** to see the entrance and release spans. The number of voices counts layered performances. The same singer may perform in several rows.

Choose **Tubular bells** under **Harp & bells** for a pitched strike. Pick the soft or strong recording on each note. Leave the note long enough to let the bronze ring. For an immediate downbeat, raise **Attack alignment**. The playback range of the recordings is C4 through E5 at whole-tone intervals.

### Working with a score

Choose **Studio** to build a performance or open a Studio-enabled piece in the orchestra view first. Select a part, shape its notes, then compare the players, hall and master. The same renderer runs in the browser and from the repository. Older releases supply the lead for a new sketch. Read the [Studio guide](../Studio.md) for editing, listening and export.

The homepage lists public recordings newest first, followed by the short study, the full 3:36.6 recording of *The Hollow Crown VII* and drafts saved in this browser. Search for a title or description. Choose **Open score** on the featured recording or select any other card. No account or key is required. Refresh to see new uploads.

## Listen and share

**Orchestra** plays the full mix. Each row shows one part. The brighter bars show which notes are sounding. Select a bar to jump to its start and inspect its pitch and timing. **Find part** scrolls to an instrument. **Fit** shows the whole performance in time and **Compact rows** shows more players at once. Unpitched drums and cymbals show hits. Older performances without an instrument log show only the lead.

**My melody** auditions the editable lead through sampled strings or harp. Changes here leave the original performance intact. The eight-second study has a fixed **Transcription** and an editable lead, both played by Composer.

Takes with the same duration and the same title before the middle dot offer a **Blind comparison** link below the timeline. Listen to the whole performance or loop a section. The two takes share one set of section boundaries. Switch during playback to compare the same instant. Both play at their published levels. Reveal the results to see the titles. Saved one-minute rounds keep their original loops until you reset them.

Use **Library** to switch scores. **Copy link** shares the public library or the current original score. The link omits edits and local drafts. Direct links end in `#library`, `#piece=<id>`, `#study` or `#crown`. Older links open the same public view and obsolete credentials are removed from the address bar and browser storage.

The browser reads the public catalog, short note-only study and built-in score from JSON. It downloads the full mix only for a selected recording. **Export → Orchestra mix** saves the original MP3. JSON and MIDI export the editable lead.

## Back up a complete track

1. Open a score and choose **Export → Full track**. Keep the resulting `.composer` file. It contains the original score, all available orchestra events, dynamics and sections, the editable lead, the current undo and redo history, the sampled instruments and the original mix when present. It also remembers the playhead, loop, playback mode, speed, volume, selected notes and editor view.
2. In any Composer browser, choose **Library → Import track** and open the file. Playback starts paused. Composer verifies the contents, then saves a new private copy in IndexedDB. Reimporting the same file creates a separate copy. Open it again from the library, switch between the performance and your melody or keep editing. **Reset** restores the original lead.
3. Export again after making changes. Clearing site data can erase local tracks. Keep your backup outside the browser.

The export menu shows the number of orchestral events and whether a studio ZIP is attached. **Full track** includes that ZIP automatically. Use **Export → Studio archive** to save it separately from a published recording or an imported copy. Older releases preserve everything the app stored for them. They may lack an orchestration log or the separate production files. **Full track with your ZIP** embeds a production archive from your device in place of any existing attachment for that export only. Composer treats its contents as opaque data. See [the portable track format](TrackFormat.md) for file limits and verification.

## Edit a melody

Press **Fit** for the whole contour or choose a section below the roll. Click to seek or drag over the waveform to set a loop. Drag vertically to repitch. Drop on a different note to exchange pitches without changing the rhythm. Pull the right edge to resize. Double-click an empty lane to insert.

Use **Library → Make a copy** to branch the lead into a new melody. Edits stay on this device. Use **Export → Melody score** and **Library → Import track** to move only the melody as JSON.

## Local playback

For a new piece, use [the library uploader](../Publishing.md). Composer reads the public library on demand. Only changes to the app require a web release.

Use Node 18 or newer in this folder. Run `npm ci`, `npm test`, `npm run build`, then `npm start`. Open http://127.0.0.1:4173 locally. The server uses the assigned PORT and serves only public assets. It has no upload API, database or account requirement. The host manifest is [server-site.yaml](../server-site.yaml).

## Working with the Python engine

From the repository root, install the Python requirements and run `python fetch_samples.py --hall`. The shipped web assets already work without installing any sample libraries.

- `python crown_vii.py` renders the full score and event log. Run `python roll_score.py` to refresh the lead under `web/public/crown.json`. Review the instrument choices in `CROWN_HANDOFFS` after a rewrite. Re-encode the matching WAV with FFmpeg as a 160 kbps stereo MP3 in `web/public/crown.mix`, preserving credits. The extension keeps this distributable mix separate from local working audio.
- For another composition, run `python roll_score.py Piece-notes.tsv --part flute --duration 38 -o piece.json` with the actual duration and part. Choose **Library → Import track**. For a melody that changes players, pass the handoffs to `reduce_lead` as in `crown()`.
- `python roll_tones.py` rebuilds the sampled instrument bank. It checks 26 CC0 source recordings against the local manifest.
- `python -m unittest -v test_roll_score` checks the export and import timing.

Exported JSON stores the title, duration in seconds, instrument, section starts and ordered, non-overlapping notes. Each note has time `t` and duration `d` in seconds, integer MIDI pitch `p` and part name `part`. Rehearse an exported line with Composer as follows.

```python
import json
from pathlib import Path
from ensemble import Ensemble
from roll_score import lead_line
import rooms

path = Path('edit.json')
duration = json.loads(path.read_text(encoding='utf-8'))['duration']
players = Ensemble(duration=int(duration) + 4)
players.line('v', 0, .48, lead_line(path))
players.render('edit-strings', 'Melody study')
rooms.tag_wave('edit-strings.wav', 'Melody study')
```

Use this first pass to hear the shape. Choose the final registers, bow changes and instrumentation by ear. MIDI export and JSON use the original written timing. Playback speed is an audition control.
