# One feature in one place (D3): the feature registry

Before D3 a feature was wired by hand in many files. This page maps where three recent features were
wired (3.57.0), says which of those places now read the feature registry (`src/features/`), and how
to add a feature.

## 1. Where a feature was wired (3.57.0)

### Calendar (T95)

| Place | What it held |
|---|---|
| `src/server.ts` | import `createCalendarViewRoutes`, `const calendarViewRoutes = …(ctx)`, a line in the dispatch chain |
| `src/routes/calendar-view.ts`, `src/calendar-view.ts` | the feature itself (`/api/calendar`) |
| `src/main.ts` | `calendar_update` added to the two `calendarNames` sets (the owner's and a member's calendar tools) |
| `src/tools/google.ts`, `src/tools/mail.ts`, `src/timeline.ts` | the new tool, its Outlook routing, its Undo record (`registerAction`) |
| `src/planner.ts`, `src/money/store.ts`, `src/routes/planner.ts`, `src/routes/money.ts`, `src/routes/recall.ts` | `PATCH` routes for reminders and bills; recall passes time reminders on (`NEXT`) |
| `src/guide-howto.ts` `VIEW_TITLES` | `calendar: 'Calendar'` after Planner (the guide's index) |
| `web/nav.js` | `DESTS`, `DEFAULT_PINS`, `DIALOG`, the pin-once code for devices with saved pins (`withNewPins`) |
| `web/app.js` | the import, `placeKey` (Alt+C), `PLACE_ICON`, `SHORTCUTS` (KeyC), `VIEWS` (`#view=calendar`), the bottom bar, the `today` event parts, Today closing it, `initCalendar` and the sidebar button |
| `web/howto.js` | `VIEW_HOWTO.calendar` and a special case in `mountViewHowtos` (appended, class `cal-howto`) |
| `web/howto.json`, `web/index.html`, `web/calendar*.js/css`, `web/i18n/*.json` | its questions, sidebar button and view markup, the view, translations |
| tests reading source as text | `ui-cleanup`, `v3-design`, `v4d-pages` (the `DEFAULT_PINS`/`DESTS` literals) |

### Tailscale (T89)

| Place | What it held |
|---|---|
| `src/server.ts` | import, `const tailscaleRoutes`, a dispatch line; `pickCompanion` honours her door (`DOOR_COMPANION`); the pairing QR uses her own address (`tailnodes.addressOf`) |
| `src/main.ts` | her device starts with Sara (`tailnodes.attach/startAll`) and stops at shutdown |
| `src/routes/her.ts` | removing a companion stops her device |
| `src/backup.ts` | `companions/<id>/tailscale-node` left out of backups |
| `src/reach.ts` | `ownUrl` first among the addresses |
| `web/index.html` | the `co-tailscale` Settings page; the old Devices block replaced by a link |
| `web/settings-nav.js` `SETTINGS_ORDER` | `co-tailscale` after `co-spotify` |
| `web/settings-search.js` | `SETTINGS_KEYWORDS['co-tailscale']` (and words moved off `dh-devices`), a ranking rule |
| `web/settings-services.js` `MARK` | `co-tailscale=Ts` |
| `web/tips.json`, `web/i18n/*.json`, `web/tailscale*.js`, `web/app.js` | the page's tip, translations, the page code, old links landing on it |

### Read together (E5, F7 = T74, T80)

| Place | What it held |
|---|---|
| `src/server.ts` | import, `const readTogetherRoutes`, a dispatch line |
| `src/main.ts` | `app.readTogether = new ReadTogether(…, new ReadingPlaces(store.db))` |
| `src/chat.ts` | the `readTogether` field of `AppContext`; in the turn: `readTogetherTools`, `readTogetherPins`, `readTogetherOutside`, `readTogetherSection`, `stop` on a new chat |
| `src/lean.ts` | the short tool list's group for `reading_point` |
| `src/ask-everything.ts`, `src/family-screen.ts` | strangers' words; the family screen sets `readTogether: undefined` |
| `src/tools/reading-point.ts` | the tool |
| `web/read-together.js`, `web/watch-together.js`, `web/library.js`, `web/app.js`, `web/index.html`, `web/persist.css`, `web/i18n/*.json` | the panel, the Library's button, the tool event, markup, layout, translations |

Pattern: every feature touches `src/server.ts` three times, a list or two in `src/` (companion keys,
owner settings, backups, `/api/settings` GET and PUT, the guide's views) and four to eight web lists.

## 2. The registry

Each feature has one file, `src/features/<name>.ts`, exporting a typed `Feature` (`src/features/types.ts`).
`src/features/index.ts` lists them in `FEATURES` and makes the lists the rest of Sara reads.

| Feature field | Read by | Was |
|---|---|---|
| `routes: lazyRoutes([families], () => import(route file), (m) => m.create…)` | `src/server.ts`: one `featureRouteHandler` in the dispatch chain | an import, a `const` and a dispatch line each |
| `settings: [{ key, default, read, write }]` | `src/routes/admin.ts` GET and PUT `/api/settings`; `src/companions.ts` `INHERIT_DEFAULTS` | hand-written fields and checks |
| settings types: `declare module '../settings.ts' { interface Settings { … } }` in the feature file | TypeScript everywhere | a field in `src/settings.ts` |
| `companionKeys`, `inheritKeys` | `src/companions.ts` `COMPANION_KEYS`, `INHERIT_KEYS` | the literal lists |
| `ownerSettings`, `memberRoutes` | `src/household.ts` `OWNER_SETTINGS`, `MEMBER_ROUTES` | the literal lists |
| `backupSkip` | `src/backup.ts` walk | a regex line |
| `view: { id, title, after, pin, dialog, key, icon, howto }` | `src/guide-howto.ts` `VIEW_TITLES`; through `web/features.js`: `web/nav.js` `DESTS`, `DEFAULT_PINS`, `DIALOG`; `web/app.js` `placeKey`, `PLACE_ICON`; `web/howto.js` `VIEW_HOWTO` and where the block goes | the literal lists and the Calendar special case |
| `pages: [{ id, mark, keywords }]` | through `web/features.js`: `web/settings-services.js` `MARK`, `web/settings-search.js` `SETTINGS_KEYWORDS` | the literal entries |
| `tools` | listed only (the tools are made where the companion's tools are built); a test checks they are real | — |

On the registry now: Calendar (T95), To-do sync (T207, routes, four Settings pages and a tool), Tailscale (T89), Read together (F7), Look first (T53, a setting
followed by other companions) and Let Grok search the web itself (F12, a setting). Everything else
still uses the hand-written lists, which stay the base the registry adds to.

The browser cannot import TypeScript, so `node scripts/gen-features.ts` writes the web half to
`web/features.js` (data only). `test/d3-features.test.ts` fails when that file is out of date, and pins
every derived list to the 3.57.0 one (order included where order shows: views, sidebar, guide, pins).

Route files are imported on the first request to their family, with the server's own `ctx`; feature
files import no server code at load time, so `src/companions.ts`, `src/household.ts` and the guide
scripts can read the registry cheaply. Each family belongs to one feature and no other route file
answers it, so one place in the dispatch chain serves them all.

## 3. Adding a feature

1. `src/features/<name>.ts`: the `Feature` with what it has (routes, settings with their default and
   checks, companion keys, a view, Settings pages, tools); settings types by `declare module`.
2. One line in `FEATURES` (`src/features/index.ts`).
3. `node scripts/gen-features.ts` if it has a view or a Settings page.
4. Still by hand: its markup in `web/index.html`, its `web/tips.json` entry, `web/howto.json`, translations,
   and for a view its opener in `web/app.js` (`VIEWS`, `SHORTCUTS`); for a Settings page its place in
   `web/settings-nav.js` `SETTINGS_ORDER`; tools in `src/main.ts`; anything in the turn (`src/chat.ts`).

## 4. Not moved yet

- `SETTINGS_ORDER` (`web/settings-nav.js`): three tests read it as source text (`phase128b`,
  `devices-findable`, `ui-cleanup`); move it when those become behaviour tests.
- Openers in `web/app.js` (`VIEWS`, `SHORTCUTS`): they are functions of the app; a feature view could name
  its opener button instead.
- Start and stop hooks (`src/main.ts`: Tailscale devices, `app.readTogether`), the turn hooks in
  `src/chat.ts`, tool registration and the short tool list's groups (`src/lean.ts`).
- The other features: about 120 route files and the remaining `/api/settings` fields can move one by one.
