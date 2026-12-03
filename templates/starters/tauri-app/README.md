# __PROJECT_NAME__

A desktop app for Windows, Mac and Linux made with Tauri.

- `src/`: the window's page (`index.html`, `main.js`) and its logic (`lib.js`, tested with `npm test`).
- `src-tauri/`: the Rust side (`src/main.rs`, one `greet` command) and the app's settings
  (`tauri.conf.json`).

Run it: install Rust (https://rustup.rs), then `npm install` and `npm run tauri dev`. Build an
installer with `npm run tauri build`. Rust's own test: `cargo test` in `src-tauri`.
