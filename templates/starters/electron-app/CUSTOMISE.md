# Notes for customising (for the assistant)

- Keep `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`; add features through
  `preload.js` one function at a time.
- Put logic in `lib.js` with tests. `npm test` runs without `npm install`.
- Keep the Content-Security-Policy in `index.html`.
