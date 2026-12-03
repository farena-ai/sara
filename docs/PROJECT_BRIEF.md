# Project brief

Every project in the Planner has a brief: what it is and what you want from it. It works the same for
a web app, a phone app, a report or a plan. Everything in it is optional; an empty brief is fine.

## Where it is

Open a project's page (its row in the sidebar, Ctrl K, or `/#project/<id>/plan`) and pick the **Plan**
tab: the brief is at the top ([PROJECT_PAGE.md](PROJECT_PAGE.md)). Every project of yours has it, with or
without a workspace; **Overview** shows it in short. Without a workspace the code-only parts (Checks and tests, Branches and commits, the Map
and Workspace tabs, Shipping code) stay hidden. A chat app's project, household members and the demo
have no brief.

## What is in it

- **What it is**: the kind (document, web app, phone app, desktop app, tool or script, API or service,
  browser extension, creative work, something else), the goal, who it is for, must have, nice to
  have, not doing, constraints, the stack and why, the first version and later, and the writing style
  for documents (tone, reading level, template). Change any of them and press **Save**. If she changed
  the brief while you were editing, Save says so and nothing is lost on her side: load it again.
- Seven lists, each item with its own id (like `q3`), **Change**, **Remove** and a status where it has
  one:
  - **Done means**: how you will know a part is finished (open, met, not met, with how it was checked).
  - **Assumptions**: what was taken as true without being said (not confirmed, confirmed, corrected).
  - **Open questions**: waiting for your answer (open, has an answer, dropped); "work waits on this"
    marks the ones that block.
  - **Decisions**: what was decided and why, with the date.
  - **Glossary**: words that mean something special here.
  - **Risks**: what could go wrong, with a small thing to try first.
  - **References**: links, pictures, files and apps you like, and what you like about them.
- **History**: every change, who made it (you or her) and when. Each change raises the version.

## What she does with it

In every chat of the project she gets a short version of the brief (goal, kind, must have, not doing,
the glossary's words, how many assumptions and questions are open). Never in other chats. She reads
the whole brief and keeps it current with her tools when you ask ("add to the brief that we don't do
logins yet", "what changed in the brief since last week?"). What she changes is marked as hers.

Planning from the brief (the plan, progress, the first-version cut, risks, done means, options, the
reference board, the stack advisor and starters) is on the same Plan tab, below the brief:
[PROJECT_PLAN.md](PROJECT_PLAN.md).

## For developers

Module `src/project-brief.ts` (storage in the space's own database, `app.store.db`, schema step
`project-brief` v1: tables `project_briefs`, `project_brief_items`, `project_brief_history`). Owner
only: the routes refuse household members and the demo, and her tools are left out for them.

Types: `BriefKind` (`BRIEF_KINDS`), `BriefBy = 'owner' | 'her'`, `BriefFields`, `ProjectBrief`
(`BriefFields` plus `projectId`, `version` (0 until the first change), `updatedAt`, `updatedBy` and the
seven lists of `BriefItem<L>`), `BriefPatch`, `BriefList` (`BRIEF_LISTS`: `doneMeans`, `assumptions`,
`questions`, `decisions`, `glossary`, `risks`, `references`), `BriefLists` (the item type of each
list: `DoneMeans`, `Assumption`, `Question`, `Decision`, `GlossaryEntry`, `Risk`, `Reference`),
`BriefItem<L>` (the item plus `createdAt`, `updatedAt`), `BriefChange`, `BriefDiff`, `BriefStats`,
`BriefChangeEvent`. Unset strings read as `''` and unset lists as `[]`. Item ids are a list prefix and
a number that is never reused in that project (`dm1`, `a2`, `q3`, `d4`, `g5`, `r6`, `ref7`).

Item fields: `doneMeans {feature, text, status open|met|failed, evidence?, test?}`; `assumptions {text,
status unconfirmed|confirmed|corrected, correction? (required when corrected), source?}`; `questions
{text, why, status open|answered|dropped, answer? (required when answered), blocking?, askedAt?,
answeredAt? (set when it becomes answered), source?}`; `decisions {what, why, at (default now),
source?}`; `glossary {term (unique per project), meaning}`; `risks {text, spike?, status
open|spiked|resolved|accepted}`; `references {kind link|image|file|app, url? (http/https), path?, note,
likes?: string[]}` (a url or a path is required). `source` is a conversation id.

Functions (`app` is the `AppContext`; all throw `BriefError` for a bad value or an unknown project,
`BriefConflictError` (a `BriefError`) for a stale `expectVersion`):

```ts
getBrief(app, projectId): ProjectBrief
briefItems<L extends BriefList>(app, projectId, list: L): BriefItem<L>[]
updateBrief(app, projectId, patch: BriefPatch, by: BriefBy, o?: { expectVersion?: number }): ProjectBrief
addBriefItem<L>(app, projectId, list: L, input, by): BriefItem<L>
updateBriefItem<L>(app, projectId, list: L, id: string, patch, by): BriefItem<L> | undefined   // undefined: no such item
removeBriefItem(app, projectId, list, id, by): boolean
dropBrief(app, projectId): void                      // the project was deleted (routes/planner.ts calls it)
briefHistory(app, projectId, o?: { sinceVersion?, since?: ISO, limit? }): BriefChange[]   // newest first
briefChangesSince(app, projectId, o: { sinceVersion?, since?: ISO }): BriefDiff         // each field/item once, then vs now
briefItemsAcross<L>(app, list: L, o?: { status? }): { projectId, projectName, item }[]  // all active projects
briefStats(brief): BriefStats        // filled/fields, openQuestions, blockingQuestions, unconfirmedAssumptions, doneMeans counts…
isBriefEmpty(brief): boolean
onBriefChange(fn: (e: BriefChangeEvent) => void): () => void   // after every version bump; returns the unsubscribe
briefListOf(raw): BriefList | undefined   // 'done-means', 'doneMeans', 'question'… → the list
briefText(brief, projectName): string     // the whole brief for her (her tool's show)
briefDiffText(diff): string               // "what changed" for her
briefItemLine(list, item): string
briefPromptText(brief, projectName, max = BRIEF_SECTION_CHARS): string | undefined
briefSection(app, conv, o?: { othersLine?, outside? }): string | undefined   // her prompt section
```

`updateBrief` changes only the keys given; `null` or `''` clears; `stack`, `scope` and `style` merge by
sub-key; the four line lists replace the whole list. A change that changes nothing bumps nothing.
History fields: a plain field (`goal`, `mustHave`, `stack.choice`, `scope.first`, `style.tone`…) or an
item (`questions.q3`); `before`/`after` are strings (JSON for lists and items), `null` when absent,
capped at 400 characters. Every change also publishes the hub event `{ type: 'brief', projectId,
version, by }` (no content).

Routes (`src/routes/project-brief.ts`, reached through `src/routes/planner.ts`, which owns
`/api/projects`). Household members and the demo get 403 `ownerOnly`; an unknown project 404; a bad
value 400; a stale `version` 409.

| Method | Path | Body / answer |
|---|---|---|
| GET | `/api/projects/:id/brief` | `{ brief, stats }` |
| PUT | `/api/projects/:id/brief` | fields (a `BriefPatch`) and optional `version` → `{ brief, stats }` |
| GET | `/api/projects/:id/brief/history?sinceVersion=&since=&limit=` | `{ version, changes }` newest first |
| GET | `/api/projects/:id/brief/changes?sinceVersion=` or `?since=` | `BriefDiff` |
| GET | `/api/projects/:id/brief/:list` | `{ items }` |
| POST | `/api/projects/:id/brief/:list` | the item's fields → 201 `{ item }` |
| PATCH | `/api/projects/:id/brief/:list/:item` | the fields that change → `{ item }` |
| DELETE | `/api/projects/:id/brief/:list/:item` | `{ ok: true }` |

`:list` is `done-means`, `assumptions`, `questions`, `decisions`, `glossary`, `risks` or `references`
(the camelCase names work too).

Her tools (`src/tools/project-brief.ts`, `PROJECT_BRIEF_TOOLS`, owner only; feature `project-brief`):

- `project_brief` `{ action: show | update | changes, project?, fields?, since_version?, since? }`.
- `project_brief_item` `{ action: add | update | remove, list, id?, item?, project? }`. Assumptions,
  questions and decisions she adds get the chat as `source` unless she gives one.
- Both default to the chat's own project (`project` takes a name or id); changes are `by: 'her'`.
  `briefProject(app, raw, conversationId)` is the shared lookup.

Prompt: `briefSection` is added in `src/turn-context.ts` as `## The project's brief` (`src/persona.ts`
`brief`) in any chat with a `projectId` whose brief is not empty: the owner's own app only, never a
partner chat, someone else's line in a group, an outside request, off the record or a replay. At most
`BRIEF_SECTION_CHARS` (1200) characters: goal, kind, must have (6), not doing (5), glossary terms (12),
the open assumption and question counts.

Web: `web/project-brief.js` exports `renderBriefPanel(el, projectId)` (returns `{ reload }`), plus
`LIST_DEFS()`, `KIND_WORDS()` and `fieldWords(field)` for other panels. T209 E: the tab is `#pp-plan-tab`,
the section `#pp-brief` at the top of its panel `#phm-tab-plan`, loaded by `web/project-home.js` on the
`pp-tab` event `plan`. `web/project-tabs.js` picks the tabs for every project of the owner; cards with
class `phm-code` hide without a workspace.
