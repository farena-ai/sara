# Notes for customising (for the assistant)

- Keep logic in `lib.js` (plain functions with tests); keep `App.js` to the screen.
- `npm test` runs without `npm install`; running the app needs `npm install` (network) once.
- `npm run native` makes the native folders once; after that, change Android in `android/` and iOS in `ios/`.
- The app's name is in `app.json` (keep `name` the same as the native project's).
- Store builds, signing keys and accounts are the owner's to set up.
