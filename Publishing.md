# Publishing performances

For a piece of music, upload the mix and editable lead. The app stays running. Use the managed release controller only to change the app. A source commit by itself does not add a piece to the catalog.

## Add a performance

From the repository root, point the uploader at a finished MP3, the matching single-line Composer JSON score and your existing library key file. Use the SSH target for the managed Composer service. Keep the key file outside the repository.

```powershell
node publish.mjs private/score.json private/mix.mp3 --key $keyFile --ssh $composerHost --description "An orchestral study in three movements"
```

The key file contains just the base64url value from your original private study link. The SSH account must be authorized to use Composer's managed storage. The uploader checks the host, service, active runtime identity and mounted volume. It switches to the service account before storing files. Neither a browser login nor a public write endpoint is needed.

Each upload adds a new performance with a fresh ID. The existing pieces and any local browser edits to them stay intact. The tool prints a fragment containing the piece ID. Append it to the site URL to open the score in an unlocked browser. **Keep full links private.** A new device needs the fragment `#piece=<id>&key=<library-key>`. Anyone with that key can open the entire library.

The uploader validates the notes, encrypts the MP3 and the lead together, and updates the encrypted index last. If another upload changed the index, the publisher stops before installing either file. Check **Open** after refreshing if the connection drops. A failed transfer can leave an unlisted package, but the previous index stays usable. The package limit is 100 MiB including base64 encoding. The index limit is 2 MiB. Match the audio duration to the score before publishing.

## Local rehearsal

```powershell
node publish.mjs private/score.json private/mix.mp3 --key $keyFile --local web/library
node web/server.js
```

Open the local app with the private link. After another upload, refresh and choose **Open**. The running server reads only the encrypted index and ID-named packages in the library directory. The directory is ignored by Git. Use a single writer for local uploads.

## Operations

The host manifest declares `library` as a persistent runtime directory. Do not put scores, audio, keys or upload directories under `web/public`. Keep a backup of the original scores, mixes and library key outside the release tree. The server only needs the encrypted files. Run `node --test test_library.mjs web/test.mjs` to check the read-only endpoint and score editor without connecting to a host.
