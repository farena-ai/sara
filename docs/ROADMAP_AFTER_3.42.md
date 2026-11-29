# Roadmap after 3.42.0

Written 2026-11-24 by Claude Code at the owner's request ("create another exhaustive roadmap to
features and tightening current features and polish from there on recommended things to
add/improve/develop"). A proposal: the owner decides the order and what ships. It replaces
docs/ROADMAP_AFTER_3.40.md as the working plan; evidence for each item is in docs/BACKLOG.md and the
handoffs named there.

It was made from an inventory of the whole product (every BACKLOG bullet, the "Limits" and "Not
verified" sections of the docs and the last fifteen handoffs, the feature list in the README) and
from what the measurements of 3.37 to 3.42 showed. Three things stand out, and the order below
follows them:

1. **Much of what was built has never run for real.** No call has reached Claude itself since the
   Claude work began. No phone, Windows-app or Mac-app pass has followed the last six releases. A
   real desktop action, a real phone line, a real iPhone, a real cluster, two real machines for
   remote repair: all unrun. The largest risk in Sara today is not a missing feature.
2. **Measuring finds what reading does not.** The tool evals found that the tool list, not the
   model, was the weak part. The crisis eval found a wording that made her refuse help. The
   real-model run found the one-model computer. Every area without an eval is an area of guesses.
3. **The owner's own days are the best test.** The crisis lines, the chat list, pairing a device:
   the most valuable fixes of the last week came from him using her.

Each item says what it is, why, and how to know it worked. Sizes: S (a day), M (a few days), L (a
week or more). Items marked **owner** need him: a device, an account, a decision.

---

**Status 2026-11-24** (owner: "Run all tracks in roadmap, anything that needs human add to the human
roadmap and push those until the end"): a first pass is in 3.43.0. Done, measured-and-left, and
still open are listed in docs/BACKLOG.md under "T43"; everything that needs him is in
docs/HUMAN_ROADMAP.md.

## Track A: run it for real (first, and before any new feature)

| # | Item | Why | Done when | Size |
|---|---|---|---|---|
| A1 | **A real-run checklist the owner can do in half an hour**, written as a page in the app (Settings → Updates → "Try what's new") and a doc: each step one sentence, each with a Worked / Did not button that files the result. | Every release ends with a list of things only he can try. They are scattered in handoffs and get lost. | The list for 3.42 exists, he has run it once, and the results are in the repo. | M |
| A2 | **Claude for real** (**owner**: sign in `claude` on the build computer, or an API key): the thinking level on a subscription, background work on "low", thinking handed back between tool steps, the cache split, the refusal fallback. | Z5, S2 and S3 follow the published rules and a stand-in only. | `npm run eval:tools -- --model` and one real chat on each of Quick and Thorough pass through Claude, and what failed is fixed. **Tried (T85), not run:** the CLI on the build computer was not signed in (its saved sign-in expired 2026-11-23; docs/results/2026-11-29-claude-real.md). The sign-in error shape it printed is now a test, and "Failed to authenticate" reads as a sign-in problem. Left: everything here once the owner signs in again; `eval:tools --via claude` (or grok) now runs the first move through the CLI with Sara's provider code (fake CLI only so far). | M |
| A3 | **Structured answers through the Claude program** (`--json-schema`), once A2 gives a signed-in CLI to see its output. | The security review has a fixed shape on Ollama and on a key, not on a subscription. | The review's answer parses first time on a subscription.  **Not started (T85):** waits on A2's sign-in; `claude --help` (2.1.282) lists `--json-schema`, the CLI provider now passes it where `--help` lists it and takes the result's `structured_output` as the answer (fake CLI only; the real shape is unchecked). | S |
| A4 | **Phone and desktop-app pass** (**owner**, with A1): reload speed after 3.39, the home chat, Settings at phone width, the Windows installer art, quick ask, self-update. | Six releases, no device pass. | A written pass per device, and its misses filed. | M |
| A5 | **A real desktop action and `pc_run`** through a connected computer, and a screenshot for a model that can see. | The tool executor was split (Z3) and these paths are the least covered. | Three real actions, logged. | S |
| A6 | **Real lines and devices that have never been used**: a real phone number for phone calls; a real iPhone for Shortcuts, Siri, share sheet, push; two real machines for remote repair and the support link; the Helm chart on a real cluster; Outlook.com sign-in; pairing by QR over Tailscale. | Each is documented as "never run". | One line per item: ran, or what broke. | L |
| A7 | **The clock line for local models** (`moveClockToEnd`): the code is ready and waits for real-model runs. | Keeps the long first part of her instructions the same from turn to turn on OpenAI-style servers too, so a model's cache is reused. | The time evals pass on two local models with the line moved, and first-word time is measured before and after. | S |

## Track B: measure more, then tighten

| # | Item | Why | Done when | Size |
|---|---|---|---|---|
| B1 | **One command for every eval that needs no paid model** (`npm run eval:all`), a results page per release in docs/results, and a table of this release against the last. | There are 30 eval scripts; ten have an npm name; none run together. | One command, one page, in the release steps. | M |
| B2 | **Tool evals with connected accounts**: fake mail, calendar and a paired computer in the throwaway Sara, and cases for them. | The eval runs a fresh install; the tools people use most with accounts are unmeasured. | 40 cases; offered and first-move numbers. | M |
| B3 | **Crisis eval, next round**: long conversations (a hard talk that stays hard for twenty turns; one that turns to danger), the context rules in the other five languages, a reader's judgment of the replies (kind, on the subject) with a second model, and the eval run for every recommended talking model. | S5 measured single messages and judged by patterns. | The danger row stays complete on every recommended model; the reader's scores are written down. | M |
| B4 | **The crisis notice, once per conversation** (**owner decides**: it is the legal layer): shown on the first flagged message, again only after a gap or when the message says more. **Done (T49, 2026-11-24), not yet released:** he chose once only ("yes once only not multiple times in a session"), no gap rule; child accounts keep it every time; `eval:crisis` counts it; `test/t49-crisis-once.test.ts`. | Today it repeats on every flagged message of a conversation. | His decision is in DECISIONS; if yes, the eval shows the first flag always gets it. | S |
| B5 | **Did she do what she said** (the receipt check): recall is 0.38 on held-out replies; conditionals are false positives; "last week" is not treated as earlier work. | It is the check behind "she really did what she says she did". | Recall above 0.7 on held-out replies with no more false positives. | M |
| B6 | **The memory evals made steady**: `eval:memory` moved between 10 and 12 of 12 on the same code. Fix the grader ("fuzzy on it" is an honest no), run each probe three times, report the spread. | A noisy eval cannot say whether a change helped; it stopped the memory-notes schema in 3.42. | Three runs agree; then try the notes schema again. | S |
| B7 | **Routing evals for the other jobs**: coding, pictures, quick replies, private chats, Auto's picks. | Only research routing is measured. | Cases and numbers for each job. | M |
| B8 | **Real tasks** (`eval-real`): "check everything" skips the mail; goal progress goes to a note instead of `goal_update`; the script leaves temp folders on Windows. | Known misses from real runs. | Both pass on two models; no folders left. | S |
| B9 | **Long coding turns**: one hit the 80-step stop, one got an empty reply mid-task; the coding benches use small projects and only OpenAI-style servers. | Coding is where long turns happen. | A bench on a real-size project through any provider; the two failures reproduced and fixed. | L |
| B10 | **Embedding models**: floors for mxbai, arctic and OpenAI's embedders; a floor that drops additions on small talk (26 → 32 tools a turn today); vectors kept in the database. | Only nomic and bge-m3 are measured; every turn pays for five more tools. | Numbers per model; the token cost of meaning on small talk halves. | M |

## Track C: tighten what exists

### Conversations and the turn
- **C1. The turn function, to the end** (L): context assembly after the history (S6 moved the history), then what happens after a failed call (about 130 lines that `continue` the loop; needs a result type), then `runToolCall` into its own file. Measure: `runTurnInner` under 1,000 lines, the 1,840 turn tests unchanged.
- **C2. One route resolver** (M): `modelAuthorityOf` and `resolveChainAll` decide the same thing twice. Measure: one function, parity tests kept.
- **C3. A thinking level per conversation** (S): the setting is one for all chats; a hard chat wants Thorough while the rest stay Quick. In the chat's own menu.
- **C4. Team helpers on the main loop's rules** (M): no pruning past 25 rounds, an empty reply counts as done, the time limit is checked only between rounds. **Done** (Y8 and T46, 2026-11-24; what is left is in BACKLOG "debt, team helpers").
- **C5. Private chats that are never stored** (M, an old idea in BACKLOG): "Off the record" exists; this is the stricter kind with nothing written at all.
- **C6. Typing that feels human, as an option** (S). **Done** (T48, 2026-11-24): built on the existing web and Telegram/Discord options; what is left is in BACKLOG "ux, typing".
- **C7. Suggest my next message, and a message box that keeps the cursor in sight** (M, owner 2026-11-29). **Done (T77), not yet released:** the box measures its height again whenever its width changes or code sets its text (web/composer-size.js), and on a phone the text gets its own row while she works; after her reply in a project, coding or task chat one short quick-route call may guess his next message (src/next-ask.ts: only a confident answer, a daily cap, skipped on private and off-the-record chats and on per-use models unless he turns that on), shown greyed in the box (Tab takes it, Esc dismisses) or as a chip on phones (web/next-ask.js). Left: no per-companion setting, and phones and the Windows app not tried on real hardware. **Done (T83), not yet released:** judged on real models with scripts/eval-next-ask.ts (62 cases, 12 held out, a second cloud model judging strictly); tuned (no call unless she asks or offers, room for thinking models, a stricter prompt, floor 0.85): wrong-but-shown went from 14-21% to 4-5% on gemma4:31b-cloud and deepseek-v4.1-flash, 9% on glm-5.3-flash, at the cost of about a third of the good guesses (docs/results/2026-11-29-next-ask-summary.md). Left: not run on the Claude or Grok CLI (neither signed in on the test PC); the cases are written, not taken from real chats.

### Memory and what she knows
- **C7. Edits and deletes reach what was already built** (M, a privacy item): history is snapshotted before a wait, so an edit or delete does not rewrite the dialogue already assembled; audit the other producers and the forget lifecycle. **Done (T48), not yet released:** later model calls of a turn and the results made from messages (titles, folds, summaries, skill drafts, second opinions) respect a change made meanwhile; what holds and what is left: docs/PRIVACY.md and BACKLOG "privacy / lifecycle audit"; `test/t48-turn-edits.test.ts`, `test/t48-producers.test.ts`.
- **C8. Memory's meaning search without a second model load** (M): on a computer that keeps one model loaded, ask Ollama for the embedding model on the processor (`num_gpu: 0`, measured 74 ms a message once loaded); S6 made it rest, this makes it work.
- **C9. Learning from history reads more than the newest 30,000 characters** (S).
- **C10. Per-model persona tuning** (M, an old idea): the crisis work showed how differently two models read the same instructions; a short per-model addendum, measured with `eval:consistency`.

### Tools and routing
- **C11. MCP tool pinning** (S, security): ask again when a tool's description or hints change after it was allowed.
- **C12. Typed ON for code changes without a passkey** (S, security): ask for the owner token; needs a screen.
- **C13. Did-it-work for mail drafts** (S): Outlook and IMAP drafts are not read back. **Done (T45):** Outlook reads the draft back by its id, IMAP finds it in Drafts by its Message-ID; `test/t45-draft-readback.test.ts`.
- **C14. `library` and `ask_everything`** (S): "check everything" should reach mail (see B8). **Done (T45), not yet run on a real model:** a `library` ask in a turn where the person said everything or named their mail also searches the rest with ask_everything's rules; `test/t45-library-everything.test.ts`.

### Voice, calls, pictures
- **C15. Her look on engines other than Grok** (M): outfit and expression edits that keep the face (OpenAI edits, ComfyUI image-to-image). The owner asked for this in 3.38. **Done (T73), not yet released:** an engine picker on the Look page (Grok Imagine default, OpenAI image edits with the OpenAI provider's API key, ComfyUI image to image on his PC) for outfits, moods, blink/talk frames and one-part changes (`src/look-engines.ts`, `src/look-comfy.ts`, `assets/comfy/look-edit-img2img.json`, `src/routes/look-engine.ts`); OpenAI pictures go through the spend limits (tool `her-look`, $5 a month by default) and never run on their own; a whole paid set is confirmed with its price; an uploaded-photo look asks once before another engine; refusals in plain words (OpenAI and Grok). Left: a first real run of the ComfyUI workflow (checked against a live ComfyUI 0.46 in T84 but not yet run; core nodes only, face kept by low denoise; IP-Adapter/InstantID would hold the face better) and of OpenAI's edit endpoint (multipart image[] and input_fidelity=high from the API reference, never called live); a ChatGPT sign-in can't make pictures, so OpenAI needs an API key.
- **T84. ComfyUI templates checked against the owner's ComfyUI** (S): **Done (T84), not yet released:** both shipped workflows (`assets/comfy/alive-wan22-flf.json` for the 3.52 Alive look, `assets/comfy/look-edit-img2img.json` for C15) were checked node by node against a live ComfyUI 0.46 `/object_info` without queueing anything (`src/comfy-check.ts`, test against a trimmed snapshot in `test/fixtures/comfy/`). Every node class, input and option fits; only model files were off. The pre-flight now matches model names in any models subfolder and falls back to installed stand-ins listed in the node's `_meta.sara_alternatives` (the Alive LoRAs: the Wan 2.1 lightx2v I2V distill LoRA; the look: RealVisXL V4.0, then Juggernaut XL, then SDXL base), names any file still missing with the folder it goes in, and Check my PC says which checkpoint her look uses. Left: a first real run of each (the owner starts it), the motion strength of the stand-in LoRA, and optionally the real Wan 2.2 Lightning 4-step LoRAs.
- **C16. Talking portrait for an uploaded picture; mouth shapes timed from the voice provider** (M).
- **C17. Video calls**: face cues outside English; pictures in Grok live calls (M).
- **C18. Expressive speech on calls** (L, on the public roadmap).
- **C19. Voice rooms** (L, on the public roadmap).

### Planner, proactive, everyday
- **C20. Errands start to finish** (L, on the public roadmap).
- **C21. Today**: "Leave by" ordering; times in the hour the clocks go back (S).
- **T76. Your own day (night workers)**: **Done (T76), not yet released:** the person's work and sleep hours (presets and each weekday; `src/my-day.ts`, Settings → You → About you → Your day, learned from plain statements like "I work nights"), shared by every companion of the person. The time line to the model, her own energy, Today and Simple home greetings, quiet hours for what she sends first and for calls, the briefing's default time and date-only reminders follow it. Left: per-weekday learning only from "weekends" or a day range. **Done (T81), not yet released:** learning also in Spanish, French, German, Brazilian Portuguese and Italian (presets, shift times in 24-hour, "23h", "Uhr" and am/pm or "de la noche" forms, bed and wake times, weekend and day ranges; the same exclusions); the Home Assistant morning window left at 05:00 to 11:00 follows the wake time (two hours before to four after; Settings shows today's window); the Working style "hours" item is told in their own day; package alerts, the monthly trim note and the weekly chores summary wait until they are up; her own day starts by her shifted clock; "every morning/evening" automations and Get started morning routines follow the wake time. Left: the bedtime presence trigger has no default to move; planner words ("tonight", "this morning"), kid bedtimes, the family screen's dim hours and the weekly review/her-week defaults (Sunday 17:00/18:00) stay clock-based; other languages beyond these five.
- **C22. Stocks**: market holidays; non-US symbols on their own hours (S).
- **C23. Research**: more than one run at a time; a PDF font that has every script (M).

### People, household, groups
- **C24. Group chats on phones and bridges** (L): room screens on Android and iPhone, Telegram and Discord group rooms, members joining and leaving, photos and approvals in rooms. **Done (T71), not yet released:** a group chat can be linked to a Telegram group or Discord channel (one bot, each companion posts with her name in front; Discord has no webhooks); the owner's lines are his, anyone else's are stored as theirs (no tools, never adult, never a fact about him); members added and removed after the start; people joining and leaving a linked chat; photos in rooms; a tool that needs his OK asks on his own lines only (cards to his private chat from a bridge); the web room screen at phone width (who is here, who is writing, Members). Tested with fake bridge clients only. **Done (T78), not yet released:** on Discord each companion posts under her own name through one webhook per linked channel (kept in the vault; her picture only when it is the public built-in look; the name prefix and a plain reason in the room settings without Manage Webhooks); the Server Members intent asked for only while a channel is linked (joins and leaves; plain words when Discord refuses it); the owner's documents (each companion's own library, outside words) and voice notes (the one-to-one transcription) in linked rooms, someone else's documents refused; Telegram's privacy-mode hint with the BotFather steps. Fake clients only. Left: room screens in the native Android and iPhone apps; a real Telegram/Discord try (webhooks, the intent, privacy mode); her own picture on Discord for custom looks (needs a public picture address the app doesn't have).
- **C25. Household**: group chats across people, server tools for members, imports and bridges for members (L).
- **C26. Rooms**: `/new` in a room should not unlink the seat; bridge on/off checked after linking too (S). **Done (T45, released in 3.44.0):** `/new` moves the scene seat to the new session; the chat app's on/off is checked on every room turn. T71: a linked group chat lives on the room, so `/new` never unlinks it.

### Coding
- **C27. Previews with hot reload** (M) and a doctor line for the testing browser.
- **C28. Code map**: harder questions on a bigger codebase; `.gitignore` negation lines (S).
- **C29. SSH**: file copy up and down (done in T46: `ssh_upload`, `ssh_download`); still open: Windows servers whose shell is cmd.exe (M).
- **C30. A container sandbox on Windows and Mac** (L, on the public roadmap): today commands there can read the vault key. **Done (T75), not yet released:** Windows: commands (shell, run_tests, coding, skills, sandbox tries) run at low integrity from a Low-labelled launcher (a private copy of Git Bash's program folder, since MSYS can't start at Low beside a normal Git Bash), the data folder carries Medium "no read up" (set once, proven at startup by a Low probe that must fail to read a fresh file), workspaces and run temp folders are labelled Low, `cache/browsers` stays readable; `SARA_LOW_RUN=off` switches it off. Windows and Mac without a sandbox: a path guard on the command text and an environment scrub. Mac: the Seatbelt profile also hides `/Library/Keychains` and `/private/var/db/SystemKey`; Docker/Podman stays the preferred box where present (EC8). "How safe are commands here" in Settings → Tools and in the doctor. `src/tools/low-run.ts`, `src/tools/command-guard.ts`, `test/c30-command-sandbox.test.ts` (real runs on Windows: a fake key in a temp data folder stays unreadable). **Done (T82), not yet released:** run for real on a Mac (macOS 27.2, Apple silicon, Node 24): a sandboxed command can't read or list a fake data folder and vault key, the home folder, `~/.ssh`, the login and system keychains, `/private/var/db/SystemKey`, `/Users` or `/Volumes`, the keychain service is closed, nothing is written outside the workspace; the workspace, node, npm (install from the registry), git and python3 work; sandbox tries stay sandboxed; with no working Docker/Podman the macOS sandbox stays (or every command is refused when the admin requires containers); the doctor says "Sealed: the macOS sandbox". Fixed there: Homebrew's docker/podman are now found by folder (a Mac app has no Homebrew on its PATH), `SARA_SANDBOX=none` keeps the guard and the clean environment the words promise, and plugin processes and plugin jobs under the Node permission fence start when their folders are reached through a macOS link (/tmp, /var → /private). macOS tests in `test/c30-command-sandbox.test.ts`. Left: a container run on a Mac with a running engine (Colima/Docker Desktop) not tried; Apple's `/usr/bin` shims (git, python3 by full path) still work but print xcrun cache warnings inside the sandbox. Left (T75): other user files stay readable at Low (a full AppContainer/restricted-token box would need a native helper); the 12 new strings need translating; at Low, programs that write to their usual per-user places (registry, %LOCALAPPDATA%) may fail.

### Computers and browsers
- **C31. Linux desktop mode for hands**: screenshot and input portals, a global Stop shortcut, takeover, an indicator (L).
- **C32. Screenshot-assisted correction** in browser use, shown for real, not only DOM success (M).

### Add-ons, clients, APIs
- **C33. Open Responses**: app-defined function tools (**owner decision**), WebSocket transport, `/v1/responses/compact` (the 10 failing compliance cases) (M).
- **C34. Prerequisites**: a real install on each OS; native add-ons wired to them; an "Install it for me" for npm (M).
- **C35. Store listings in every language; the Glama listing for the MCP server** (S).

### Business mode
- **C36. Sharing; retention, legal hold and per-person export; SCIM Bulk and ETags; refusals in six languages** (L, when a business needs them).

## Track D: structure and upkeep (a little every release)

- **D1. Schema versions** (L): 381 tables in 149 files are created and altered on every start; one `openDb()` helper and `user_version` per module. Measure: start-up time, and a migration test per module.
- **D2. Timers** (M): about 25 `setInterval` workers onto `src/tick-jobs.ts`. **T48:** 29 workers on `everyJob()`; `setInterval` in `src/` 53 → 25, the rest are per-connection or per-call timers (docs/BACKLOG.md).
- **D3. One feature in one place** (L): a feature is wired in six places today; a per-feature manifest.
- **D4. Tests that read source as text** (ongoing): 272 files, about 1,630 assertions; replace with behaviour tests when a file is touched. The S-stage tests added a few of these too.
- **D5. Tests that fail only under load** (S): `business-oidc`, `phase86:540`, `w0-hearing:123`, `business-isolation:10`, and the Signal linking test seen in 3.41: find the wait each depends on. Also: a release gate must never share its log or its worktree with another run (it happened in 3.41). **T47:** `w0-hearing` (a random file name, never load), `business-isolation` and one fixed wait in the Signal linking test are fixed; `npm run check` holds a lock per folder (`scripts/check.ts`). `business-oidc` and `phase86:540` did not come back under load and are unchanged (docs/BACKLOG.md).
- **D6. SOURCE_OF_TRUTH is 78 KB** (S): move finished releases to docs/ops/history; about 20 GB of evidence folders under `outputs/`.
- **D7. Settings' 84 pages are in the page from the start; `content-visibility` on chat messages** (M), and loading each place on first open if A4's phone numbers call for it. **T51:** measured (docs/PERFORMANCE.md); Settings' words are now prepared when it opens, not at start (chat shown about 20% sooner); `content-visibility` was tried on chat rows and dropped (faster to open, slower to scroll, clipped faces); Settings in templates or wired on open is not worth it (612 listeners, 0.2 ms) (docs/BACKLOG.md).
- **D8. Debug logging** (S): few debug lines, so the Debug level adds little. **Done (T45) for a turn:** the model picked and why, the history budget, tools offered per step, each tool call, fallbacks, after-turn jobs and the end of the turn (`debugLine` in src/log.ts; `test/t45-debug-log.test.ts`). Background workers have none yet.
- **D9. Node 26 on macOS** (S): two process and port checks and one fixture.
- **D10. Long runs** (L): a day and a week of soak, disk pressure, real provider latency, a large PDF, recovery time measured.

## Track E: polish

- **E1. The owner's list of screens** (**owner**), the Windows app first. Still the most valuable polish input.
- **E2. Layout consistency** (L): about 1,500 raw spacing values to tokens; one shared window header; Name and personality in three tabs; a date chip.
- **E3. Words** (M): ten English tips over 260 characters; `VoiceError` and other plain errors still English (T46: the voice errors and about 35 others are translated; what is left is in docs/BACKLOG.md); agreement for a he/they companion in fr/es/pt-BR/it and German; spot-check the machine translations.
- **E4. Phone details** (M): tap targets at 390 px (model chip, + Project, Off the record, the status line); + and Send missing a tap while the keyboard closes; the `sara hands` command cut off; the Default-look "?" wrapping.
- **E5. Small truths** (S each): "Needs you" lists a down model twice; the no-search notice fires on ordinary chat; Ollama `:cloud` models labelled local and free; "Not connected" without a reason; add-on browser calls show "Not checked"; "checked 2 h ago ↻ Refresh" wraps on a phone.
- **E6. Other browsers** (S): Firefox and Safari have not been looked at.
- **E7. The gallery step in the setup wizard; the gallery cards at phone width** (S).
- **E8. README screenshot** without the failed job (S).

## Track F: new things worth building

Ordered by how much they would change a day with her, not by size.

1. **"Try what's new" and a release that tests itself** (A1 + B1 together). Turns every release's open questions into something done in half an hour.
2. **A model check-up for the person's own model** (M): run the short evals (tools, crisis, memory, consistency) on the model someone has picked and say in plain words what it is good and bad at ("gives hotline numbers when you are sad", "misses tools said your own way"), with a suggested other model. The crisis finding was about one model; nobody could have known.
3. **Multiple personas on one server** (L, an old idea), each with her own memory and look, built on the group-chat companions.
4. **iPhone app in the App Store with CallKit** (L, on the public roadmap) and **being found in stores and catalogs**.
5. **Easy start** (L, R2 on the public roadmap): from download to first chat with no terminal, the embedding model and a talking model fetched for the computer it is on. **Done (T72), not yet released:** the first-run guide's On this computer has Set it up for me (`src/easy-start.ts`, `src/routes/easy-start.ts`, `web/easy-start.js`, `test/t72-easy-start.test.ts`): machine (OS, RAM, GPU/VRAM, free disk), the talking model sized for it and stepped down for a small disk, sizes before the button, Ollama from ollama.com only (Windows: signed by Ollama Inc., silent per-user install; Mac: zip into Applications, Gatekeeper must accept it), started and waited for, then nomic-embed-text and the talking model through /api/pull, saved in `<data>/easy-start.json` so a cancel or a closed app comes back as Continue (the installer download resumes with Range), failures as plain codes with a cloud way out. What is left: a real run on a fresh Windows PC and a fresh Mac (the two "Try these" items for 3.53.0: the silent installer flags, the signer check, Gatekeeper on an unzipped app and the first start are only faked in tests); Linux and Docker still get the ollama.com link. **Done (T79), not yet released:** AMD and Intel graphics are found (Windows: the registry's `HardwareInformation.qwMemorySize` for adapters that are there now, since WMI stops at 4 GB; Linux: `/sys/class/drm` with amdgpu's memory and the name from `rocm-smi` or `lspci`; Apple silicon's share of memory counts as its graphics memory) and sized with what Ollama really runs (CUDA; ROCm only for its listed AMD cards, fewer on Windows; Vulkan for the rest; built-in graphics with under 4 GB set aside and Intel Macs on the processor), with a plain-words note in Easy start, Getting started and Models → On this computer (`src/local-models.ts`, `web/easy-start-words.js` `graphicsWords`, `test/t79-easy-graphics.test.ts`). Getting started's model step uses Easy start's Set it up for me when there is no Ollama and when Ollama has no model that fits (one flow, both models, the same sizes and button; `?path=cpu` when the person picked the processor; done → `/local-models/use`). Continue after a refused installer downloads it again; the first-run guide's terminal how-to hides while Easy start shows. Checked for real on an RTX 5090 PC (nvidia-smi and the registry both say 31.8 GB); AMD, Intel, Linux and Mac only with fakes. Still left: a real AMD/Intel PC and a real Linux box (rocm-smi/lspci names, Vulkan drivers).
6. **A weekly "how she did"** for the owner (M): what she got wrong and fixed, tools that failed, turns that were slow, what the evals say after an update. The data exists (runs, receipts, trouble notices). **Done (T49, 2026-11-24), not yet released:** "How I did this week" in her weekly check-in (src/how-she-did.ts, docs/HER_WEEK.md, `test/t49-how-she-did.test.ts`); what is left is in BACKLOG "T49 F6".
7. **Shared reading and watching** (M, E5 in BACKLOG): a document or a feed open together, with her place in it. **Done (T74), not yet released:** on top of E5/E6 (text/Markdown, one feed item): any document her library has read (PDF, Word, web page, e-book; ords that skip by page work), one web article opened once with E6's guarded fetch (`src/read-together-place.ts` `openPage`, `POST /api/read-together/<chat>/page`, strangers' framing, outward tools off), his place plus about 700 characters before and after (never the rest), her pointer `reading_point` (`src/tools/reading-point.ts`, only offered while a passage is shared; the view scrolls to and marks it), "where were we" kept per chat in the companion's own database (`reading_places`, cascades with the chat, never the text; Resume / Forget line in the chat), what is read together counts as outside words for the turn and the next two messages (`ReadTogether.outside`), the panel beside the chat when the chat column is 820 px or wider (a container query, so her own side panel counts) and a foldable sheet at the top on a phone (`web/persist.css`). Tests: `test/f7-read-together.test.ts`. **Done (T80), not yet released:** watching: a YouTube video in the panel (`src/watch-together.ts`, `web/watch-together.js`, `POST /api/read-together/<chat>/video`; youtube-nocookie frame, the only frame source added to the CSP; no outside script), its public captions read once without key, sign-in or cookies (only the tracks listed in the public watch page, fetched plainly: no other client's name, no player token; lead decision), or, when YouTube hands those out empty (the usual case today), a transcript the owner pastes (… → Show transcript), used exactly like captions (times read if present, otherwise spread evenly and said to be a guess), the time on play/pause/jump (the server moves a playing video on), the caption lines of about the last minute plus a little ahead in the turn, her pointer on a caption line or a time, Where were we with the address and the time, outside words, no-captions said plainly; reading_point pinned with the short tool list (also for F7); checked in a browser on a local test Sara (wide side panel, 1024 px and phone sheet, Resume, her marks in a video and in a web page, the Web page tab, Stop) with a scripted local model. Left (T80): other sites' `<video>` with captions (would need `media-src https:` in the CSP: owner decision), for many videos today captions come only by pasting the transcript. Left (F7): feed places are not kept (E6 owner decision: nothing about a feed is remembered), the side panel, Follow and the saved place were checked in a browser on a local test instance at 1300 px; the phone sheet, Resume, her marks and the Web page tab were not looked at in a browser.
8. **Monitoring that stays in bounds** (M, E4): file scope, bounded reads, rotation, stop controls, then watching a folder or a log for him.
9. **Mobile wrapper for iPhone and Android from one code base** (L, an old idea), if the App Store route needs it.
10. **Scale-out, measured** (L, on the public roadmap): only if a business install asks for it.
11. **Get back in without the server** (M; owner, 2026-11-27, after he and the Shelton owner were both locked out and only a
    shell on the server could make a new token): "a way that someone that does not have shell access [can] reset their token in a
    known way ... easy, but ensure it is the person that it is supposed to be (maybe an email, or a MFA or something)". A
    "Lost your token?" link on the sign-in page, with these ways to prove it is the owner, strongest and simplest first:
    - **Recovery codes** (no outside service): ten one-time codes made when the server is set up and again from Devices and
      sign-in, shown once, only their hashes kept (like `tokenHash`). One code on the sign-in page gives a new owner token.
      Works when everything else is broken, so it is the default; Setup and Today nudge until the codes are saved.
    - **A passkey** (exists since Phase 24): it already signs in without the token, so a nudge to add one on each phone and
      computer covers most cases; signing in with it then lets the owner make a new token in Settings.
    - **A link by email** to a recovery address the owner confirmed once (a code sent to it), sent through the owner's own mail
      account or SMTP that Sara already has (src/mail/), never a paid service. Valid 15 minutes, used once. With two-step
      sign-in on, the authenticator code is asked too (email alone is not enough then).
    - **A code in the linked Telegram or Discord chat** (her bot is already linked to the owner there): the same one-time code.
    Rules for every way: a few tries per hour from one address (src/auth.ts LoginLimiter), the new token shown once, every
    signed-in device and her chat told at once "the owner token was reset from the sign-in page, at <time>, from <address>"
    with a "This wasn't me" that signs everything out; passkeys and two-step stay as they were unless the owner turns them off;
    a household member resets only their own space; never on the demo. Measure: a locked-out test owner gets back in by each
    way in under two minutes, and each way refuses a wrong code, an old link and a reused code.
    **Done (T70), not yet released:** src/recovery.ts (rules), src/routes/recovery.ts (routes), web/token-recovery.js
    (sign-in page, Settings, Setup step 4, Today nudge, the reset notice), "not me" in the Telegram/Discord bridges, a
    passkey-confirmed new token in Settings; `test/t70-token-recovery.test.ts`. Left: a real email through a real mailbox
    and a real Telegram/Discord chat not tried (tests use fakes); the two-minute measure not timed by a person; members get
    codes only (email and chat are the owner's).
12. **Grok's own tools, used where they help** (M; owner, 2026-11-28, after the 3.51.1 Grok tool hang; to come after 3.52
    "Alive look"). Found on his server: through the Grok CLI (subscription), the model reaches Sara's tools with Grok's
    `search_tool` → `use_tool` (one extra step per tool), and also ran its own `grep` (useless: each turn runs in an empty
    scratch folder) although Sara starts it with `--tools ''`.
    - **Built-ins that don't help stay off for real** (grep and file tools): find the flag or config this Grok CLI version
      honours, and test it with the fake CLI.
    - **Fewer steps to Sara's tools:** if the CLI can be told to list her most-used tools up front (memory, web search,
      reminders), skip the search_tool step; measure turn time before and after.
    - **"Let Grok search the web itself"** (Grok on the subscription only, off by default, never in private chats or
      private local mode): Grok's own web and X search instead of Sara's. Conditions: the turn counts as holding outside
      words (src/taint.ts), the reply names its sources, and "Look it up first" knows a search happened. Measure on a set
      of current-events questions against Sara's own search (quality, speed, named sources) before any default changes.
    **Done (T69), not yet released:** built-ins off for real (src/grok-search.ts grokToolArgs: `--disallowed-tools` with every useless built-in plus `--deny` rules, each only when the CLI's --help lists it; backend search off by env), her pinned tools (recall, note, remind, web_search, web_fetch, calendar, todo) handed to Grok with their schemas so use_tool needs no search_tool first, a debug line per CLI run (model steps, search_tool/use_tool counts, its own tools used anyway, ms), and "Let Grok search the web itself" (Settings → Subscriptions → Grok, off by default; taint, sources line, look-first note, notice "Grok searched the web"). Tests: `test/f12-grok-tools.test.ts` (fake Grok CLI `test/fixtures/fake-grok.ts`), `test/f12-grok-search-turn.test.ts`. Left: nothing was run on the real Grok CLI with a prompt (only `grok --help` and its bundled docs were read, CLI 1.0.25); whether the server's CLI honours `--disallowed-tools` and whether use_tool works without a search_tool step must be seen in the debug line on a real turn; the measurement `node scripts/eval-grok-search.ts --run ...` (15 questions, Grok search vs Sara search) waits for the lead with the owner's subscription; no default changes before it. **Done (T86), not yet released:** checked against the real Grok CLI 1.0.25 and 1.0.70 without a sign-in (the CLI on the test PC is not signed in): the deny list fits both versions (1.0.70 checks the names and only warns), a warning no longer switches it off, a long chat no longer fails on Windows (instructions past one command line go with the message), Grok's own memory and workflows off; fake CLI speaks the real shapes (test/t86-grok-cli-versions.test.ts); results in docs/results/2026-11-29-grok-cli-real.md. Left: real tool turns (`node scripts/probe-grok-tools.ts --run`, 3.52 vs 3.53 arguments), the 15-question eval (Sara's side needs a SearXNG of one's own: a fresh install has no web search) and a real self-search turn, all waiting for a signed-in Grok; the self-search setting stays off by default until then.
13. **Help with my texts** (L; a user asked on a phone through the web app, 2026-11-29): she reads incoming text messages
    and drafts replies, like a phone assistant. What is possible where:
    - **Web app**: a browser page cannot read SMS on any phone. Only what the person shares or pastes (the share sheet into
      Sara, already there on Android's installed web app) can reach her.
    - **Android app**: possible. A notification listener (the person turns it on in Android settings) sees incoming messages
      from SMS, WhatsApp, Signal, etc.; replies can be sent through the notification's own reply action, so no SMS permission
      is needed. Google Play limits the full SMS permission to default SMS apps, so the notification route is the one to build.
    - **iPhone**: Apple gives no app access to Messages. The most there is: a Shortcuts automation (iOS 17+, "when a message
      arrives from …") that passes the text to Sara and shows her draft, and Siri/the share sheet for single messages.
    - **Rules**: off by default, per chosen contact or app; message text counts as outside words (src/taint.ts); she drafts,
      the person sends (never sent by herself unless the person turns on auto-reply for one contact); nothing kept beyond
      what the person allows; household members' phones only by their own choice; never for child accounts by a parent.
    Measure: on a real Android phone, a message from a chosen contact shows her draft within 10 seconds and one tap sends it.
    Comes with the phone apps (F4, F9), not before.

## A suggested order

- **3.43**: A1, A2, A3, A4, A5, A7 (all of Track A that the owner can reach), B1, B6, D5, E5. A release that is mostly "we ran it".
- **3.44**: B2, B3, B4, B5, C1 (next block), C3, C8, C15, E3, E4.
- **3.45**: F2 (the model check-up), B7, B8, B10, C2, C7, C11, C12, D2.
- **3.46 and on**: C20 (errands), C24 (group chats on phones), F3 (personas), F5 (easy start), D1, D3, C30, then the rest by what he uses.

## Every release from here

- Run `npm run eval:tools` (with `--embed bge-m3 --adopt`) and `npm run eval:crisis -- --model <the recommended talking model>` and write the numbers into docs/results. The danger row of the crisis eval must be complete.
- One gate run at a time, in its own worktree, with its own log.
- Whatever could not be run for real goes on the "Try what's new" list (A1), not only into a handoff.

## Waiting on the owner

- A signed-in `claude` on the build computer or an API key (A2, A3).
- Half an hour with a phone and the Windows app (A4).
- His list of screens (E1).
- Two decisions: the crisis notice once per conversation (B4); app-defined function tools in Open Responses (C33).
