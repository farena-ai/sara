# __PROJECT_NAME__

A desktop app for Windows, Mac and Linux made with Electron.

- `main.js`: the app and its window (the page has no Node access).
- `preload.js`: the one bridge the page may use.
- `index.html`, `renderer.js`: the page.
- `lib.js`: logic as plain functions, tested with `npm test` (no install needed for the tests).

Run it: `npm install`, then `npm start`. Installers (electron-builder or Electron Forge) and code
signing are a later step.
