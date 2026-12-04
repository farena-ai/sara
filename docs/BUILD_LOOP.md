# Build and check

A coding project's **Build** tab ([PROJECT_PAGE.md](PROJECT_PAGE.md)) starts with **Build and check**: build a card
of the board in its own copy of the code, see the app live, point at something and say what to change,
tests from the brief's "done means", a crash to fix, a quality check of the app, and what changed and
why with one-tap undo. Everything is yours only: household members and the demo don't see it, and her
tools for it are left out for them.

A project without a workspace (a report, a plan) shows only **Live preview** with the documents she made
in its chats.

## Build cards

Each open card of the project's board has **Build it**. She works the card in a new chat of the project,
in its own git worktree (a branch `sara/…` in `.sara-worktrees`, so your main copy is untouched), with
the card's notes and the brief's done means. Then the project's own checks run there (tests, type check,
lint: what the project has), and the preview she started is linked.

- The card moves by itself: **Doing** while she works, **Review** (a column added after Doing the first
  time) when it waits for you, **Done** after the merge, **To do** when a check fails or you stop it.
- **OK, merge it** merges the branch into your main copy. Your click is the approval, as for Merge on the
  Workspace page. Nothing is pushed.
- **Send back** (with what should change) and **Try again** go again in the same chat and worktree.
- **Stop** stops her turn. **Throw it away** deletes the worktree and its branch.
- When it waits for you, you get a notification ("Ready for your OK").
- If the server restarts while a card is being built, that build shows **Did not pass** with the reason
  and the card goes back to To do; **Try again** picks it up.

**How cards are built** (per project): **She builds it alone** or **Three roles: plan, build, review**.
With three roles, one turn plans (no edits), one builds, and one reviews the change against the done
means and ends with a verdict; when the reviewer asks for fixes, the builder gets one fix round. The one
final OK is still yours. Three roles take longer and use more of her model.

## Live preview

What you can see depends on the kind of project (the brief's kind and its files):

- **Web app**: the previews running for this project, with **Open**. Nothing running: **Ask her to start
  it** (she starts it as a background job and opens its preview, as she does in a chat).
- **Phone app with Expo Go** (Expo in the project): the `exp://<this computer's address>:8081` link and
  its QR code. Steps:
  1. Install Expo Go on the phone from its app store.
  2. Ask her to start the app (`npx expo start`) in the project chat.
  3. Put the phone on the same home network as this computer.
  4. Scan the code with the phone's camera, or type the link in Expo Go.
- **Android emulator or phone**: **Take a screenshot** of the connected emulator or phone (adb).
- **Desktop app**: **Screenshot on this computer** or **Screenshot on the Mac**: she runs the app and
  takes the picture with her desktop tools or over SSH on the Mac. Those tools ask you first, as always.
- **Documents**: the documents she made in the project's chats, each with **Open** (the rendered page).

When a tool is missing (Expo not installed in the project, adb not on this computer, no test framework),
the card says so in plain words and points to the toolchain doctor.

## Point and say

In the preview beside the chat, **✎ Point** takes a screenshot of the app (at phone width when the
preview shows Phone). Draw a box around the part, or pick **Arrow** and drag toward it, write what should
change and press **Send to her**. She gets the marked picture, your note and the element under the mark
(its CSS selector, tag and text) in the chat that runs the app, and changes the code with her tools
(which ask as usual).

## Tests from done means

The brief's done-means items (Brief tab) with their test and whether it passes. **Write the missing
tests**: in a new chat she writes one test per item in the project's own test framework (node:test,
vitest, jest, mocha, pytest, cargo, go, …), marked with the item's id (`done-means: dm3`), and runs them.
When she is done each item is linked to its test (the brief's Test field) and the tests run once.
**Check now** reads the marks and runs the tests again.

## Crash to fix

Paste a crash, a stack trace or what went wrong and press **Fix it**, or pick one the app caught: the
preview's errors from the last quality check, or the problem lines of the server log watch (Shipping
code). She reproduces it first (a test that fails), fixes it, and runs the same test again. The result
says **Fixed and shown** (with the run before and after the fix), **Changed, not shown fixed** (no
failing test before the fix) or **Did not finish**.

## Quality check

Pick a running preview and **Run the checks**. All on this computer in her testing browser with the web
off; nothing is sent anywhere.

- **Accessibility**: page language, title, pictures without alt text, fields without a label, buttons and
  links without a name, skipped heading levels, no h1, duplicate ids, faint text (contrast), positive
  tabindex.
- **Speed**: page weight, big files, long script tasks that freeze the page, load time, number of
  elements, script memory.
- **Phone layout**: a phone-width screenshot, sideways scrolling, a missing viewport tag, tiny text and
  small tap targets.

Each finding has **Fix this** (she fixes it in the check's chat) and **Dismiss**. The last five checks
are kept.

## What changed

The project's recent commits, her edits (each file change she made in its chats) and restore points.
**What and why?** explains one in plain words from the change and what was said in that chat, with the
files and the diff under Details. **Undo it**: a commit is taken back with a new commit (refused while the
workspace has changes that are not committed), an edit or a restore point goes back to the restore point
before it (a safety point is taken first, so the undo can be undone too).

## In chat

She can do the same when you ask: build a card ("build the login card", "build it with three roles"),
list or stop builds, write tests for the done means or show their coverage, run a quality check on a
preview, list recent changes and explain one, and show the preview options or an Android screenshot.
Starting a build and writing tests ask you first. Merging and undo stay your buttons.

## For developers

Modules in `src/build/` (storage in the space's database, schema step `build-loop` v1: tables
`build_runs`, `build_prefs`, `build_marks`, `build_test_links`, `build_crashes`, `build_passes`,
`build_findings`; `dropBuild(app, projectId)` runs when a project is deleted):

- `card-loop.ts`: `startBuild(app, projectId, taskId, { mode? })`, `approveBuild`, `againBuild(app, id,
  notes)`, `stopBuild`, `discardBuild`, `buildRuns`, `buildRun`, `sweepBuilds` (start-up), `buildDeps`.
- `checks.ts`: `projectChecks(dir)`, `runChecks(app, dir)` (`checkDeps.run` is swapped in tests).
- `preview-kinds.ts`: `previewOptions`, `kindsFor`, `expoUrl(host, port = 8081)`, `androidShot`,
  `askPreview` (`previewDeps` for the LAN address, adb and exec).
- `point-say.ts`: `previewProject(app, url)`, `shootMark`, `sendMark`, `elementsAt`, `cleanMark`.
- `page-probe.ts`: one look at a preview in her testing browser (`probeDeps.make` is swapped in tests).
- `done-tests.ts`: `testFramework(dir)`, `findTestMarks(dir)`, `testStates`, `coverage`, `checkCoverage`
  and the function the done-means UI hands items to:

  ```ts
  testsFromDoneMeans(app, projectId, ids: string[] = []): Promise<{ conversationId: string; items: string[]; done: Promise<Coverage> }>
  ```

  `ids` empty means every item without a test. It throws `BuildError` (status 409) when the project has
  no workspace or no test framework, and 400 when there are no items.
- `crash-fix.ts`: `parseCrash(text)`, `startCrashFix(app, projectId, { source, text?, runId? })`,
  `crashes`, `crashSources`.
- `quality-pass.ts`: `runQualityPass(app, projectId, url)`, `a11yFindings`, `speedFindings`,
  `mobileFindings`, `contrast`, `fixFinding`, `dismissFinding`, `latestPass`. A finding carries its
  English template `key` and `params`, so the app shows it in the owner's language.
- `explain.ts`: `changeList`, `explainChange(app, projectId, ref)` (refs `c:<sha>`, `e:<message id>`,
  `s:<snapshot id>`), `undoChange` (`explainDeps.words` is her quick model).

Routes: `src/routes/build.ts` (`/api/build/<project id>/…`, the list is at the top of the file). Her
tools: `src/tools/build.ts` (`build_card`, `done_means_tests`, `quality_pass`, `explain_change`,
`project_preview`). Web: `web/build-loop.js` and `web/build-loop.css`. Tests: `test/t208c-*.test.ts`.

Test first, the crew of four, the debugger, "What breaks if I change it" and profiles: [DEV_LOOP.md](DEV_LOOP.md).
