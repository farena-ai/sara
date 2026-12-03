# __PROJECT_NAME__

An installable web app that works offline. It keeps a small list on the device.

- `index.html`, `app.js`: the page and its wiring.
- `lib.js`: the list logic (pure functions, tested).
- `sw.js`: the service worker; it caches the app's files so it opens offline.
- `manifest.json`, `icons/icon.svg`: what the phone or computer shows when it is installed.

Run it with any static file server (for example `npx serve .`) over `http://localhost` or HTTPS,
open it, and choose Install in the browser. Run the tests with `npm test`.
