# T209 F: the rest of the harness, tidied

Owner (2026-12-03): "make sure through all of the UI that it is functional, neat and tidy, easy for
beginner and advanced coders and builders, has a good look, and that everything makes sense to a human
user." Scope: every place except Settings (group C), the sidebar and main frame (D) and the project page (E).

## Method

A scratch instance (empty data, no model, port 7969) and a Playwright walk of 42 places
(`outputs/t209f/audit.mjs`, local only): each at 1440×900 dark and light, 390×844 dark, and in German.
Per place it recorded the title, page errors and failed requests, sideways overflow, nameless buttons and
visible English in the German run. Screenshots: `outputs/t209f/before/`, `after1/`, `check/` (not in git).
Result of the walk: no page errors and no failed requests anywhere, no sideways scroll at phone width.
The findings below are what a person would trip over.

## What changed, per place

| Place | Found | Changed |
|---|---|---|
| Library (Journal, Study, Scan, My apps, Records, Meetings, Research, What she learned, Pictures, Languages, a document) | Opening Study or Scan after the Journal showed both parts, one under the other: each opener hid its own hand-written list of the others | One helper (`web/lib-sections.js` `showLibSection`) shows the part asked for and hides every other top-level part; all eleven openers use it |
| Evals | The same explanation twice (the title line, then a second line saying it again) | The second line is gone |
| Evals, Findings, Team | No quick way to fit more rows; no keys of their own | A **Compact** switch beside the title (it flips Settings → Appearance → Layout, no second setting); Alt+V, Alt+I, Alt+G; a "How do I…?" answer on each |
| Findings | `/#view=findings` did nothing (every other place had a link) | It opens Findings |
| Help | No list of keyboard shortcuts anywhere in the app | **Keyboard shortcuts** in Help (`web/key-list.js`), opened by **?** outside a text box; ⌘/⌥ on a Mac, Strg in German |
| Calendar | No line saying what it is for; at phone width the search box cut its own hint ("Search the cal") | One line under the title that also teaches N and ?; hidden at phone width, where the search box now takes the full row |
| Memory | The only big place with no line under its title | "What she knows about you and the people in your life. Correct or forget anything here." |
| Capture, Focus, Evening wrap-up | No line saying what the sheet is for | One line each |
| What happened this day | Two close buttons (the corner ✕ and an unlabeled ✕ at the bottom) | The corner ✕ only |
| Smaller windows (What happened this day, Plan next week, Waiting on you, Help, Try these, What's new, the Your day sheets) | An older title style than every other place | The same title with her accent mark and the same quieter line under it (`web/t209-polish.css`) |
| Create | "No creative projects yet" squeezed into one narrow card column; the other tabs' empty lists plain grey lines | Empty-state panels (icon, words) on Projects, Everything she made, Thinking and Writing |
| Trips, Study | Plain grey line for an empty page | Empty-state panels |
| Messages | With no chats, a big empty pane that said "Pick a chat." | The pane says where chats come from, with **Link a server** |
| Money (bank export, receipt photo), Health (watch export) | The browser's own "Choose File / No file chosen", in the browser's language and look | The app's **Choose a file** button with the picked file's name (`web/file-pick.js`); the field stays in the page, so the import code is unchanged |
| Health | "Your own log, not medical advice…" twice when the week was empty | Under Your week only when it shows numbers or suggestions (the banner at the top stays) |
| Planner, Goals, Money, Memory (date fields) | In German the date chip's name stayed English ("Due date (optional): No date") | The name is translated and remade when the language changes (`sara-language` event from `web/naming.js`) |
| Today (first steps) | Three steps were English in every language | Marked for translation (`en()` in `src/checklist.ts`) and translated |
| Compact layout | It only tightened the chat | Every place's padding, rows and empty panels tighten too |

## Looked at, left as they are

- Chat, Today, Planner, Board, Errands, Goals, Habits, Read later, Business, Family, Our moments, Your story,
  Scrapbook, Her page, Simple home, Waiting on you, Try these, What's new, Plan my day, Do not disturb: clear
  title and line, a friendly empty state with the first action, consistent primary and quiet buttons, fine in
  light, dark and at phone width.
- Records: the names of the public sources she searches are stored data from `src/records.ts` and stay English
  (translating stored places is a bigger change than this pass).
- The sidebar buttons' tooltips do not name the new Alt keys (the sidebar is group D's); Ctrl K shows them.

## Tests

`test/t209f-polish.test.ts` (9 tests): one Library part at a time and every opener on the helper; the file
button (words, name, cleared); the Compact switch both ways; every wired Alt key listed and none extra; key
labels per platform and language and the ? key only outside text boxes and windows; the date chip's name in
the app's language after a language change; the walk-through fixes; the checklist strings translated.
Browser check against the scratch instance (`outputs/t209f/check.mjs`): 16 of 16.
