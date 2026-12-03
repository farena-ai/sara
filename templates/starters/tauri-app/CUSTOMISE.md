# Notes for customising (for the assistant)

- Page logic goes in `src/lib.js` with tests (`npm test` needs no install).
- New Rust commands: add a `#[tauri::command]` function and list it in `generate_handler!`; give it a
  `#[test]` in `main.rs`.
- Change `identifier` in `tauri.conf.json` to the owner's own (reverse domain) before building.
- Keep the CSP in `tauri.conf.json`.
