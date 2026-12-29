# Composer melody editor

The editor opens the 3:36.6 recording of *The Hollow Crown VII* and a single lead line taken from its performance log. Press **Fit** for the whole contour or choose a section below the roll. Click to seek or drag over the waveform to set a loop. **My melody** plays the editable notes through recorded strings or harp. **Recording** always returns to the unmodified mix.

Drag vertically to repitch. Drop on a different note to exchange pitches without changing the rhythm. Pull the right edge to resize. Double-click an empty lane to insert. Use **Open → Make a copy** to branch a draft, then **Export → Composer score** for an editable file. Edits stay in browser storage on the current device. Export before clearing browser data. The optional private study needs its original link on a new device. Anyone with that link can open it. Keep the fragment out of Git, screenshots and logs.

The eight-second private study contains only an encrypted note list. It uses the same sampled players for **Transcription** and **My melody**. The former always plays the marked pitches, timings and optional dynamic curves. The latter auditions edits.

**Open** also lists private pieces, newest first, when you have the library key. Refresh the page to see new uploads. The browser fetches the encrypted catalog once per page load and downloads a piece only when you open it. **Orchestra** plays the fixed mix. **My melody** auditions edits to the lead. **Export → Orchestra mix** downloads the MP3. JSON and MIDI export the editable lead.

The study and all private pieces share a key. Anyone with a complete private link can open the entire library. Use `#study` or `#piece=<id>` on a browser with the saved key. On a new browser, use a private link ending in `#study=<key>` or `#piece=<id>&key=<key>`. The key stays in the browser. It decrypts the index and each selected package locally. The editor stores the key, preferences and edited notes in browser storage. The audio stays in memory until you close or reload the page.

## Local playback

For a new piece, use [the library uploader](../Publishing.md). Composer reads the private library on demand. Only changes to the app require a web release.

Use Node 18 or newer in this folder. Run `npm ci`, `npm test`, `npm run build`, then `npm start`. Open http://127.0.0.1:4173 locally. The server uses the assigned PORT and serves only public assets. It has no upload API, database or account requirement. The host manifest is [server-site.yaml](../server-site.yaml).

## Working with the Python engine

From the repository root, install the Python requirements and run `python fetch_samples.py --hall`. The shipped web assets already work without installing any sample libraries.

- `python crown_vii.py` renders the full score and event log. Run `python roll_score.py` to refresh the lead under `web/public/crown.json`. Review the instrument choices in `CROWN_HANDOFFS` after a rewrite. Re-encode the matching WAV with FFmpeg as a 160 kbps stereo MP3 in `web/public/crown.mix`, preserving credits. The extension keeps this distributable mix separate from local working audio.
- For another composition, run `python roll_score.py Piece-notes.tsv --part flute --duration 38 -o piece.json` with the actual duration and part. Choose **Open → Import score**. For a melody that changes players, pass the handoffs to `reduce_lead` as in `crown()`.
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
