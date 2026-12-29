# Publishing performances

Every performance in the public library is available to anyone who visits the site. A music upload takes effect on refresh. Only a change to the app needs a managed release.

## Add a performance

From the repository root, provide the finished MP3 and its matching Composer JSON. Use the authorized SSH target for the Composer service. Leave draft material and source recordings outside the upload.

```powershell
node publish.mjs private/score.json private/mix.mp3 --public --ssh $composerHost --description "An orchestral study in three movements"
```

When a matching `mix-notes.tsv` sits next to `mix.mp3`, the uploader uses Python to include every recorded instrument event. Use `--log path/to/performance.tsv` to specify a different log. A score with an embedded `orchestra` array already has its parts. Explicit logs override embedded parts. Without either source, the viewer shows just the melody. Sample filenames are excluded from the published score.

Each upload has its own ID. The command prints a fragment that you can append to the site URL, for example `#piece=<id>`. Refresh the homepage for the new catalog. A listener's edits stay in their browser. The browser has no write access to the library.

The publisher checks the host and service, drops privileges to the service account, and writes to its verified persistent mount. It validates the score, checks the transferred bytes and stores the combined package before updating the catalog. If another upload changed the index during transfer, it stops. Refresh before repeating an interrupted transfer. A failure can leave an unlisted package, while the previous catalog remains usable.

Match the duration in the JSON to the MP3 before uploading. Each piece can be up to 100 MiB with base64 encoding. The catalog can be up to 2 MiB. To update the one built-in note-only study, use `node publish.mjs private/study.json --public --study --ssh $composerHost`. This replaces its existing note data and has a limit of 4 KiB.

## Local rehearsal

```powershell
node publish.mjs private/score.json private/mix.mp3 --public --local web/library
node web/server.js
```

Open the local app at http://127.0.0.1:4173. Use one writer for local uploads. The directory is ignored by Git. Run `node --test test_library.mjs web/test.mjs` to test dynamic content and the editor.

## Operations

The host manifest declares `library` as a persistent runtime directory. Keep mixes, scores, credentials and working files outside the web package. Keep a backup of the original mixes and scores. Public packages are plain JSON. The earlier encrypted archive uses separate filenames and is absent from the public catalog. The server never needs an archive key or listener credentials.
