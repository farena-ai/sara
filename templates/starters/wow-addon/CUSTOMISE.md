# Notes for customising (for the assistant)

- Keep logic as plain functions on `ns.Core` (tested in `tests/core_test.lua`); keep game wiring (frames,
  events, slash commands) thin.
- Every new Lua file goes in the .toc, in load order. The lint warns about files the .toc never loads.
- Never make globals except the saved variables (`## SavedVariables:`); list new ones in the .toc and
  in `.luacheckrc` `globals`.
- When the addon calls more of the WoW API, add a stand-in to `tests/wowstub.lua` and the name to
  `.luacheckrc` `read_globals`.
- The folder name and the .toc name must stay the same, or the game does not load it.
