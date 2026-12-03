# Notes for customising (for the assistant)

- Keep the logic in `lib.js` as pure functions with tests; `app.js` only reads the page and saves.
- When you add a file the app needs offline, add it to `FILES` in `sw.js` and bump `VERSION`.
- Change `name`, `short_name` and the colours in `manifest.json` to the owner's.
- No packages unless the owner asks. Run `npm test` after every change.
