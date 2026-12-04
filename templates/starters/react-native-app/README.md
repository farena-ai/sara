# __PROJECT_NAME__

An Android and iPhone app made with React Native (no Expo).

- `App.js`: the screen.
- `lib.js`: the logic as plain functions, tested with `npm test` (no install needed for the tests).
- `index.js` and `app.json`: how React Native finds the app.

To run it:

1. `npm install`
2. `npm run native` once: it makes the `android` and `ios` folders with the React Native template of
   the same version (it never overwrites folders that are there).
3. `npx react-native run-android` with a phone plugged in (USB debugging on), or with the server's
   phone emulator running (the project's Build tab, once the owner turned it on).

Android builds need a Java JDK and the Android SDK (the project's Toolchain card checks them). iPhone
builds need a Mac with Xcode. Publishing to Google Play or the App Store needs the owner's developer
accounts (they cost money).
