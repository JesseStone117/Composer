# Portable Composer tracks

Choose **Export → Full track** to move a `.composer` file between browsers.
Use **Library → Import track** to reopen it as a local copy. Keep the file as a backup.
Clearing browser storage can remove local copies. MIDI and melody JSON only
transfer the lead line.

The file is an ordinary ZIP. To inspect it, rename a copy to `.zip`. Keep the
original for import because general ZIP tools can change the layout. The
browser edits the draft independently of the original recording. If the
publisher supplied a studio project, extract `studio.zip` from the copy to
work with its original production files. **Full track with your ZIP** adds or
replaces this attachment in that export. The editor preserves the attachment
byte for byte and never runs its contents. Only run code from trusted sources.

## Format v1

The archive uses uncompressed entries in this order. Omit absent attachments.

| Entry | Limit | Contents |
| --- | ---: | --- |
| `manifest.json` | 16 KiB | Format `composer-track-1`, ordered list of payload names, sizes, CRC32 and SHA-256 values |
| `track.json` | 64 MiB | Original score including available orchestra parts, editable draft, undo and redo history, editor settings and origin |
| `mix.mp3` | 100 MiB | Original mix, when available |
| `sampler.bin` | 32 MiB | Playback instrument data required by the editor |
| `studio.zip` | 750 MiB | Optional production archive |
| `mix.wav` | 100 MiB | Studio's 24-bit master, mutually exclusive with `mix.mp3` |
| `studio.bin` | 768 MiB | Verified instrument, recorded transition and room banks for a Studio performance |

Studio performances embed the validated recipe under `score.production`. The optional `desk` field carries Studio's original score and undo and redo stacks. The bank blob concatenates the required banks in sorted key order, with byte counts and SHA-256 values fixed by the installed bank manifest. These entries are optional for legacy tracks.

A 44-part performance can include hundreds of MiB of recorded instruments. On opening a Studio export, **Mix check → Check master WAV** compares the SHA-256 of the freshly rendered 24-bit WAV with the WAV inside the imported file. A change to the score or WAV metadata can change the result. An MP3 or JSON import has no stored Studio WAV to compare. The check shows the new digest in that case.

Small edits to a large score use a compact local history. Adjacent states share unchanged JSON text. Full exports carry the complete validated Studio score and retained history, independent of this browser cache.

`public/bundle.js` exports asynchronous `packTrack({state, mix, sampler, studio, banks})`
and `unpackTrack(blob)`. The state is plain JSON with `score` and `draft`, and
attachments are Blobs or null. Numbers retain their JavaScript precision.
`public/session.js` validates the editor state and required attachments.

Import checks every header, payload and directory entry before returning
data. It never resolves embedded paths or URLs. The checksums detect corruption
and do not authenticate the publisher. For a downloaded studio archive,
`verifyStudio(blob, {size, sha256})` checks the byte count and whole-file
lowercase SHA-256 digest in reads of at most 4 MiB.
