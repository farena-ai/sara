# Project home, dev log and project time

For every Planner project of yours (T208). The code parts need a workspace (Edit on the project's page sets one).

## The project home

Open a project's page from its row in the sidebar (the page button), from Ctrl K (type the project's
name) or with a link: `/#view=project:<id>` (`/#view=project` opens the coding project you used last).
Every project of yours opens on the tab you used last there (first **Overview**); the page's tabs are in
[PROJECT_PAGE.md](PROJECT_PAGE.md). Status, next step, to-dos, dev log and time are on **Overview**;
Checks and tests and Branches and commits are on **Build**.
Without a workspace, Checks and tests, Branches and commits and Shipping code stay hidden:

- **Status line**: working now, cards waiting on you, open to-dos, failing checks, the last commit and
  files not committed yet.
- **Next step**: one sentence. She suggests one when she works on the project (her `project_home`
  tool); you can write your own any time. Until either of you sets one, the first next step of her
  latest project checkpoint shows. Empty and Save clears it.
- **Open to-dos**: the project's board cards that are not done, Doing and Waiting first. **Board**
  opens the board.
- **Right now** (T208 F, [PROJECT_EASE.md](PROJECT_EASE.md)): running jobs, her replies and runs in the project's chats,
  with how far along they are. (T209 E folded the older Working now card into it.)
- **Checks and tests**: the latest result of each check (type errors, lint) and goal test.
- **Branches and commits**: read from the workspace's own git repository (never a repository the
  workspace happens to sit in), with git's own programs and hooks turned off. Read only.
- **Dev log** and **Time this week**: see below.
- **Plan, progress and direction** from the brief: see [PROJECT_PLAN.md](PROJECT_PLAN.md).

Nothing on the page changes your code. Household members and the demo don't have it.

## The daily dev log

Per project and for all coding projects together: yesterday's commits, finished jobs, check and test
runs, to-dos done and moved; what is next today (cards in Doing, due today, the top of To do); and
what is blocked (cards waiting on you, failing checks). The facts are built from your own records,
with no model call.

- On each project's **Overview** tab, as the **Dev log** tile on Today (Work section), and with
  `/standup` (or `/standup <project>`) in any of your own chats, in the app, Telegram or Discord.
- Ask her ("standup", "what did we do yesterday on the shop?"): her `dev_log` tool.
- **Settings → Project defaults → Dev log and project time**: **Send me the dev log each morning**
  at a time you pick (off by default). It arrives where your briefing goes. If the server was off at
  that time, that day's log is skipped. **Let her sum it up in a few sentences** adds a short summary
  written by her background model (one small call each time); the facts stay below it.
- **Send the dev log now** sends it at once.

## Time per project

**Count my time in coding chats as project time** (off by default, because it adds to time sheets
and invoices). When it is on, the time you spend in a project's coding chats becomes entries in your
time tracking (Work → time), with the project's name and the note "automatic: <chat titles>":

- A session is a run of messages with pauses under 15 minutes, starting 3 minutes before your first
  message. Only sessions where you wrote something count, and only chats after you turned it on.
- A session is recorded once it has been quiet for 20 minutes (checked at most every 5 minutes).
- A session that overlaps time you logged yourself is skipped, never merged.
- **Time this week** on the project's page lists the week's entries, automatic ones marked. Change
  (a new start and end, or hours) or remove any unbilled entry; a removed automatic entry never comes
  back. The usual rounding rule applies.

## From my projects

**New project from a starter** on a project's page also lists your own workspaces under **From my
projects**. Pick one and name the copy: its files go into a new workspace, without `.git`,
dependencies (`node_modules`, `.venv`…), build output (`dist`, `build`, `target`…), `.env` and other
secret files (keys, certificates), links, files over 5 MB and binary files over 512 KB. The package name
is renamed in `package.json`, `package-lock.json`, `pyproject.toml` and `Cargo.toml`, and the README's
first heading when it names the old project. You get a new project with that workspace and a coding
chat that says what was copied and left out. Install the dependencies before running it. An existing
workspace or project name is never written over. Ask her for the same: "start a new project like the
shop, call it shop-v2" (her `project_from_mine` tool).
