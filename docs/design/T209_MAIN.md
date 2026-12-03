# T209 D: the main screen (design)

Owner (2026-12-03): "The harness main screen there are lots of options now, lets make sure that is the best way
still for all the links and options unless you have a better idea and you are authorized to make a decision
there." User doc: [../MAIN_SCREEN.md](../MAIN_SCREEN.md).

## What was there (3.78.0)

- Top: her face, the companion switch, **+ New**, then a row of four more new-buttons (+ Project, Off the
  record, its ⌄ for Never stored, Group).
- **Go to**: seven pinned places in one flat list, then **More**: 18 other places in one flat list.
- Chat: the conversation list (home chat, Recent, project folders, No project, Archived).
- Footer: her face, Help, Settings, the update notice.
- No way to hide developer places; project pages had their own Simple/Expert (T208 F, item 48).

## Decision: keep the sidebar, group it

People know the sidebar, so it stays, with the same buttons and ids (shortcuts, `#view=` links, tours and
Ctrl K keep working). What changed:

| Before | After | Why |
|---|---|---|
| One flat "Go to" list | Sections **Plan**, **Making** (the lead's "Make": that word already means a car make in the translations), **Life** (pinned places), **Chat** above the conversations | Scanning 4 short groups beats one long list; the names say what each is for |
| More (flat list) | **All places**: every place by section, with one line each, a search box, Enter/arrows/Esc, the Library's own places (Journal, Study, Scan pages, My apps, Meetings) and Waiting on you; pinned places show while you type | One launcher that finds anything, keyboard first |
| + New and four more buttons | **+ New** (a chat, Alt+N) with an arrow menu: Chat, Project, Group chat, Off the record, Never stored | One place to start anything; the top is calm |
| — | **Projects** place (Making): the launcher with every project and New project | Projects lived only as chat folders |
| — | **Simple or Expert** for the whole app (footer pill, Settings → You → Appearance, Ctrl K, her tool `app_level`) | Beginners see the everyday places; builders see everything |
| Sections fixed open | Each section folds (saved per device, `sara.navFolded`) | Room for the chat list |

Section order in the rail (non-Classic palettes): Plan, Making, Life, All places, then Chat with the
conversations, because the conversation list is the one that grows; the places stay short and on top.
Sara Classic keeps its order (conversations first, places under them). Chat comes back open by itself when
you type in the conversation search.

Default pins on a new device: Today, Planner, Calendar, Board (Plan); Projects, Create, Library, Add-ons
(Making); Memory, Moments (Life). A device that saved its own pins gets Projects pinned once (like Calendar and
Board before it); unpinning it sticks.

## Simple or Expert

- One module, `web/ui-level.js`: `getLevel()`, `onLevel(fn)`, `isExpertOnly(el)`, `shownAt(el, level)`,
  `markExpert(el)`, `setLevel()`, `initLevel()`. Mark anything expert-only with the attribute `data-expert`;
  `web/main-nav.css` hides it while `html[data-level="simple"]`. Groups C, E and F use the same attribute.
- Kept on the server for the owner (`settings.uiLevel`, `GET/PUT /api/ui-level`, src/ui-level.ts). When it was
  never chosen, the owner's first visit decides it and saves it: **Expert** if the install has coding work (a
  coding conversation, or a project whose brief kind is web, mobile, desktop, tool, api or extension),
  **Simple** otherwise. A household member reads the owner's level; their own switch stays on their device
  (the server answers 403 to a member's change).
- Before the server answers, the page uses the level this device saw last; with none, nothing is hidden.
- Expert-only now: Team, Findings, Evals in the sidebar (and so in Ctrl K and All places).
- Project pages (T208 F) follow it: a project with no view of its own uses the app's level, unless Settings
  → Coding projects picks a view for every project ("Follow Simple or Expert for the whole app" is the new
  first choice there). Before the level is decided, projects keep the old default, Expert.

## Keyboard and phone

- Every section name is a button (Tab, Enter or Space folds it). All places: focus lands in the search box;
  ↓/↑ move through the list, Enter opens the first match, Esc closes and returns to the button.
- + New's menu: ↓/↑, Home/End, Esc returns to the arrow, Tab closes it.
- Alt shortcuts are unchanged (Alt+N still starts a chat).
- Phone: the drawer shows the same sections; the bottom bar's More opens the drawer with All places open.
  Projects keeps the drawer open (its list is inside it); choosing a place or a project closes it.

## Files

`web/index.html` (sidebar markup, Appearance block), `web/nav.js` (sections, folding, the launcher),
`web/main-nav.js` (+ New menu, the switch), `web/ui-level.js`, `web/main-nav.css`, `web/app.js` (wiring, Ctrl K,
VIEWS `#view=projects`), `web/sidebar.js` (drawer), `web/project-ease.js`; server `src/ui-level.ts`,
`src/routes/ui-level.ts`, `src/features/ui-level.ts`, `src/tools/ui-level.ts`, `src/project-ease.ts`.
Tests: `test/t209d-level.test.ts`, `test/t209d-server.test.ts`, `test/t209d-nav.test.ts`.

Also fixed: pinning or unpinning a place threw an error (an undefined name in `setPins`), so the list only
moved after a reload.
