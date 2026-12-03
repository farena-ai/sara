# The project page

Every project of yours has a page: its row in the sidebar, Ctrl K (type the project's name), or a link.
It is split into tabs so you find things by what you want to do, not by scrolling.

## The header

At the top: the project's name, its kind (web app, document…), a dot for its health (hover it for the
line), **Edit**, and two buttons:

- **Build next card** (code projects): starts the first open card of the board in its own copy of the
  code, the same as Build it on the Build tab. It waits for your OK before anything is merged. With no
  open cards, the Plan tab opens so you can make a plan.
- **Write next section** (documents): she drafts the next section that is still an outline, as
  suggested changes you accept or reject in Writing. Without a document yet, the Write tab opens.
- **Share**: opens the People tab at the share card.

## The tabs

| Tab | What is on it |
| --- | --- |
| **Overview** | Health, Simple or Expert, Right now, budget, sign-off, the brief in short, next step, open to-dos, dev log, time this week |
| **Plan** | The whole brief, Shape it and the check-in, questions and assumptions, the plan, done means, options, references, the stack advisor |
| **Build** | Build and check (build cards, the three roles, live preview, tests, crash to fix, quality, what changed), checks and tests, branches and commits, toolchain, design system, data and API, secrets, import |
| **Write** | Documents only, in place of Build and Ship: the document and its sections, readers and style, sources, Read it as, versions and changes, check and export |
| **Ship** | Code only: CI, dependencies, release, deploy, uptime, builds and installers, app stores, the website |
| **People** | What waits on you in this project (answer it here), share page and sign-off, feedback, the weekly report |
| **Chats and files** | The project's chats, to-dos, notes, shared with friends, previews, files and changes |
| **Map**, **Workspace** | With a workspace: the code map, and files, editor and terminal |

A project is a document when its brief says document or creative work, or when it has no kind and no
workspace; everything else is built. Change the kind in the brief and the tabs follow.

Each tab loads the first time you open it, and every card keeps its own place, so nothing jumps
while the page fills in. **Refresh** loads the tabs you opened again.

## Simple and Expert

In the Simple view (the project's own switch on Overview, or the app-wide one) the expert cards hide:
branches and commits, data and API, import and shipping code; the app-wide Simple also hides the Map
tab. **Details** shows the cards for a moment; Expert shows everything.

## Links

- `/#project/<id>/<tab>` opens a project at a tab, for example `/#project/12/build`. The older
  `/#view=project:<id>` works too, and `/#view=project:<id>:<tab>` opens a tab.
- Without a tab the page opens on the tab you used last for that project (on this device), else
  Overview.
- Ask her: "link me to the budget of the shop" or "where do I add a secret?" She answers with the
  link to the right tab (her `project_home` tool, action `link`).

Household members, the demo and a chat app's project see only Chats and files (and Map with a
workspace).

## For developers

- `web/project-tabs-core.js`: the rules, no browser needed (`tabsFor`, `projectKind`, `pickTab`,
  `tabFromHash`, `tabLink`, `nextCard`, `nextSection`). `src/project-page.ts` has the same tab list for
  her links (`projectPageLink`, `tabFor`).
- `web/project-tabs.js`: the tab bar, the header, The brief in short and Waiting on you;
  `showProjectCard(selector, tab)` opens the tab that holds a card and scrolls to it.
- `web/project-home.js` `loadProjectHome(tab)`: draws a tab's cards into their fixed slots in
  `web/index.html` (`#phm-tab-<tab>`).
- Expert-only cards carry `data-expert`; `web/project-tabs.css` hides them for `<html data-level="simple">`
  and in a project's own Simple view.
