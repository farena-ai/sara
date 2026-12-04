# Home dashboard, scenes and routines (T212 W12)

The household at a glance from Home Assistant, and scenes and routines made on the page or by chat.
It builds on the existing Home Assistant connection (docs/HOME_ASSISTANT.md, Settings → Home Assistant):
the same address, the same token in the vault, the same service calls.

## Where it is

- Sidebar → **Home dashboard** (`#house`, after Family; owner only, not pinned). Without Home Assistant
  connected it shows a card that links to Settings → Home Assistant.
- Groups: who is home, heating and cooling, lights, switches, locks, blinds and doors, the useful
  sensors (temperature, humidity, power, battery and the like; noisy ones are left out), media and
  Home Assistant's own scenes. Unavailable entities are left out.
- **Scenes**: a name and a list of changes (turn on/off, toggle, brightness, temperature, lock/unlock,
  open/close, run). **Routines**: a scene at a time, at sunrise or at sunset (with an offset), on some
  weekdays.

## The guard: nothing changes at home without his OK

- Reading the dashboard is free.
- Every change at home waits for an approval card in the **Home** conversation (the page shows the
  same Allow / Deny box): a tap on a device, running a scene, writing a routine into Home Assistant and
  taking it out again. Deny calls nothing.
- Saving a scene or a routine changes nothing at home.
- A routine is written into Home Assistant as an automation with the id `noetrel_routine_<id>`
  (`POST /api/config/automation/config/<id>`, then `automation/reload`). Home Assistant then runs it,
  even when this server is off. It can only be removed here after it is taken out of Home Assistant,
  and a scene used by a routine can't be removed.

## In chat

- `home_scene` (auto): list, save, remove scenes. `home_scene_run` (ask): run one.
- `home_routine` (auto): list, save, remove routines. `home_routine_push` (ask): put one into Home
  Assistant or take it out (`stop: true`).
- The old `home_status` and `home_control` tools are unchanged.

## For developers

- `src/home-scenes.ts`: tables `home_scenes`, `home_routines`, `home_kv`; `HomeScenes`, `dashboardOf`,
  `automationOf`, the tools (`createHomeSceneTools`). Test seam `homeDeps.fetch`.
- `src/tools/home.ts`: `haClient`, `haChange`, `HOME_ACTIONS` shared by the old and the new tools.
- `src/routes/home-dash.ts`: `GET /api/home-dash`, `POST /api/home-dash/control`,
  `/api/home-dash/scenes[/:id[/run]]`, `/api/home-dash/routines[/:id[/push|unpush]]`. Owner only (403).
- `src/features/home-dash.ts`; web: `web/house.js`, `web/work2-kit.js`, `web/work2.css`.
- Tests: `test/t212j-home.test.ts` (a stand-in Home Assistant; nothing real is called).
