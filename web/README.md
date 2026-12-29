# Composer melody editor

The homepage lists public recordings newest first, followed by the short study, the full 3:36.6 recording of *The Hollow Crown VII* and drafts saved in this browser. Search for a title or description. Choose **Open score** on the featured recording or select any other card. No account or key is required. Refresh to see new uploads.

## Listen and share

**Orchestra** plays the full mix. Each row shows one part. The brighter bars show which notes are sounding. Select a bar to jump to its start and inspect its pitch and timing. **Find part** scrolls to an instrument. **Fit** shows the whole performance in time and **Compact rows** shows more players at once. Unpitched drums and cymbals show hits. Older performances without an instrument log show only the lead.

**My melody** auditions the editable lead through sampled strings or harp. Changes here leave the original performance intact. The eight-second study has a fixed **Transcription** and an editable lead, both played by Composer.

Takes with the same duration and the same title before the middle dot offer a **Blind comparison** link below the timeline. Listen to the whole performance or loop a section. The two takes share one set of section boundaries. Switch during playback to compare the same instant. Both play at their published levels. Reveal the results to see the titles. Saved one-minute rounds keep their original loops until you reset them.

Use **Library** to switch scores. **Copy link** shares the public library or the current original score. The link omits edits and local drafts. Direct links end in `#library`, `#piece=<id>`, `#study` or `#crown`. Older links open the same public view and obsolete credentials are removed from the address bar and browser storage.

The browser reads the public catalog, short note-only study and built-in score from JSON. It downloads the full mix only for a selected recording. **Export → Orchestra mix** saves the selected package’s original MP3. JSON and MIDI export the editable lead.

## Edit a melody

Press **Fit** for the whole contour or choose a section below the roll. Click to seek or drag over the waveform to set a loop. Drag vertically to repitch. Drop on a different note to exchange pitches without changing the rhythm. Pull the right edge to resize. Double-click an empty lane to insert.

Use **Library → Make a copy** to branch a draft. Edits stay on this device. Use **Export → Melody score** and **Import score** to move a draft to another browser. Export before clearing browser data.

## Local playback

For a new piece, use [the library uploader](../Publishing.md). Composer reads the public library on demand. Only changes to the app require a web release.

Use Node 18 or newer in this folder. Run `npm ci`, `npm test`, `npm run build`, then `npm start`. Open http://127.0.0.1:4173 locally. The server uses the assigned PORT and serves only public assets. It has no upload API, database or account requirement. The host manifest is [server-site.yaml](../server-site.yaml).

## Working with the Python engine

From the repository root, install the Python requirements and run `python fetch_samples.py --hall`. The shipped web assets already work without installing any sample libraries.

- `python crown_vii.py` renders the full score and event log. Run `python roll_score.py` to refresh the lead under `web/public/crown.json`. Review the instrument choices in `CROWN_HANDOFFS` after a rewrite. Re-encode the matching WAV with FFmpeg as a 160 kbps stereo MP3 in `web/public/crown.mix`, preserving credits. The extension keeps this distributable mix separate from local working audio.
- For another composition, run `python roll_score.py Piece-notes.tsv --part flute --duration 38 -o piece.json` with the actual duration and part. Choose **Library → Import score**. For a melody that changes players, pass the handoffs to `reduce_lead` as in `crown()`.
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
