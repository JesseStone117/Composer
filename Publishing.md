# Publishing performances

Every performance in the public library is available to anyone who visits the site. A music upload takes effect on refresh. Only a change to the app needs a managed release.

## Add a performance

For [Studio scores](Studio.md), render with `python -B studio.py scores/the-light-you-left-on.json private/Light --maps --bundle`. Use `private/Light-Score.json` and `private/Light.mp3` as the publisher inputs. The publisher verifies the embedded performance against the public parts. To make a public, data-only archive with the returned ID, call `studio.archive('private/Light', piece_id)` in Python and publish `private/Light-Studio.zip` as described below. Keep the full `.composer` file as your own portable copy.

From the repository root, provide the finished MP3 and its matching Composer JSON. Use the authorized SSH target for the Composer service. Leave draft material and source recordings outside the upload.

```powershell
node publish.mjs private/score.json private/mix.mp3 --public --ssh $composerHost --description "An orchestral study in three movements"
```

When a matching `mix-notes.tsv` sits next to `mix.mp3`, the uploader uses Python to include every recorded instrument event. Use `--log path/to/performance.tsv` to specify a different log. A score with an embedded `orchestra` array already has its parts. Explicit logs override embedded parts. Without either source, the viewer shows just the melody. Sample filenames are excluded from the published score.

Each upload has its own ID. The command prints a fragment that you can append to the site URL, for example `#piece=<id>`. Refresh the homepage for the new catalog. A listener's edits stay in their browser. The browser has no write access to the library.

The publisher checks the host and service, drops privileges to the service account, and writes to its verified persistent mount. It validates the score, checks the transferred bytes and stores the combined package before updating the catalog. If another upload changed the index during transfer, it stops. Refresh before repeating an interrupted transfer. A failure can leave an unlisted package, while the previous catalog remains usable.

Match the duration in the JSON to the MP3 before uploading. Each piece can be up to 100 MiB with base64 encoding. The catalog can be up to 2 MiB. To update the one built-in note-only study, use `node publish.mjs private/study.json --public --study --ssh $composerHost`. This replaces its existing note data and has a limit of 4 KiB.

## Publish a verified orchestral performance

Start with the native manuscript and WAV from the [orchestral guide](Orchestra.md). Generate a fresh verification receipt with `node verify_render.mjs manuscript.json private/Take.wav private/Take.proof.json`. Publish the expanded `-Score.json` and MP3 using the steps above. For a companion ZIP that includes both the manuscript and the receipt, run this in Python, using the ID from the upload.

```python
from studio import archive
archive('private/Take', piece_id, manuscript='manuscript.json', proof='private/Take.proof.json')
```

The packager expands the manuscript, checks it against the performance, and verifies the manifest and WAV hashes. Review this ZIP before publishing it. The receiver reads the fixed number of bytes of the trusted local publishing script from SSH standard input. Only the remaining bytes are treated as upload data. This keeps the command line short even with the full validation code on Windows.

## Local rehearsal

```powershell
node publish.mjs private/score.json private/mix.mp3 --public --local web/library
node web/server.js
```

Open the local app at http://127.0.0.1:4173. Use one writer for local uploads. The directory is ignored by Git. Run `node --test test_library.mjs web/test.mjs` to test dynamic content and the editor.

## Operations

The host manifest declares `library` as a persistent runtime directory. Keep mixes, scores, credentials and working files outside the web package. Keep a backup of the original mixes and scores. Public packages are plain JSON. The earlier encrypted archive uses separate filenames and is absent from the public catalog. The server never needs an archive key or listener credentials.

## Attach production data to a public performance

Anyone can download this optional ZIP. Review every file before publishing. Keep private project backups, recordings, rendered audio, instrument samples, code, credentials and machine-specific paths out of it. The validator checks common mistakes. It cannot determine whether every value in a score or text file is safe to disclose.

Include a small `studio.json` at the root. Set `id` to the 32 lowercase hex digits from the published link. Set `mixSha256` to the 64 lowercase hex digits of the original published MP3's SHA-256 checksum. Hash the exact MP3 bytes before base64 encoding.

```json
{
  "format": "composer-studio-1",
  "public": true,
  "id": "<published track ID>",
  "mixSha256": "<SHA-256 of the published MP3>"
}
```

Include the score and performance data alongside the manifest. Use relative paths such as `Composer/Score/events.tsv` or `Composer/Performance/console.json`. The ZIP can contain UTF-8 JSON, TSV, CSV, TXT and Markdown files, MIDI (`.mid`) and numeric Composer MixCurve `.npz` files. Use stored or deflated ZIP entries. Limits are 750 MiB for the ZIP, 2 GiB expanded, 8,192 entries, 128 MiB per NPZ and 32 MiB per other file.

Run the offline check first. For a local rehearsal, use the existing directory that contains the public track and catalog. Use the authorized Composer SSH target to publish.

```powershell
python -B publish_studio.py $pieceId private/studio.zip --check
python -B publish_studio.py $pieceId private/studio.zip --local web/library
python -B publish_studio.py $pieceId private/studio.zip --ssh $composerHost
```

The offline check prints the ID, byte length, ZIP checksum and declared mix checksum. A local or SSH upload also checks the catalog and hashes the stored MP3. SSH verifies the active service and persistent volume before transfer. The publisher verifies the received bytes and refuses to overwrite a different attachment. Retry an interruption with the identical ZIP. Publish a new track ID for a different edition.

The running app serves `/library/<id>.studio.zip` and `/library/<id>.studio.json` once both files are in place. The JSON gives the exact ZIP size in bytes and its SHA-256 checksum in `size` and `sha256`. Verify both before importing. No release is needed for a new attachment. Run `python -B -m unittest -v test_studio` for local tests without a network transfer.
