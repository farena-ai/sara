# __PROJECT_NAME__

A World of Warcraft addon.

- `__PROJECT_NAME__.toc`: the addon's name, game version (Interface) and the files it loads, in order.
- `Core.lua`: the logic, on the addon's own table (no leaked globals), and loading the saved notes.
- `Commands.lua`: the slash command (`/` and the addon's name in small letters): `hello`, `note <text>`, `list`.
- `tests/`: the tests, run with `lua tests/run.lua` (plain Lua 5.1 or LuaJIT, with WoW API stand-ins in
  `tests/wowstub.lua`). The project's Build tab runs them and the lint (luacheck with the WoW API).

Set `## Interface:` to your game's version: in the game, `/dump select(4, GetBuildInfo())`.

To try it in the game: copy this folder (its name must stay the same as the .toc's) into
`World of Warcraft/_retail_/Interface/AddOns/`, then `/reload`.
