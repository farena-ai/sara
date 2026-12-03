# Saying what you want from a project

These helpers sit on top of the [project brief](PROJECT_BRIEF.md). They help you say what you want
from a project, keep it written down, and notice when the work drifts away from it. They work for
any kind of project: a web app, a report, a plan, a song. Only the owner of the server has them;
household members and the demo do not.

## Start a project

**+ Project** in the sidebar opens **Start a project**: pick what kind of thing it is,
give it a name and say the idea in your own words. She makes the project, writes the idea in as the
goal, opens a chat in it and starts **Shape it**. **Just an empty project** opens the plain project
window instead. The Today tile **Project questions** has the same button.

## Shape it

A short interview, one question at a time, chosen for the kind of project (a document asks who reads
it and how long it should be; a web app asks who uses it and what the first version must do). Each
answer goes into the brief right away. Skip any question. At the end she shows a **one-page brief**
in the chat with **Looks right** and **Change something**. After Looks right you get **Plan it** and
the first step (**Write the first draft** for documents and creative work, **Start building** for the
rest).

Start or go on with it from the project page (**Plan** tab, card **Shaping what you want** under the brief),
or ask her in a project chat ("shape this with me"). **Pause** stops the questions; starting again
goes on where you left off, in the same chat.

## The one-page brief

The project page links the brief as one page: **Open** (a web page to read or print), **Markdown**,
**Word** and **PDF**. Ask her for it in chat too ("give me the brief as a PDF").

## When a request goes against the brief

In a project chat, when you ask for something that seems to go against the brief's **Not doing**, a
constraint or the goal, she says so in one line and asks: change the brief, or leave it out? She
checks the words first; only when they match does one small model call decide. Turn it off in
Settings → Project defaults → **Tell me when a request goes against the brief**.

## Restate before big work

Before a big request in a project chat she first shows a card: what she understood, what she will do
and what she won't. While it waits she only reads, she changes nothing. **Yes, go ahead** sends your
OK; **Not quite** puts "Not quite:" in the message box for you to finish. What counts as big is in
Settings → Project defaults → **Restate before big work** (requests of 25, 60 or 120 words or more, or
a build request with several parts; Off turns it off). Default: 60 words.

## Assumptions, open questions, decisions, glossary

- **Is this right?** (project page): what she assumed. **Confirm** keeps it; **Correct** puts your
  words in its place.
- **Open questions** (project page, the Today tile, and a card under her reply when she adds some):
  answer in place or **Drop it**. Blocking ones come first and, when she adds one, also come to your
  phone (not during quiet hours).
- **Decisions**: when you decide something in a project chat ("let's use SQLite", "no login for
  now"), a card offers to add it with **Add** or **No**. The project page lists recent decisions and
  links each one caught in chat back to that chat.
- **Glossary**: when she keeps using a word the glossary doesn't have, a card asks what it means.
  Nothing goes in until you press Add. Turn both off in Settings → Project defaults → **Catch
  decisions and new words in chat**.

## Vision check-in

At a milestone (a board card labelled "milestone", or titled "Milestone…", moved to Review or Done),
after a release of the project's workspace, or every week, two weeks or month with changes to the
brief, she checks in: here is what changed in the brief, is it still what you want? **Still what I
want** records the check-in; **Adjust** opens the brief to change. The project page shows it (or
**Check in now**), the Today tile lists projects due one, and she brings it up in the project's chat
at a natural moment. Settings → Project defaults → **Vision check-in**.

## Brainstorm to brief

After a voice call in a project chat she reads what you said and offers lines for the brief (goal,
must have, not doing, questions, decisions…) as a card to **Add** or say **No** to. The project page
has **From a brainstorm**: pick any chat of the project and press **Suggest from this chat**. Needs a
few lines from you first; one small model call each time. Settings → Project defaults → **Turn
project calls into brief suggestions**.

## In chat

- "Shape this project with me" (`shape_it`), "check in on the vision" (`check_in`), "turn this chat
  into brief suggestions" (`brainstorm_to_brief`), "give me the one-page brief as Word" (`brief_page`).
- She uses `restate` herself before big work.

## For developers

- Logic in `src/intent/*`: `shape.ts` (questions per kind, the one-page Markdown), `checks.ts` (drift,
  size, decisions, new words), `offers.ts` (suggestions), `brainstorm.ts`, `checkin.ts`,
  `questions.ts` (queue, blocking push), `turn.ts` (her notes for a turn and the cards after it),
  `export.ts`, `start.ts` (`startProjectFlow`), `index.ts` (listeners, project delete). Schema step
  `project-intent` (`intent_shape`, `intent_offers`, `intent_checkins`, `intent_seen`).
- Routes `/api/intent` (`src/routes/intent.ts`), owner only (403 `ownerOnly` for members and the
  demo). Tools in `src/tools/intent.ts`, made in `src/main.ts` for the owner. Setting `intent`
  (feature `src/features/intent.ts`).
- Chat cards are notices with the `intent:` prefix and `meta.intent` (`IntentCard` in
  `src/intent/core.ts`), drawn by `web/intent.js`.
- `startProjectFlow` (`src/intent/start.ts`): `kinds`, `create`, `interview`, `answered`, `plan`,
  `firstStep`, `setPlanHook`. Another part (the planner) registers with `setPlanHook(fn)`; Plan it then
  calls it and opens the plan, else it opens the brief.
- Tests: `test/t208a-intent.test.ts`, `test/t208a-wiring.test.ts`.
