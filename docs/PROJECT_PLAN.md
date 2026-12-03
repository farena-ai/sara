# Planning a project from its brief

Once a project has a brief ([PROJECT_BRIEF.md](PROJECT_BRIEF.md)), its **At a glance** page also helps
you decide what to build and in what order. Everything here is on the project's page, below the code
parts, and works the same for an app, a tool, a report or a plan. Household members and the demo don't
have it.

## What you see on the project page

- **Plan**: milestones and board cards made from the brief, each card with a size (small, medium,
  large) and what has to be finished first. Nothing is made until you press **OK, make the cards**;
  **Not now** drops the draft. You can change a card's size and give a milestone a target date. When
  the brief changes after the plan was made, the card says so and **Re-plan** drafts only what is new;
  things no longer in the brief move to the **Later** column after your OK.
- **Progress against the plan**: points done of the total (small 1, medium 2, large 4), the pace of
  the last four weeks (or a first guess of 6 points a week when there is no history yet), when each
  milestone should be done, what slipped past its target, cards waiting on others, and cards on the
  board that are not in the plan.
- **First version and later**: the brief's must have and nice to have split into what goes in the
  first version and what waits. Move the slider or a single item, or press **Her cut** for a
  suggestion. **Save** writes it into the brief; what waits becomes a card in **Later**, and what you
  bring back moves back to **To do**.
- **Risks and unknowns**: the brief's open risks. **Suggest risks** finds common ones in the brief
  (offline, signing in, payments, phone stores, notifications, outside data and services, speed,
  installers, browser stores, a deadline, a funder's rules).
  **Make a card** puts a small "try it first" card at the top of **To do**; when that card is done the
  risk is marked tried.
- **Done means**: how you will know each part is finished. **Suggest from the brief** offers lines;
  **Add** keeps the ones you want. For code projects **Make a test** turns a line into a test (or a
  card to write one); for documents the lines are a checklist. **Met** and **Not met** ask how it was
  checked, and that is kept with the line.
- **Options first**: before a big piece of work, two or three quick takes side by side: screens (as
  small drawings), outlines, paragraphs or a picture style. **Pick** saves your choice in the brief as a
  decision and a reference; **Mix** combines two ("this layout with that colour"); **Again** makes new
  ones. Pictures from an image engine cost money, so she makes those in a chat, asking first.
- **Reference board**: links, screenshots, apps and documents you like. **Look at it** has her read a
  public page (with the same safe reader she uses for research) or look at a picture, and note what is
  liked (layout, colours, tone, flow). Private or unreachable pages are not read; the board says so.
- **Stack advisor**: pick what it must run on (web, iPhone, Android, Windows, Mac, Linux, a browser
  extension, a terminal, a server, print or file), what you know, whether it must work offline, the
  budget and where it will run. **Recommend** shows the three best ways to build it from a fixed table,
  each with why, what it is good for and what to watch out for; when a model is set up she adds a few
  words on top. **Pick this** saves it as the brief's stack.
- **Start from a document starter** (document projects): a small ready-to-fill proposal, report, SOP,
  grant application, policy, resume, slide outline or spreadsheet model, filled in from the brief. It
  is kept in the Library and linked from the brief's references.

## In a chat

Ask her in the project's chat, for example:

- "Plan this from the brief." She drafts the plan and you see it on the project page; she makes the
  cards only after you say OK.
- "What slipped?" or "How far along are we?"
- "Cut this down to a first version." Then "OK, save that cut."
- "What could go wrong here?" and "Make a spike card for r2."
- "Show me three takes on the home screen" or "two openings for the report", then "pick b" or "mix a
  with c's colours".
- "Add this link to the reference board and tell me what is good about it."
- "What does done mean for sign-in?", "turn dm3 into a test", "mark dm2 met: checked on my phone".
- "Which stack for an offline recipe app on iPhone and Android? I know JavaScript."
- "Start a grant application from the brief."

## Starters

Code starters (used by "New project from a starter" and the stack advisor), each with its own tests:

| Starter | What it is | Tested on the machine it was made on |
|---|---|---|
| `pwa` | Installable web app that works offline (manifest, service worker, a small to-do list) | Yes (`node --test`) |
| `expo-app` | Phone app for iPhone and Android with Expo; the list logic has tests | Yes, the logic (`node --test`); the app itself needs `npm install` and Expo |
| `electron-app` | Desktop app with Electron (context isolation, sandbox, a content policy) | Yes, the logic (`node --test`); the window needs `npm install` |
| `tauri-app` | Desktop app with Tauri: a web page and a Rust side with one command | The page's logic only (`node --test`). **The Rust side is untested**: it needs Rust and the Tauri tools |
| `browser-extension` | Manifest V3 extension (popup, `activeTab` and `scripting` only) | Yes (`node --test`) |
| `dotnet-console` | C# command-line app with a built-in `--self-test` | **Untested**: no .NET SDK was installed |
| `cli-tool`, `python-cli` | Command-line tools in Node and Python | Yes (from before) |

No starter ships packages (`node_modules`); each README says how to install and run it.

Document starters (`templates/doc-starters/*.json`): `proposal`, `report`, `sop`, `grant`, `policy`,
`resume` (Word), `slide-outline` (PowerPoint) and `spreadsheet-model` (Excel, with formulas). Each
is a document spec for the documents maker with `__TITLE__`, `__GOAL__`, `__AUDIENCE__`, `__MUST__`
(a bullet list) and `__MUST_LINES__` (slide bullets) filled from the brief.

## For developers

Modules (owner only; storage in the space's own database):

- `src/project-plan.ts`: schema step `project-plan` v1 (`project_plans` with the draft, `project_milestones`,
  `project_plan_cards` linking a board card to its plan key, kind `build|later|spike|test|step`, size
  and blockers). `planFromBrief(app, projectId, { words? }): Promise<PlanDraft>` drafts (rules first,
  her model's wording on top when one answers; a re-plan keeps only new keys and lists drops) and
  saves the draft; `applyPlan(app, projectId, by, { expectVersion? })` makes the cards, the Later
  column and the blockers (kept in `project_plan_cards.blocked_by` and written into each card's notes); `projectPlan`, `planProgress`,
  `updatePlanCard`, `updateMilestone`, `proposeScope`, `setScope`, `suggestRisks`, `spikeCard`,
  `syncSpikes`, `discardDraft`, `dropPlan`. `planDeps.model` swaps the model (tests; `null` = rules only).
  **Group A's start flow calls `planFromBrief(app, projectId)`** and then shows the draft for OK.
- `src/done-means.ts`: `suggestDoneMeans`, `doneChecklist`, `checkDoneMeans` (evidence required for
  met and not met), `doneMeansToTest`. **The test hook for group C: `setDoneTestWriter(fn)`**, where
  `fn(app, projectId, item, by)` returns `{ test?, taskId?, message }`; the returned `test` is saved on
  the line. `setDoneTestWriter` returns the unhook. Without a writer, "make a test" adds a card
  "Write a test: …" (once per line). Document projects are refused (a checklist, not tests).
- `src/project-options.ts`: schema step `project-options` v1 (`project_option_sets`). Kinds `screens`,
  `outline`, `paragraph`, `style`; pictures are SVG cleaned by `cleanSvg` (no scripts, handlers,
  foreign content, outside links or `url()`) and served with `default-src 'none'`. `makeOptions`,
  `mixOptions`, `pickOption` (a brief decision plus a reference `options:<set>/<take>`).
- `src/project-references.ts`: `addReference` (pictures saved under `<data>/project-refs/<project>/`,
  up to 6 MB, PNG, JPEG, WebP or GIF), `lookAtReference` (the research page reader for links, the
  picture reader for pictures; likes are saved as hers), `dropProjectDirection` (called by
  `src/routes/planner.ts` when a project is deleted: plan, option sets and pictures).
- `src/stack-advisor.ts`: `STACKS` (the fixed table), `recommendStacks(needs, n = 3)` (deterministic,
  stacks that run on none of the asked platforms are left out), `needsFromBrief`, `stackWords` (her
  words, optional), `chooseStack` (saves `brief.stack`). `web/stack-advisor.js` repeats each stack's
  good and watch lines in `t()`; `test/t208b-stack.test.ts` keeps them equal.
- `src/doc-starters.ts`: `listDocStarters`, `docStarterArgs`, `makeDocStarter`.

Routes (`src/routes/project-plan.ts`, family `project-plan`, feature `project-plan`). Household
members and the demo get 403 `ownerOnly`; an unknown project 404; a bad value 400.

| Method | Path | Body / answer |
|---|---|---|
| GET | `/api/project-plan/stacks` | the advisor's table and choices |
| GET | `/api/project-plan/doc-starters` | `{ starters }` |
| GET | `/api/project-plan/:id` | `{ plan, progress }` |
| POST, DELETE | `/api/project-plan/:id/draft` | draft (or re-plan) → `{ draft, text }`; DELETE is Not now |
| POST | `/api/project-plan/:id/apply` | `{ briefVersion? }` → `{ plan }` |
| PATCH | `/api/project-plan/:id/cards/:task` | `{ size?, milestoneId?, blockedBy? }` → `{ card }` |
| PATCH | `/api/project-plan/:id/milestones/:m` | `{ title?, target? (YYYY-MM-DD) }` → `{ milestone }` |
| GET | `/api/project-plan/:id/progress` | `PlanProgress` |
| POST | `/api/project-plan/:id/scope/propose` | `{ first, later, source }` |
| PUT | `/api/project-plan/:id/scope` | `{ first, later }` → `{ brief, laterCards, movedBack }` |
| GET | `/api/project-plan/:id/risks/suggest` | `{ items }` |
| POST | `/api/project-plan/:id/risks/:r/spike` | `{ taskId, created }` |
| GET | `/api/project-plan/:id/done-means` | the checklist and `testWriter` |
| POST | `/api/project-plan/:id/done-means/suggest` | `{ items, source }` |
| POST | `/api/project-plan/:id/done-means/:dm/test` | `{ test?, taskId?, message }` |
| POST | `/api/project-plan/:id/done-means/:dm/check` | `{ status: met\|failed\|open, evidence }` → `{ item }` |
| GET, POST | `/api/project-plan/:id/options` | `{ sets }`; `{ kind, ask, count? }` → 201 `{ set }` |
| POST | `/api/project-plan/:id/options/:s/again`, `/mix`, `/pick` | `{ takes, how }` for mix, `{ take, note? }` for pick |
| GET | `/api/project-plan/:id/options/:s/:take.svg` | the take's picture |
| POST | `/api/project-plan/:id/references` | `{ kind?, url?, path?, note?, name?, data? (base64 picture) }` → 201 `{ item }` |
| GET | `/api/project-plan/:id/references/file/:name` | a saved picture |
| POST | `/api/project-plan/:id/references/:r/look` | `{ item, looked, why? }` |
| GET, POST, PUT | `/api/project-plan/:id/stack` | needs and current; `{ needs }` → picks; `{ id, needs, words? }` saves |
| POST | `/api/project-plan/:id/doc-starter` | `{ name, title? }` → the made document |

Her tools (`src/tools/project-plan.ts`, `PROJECT_PLAN_TOOLS`, owner only, made in `src/main.ts`):
`project_plan` (draft, apply, discard, show, progress, scope_propose, scope_set, risks, spike, stack),
`project_options` (make, again, mix, pick, list), `project_reference` (add, look, list),
`project_done_means` (suggest, list, test, check) and `document_starter` (list, make). Each defaults to
the chat's project. She applies a plan only after the owner said OK to the draft.

The web half is `web/project-plan.js` (mounted by one call in `web/project-home.js`),
`web/project-direction.js`, `web/stack-advisor.js` and `web/plan-ui.js`.
