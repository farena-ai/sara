# People, status and ease for projects

T208 group F. Ten parts that make a project easy to follow and easy to show to other people. All of
them are the owner's: household members and the demo do not get them (the routes answer 403), and her
tools for them exist only in the owner's own space.

## Where it is

Open a project's page ([PROJECT_PAGE.md](PROJECT_PAGE.md)): the health line, Simple / Expert, Right now,
Budget and Sign-off are on **Overview**; the website is on **Ship**; share, feedback and the weekly
report are on **People**.

- At the top: the **health line**, **Simple / Expert**, **Right now**, **Budget** and, when there are
  any, **Sign-off**.
- Below the usual cards: **People and sharing**, with **Website**, **Share a page**, **Feedback** and
  **Weekly report**.
- In the sidebar: a small dot next to a project that needs a look (amber) or waits on you (red).
- In **Waiting on you**: a project's blocking questions, answered sign-offs and used-up budgets.
- In **Settings → Project defaults → Project view and budgets**: the view new projects show and what a
  budget does at 100%.

## The parts

### Project health (53)

One line per project: how full the brief is and how many guesses are still unconfirmed, open and
blocking questions, the done-means checks (met, failed, with a test), drift (vision fields of the brief
that changed since the plan, and to-dos that look like something the brief says not to do), the
budget, sign-offs and new feedback, and the best next step. The levels: **Healthy**, **Needs a look**,
**Waiting on you** (a blocking question, a used-up budget, a reviewer asked for changes) and **Just
started**. A project that waits on you also comes up in What's next (and the phone's Now card).

### Right now (49)

What she is doing on this project at this moment: her turns in the project's chats (with the step of
her work plan and how many are done), background jobs of the workspace, team runs and board cards that
are running. "About N min left" is rough: the pace so far on the plan, or how long jobs of that kind
took before; nothing is shown when there is nothing to go on. Below it: what waits on you (approval
cards, cards with a question, blocking brief questions, a used-up budget). It refreshes by itself from
the app's event stream.

### Budget per project (50)

A limit in hours (from time tracking), dollars or tokens (model calls of the project's chats and the
jobs they started or that ran in its workspace), per week, per month or in total. At 80% a notice goes
to the project's **Updates** chat and a note to your phone, once per period. At 100%:

- **Ask me to go on** (the default): she stops working on the project. The next reply in its chats is
  one short message without tools that says so; press **Go on (25% more)** on the project page or in
  Waiting on you (also on the phone) to allow 25% more for the rest of the period.
- **Stop**: nothing more until you raise the budget.

Dollars do not count for models on a subscription or running locally; hours and tokens still do. She
can see the budget but cannot raise it herself (her tool for it asks you first).

### Simple or Expert (48)

**Simple** shows the goal, progress, questions and previews; the code cards (checks, git), Shipping
code and the Website card hide behind **Details**, and in that project's chats her tool steps are
hidden. **Expert** shows everything. Each project keeps its own choice; new projects take the default
from Settings.

### Share a page (44)

A private, read-only page about the project for people without an account. You pick what is on it:
the goal and who it is for, what is done (to-dos finished in the last 30 days and done-means checks
met), what she is doing (cards in Doing) and the open questions you choose. **See what it shows**
previews exactly that first.

- The link is 32 random bytes; only its SHA-256 is kept, so it is shown once (copy it then).
- It ends on its own (1 hour, 1 day, 7 days or 30 days) and **Stop the link** ends it at once.
  An archived or deleted project shows nothing.
- Never on the page: chats, files, notes, costs, commits. Every text is scrubbed of secrets.
- Readers answer the questions you picked; each answer lands in the feedback inbox.
- The page is not indexed, not cached and not framed. Wrong links from one address are limited
  (20 in 15 minutes), as are views (60 a minute) and posts (8 in 10 minutes). Posts must come from
  the page itself, carry a signed time stamp (sent after 2.5 seconds at the earliest) and leave a
  hidden field empty.
- Off when sharing is pinned off, in private local mode, on a household member's server and on the
  demo. At most 20 live links per project.

### Sign-off (45)

On a live link, **Ask for sign-off** with a link (a preview), some text, or a text, Markdown or HTML
file of the workspace (at most 400 KB). The reader comments, approves or asks for changes. A comment
becomes a card on the project's board; approve or "changes" sets the status, tells the Updates chat
and your phone, and shows in the health line, the Sign-off card and Waiting on you (Seen, Close).
Stopping the link closes its sign-offs.

### Feedback inbox (43)

**Turn the form on** gives a link (shown once) for 30 days, 90 days or a year, and a snippet to put
the form inside your own site (it may be framed; it has no script). A new link stops the old one.
Sites can also post JSON to the same link (CORS open, no stamp, the same limits). Each report is
scrubbed, then sorted: bug, request, question, praise or other; how urgent; what in the brief it
touches (must have, nice to have, not doing, later, done means); whether it repeats an earlier one;
and a suggestion (make it a to-do, reply, say no, same as an earlier one). Nothing goes on the board
unless you press **Make it a to-do**, or turn on **Put new reports on the board right away**.
Spam is dropped quietly (the hidden field, a form sent too fast, more than three links), and a project
takes at most 50 reports a day. **Bring in GitHub issues** adds the issues she already reads from the
project's repository (Shipping code's CI repository), once each. Once she has her own email address,
feedback can also come in by email to the project's own address: see
[PROJECT_FEEDBACK_EMAIL.md](PROJECT_FEEDBACK_EMAIL.md).

### Weekly report (46)

**Write this week's report** for **me**, **my boss** or **a client**, from what really happened: to-dos
done, cards in progress and next, commits (from the workspace's git), brief changes and decisions of
the week, open questions and risks, hours and budget. A client never gets commits, costs or open
questions. Change the text, then **Copy** it or **Send** it by email (through your connected mailbox),
Telegram or Discord (your own chat). Sending waits for your OK on a card in the project's Updates chat;
a sent report stays as sent.

**Report language**: the headings and fixed words of the report (Done, In progress, Open questions,
Best regards and so on) are written in English, German, Spanish, French, Portuguese (Brazil) or Italian.
The default is in Settings → Projects → **Report language** (English unless you pick another, so
nothing changes for installs from before). A project can pick its own in the Weekly report card
(**Same as Settings** goes back to the default). To-do titles, commits, decisions and the brief stay as
they were written. Each kept report remembers its language; the email subject follows it too.

### Website (42)

**Make the website** builds a small static site (no script, no inline style attributes; Markdown is
escaped) from the brief, the README and the `docs/` folder: a front page and the docs as pages.
With a workspace it goes in `site/`; a `site/` folder she did not make (no `.made-by-project-site.json`)
is never written over. Without a workspace it is kept in the server's data folder. **Preview** opens
it in a sandboxed frame through a one-hour link; **Publish** runs one of the workspace's deploy
targets (Shipping code), after your OK.

### Phone approvals (52)

One generic queue of what waits on you across projects (`GET /api/asks`, `POST /api/asks/:source/:id`),
shown as rows in **Waiting on you** that are answered on the row: a blocking brief question with a few
words, a used-up budget with Go on or Not now, a sign-off with Seen or Close. When she adds a blocking
question (or makes one blocking), your phone gets a note with a Reply box; the reply goes straight into
the brief. Blocked projects also show on the phone's Now card through What's next.

## In chat

- "How is the garden site doing?", "what are you doing on it right now?", "what waits on me?":
  `project_status` (health, now, budget, asks; one project or all).
- "Make the garden site simple": `project_view`.
- "Give it a budget of 10 hours a week": `project_budget` (asks you first).
- "Make a website for it": `project_site`.
- "What feedback came in?", "put #12 on the board": `project_feedback`. "What is the feedback
  address of the garden site?", "turn off feedback by email for it": `project_feedback` (`email`,
  `email_on`, `email_off`).
- "Share the progress with Sam", "ask Sam to sign off the home page": `project_share_make` (asks you
  first; the link is in the card's result). `project_share` lists and stops links.
- "Write this week's report for my boss" and "send it to boss@example.com": `project_report`,
  `project_report_send` (asks you first). "Write it in German" (`language` for one report), "always
  write the garden site's reports in Spanish" (`project_report` action `language`).

## For developers

- Logic: `src/project-ease.ts` (tables, view, budget and its turn hook, now, health, What's next
  source), `src/project-share.ts` (44, 45), `src/project-feedback.ts` (43), `src/project-report.ts`
  (46), `src/project-site.ts` (42), `src/project-asks.ts` (52). One schema, `project-ease`, in the
  space's own database; the defaults in `project-ease.json` in the data folder.
- Owner routes: `src/routes/project-ease.ts` (families `project-ease` and `asks`, feature
  `src/features/project-ease.ts`). Public pages: `src/routes/project-public.ts` (`/pp/`, `/fb/`, `/sp/`,
  wired in `server.ts` next to `/s/`).
- The budget hook is joined in `src/turn-hooks.ts`. Her tools: `src/tools/project-ease.ts` (main.ts,
  owner only). Events: `{ type: 'project', projectId, what }`.
- Another group adds its own rows to Waiting on you with `addAskSource({ id, list, answer })` and its
  own counts to the health line with `addHealthExtra`. Push notes with a Reply use the phone action kind
  `question` (`src/phone-actions.ts`, answered in `src/routes/phone.ts`).
- Web: `web/project-ease.js` (mounted from `web/project-home.js`), `web/project-ease.css`,
  `web/project-public.css`, the project rows in `web/waiting.js`.
- Report language (T209 B): `reportText(facts, reader, owner, lang)` in `src/project-report.ts`; every
  label goes through `tr(en('…'), lang)`. The Settings default is `reportLang` in `project-ease.json`;
  the per-project choice and each report's language are in schema `project-report-lang`. Routes:
  `GET …/reports` returns `lang` and `langs`, `PUT …/reports/lang {lang|null}`.
- Tests: `test/t208f-status.test.ts`, `test/t208f-public.test.ts`, `test/t208f-routes.test.ts`,
  `test/t209b-report-lang.test.ts`, `test/t209b-feedback-mail.test.ts`.

## Website: blog, pages from the brief and hosting (T212 W7)

- On the Website card: **Pages from the brief** adds an About page (goal and audience) and a Roadmap
  page (milestones). **Blog and pages**: posts and extra pages written on the card or by chat
  (`project_blog`); only published ones go on the site the next time it is made, with `blog.html`,
  one page per post and an Atom `feed.xml`. Reserved names (index, docs, blog, feed, about, roadmap)
  get another slug.
- **Host it on this server**: free. It publishes a copy of the site at `/ws/<name>/` only after his OK on
  the card in the project's updates chat (`project_site_host`, ask). **Take it down** stops it at once.
  Hosted pages get a strict CSP (no scripts), GET/HEAD only, and are off for members and the demo.
- Each deploy target shows its cost note. She never creates or pays for paid hosting; deploying to a
  target still waits for its own approval card.
- Code: `src/project-blog.ts` (tables `site_items`, `site_opts`), `src/project-site.ts` (`buildSite`),
  `src/project-site-host.ts` (table `site_hosted`, files under `hosted-sites/`), routes in
  `src/routes/project-ease.ts` (`…/site/items`, `…/site/brief-pages`, `…/site/host`) and
  `src/routes/project-public.ts` (`/ws/`). Tests: `test/t212j-site.test.ts`.
