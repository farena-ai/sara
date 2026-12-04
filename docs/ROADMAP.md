# Roadmap

Noetrel (formerly called Sara) was built in phases, each one released, tested and documented before the next began. Every
version's details are in the [changelog](../CHANGELOG.md).

## Project continuity and conversational attunement in 2.67.0

Save explicit project checkpoints with current logic, blockers and up to three next steps,
then inspect, replace or clear them. Brief explicit energy/frustration cues and source-aware
follow-up closure improve conversational context; existing privacy, opt-outs and model limits
remain. See [Project continuity](FOR_CODERS.md#project-checkpoints) and [Recent cues and follow-ups](ATTUNEMENT.md).

## Owner-session continuity in 2.68.0

The first slice adds fresh eligible owner-session context, bounded history tools, internal notes,
ordered provider steps and inspect/disable/clear controls. Context stays within the same companion
and eligible owner audience; history and internal handoffs grant no tool permissions or approvals.
Shared multi-person scenes and project coordination are separate future slices.

## Add-ons discovery in existing Settings in 2.69.0

Prepared supplied-data workflow candidates and MCP investigations appear in the existing
Plugins and Other programs pages, with clear prerequisites, permissions, costs and qualification
limits. Local candidates, previews, account requirements and blocked entries stay distinct
from verified signed-store availability. Review, installation and per-companion enablement remain
explicit; nothing is automatically installed, connected or enabled. Image preparation is not image
generation; a supplied home snapshot is not live device control. See [the add-ons library](ADDONS_LIBRARY.md).

## Shared roleplay scenes in 2.70.0

Play one story across your own chats and one shared Discord or Telegram room. Story facts
(canon) are versioned and stay under your control; she can read and save them in your own chats,
and retiring one always asks you. Guests keep every partner rule, and their words become canon
only when you pick a line with Add to scene. See [Shared scenes](SCENES.md).

## Project continuity in 2.71.0

Coding chats on the same project see each other's active work (titles and touched files, never
message text). Check, goal and checkpoint results say whether they are current, stale since a
change, or of unknown basis, and Sara re-runs a stale check before calling it a pass. See
[Project now](FOR_CODERS.md#project-now-other-chats-and-current-checks).

## Honest visual checks in 2.72.0

In web work Sara edits, previews, takes desktop and phone screenshots, fixes what looks wrong and
checks again. Claims about phone width or a finished fix need matching evidence, otherwise the
reply is marked unverified. See [Web pages: look, fix, look again](FOR_CODERS.md#web-pages-look-fix-look-again).

## Watch a file in 2.73.0

Opt-in alerts: pick a log or file in one of your workspaces (or her own log) and a few literal
words; Sara posts a chat card and a notification when a new matching line appears, with strict
rate limits, Check now, Pause and Stop. Reading uses no model and she never fixes anything by
herself. See [Watch a file](WATCHES.md).

## Read together in 2.74.0

Open a text or Markdown document from your library with Sara, share a passage (or let her follow
your place) and she comments on exactly that text at that version. If it changed she says so;
Stop ends sharing at once. See [Read together](LIBRARY.md#read-together).

## Calls work like the chat in 2.75.0

On a voice or video call Sara has the same memories, context and Adult-mode rule as in the chat,
and live calls can use her tools. Anything that needs your OK shows a card on the call screen that
only a tap answers; hanging up or talking over her cancels it. See [Video calls](VIDEO_CALLS.md).

## Developer add-ons in Settings in 2.76.0

Nineteen local-only developer add-ons (API, security, data and code-graph analysis, SQL
rehearsal, visual comparison, localization, structural accessibility checks, staged-cache
inspection and an HTTP/webhook workbench) are signed in the Sara Store and now also appear in
Settings → Plugins beside the twelve workflows. Every public library entry is shown once; account
or cost previews and blocked investigations stay visibly held. Each install stays Off until you
enable it. Watch alerts can also go to your own Telegram or Discord chat (off by default). See
[developer add-ons](DEVELOPER_ADDONS.md) and the [add-ons library](ADDONS_LIBRARY.md).

## A professional new look in 2.77.0

A calm, dense, precise design with nine palettes in Night and Day, your own accent colour,
compact spacing and Reduce decoration (Settings → You → Appearance); Sara Classic keeps the
previous look. Read together can share one item from a news feed you paste. Two developer
add-ons run tests in a disposable copy you approve, and two local developer connections
(Storybook, Qdrant) can be added from Settings. See [Appearance](APPEARANCE.md).

## An advanced look and pictures like a person in 2.79.0

A sidebar that starts with your places, an All settings home with every page one click away,
breadcrumbs, a Ctrl K launcher for everything, a refined glass-and-light look and a richer
Appearance page with new defaults. Approval cards gain *Always allow this tool*, and each tool
server gets one approvals choice. Her photos can come from Grok, OpenAI, your ComfyUI workflow or
another image tool, and she can send a picture on her own now and then (off by default, at most one
a day, monthly limit). Pictures from tool servers now reach the chat, and she no longer says she
sent something that was never attached. See [Appearance](APPEARANCE.md) and [Photos](PHOTOS.md).

## A finished professional look in 2.78.0

Every turn shows who spoke, when and how long she took; one model · workspace chip with a context
meter replaces the separate header controls; Settings opens as a full-height sheet; Projects have
their own sidebar section; usage and runs are real tables. Documentation Doctor, Release Readiness
and Repository Onboarding run documented commands as jobs you approve in a disposable copy (npm
steps need a Linux host with bubblewrap). See [Appearance](APPEARANCE.md) and
[developer add-ons](DEVELOPER_ADDONS.md).

## Next: errands, start to finish (in development)

Give Sara a goal like "get this charge refunded" or "book an oil change this week" and she plans it,
works through it with your mail, forms and browser, follows up, and shows progress on an Errands page.
She asks before every email, form and choice; payments are always yours to make. See [Errands](ERRANDS.md).

## Build, create and get things done, in 4.0

Coding: a test-first loop, a real debugger, a repo map, pull request reviews, a CI doctor, dependency care, databases,
an API workbench, profiling, deploys and a security pass. Pictures, video, music and voice on your own GPU computer
(a remote ComfyUI you connect). Everyday work: inbox, meetings, social posts, websites, PDF forms, read-only money,
learning, trips and Home Assistant. Plus a model chooser, overnight runs, project memory and phone approvals.

## Developer tools that install, in 3.80

Rust now installs on servers with a locked-down /tmp, the Tauri packages install on older Linux (WebKitGTK 4.0 for
Tauri 1 apps), a stopped run says so, and a server where the tools only partly installed tries again once.

## A tidier app and tools to build with, in 3.79

The sidebar in sections with All places and one + New, Simple or Expert for the whole app, project pages in tabs and
Settings → Projects & building. On Linux servers the .NET, Rust and Tauri tools come with the install (you can opt
out); project feedback by email, a report language, and exports to Google Docs, Slides and Sheets after your OK.

## Projects, from idea to done, in 3.78

Start a project with a short chat that fills its brief, then a plan, progress and a health line on the project page.
Options first, a stack advisor, starters, the toolchain doctor and builds for every platform; Build it on a card with
review, live previews and Point and say; tests from done means and crash to fix; document projects with sources,
tracked changes and exports; budgets, share links, sign-off and weekly status reports, each outward step after your
OK.

## Things get easier, in 3.77

Habits, focus blocks, Plan my day and an evening wrap-up; quick capture from anywhere; Read later; What's next; sync
with Todoist, Notion, Obsidian or Linear; creative projects, mind maps and writing projects; diagrams in chat; and for
coding projects, CI watching, package upkeep, releases, deploys and uptime checks, each step after your OK.

## Servers and groups, stronger, in 3.76

Check where her bot can post in each Discord server, stop her answering in a channel from the refusal notice, give each
server or Telegram group a note of what she should know there, and let people ask her with /ask.

## The Discord servers list, in 3.75.1

Settings, Discord, Servers now lists every server her bot is in.

## One Discord bot in many servers, in 3.75

Add her bot to more Discord servers with one link and give each its own setup: whether she answers people there, which
channels, her role in that server, and optional web lookups for people's questions.

## Grok and ChatGPT meters, in 3.74

The Grok and ChatGPT meters in the top bar show how much you've used through Noetrel and turn red when your plan's limit
is reached. Neither service tells apps how much is left, so there is no made-up percent.

## A clear wall between people in group chats, in 3.73

In a group chat with other people, a companion answering someone else has nothing private of her own person in mind,
so no one can ask her what her person does with her.

## Files posted earlier in the chat, in 3.72

Ask her about a file someone posted earlier in a Discord channel ("read the PDF Scott posted") and she finds it and
reads it, as that person's content, without keeping it.

## Files people share in chat rooms, in 3.71

People in your Discord and Telegram rooms can share PDFs, documents, long pastes and videos, and she reads them for that
answer without keeping them. When a file can't be read, she says so plainly.

## Household group chats and group video calls, in 3.70

Start a group chat with the people in your household, each bringing their own companion. Call a group chat by video and
see every face, with the next one ready to answer as soon as the other stops. Arabic and Hebrew read right to left in
the chat, and the 2027 market calendars are in.

## Voice rooms and a voice with feeling, in 3.69

Call a group chat and talk with everyone in it: each companion answers in her own voice, one at a time, and you can talk
over anyone. On calls her voice now carries what she feels, a laugh, a whisper, good news. PDFs she writes in Arabic,
Persian, Urdu and Hebrew read right to left with joined letters.

## Errands to the end and projects on a server, in 3.68

Ask her to find a plumber for Thursday or get three insurance quotes, and she sees it through, asking you before every
message she sends. Projects that live on a server get previews and separate work copies there, long steps show their
progress, and business workspaces get retention rules and sharing.

## Crisis help for your country, he and they in every language, in 3.67

Crisis help now understands everyday words in six languages and gives the line for your own country. A companion who
is he or they is spoken of that way in every language, the app is called Noetrel everywhere, and a paired Linux
desktop can be used by her like Windows and Mac.

## Stronger coding, watches and calendar repeats, in 3.66

When a check keeps failing she hands the step to your Review model, shows a bug with a failing test before fixing it,
and sees the real library versions she codes against. Ask her to watch a file or folder, change one time of a
repeating event, copy folders to Windows servers over SSH, and see hot reload in app previews.

## Meters for every subscription, in 3.65

Every subscription you signed in to now has its meter in the top bar, with a plain reason when a service does not
report usage, and you choose which ones show. The stocks ticker can show the change in dollars, percent or both.

## A thinking switch, in 3.64

Pick how hard the model thinks right next to the model you chose: quick answers, the model's own balance, or deep
thinking where it pays off, with only the levels that model really takes.

## Tickers and quota meters, in 3.63

Optional news, stocks and sports tickers along the bottom of the chat, Today and Calendar, with your sources, leagues,
favorite teams and speed. The top bar shows how much is left of each subscription you are signed into, where the
provider reports it.

## Noetrel, in 3.62

The harness has a name of its own: Noetrel. Your companion keeps her name, and a new install asks you to name yours
first. Everything that worked with the old name still works.

## A skill's own model, workspaces anywhere, in 3.61

Tell her which model a skill should run on, and it runs there every time. A project can live on another machine over
SSH or in a container. Pages and pictures she makes open beside the chat, project commands run after edits and before
commits, and Mattermost, Google Chat and ntfy join the chat apps. With Companion mode off she is the orb, in your colours.

## A stronger coding harness, in 3.60

She can look at any file in a project: pictures, PDFs, Word and Excel files, notebooks, and a screenshot of a web page she
made. Coding turns run until the job is done on models with no per-use cost, with a live task list and a Plan first
mode. Several edits in one step, jobs she can type into, renames through the language server, pull request reviews,
sign-in for hosted tool servers, coding in your own folder from the terminal, and chat export.

## Her name and the app's name, kept apart, in 3.59

If you renamed your companion, sentences about her now use her name and sentences about the app use the app's, everywhere:
on the page, in notifications, chat apps, Siri, the wake phrase and her public card. Forget now also clears what she wrote
about it in her own notes files.

## Check your model, chats never stored, in 3.58

A model check-up in Settings: a couple of minutes of short tests on the model you picked, and a plain report of what it
is good and bad at. Never stored chats, where nothing of the chat is written anywhere. Public holidays on the Calendar
and drag on phones. A cleaner, more even layout, and checks that measure more and cry wolf less.

## A calendar of everything, in 3.57

Calendar, right under Planner: one month, week, day or list view of everything she knows for you (your calendars,
to-dos, reminders, bills, birthdays, trips and more), colour-coded with a legend. Add, edit, move and tick things off
right there.

## Quieter checks, a wider chat, in 3.56.1

The "did she do it" check now speaks up only for a clear miss, as one quiet line. The chat uses its full width beside
the document viewer, with a divider you can drag. Plain replies in Discord and Telegram no longer carry a "Done" line.

## Pictures and videos in the chat, documents beside it, in 3.56

Pictures and videos she makes now show in the chat itself, with a tap to see them large. Web pages, documents, PDFs
and code open in a viewer beside the chat (a sheet on phones), and pages she builds run there safely, walled off
from your account. The "Not checked" note no longer doubts things she really made.

## Every companion has her own connections, in 3.55

Each companion now has her own Discord and Telegram bot, her own email, calendars and accounts, and can have her own
Tailscale device, so a second companion acts on her own. Tailscale moved to Apps and services, with an easy install,
a checklist that checks itself and Update Tailscale.

## Watch videos together, and companions with their own names in Discord, in 3.54

Watch a YouTube video together beside the chat: she follows the captions (or a transcript you paste) around where
the video is. In a linked Discord channel each companion posts under her own name; documents and voice notes work in
linked rooms. Easy start finds AMD and Intel graphics; she learns your hours in six languages.

## Back in without the server, and her day follows yours, in 3.53

Lost your owner token? Recovery codes, a passkey, an email link or a code in your Telegram or Discord chat get you
back in. Your day (work and sleep hours, night shift too) now sets when she says good morning and when she stays
quiet. Group chats link to Telegram groups and Discord channels; read a document together beside the chat; easy
start sets up a local model with no terminal; safer commands on Windows.

## She comes alive, in 3.52

Short video loops made from her own look (idle, listening, a greeting, a laugh) play on her page, Today
and in video calls, where she greets you, listens and laughs. Made on your own computer for free, or
with Grok Imagine video, from the Look page.

## Grok replies that use her tools no longer stall, in 3.51.1

With Grok on your subscription, a reply that needed her memory or another of her tools no longer stops
for five minutes.

## Personality tuning for companion mode, and her look at a glance, in 3.51

A companion with Adult mode on has new personality tuning on her Relationship page. The Look page shows
her look as it is now, keeps its style, and can rebuild her whole set of moving pictures in one go.

## Separate companions and one model switch, in 3.50

Each companion is her own identity now: her own planner, projects, details, look and accounts, so one
can be a companion and another a work assistant. The model for a chat is switched from the message
box, and a stronger review of coding work is on when you pick a separate Review model.

## A move-in that does not stop half way, in 3.49.2

Moving in from another agent no longer stops when her old personality files say a lot about your
relationship, and when an import does stop, the page says why.

## You stay signed in on the devices you use, in 3.49.1

A phone, browser or Sara app you use is no longer signed out. Only 30 days without use end a sign-in,
and when that happens the sign-in page says why.

## Safer coding, in 3.49.0

In a coding chat Sara now parses every file she writes, refuses to write into a file that changed
behind her back, and does not finish while her last change is untested.

## The companion side, off and on again, in 3.48.0

One switch in Settings turns Sara into a plain assistant for work and coding: no personality, moods or
messages of her own, with all tools and her memory kept. Switch it on again and she is as she was.

## Look first, then answer, in 3.47.0

When you ask about the real world, Sara now looks in her memory and searches the web before the model
writes anything, and answers from what she found with the source. If she could not check, she says
she is not sure. A story or game you are playing is left alone. You can set it to offer first, or off.

## Models on your own computer answer sooner, in 3.46.1

A model on your own computer is no longer loaded again on every message, and on Balanced thinking it
answers an ordinary chat without a long think first. When a model does think, the chat says so.

## Why a model got its score, in 3.46.0

Tap a score in Test my models and see each small task with a tick or a cross and a plain reason.
Backup models have their own Use button, the page says how the last run ended, and the time
estimate learns from your earlier runs. The app shows your chat sooner when it opens.

## Test my models, in 3.45.0

Which model is best for talking, for coding, for reading a picture? Press Test my models on
Settings, Which model does what: every connected model gets the same small tasks for each job,
checked by code on your own computer, and a score ("11 of 12"). The best one for each job is one
tap away and the next two become its backups. Test everything, one provider, or two or three models
side by side for one job. Models you pay for by use are left out unless you tick them, and the
page says how many calls a run will make before it starts. The crisis lines are now shown once in
a conversation, not on every message.

## Research side by side and reports in more scripts, in 3.44.0

Two research runs can work at the same time and a third waits its turn instead of being refused. The
report PDF draws Greek, Cyrillic, Chinese, Japanese, Korean, Hebrew and Thai with fonts already on
your computer, and says plainly which scripts it could not draw. Sent email and drafts in Outlook and
app-password mailboxes are read back before she says they went. She can copy one file to a server
of yours and back. A reply that fails tells you why in your own language.

## A check-up for your talking model, in 3.43.0

Models differ in how they talk to someone who is sad, and nobody can tell from a model's name. The
new Hard talk check (Settings, Which model does what) asks the model you picked six short made-up
messages with Sara's real instructions and tells you in plain words what it did. Each conversation
can have its own thinking level. After an update, each item of What's new has Worked and Did not
work, so trying the new things takes a minute. A tool from a connected tool server that changes
after you allowed it asks you again.

## She stays with you in a hard conversation, in 3.42.0

When you talk to Sara about something hard (grief, a breakup, loneliness, a bad day), she listens
and stays on the subject instead of answering with hotlines or "seek professional help". When
someone says, or shows without saying it, that they may hurt themselves or are in danger, she still
says she is worried and shares where to get help, and the app still shows the crisis lines. This
was measured on sixty test messages in six languages (`npm run eval:crisis`). Finding the right
tool for things said your own way now also holds up in a second, fresh set of messages in five
other languages.

## Meaning search with no setup, in 3.41.0

Finding the right tool and remembering things said in other words used to need a setting most
people never found. Now, when an embedding model is already on the computer, Sara turns Meaning
search on herself, once, and it stays off if you turn it off. Asking her to research something in
your own words reaches your research model. With the `bge-m3` embedding model this also works in
Spanish, French, German, Portuguese and Italian. There is a new setting for how hard she thinks
(Quick, Balanced, Thorough), and long conversations are read faster while she works.

## The right tool at hand, in 3.40.0

Sara has many tools and sends a model a short list of them for each message. That list is now
also chosen by what you mean, not only by the words you use (with the Meaning search job set), and
it knows more everyday ways of asking. The newest Claude models work with an API key, and keep
their reasoning between the steps of a longer job. Asking her to research something works in six
languages. For developers, `npm run eval:tools` measures whether a message reaches the right tool
and the right model.

## Quicker to open and tidier, in 3.39.0

Your browser keeps the app's own files, so opening or reloading Sara no longer asks the server about
each of them; the first load after an update fetches everything in one go. The notice bar no longer
covers the end of a chat, the phone's top strip appears only when something is going on, her day on
Today reads as plain words, and the Windows installer shows Sara's own picture and colors.

## Everyday fixes: sign-in codes, the chat list, a home for her messages, in 3.38.0

A sign-in code now works on the sign-in page of any device. What she sends on her own (the morning
briefing, check-ins, reviews) has one home, *From Sara*, at the top of the list; the chats you used last
come first, and projects follow the order you use them in. The page no longer freezes for a moment after
each reply, several look-ups in one step run together, her instructions are laid out so models reuse
what they already read, and her look can be made with the picture engine you picked.

## Safer and quicker: other people's words, complete backups, Claude caching, in 3.37.0

A review of the whole project and its fixes. Words from a web page, an email or a tool server can no longer
ride Always allow everything or talk her into sending your text to a made-up address. Backups snapshot every
database. Apps signed in with a device code can't change what runs on the server. Replies with Claude models
reuse what was already read, a busy model server gets another try, and the app's files arrive compressed.

## Polish: Enter sends, stocks on Today, smoother chat, fresh look, in 3.36.0

Enter sends and Shift+Enter makes a new line in every place you type to her. Watched stocks get a Today tile
with charts and trackers. Long replies no longer freeze the page while she writes, asking for a long document
no longer ends the turn, 25 small annoyances are gone, and the whole app has a fresher, more consistent look.

## Fixes in 3.35.1

Sara now knows which Saras you are linked with, who wrote and when, and what they asked for, never what they
wrote, so "did Hank reach out?" gets a real answer. When a linked friend renames their Sara, the new name reaches
you automatically and the old one still finds them for 30 days.

## Trust and family, round 2: languages, health coach, family screen, local-only proven, backups, kids, in 3.35.0

Practice a language out loud with local voices and hearing. A private weekly health card offers small goals and
never gives medical advice. A family screen on a tablet shows the day, chores, meals and shopping with a kid-safe
Talk. Local-only mode now comes with a test that runs a full day of features and proves nothing leaves the server.
Backups can be carried on a USB drive or sent sealed to a friend's Sara, with a printed recovery sheet to restore
on a new computer. Kid mode gains age bands, time requests and a parent dashboard, every action on the timeline
answers Why did you do this?, and a second security review fixed six issues. This completes ROADMAP_W.

## Do more for you: public records, Handle it, memory lane, MCP both ways, teams, in 3.34.0

A public-records report searches free public sources only (never paid brokers), cites every fact and saves a PDF
marked NOT FCRA COMPLIANT on every page; its list of places to search grows as it learns. Handle it runs renewals,
returns, bills and forms end to end and stops for your OK at sign-in, sending and payment (she never pays). Memory
lane writes your year and your trips from your own photos and journal with local models only. Free MCP tools install
in one click with an approval card, and other apps can use Sara through scoped keys. Business mode gets a team
workspace, and help search, model picks for your computer, an add-on kit, agent goals with caps and a smarter
receptionist round it out.

## One Sara, round 2, and easier to run: personality, weekly check-in, installs, first run, friends, in 3.33.0

One personality setting drives her chat, voice, email sign-off, receptionist greeting and face. A weekly check-in
shows what she did, what failed and what cost money, with three one-tap suggestions. Every installer checks the
machine before it changes anything and explains each problem with the next step. A guided first ten minutes picks
a model that suits your computer and ends with three quick wins, and you can host a Sara for a friend on your server.

## One Sara, round 1: what she knows, polite nudges, continue anywhere, in 3.32.0

Settings → You → What Sara knows shows everything she knows about you by topic, with where and when she learned
it, Why, That's wrong and Forget with Undo. All her nudges share one daily budget, most useful first, with the
rest in an evening roundup and Fewer like this. Open Sara on another device and continue the chat you left,
with your unsent words. The Mac app gets Always allow and the screen helper, and she was re-tested on a real
local model with one task per newer feature.

## Solid, round 1: time awareness, Always allow, six languages, in 3.31.0

Sara now knows exactly when everything happened: each earlier message, memory, mail and reminder carries its
time and age, and a wrong "yesterday" is corrected automatically. One switch, Always allow everything, lets
her computer actions run without approval cards (password to turn on, time limit, everything still on the
Action timeline). Words appear as you speak in Spanish, French, German, Portuguese and Italian, every message
follows your language, and the test suite no longer fails when the computer is busy.

## Fixes in 3.30.1

From real use: the claim checker now knows every tool that changes something, so things she really did with
newer tools no longer get a "did it happen?" warning. Asking for a second opinion in chat opens the Second opinion
panel. Everyday words no longer pick memories or learned skills, and the Action timeline lists every change.

## Reach further: offline answers, teach by showing, Wear OS, live views, second opinion, in 3.30.0

When your server can't be reached, the Android app can answer from a small model on the phone (downloaded only
when you ask) and syncs the reply later. In the browser extension, Watch me do this records a task once (never
passwords or card numbers) and Sara keeps it as a skill or a paused automation. A Wear OS tile shows today and
what's waiting, with Talk. Checklists, tables and charts in chat update themselves in a sandbox. Any reply can
get a second opinion from two other models, with the cost shown first and the differences highlighted.

## Senses and trust: photo search, interpreter, health imports, captions, action timeline, privacy ledger, legacy access, in 3.29.0

Search a photo folder by place, text and people with a picture model on your own computer. Talk across two
languages with the live interpreter, import health trends from Apple Health, Google Fit and Garmin, and follow
meetings with live translated captions. The Windows app can offer help when an error window appears (off by
default). Every change Sara made is on one Action timeline with Revert, a privacy ledger lists what left the
server and why, a trusted person can get chosen parts after long inactivity, caregivers see only what is
shared, and one switch turns on easier reading, reduced motion and a larger layout.

## Your own apps and agents: My apps, automation replay, workforce report, Fix this issue, website receptionist, in 3.28.0

Ask for a small web app and keep it, with versions and Undo; apps run sandboxed and never get your sign-in.
Automation runs show each step and can be run again with the same input. Workers send a weekly report, and
workers can be hired from the marketplace in one click (paused). Fix this issue works a GitHub issue in its own
branch and opens the pull request only after you approve. A website receptionist answers visitors from the
documents you pick, refuses off-topic questions and books only with your OK.

## Life autopilot: renewals, purchases, home, audio briefing, scanning, upkeep, gifts and more, in 3.27.0

Passport, license, registration and insurance dates join one Renewals list with reminders and a renewal errand.
Receipts from mail or photos become Purchases with return-by dates and a return errand. Home Assistant is found
on the network and its scenes run by voice (locks and alarms always ask for a tap). The morning briefing can be
spoken by the local voice, with a private podcast link. Scan pages turns camera photos into one straightened PDF.
Car and house upkeep, gift ideas and card text, a Maybe cancel list for subscriptions, an encrypted one-minute
voice journal, and Find a time with a linked friend (only busy times cross) round it out.

## Bring everything, Waiting on you, Where do you text? and cost autopilot, in 3.26.0

Moving in from Hermes, OpenClaw, ChatGPT or Claude is one button and one review, with a first-evening checklist
of what was skipped and why. Everything waiting on your answer is one list; on a phone, swipe to approve (never
money or passwords). A picker sets up the app you text in and sends a test. Each job can have a quality bar, and
Sara moves it to a cheaper model only when that model does as well on past tasks, with Undo. An open benchmark
page runs the same coding tasks through other agent tools you installed.

## Sign in with your own provider, faster voice on Windows and Mac, a store-ready extension, in 3.25.0

Any server can now offer sign-in through an OpenID Connect provider (authentik, Keycloak, Pocket ID, Authelia,
Google, Microsoft Entra, Okta), with step-by-step presets and a Test sign-in button; the owner's own sign-in
always keeps working. Her local hearing and voice stay loaded on Windows and Mac servers too, and an optional
streaming model shows your words while you talk. The browser extension is packaged for Chrome, Edge and
Firefox, and every release in What's new has a Try it.

## Security review, test restores, What's new, a server dashboard and faster voice, in 3.24.0

A security review of everything other servers, web pages and links can reach found seven problems and fixed
them, each with a test (docs/SECURITY_REVIEW_U5.md). Each month Sara restores her newest backup into a
throwaway copy and checks it. After each update a plain-words What's new page shows what changed. The owner
can switch server code changes in Settings and see every server on one dashboard. On Linux servers her local
hearing and voice stay loaded, so her first word comes about 0.4 s after you stop talking.

## Talk with Sara, shared projects, a marketplace, a picture studio and a business pack, in 3.23.0

Talk with Sara is a hands-free voice mode: talk over her to interrupt, answer approval cards by voice (never
for money or passwords). Projects can be shared with linked friends as viewer or contributor, synced over the
link. Communities can share skills, automations and team recipes, checked before install. Pictures can be
edited and short clips made with ComfyUI on your own computer. The business pack adds timers, invoices emailed
only after you approve, a read-only client link and bookkeeping exports.

## Fixes in 3.22.1

Settings, Health, Family and every window after Money open again: the Money window was missing its closing
tags in 3.22.0. A test now checks that every window in the page is closed.

## Money, family planner, health log, study cards and a browser extension, in 3.22.0

A Money place turns bank and card exports into spending by category, budgets, bills due, subscriptions and net
worth; it only tracks and never logs in to a bank or pays. Family gets a week of dinners that fills the grocery
list, chores that take turns and a family calendar from school letters. Health is a private, encrypted log of
medicines, appointments and readings, kept out of memory and reports. Study turns documents into flashcards and
quizzes with spaced review. A browser extension asks Sara about a page, saves it, or fills a form after you approve.

## Smarter: six languages, voices apart, Word comments and team recipes, in 3.21.0

Promises in sent mail, contract clause checklists and booking emails are read in Spanish, French, German,
Portuguese and Italian as well as English. Free flight status from OpenSky (opt-in; position and landed only).
Meetings tell up to 8 voices apart with a small local add-on. Word revisions now reach headers, footers, notes and
text boxes, with comments and tracked moves. Finished team runs can be saved as recipes and reused by name, Ask
about anything also searches meetings, trips, documents, research and goals, and fixes that worked can be shared
with linked friends who have the same problem (off by default).

## The apps catch up, in 3.20.0

Unread message counts on the Windows taskbar and the Mac Dock. The Windows app counts and announces new messages
from every saved server and switches to the right one when you click. The Mac app records calls (microphone plus
the call's sound) for meeting notes and can include selected text in a quick ask. The Android app gets one-to-one
message notifications even when closed, quiet community notices and file saves. On iPhone, the wording, the icon
badge (errands included) and tap targets on the new screens are fixed.

## Proven on real models, Try these, and steadier releases, in 3.19.0

A 40-task run on a real local model (39 of 40 passed every check), end-to-end checks for every kind of mail and
calendar account and for two linked servers, and a Windows install and update matrix. They found eight bugs, now
fixed: alerts to a named project, the humanizer for plain requests, a contract clause mix-up, flight airlines,
a removed Google account's leftover settings, calendar times across time zones, a test install sharing data,
and lost progress edits on slow chat apps. Help → Try these walks you through the newest features.

## Fixes in 3.18.2

Both mail pages show one list of every account with + Add an account; signing in to a different Google address
always adds it, and re-saving the same Google app keeps every sign-in. Linux server installs can now apply
owner-approved, tested code fixes through a locked-down helper that checks each change itself and rolls back
if Sara doesn't come back healthy (`sara selfcode off` turns it off).

## Fixes in 3.18.1

New one-to-one messages show a clear card at the top of the window that stays until you act, also for
messages that arrived while Sara was closed. Windows updates now always replace the installed app (a duplicate
left by an earlier update is removed, keeping your data), and adding a second mailbox can no longer drop the first.

## Self-repair, friends fixing friends, and quieter communities, in 3.18.0

Sara finds her own problems from health checks and errors and fixes setup issues herself (model services,
stuck jobs, add-ons, the database, caches, settings, app updates), undoing any fix that makes things worse.
Repeated failures become proposed skills. Where her code is a writable checkout she can prepare a code fix,
test it and apply it after one approval, with automatic rollback. A linked friend's server can be asked to
look and fix things through a time-limited fix pass; every step runs through your own repair engine with your
approval. One-to-one messages pop up; communities stay quiet unless you are mentioned.

## Documents end to end, agent teams, a support link, and alerts where you want them, in 3.17.0

Mark Library documents as templates and she fills them, reusing your own clauses with their sources; edits
arrive as real Word tracked changes, with a clause checklist and a PDF ready to sign. Agent teams split a
big job between helpers working in parallel: you approve the plan once and every outside action on one final
card. A time-limited help pass lets a linked server read health, errors and redacted logs and suggest fixes
the owner approves. Tell her where alerts go ("put my stock alerts in the Stock Alerts project"). The desktop
apps handle adult mode like a browser. This completes the S roadmap.

## Writing that sounds human, meetings, keeping in touch, and trips, in 3.16.0

A Make it sound human button rewrites her documents and reports in plain, varied language, and can match
your own voice, with facts, quotes and citations locked. Record a call on your Windows PC (after a consent
step) or upload a recording for a transcript with speakers, a summary, decisions, action items and drafted
follow-ups that wait for you. Your People cards show who is waiting for your reply, promises you made,
dates and friends to keep in touch with. Booking emails become trips with check-in, leave-by and
disruption alerts; she suggests rebooking options and never books or pays.

## Choices to tap, goals, research, ask anything, and private messages, in 3.15.0

When she asks you to choose, the options are buttons (in the app, Telegram and Discord), with "Other,
type it out" last. Goals over days get milestones, nudges and a weekly summary. Research reports read
your own files as well as the web, cite every finding and list what couldn't be verified, exported to
Word or PDF. One question searches your mail, files, chats, calendars, notes and lists, with each source
cited. And two or more Sara servers can link with a code for private messages and communities between
their owners, which the agents never see. Computer use can finish a task hands-free once you say "just do
it" (the hard limits stay), scrolls inside panels and recovers from small mistakes, and a Google, Outlook
or iCloud calendar can be added by pasting its private link.

## All your accounts together, and her own icon, in 3.14.0

Sign in to more than one Google account, and bring in calendars from every account (Google, Outlook,
iCloud, Fastmail, Yahoo), each event labeled with its account. Searches, Today's mail and "waiting for
my answer" cover every mailbox, and replies go from the address the email came to. The desktop app,
browser tab, installed web app, notifications and the Mac Dock use her own picture as the icon; a
renamed companion with no picture gets her initial, never Sara's face.

## A calmer, premium Settings, in 3.13.0

Settings now opens on an Overview: her status, what needs you, quick switches and your connected apps.
Six groups plus Household replace the long list, thin pages became sections of stronger ones, and
every setting sits in the same clean row. Rarely used options fold under Advanced, chat apps and
services are tiles with a status dot, and search finds a single setting, opens it and highlights
it (Ctrl+K). On phones you tap down from group to page. Every option and old link still works.

## Work apps, family, trust and voice ready, in 3.12.0

Edit Google Docs and Sheets and Word and Excel files online, post and search in Slack and Teams, share a
booking page, and export invoices, expenses and hours for QuickBooks or Xero, each change shown first and
read back. Family: chores and allowance (a record only), the school calendar from school emails, a
kid-safe mode with bedtime and time limits, and grocery lists by aisle with a shopping mode. The owner
sets which tools each household member may use, enforced on the server; audit export, more retention
choices, a stronger restore check and a security overview. Phone calls in her voice are built and stay
off until you connect a provider. Document facts in six languages, an accessibility pass, more offline,
and shareable automation templates with a gallery.

## Errands, an easy start and iPhone Shortcuts, in 3.11.0

Give her an errand (get a charge refunded, book a service, cancel a subscription, get three quotes) and
she plans it, works through it step by step with your OK for every email, form and choice, follows up,
and shows her progress on the Errands page; payments always stay with you. New people get a guided
five-step setup, examples on Today with a short tour, and starter packs for a household, a small
business, sales or school. A download page picks the right installer. On iPhone, Apple Shortcuts add
"Share to Sara" to the share sheet, "Ask Sara" to Siri and a "Sara today" widget, with no App Store app.
Plus: Outlook attachments up to 150 MB, a "Check everything" self-test, and a backup model when a
server's only model keeps answering with nothing.

## Everywhere you are, knows your world, works with your team, in 3.10.0

The Mac app catches up with Windows: your browser tabs, your files (read only), approved commands, saving
to your Mac and self-update. On your phone, share anything to Sara from any app, answer notifications
with Approve, Snooze, Reply or Accept (computer use is still approved on the computer), add a home-screen
widget, and use Car mode: one big Talk button and short spoken answers. "What Sara knows" lists what she
has learned with its source; you edit it or mark it "not true". Ask your documents anything and get exact
quotes with page numbers, or "not found". Renewal and expiry dates in your files become reminders.
Shared lists with assigned tasks, a client pipeline that moves with your quotes and invoices, and time
tracking that turns hours into an invoice without billing twice.

## From your inbox, and forms filled for you, in 3.9.0

New email becomes suggestion cards on Today: a bill, a receipt, a package with delivery alerts, a trip
with check-in and leave-by reminders, an appointment, a paid invoice. One tap adds it; nothing happens on
its own until you turn on "do it for me" for that kind, and nothing from email ever sends or pays. My
details (addresses, sizes, vehicle, policy and loyalty numbers, never passwords or card numbers) fill web
forms in your own browser after one review card, stopping before Submit. Emails carry attachments, and
stores that block her can be checked in your own browser.

## Gets it right, and runs on its own, in 3.8.0

Auto picks the right model for each job from what you have connected and hands a turn to a backup when a
model is slow or fails, with a note saying so. After every change she checks it worked and says what she
checked. A "How she did" page counts failed and slow replies each week. Automations put everything that
runs on its own in one place, "When ___, do ___", made by asking her, with a preview, a dry run, history
and a pause after repeated failures; a starter fills your weekly time sheet from your calendar. Plus
fixes: app updates no longer miss a new version, pictures skip models that can't see, stopped commands
say "Stopped", charts for table answers, earnings dates and headlines in your portfolio.

## An everyday assistant, in 3.7.0

Money: your portfolio from a brokerage export (value, today's move, gain, with the price source and
time), a budget from your bank exports (categories, subscriptions, monthly limits) and bill reminders.
Sports: follow your teams for games on the calendar, live and final-score alerts and a briefing line;
compare odds across books, keep a bet log with profit and ROI, and use the odds calculator and your own
loss limits; she never places bets. Settings warn when your chat model is slow or can't use tools on
this computer and offer faster choices, and "Try something new" cards show each everyday area.

Stock prices, game scores, standings and betting odds from free sources, always with the source and
time, and "tell me when" alerts for a price, a game or a line move. Ask for a product and she checks the
stores near you and the big online retailers for price and stock, says plainly which ones she couldn't
check, and can watch it for you. She also analyzes your own spreadsheets with real math, and in your
browser she can now answer a confirmation such as removing an extension after you approve it.
A decision helper weighs your options against what matters to you, shows the math, says when it's a
close call and checks back later on how it went; comparisons line things up side by side without
inventing values. Business tools make numbered invoices and quotes (your own template or a clean
layout) and track paid and overdue, list who you owe a reply, read contracts for dates, money and
unusual clauses (every point quoted), turn receipts into an expense report and notes into action items.

## PDF forms too, in 3.6.5

Fillable PDF forms join Excel and Word: text boxes, check boxes, radio buttons and drop-downs are
filled in a copy of your own PDF, matched by the words printed next to each box when the field names
are cryptic, and read back before she says it's done. Protected and scanned PDFs get a plain answer
and the next best step.

## Busy web apps work, in 3.6.4

Clicking and typing in web apps that redraw all the time (Outlook, Gmail, Teams, calendars) no longer
stops with "the page changed". She checks only the button or field she is about to use: still the same
one, still enabled, not a password field. She types into rich editors like a person, and when she does
stop, she says it's her own safety check, looks again and tries once more.

## She fills in your own forms, in 3.6.3

Give her your Excel or Word form (a time sheet, an application) and she writes the values into a copy
of your own file, matched by its labels and table columns, keeping its layout and formatting. She reads
the copy back and says "Filled 23 of 23 fields" or names what didn't go in; she never says a form is
filled when it isn't.

## She does it for you, in 3.6.2

When you ask her to fix something on your computer (remove a browser extension, switch off a startup
app, clean up files), she does it step by step and you approve each change on that computer, instead
of telling you to do it yourself. When she can't, she says exactly what's missing. A reply that fails
now always shows why, with Try again and Report it, and reports reach the support desk again; she can
draft one for you and sends it only after you allow it.

## Using your apps is fast, in 3.6.1

Approved actions in your apps take seconds again (a window listing waited on the app's own busy screen
thread, for minutes). She can switch to one of your browser tabs with your approval, act on a window
that is behind others after you allow it, and see the links and fields on your browser pages.

## Her own face and the whole computer, in 3.6.0

The Windows app shows the companion's own face (Fred's, a custom look) on its window, taskbar, tray,
shortcuts and notifications, and the top of the window always matches the page's theme. She tells you
plainly everything she can do on your computer and uses it: your screen and windows, your tabs, clicking
and typing in your apps with your approval, commands you approve, and your files, now with Which folders
(the three folders, folders you pick, your user folder or all drives; always read only).

## Typing always reaches her, in 3.5.1

The Windows app now hands the keyboard to the page whenever its window becomes active, after her
cards and computer use, and at start, so your typing never goes missing. Quick ask also picks up text
you selected in Sara's own chat, and says Nothing selected in an app when it found nothing.

## A desktop app that does more than the browser, in 3.5.0

The Windows app now updates itself (checked against Sara's signed release notice; Settings, Devices
shows each app's version with Update it). Quick ask takes the text you selected in any app or a picture
of the window in front, push-to-talk sends when you let go, and her replies can be spoken with the window
closed. Drop files, folders and links anywhere on her window, and save her documents straight to your PC
or a folder of your choice. With a switch you turn on, she can run commands and open things on your PC,
each one approved on that PC and stoppable. Recent chats and notes stay readable offline, and messages
written offline are sent once when you're back.

## Quick replies from models on a processor, in 3.4.5

Sara now asks each Ollama whether it runs a model on a graphics card or on the processor. On a
processor (or when she can't tell) she keeps the context small, about 8,000 tokens, so replies stay
quick, and says so in plain words. If a model still hasn't started answering after 45 seconds, the chat
shows which model is slow with Fix it, Keep waiting and Stop. Tidying a long chat no longer holds up
the reply when a local model is slow or crashes.

## Interrupt and tell her now, in 3.4.4

While she works you can now cut in: Interrupt now (in the Send menu, Ctrl+Enter, or /now in chat apps)
stops what she is writing or thinking at once and she carries on from your message, with what she was
saying folded under She was saying. Finished steps are kept, reads and searches are cancelled, and
anything that changes things (edits, commands, sends) is never cut off midway: she stops right after it,
and a long command gets Stop the command. A new While she's working choice makes every message interrupt.

## She reads the pictures you send, in 3.4.3

A photo or screenshot of a document now reaches whichever of your models can see it, including fallbacks
and models whose service reports they can see; if the one answering can't, another of your models reads
it into exact text first and you are told which. She copies tables, numbers, units and dates exactly and
saves them with note add. When nothing can see it she says so with Fix it, and never pretends to look.
Private chats only use a model on your own computer for this.

## Notes that never lose what you told her, in 3.4.2

Adding to a note now puts each new thing under a dated heading and never touches what is already there;
a save that would erase a note is refused, and every earlier version is kept with Restore (deleted notes
come back for 30 days). When she says she saved something and didn't, the reply shows it with a button
to make her really save it. The Windows app matches the page's colors at the top, and through the app
she can read your own browser tabs and, with the new Files switch, your Desktop, Documents and Downloads. Long coding
chats stay smooth: in Firefox, button presses answer in about 30 ms instead of 200-330 ms (new Glass blur
setting, calmer background motion, one animated face, drawn once a frame).

## She remembers as much as her model can hold, in 3.4.1

How much of the chat she keeps in mind now follows each model: she looks up its real window (or uses a
dated table of published sizes) instead of a fixed 12,000 tokens, with a cost guard for pay-per-token
services and full use for subscriptions and your own computer. Local Ollama models get a real context
size instead of Ollama's small default, so long local chats keep the thread. Adding a server tries her
own key first and connects at once when it already works.

## Documents, her own name everywhere, and computer use from a server, in 3.4.0

Ask for a Word document, PDF, spreadsheet or slides and she makes the file, with Download, Open and
Make changes, saved in her Library. Rename her and the new name and pronouns show everywhere in all six
languages, with built-in he and they default characters that animate like Sara until you make your own
look. The Sara app for Windows and Mac now connects for computer use to a Sara on a server, says plainly
whether it is connected, and reconnects after sleep. The browser add-on downloads its own browser in one
click, even on Linux servers. A new page lists the few things you may need to do yourself.

## Easy mode, in 3.3.0

Built from a walkthrough with a first-time, non-technical user. Start talking opens a real chat;
setup can't be closed by accident and explains keys. When her AI service, key, credit or mailbox stops
working she says so in plain words with Fix it and Try again. She never promises research she can't do.
Connect the Sara phone app shows a QR code only when the phone can really reach her, and Use Sara away
from home walks through Tailscale and tests it. Gmail starts with the 3-step app password, Check it says
exactly what is wrong, one approval at a time stays in view, search understands everyday words, and you
can ask her to change everyday settings with Undo.

## She comes alive: animated avatar, in 3.2.0

Her portrait now breathes, blinks, glances and moves her lips while she speaks, using her own drawn
mouth and eye frames, and shows listening, thinking, speaking and her mood. It runs in chat, her panel,
Today and calls, on phones too, costs about the same as the orb, and goes still with reduced motion.
Your own picture gets breathing and, after Fit the face, a soft blink and glances. People who have a
3D model can bring a .vrm file (kept in their browser) with blinking, lip-sync and moods.

## Research that keeps going, in 3.1.2

Asking her to research a topic, make a guide or learn something now starts a research run in the
background with a plan you start, live progress, Pause and Resume. She finds pages by searching instead
of guessing addresses, skips sites that block automated readers, retries slow or busy sites, picks up
after a restart, and pauses instead of failing when the model stops answering. A run cut short gives a
report marked Partial, and a finished one can be saved as a skill and kept fresh.

## Moving in from Hermes or OpenClaw, made easy, in 3.1.1

When Hermes Agent or OpenClaw is on the same computer, Sara finds it and brings her over with one
button: personality, memories, what she knew about you, past chats with their dates, skills and
schedules, with a preview first and Undo after. From another computer it is one line to paste (Python
or Node, whichever is there) and Sara's page moves on by itself. Packing is fast and small (seconds,
not minutes), newer OpenClaw versions are read, and running it again only brings what's new.

## Email beyond Gmail in 3.1.0

Outlook.com and Microsoft 365 (mail and calendar), Yahoo, AOL, iCloud, Fastmail, Zoho, GMX, WEB.DE,
Proton Mail (through its Bridge) and any other mail server: she searches, reads whole threads, finds
what needs an answer, drafts and sends replies and organizes, with the same approvals, counts and Undo
as Gmail and never a permanent delete. Several mailboxes at once with one default for Today and the
morning briefing; the Outlook calendar works everywhere Google's does. Each household member can
connect their own mailboxes, private to them. Android: pairing links open the app directly.

## Faster, steadier and easier to find in 3.0.3

Settings opens at once, one search box, and an approval you can always reach (answer it from the bar
above the message box or Ctrl K). Saving her own skills no longer asks first, and a timed-out approval
says so. A red dot marks chats that need you, and her reply says how many new memories she saved.
Adding a phone or computer is easy to find, computer use on your own computer needs no token, and a
model picked during setup stays the default. Store listings for plugins and tool servers are
translated, every store page is refreshed, and the Windows service updates itself.

## Polish, Violet and an easy move-in in 3.0.2

Settings opens as a centered panel, Violet is the default color, and picking a palette resets the color
to that palette's own. Full decoration is clearly richer (edge light, glow, grain) and Today has quiet
motion: cards ease in, lines draw, numbers count up, her orb's glow breathes; all of it off with reduced
motion. Four more relationships that aren't romantic (teammate, tutor, creative partner, gaming buddy),
US spelling in the app's English, and tidy alignment on Today and the message box. Moving in from
another agent is a five-step guide with the exact command for Windows, Mac or Linux, and every install
now includes the collector. New in the gallery: Tess, the practical maker (thanks to @Guilsc).

## Every page in the new look in 3.0.1

Today, Planner, Memory, Library, Scrapbook, Moments, Your story, Team, Findings, Evals and Settings in
the 3.0 look, with her presence orb on Today in place of the large portrait. One project list in the
sidebar: folders that open to show their chats with a status dot each, chat apps like Telegram
included, and a separate button for the project page. Her picture can be the orb, her portrait or your
own picture with a living ring. Run cards under her replies fold to one line (open on their own for an
approval, a problem or a run still going), and the memory line says how many memories she used.
Leaving Sara Classic now switches its rose colour to blue.

## Sara 3.0: a living-system look in 3.0.0

A new look over every page, with nothing removed. A live status strip shows what she is doing now
(workers, runs, triggers armed, the model answering, spend against your limit). Her presence orb
breathes when idle, ripples while listening, swirls while thinking and pulses while speaking. Tool
runs show as a live timeline in her reply, with approvals inside the run and a verified mark only
where a check really passed. A memory map shows what she knows and how it connects. One accent
colour of your choice, her chosen name everywhere, background motion that follows how busy she is
(or none), and Sara Classic unchanged. Android: Hey Sara works on the phone, Google Play's
background-location notice comes before any prompt, and calls work with a server on plain http.

## Coding workspace, Spotify, team pages and Hey Sara everywhere in 2.88.0

Coding tasks can run in their own branch and folder (Merge, Open PR or Discard at the end), with
language-server diagnostics, go-to-definition and references, co-authored commits and a pull-request
helper, and a Workspace view with files, editor, terminal and chat. Spotify connects with your own
developer app (search, now playing, playlists, playback with Premium). Business workspaces get team
pages with history, comments and mentions, and a per-workspace legal hold. Hey Sara now listens on
Mac, Android and Linux with the same offline engine as Windows. Her editor connection was proven with
Zed and the official ACP client.

## Workers, spend control and safer updates in 2.87.0

Bring your companion from Character.AI, Replika, Kindroid or Nomi, with a preview of what comes over.
Prices show before paid steps, with daily and monthly spend limits and a Token Saver mode; add-ons can
update themselves and roll back. Windows and Mac updates are checked against a signed notice and put
the old version back if the new one doesn't start. Workers that stay have their own thread, a job
queue that survives restarts, a failed-jobs list you can replay and one "needs you" alert. Board cards
can wait on a question for you, and a board can be drafted from a description. A new device signing
in from elsewhere waits for a code you approve from a trusted device, Telegram or Discord. She learns
how you like to work (reply length, options or one pick, tone) from evidence, and never anything about
health, religion, politics or sexuality.

## Learn a topic, triggers and tool apps in 2.86.0

Learn a topic: ask her to learn about something, or give her a website; she researches it with
cited sources, keeps what she learned as a skill, and can refresh it daily, weekly or monthly and
tell you what changed. "When this happens" triggers start a job or a crew from an email, a Slack or
Teams message, a webhook or a tool-server event, with caps, budgets and approvals. Her tool
connection speaks MCP 2026-07-28 and shows tool apps in the chat, sealed off from the page. Other
apps can use the Open Responses API (`/v1/responses`), and a single-replica Helm chart is included.
Company sign-in, SCIM, metrics, secret sources, the container sandbox and share links were proven
against the real software (Keycloak, Prometheus and Grafana, OpenBao, Podman).

## Meetings, phone helper and her at work in 2.85.0

Meetings: a room inside Sara where she announces she is an AI taking notes, answers briefly when
named, and writes a summary with decisions and action items (also from an uploaded recording). Your
phone can lend her its camera, location or one screenshot, with a full-screen Allow once or Deny
every time. At work she has her own name, tone, memory and tools in Slack and Teams, with companion
features off. Several chats now get replies at the same time (four by default), household members
can share their own chats, business admins get a spending report, and a legal hold keeps the earlier
text of anything edited.

## Enterprise controls, editors and code mode in 2.84.0

Keys can live in HashiCorp Vault, 1Password, environment variables, mounted secret files or the
system keychain. Zed, JetBrains and other editors that speak the Agent Client Protocol can use Sara
as their coding agent, with approvals inside the editor. Business instances accept SCIM
provisioning from Microsoft Entra ID or Okta; retention, legal hold and per-person export or delete
cover every delete path. A trust report sets what she said against what actually ran, Store entries
show where they were last checked, and a readiness page with a one-click restore drill says whether
an install is ready for real use. Code mode lets her run one short sandboxed script instead of many
tool calls, still through every approval, and a zero-dependency TypeScript SDK covers her API.

## Research, Teams, crews and safer sandboxes in 2.83.0

Research a question: Sara drafts a plan you can edit, lists the pages she read and the ones that
failed, and writes a report in which every sentence cites a page she actually read (PDF, Word or
Markdown, with a 'What is missing' section). Microsoft Teams joins Slack. Crews are standing
helper teams with a lead, schedules and three starter crews; an optional overnight memory tidy
merges duplicates and asks about contradictions, with Undo for every change. Commands and jobs can
run in a rootless Podman or Docker container, sandboxed work can be limited to a list of allowed
sites, conversations can be shared as read-only expiring links, and usage and cost reports cover
every person, workspace and project.

## One-click programs and 21 companions in 2.82.0

When an add-on needs a program the computer lacks (Google Chrome, uv, Node, Python, Blender, ffmpeg),
Settings says what is missing and offers *Install it for me*: you approve the exact command, watch it
run, and the add-on install continues. Twenty-one companions, each with a portrait, a voice and clear
boundaries, are in the signed Store: language tutors, a fitness coach, a chef, a study buddy, a
writing partner, a listener, a budget planner, a music producer, a gardener, a travel planner, a
startup co-founder, a philosopher, a sky-ship captain and more. On Linux, browser tool servers now
find an installed Chrome.

## Ready for work and teams in 2.81.0

Sara joins Slack (direct messages, mentions, threads, Allow and Deny buttons, files both ways).
Business instances can sign in with Microsoft Entra ID, Google Workspace, Okta or Keycloak, with
invitation-only first sign-in and the owner's passkey always kept. One tamper-evident audit trail
records who did what and exports to CSV or JSONL; an admin can pin settings as a policy that the
server enforces; operators can scrape Prometheus metrics and send OpenTelemetry traces that never
carry chat text. The front page has new branded art and current screenshots, and the developer
tool libraries are updated for the latest security advisories.

## Every installer checked end to end in 2.80.0

Every tool server and native add-on in Settings was installed, configured, connected, used and
removed on a real Linux server and a real Windows PC. Fixes: updating a tool server keeps its saved
settings; the Files server can start inside the Linux sandbox; sign-in and connection errors from
tool servers are explained in plain words; a Store add-on removed from its card can be installed
again; retiring a companion right after adding her no longer stops the server.

## Next

How she works with you: Sara notices how you like to work (short answers, one recommendation,
asking first) from your own messages, lets it fade unless she sees it again, never learns anything
about health, religion, politics or sexuality, and tells you once when it changes how she answers.
Built, coming with a later release.

Live data and "tell me when": stock prices, scores, standings and betting lines from free sources
(source and time named with every number), alerts when a price crosses a line or a game ends, and
exact totals from your own CSV and Excel files. Built, coming with a later release.

Money, as information and math: your portfolio from a brokerage export (value, today's move, gain,
with the price source and time), a budget from your bank exports (categories, a subscription finder,
monthly limits), bill reminders and "tell me when this person emails". Built, coming with a later
release.

Read-only share links for a conversation (expiring, revocable, scrubbed, never indexed) and usage
and cost reports per person, workspace and project with CSV export and monthly budget warnings are
built and come with the next release.

Expressive speech on calls (laughter and sighs where the voice supports it) follows after
listening tests.

## Coming for work and teams

Planned in this order; each lands as its own release, and anything that costs money stays off until
you switch it on.

- **Sara in Slack**, then Microsoft Teams: DMs, mentions, threads, approvals as buttons and files.
- **Single sign-on** for business workspaces (Microsoft, Google, Okta, Keycloak and other OpenID
  providers), next to passkeys.
- **Policy profiles**: an administrator pins allowed models, network access, tools that always ask and
  add-on sources; nobody can loosen them from the app.
- **One audit trail** of sign-ins, approvals, settings changes and outside effects, with export.
- **Metrics and tracing** for your own monitoring (Prometheus and OpenTelemetry), off by default and
  with no chat text in them.
- **Research runs**: a plan you approve, the sources she read, and a cited report you can export.

After that: a container sandbox so Windows and Mac get real isolation, a network allowlist for her
work, secrets from your password manager or Vault, read-only share links, standing crews of helpers
with their own schedules and budgets, an overnight memory tidy you approve, editor support through
ACP, and usage reports per person and project. Later, as demand shows: directory sync (SCIM),
retention and legal hold, measured scale-out, and voice rooms and meeting notes. In development: a
trust report that puts what she claimed next to what actually ran, and a Qualified badge on every Store
entry saying when and where it last passed a real install.

## Business setup and administration in 2.65.0

Guided first use and mode-specific invitation feedback, safe sibling-tab access refresh, a read-only
local configuration check, scoped recent invitation history/revocation, and repeatable manual
browser/recovery qualification. Existing business authority and separate-instance requirements
remain; configuration evidence is not proof of inference, backup custody or production availability.
See [Business](BUSINESS.md) and [Business installation operations](BUSINESS_OPERATIONS.md).

## Business workspaces in 2.64.0

Optional business mode runs in a separate instance with individual passkeys, explicit workspace
roles, shared text/documents and scoped recovery. The business desk shows audience and model
destination before sharing. Conservative model admission, metadata audit and encrypted generation
recovery preserve access and spending boundaries. Personal/household data stay separate.
Provision business instances through the separate manual source/container workflow; existing
personal installers do not convert them. See [Business](BUSINESS.md) and
[Business installation operations](BUSINESS_OPERATIONS.md). Real installation acceptance and
deployment targets remain separate from synthetic engineering qualification.

## Operations and retention in 2.63.1

Owner-only HTTP/readiness measurements, explicit safe resolved-delivery archival and repeatable
synthetic workload/browser/recovery checks. No background purge or automatic resend; unresolved
records and deduplication identities remain. See [Operations](OPERATIONS.md).

## Recovery improvements in 2.62.0

Durable encrypted job review, explicitly held team recovery and native Telegram/Discord delivery
uncertainty records. Backup/restore and crash fixtures cover interruption boundaries. No automatic
command/message replay; current safety and approval rules remain. See [Recovery](RECOVERY.md).

## Quality improvements in 2.61.5

Focused Settings search with descriptions, page navigation and Back to results; readiness-first
Today with optional setup collapsed before a first reply; visible main-content skip navigation,
larger help targets and reduced-motion tour support. Included in 2.61.5.

## Quality improvements in 2.61.4

First-use recovery after skipped model setup, keyboard navigation in the mobile sidebar, and
clearer reporting of command isolation versus approval prompts. Included in 2.61.4.

## Built

| Phase | What it added | Version |
|---|---|---|
| 1 | Core chat: streaming, conversations, encrypted key vault, providers, the safety layer, Docker and a native installer | 0.1 |
| 2 | Tools and the agent loop: commands, files, git and the web, with approvals, a sandbox and undo | 0.2 |
| 3 | Memory, tasks, reminders and notes | 0.3 |
| 4 | The persona engine: a character sheet, moods and her own life | 0.4 |
| 5 | Voice: speech in and out, local or cloud | 0.5 |
| 6 | Presence: Discord and Telegram, an avatar, an installable app, push, backups | 0.6 |
| 7–9 | Everyday polish, organizer depth, presence | 0.7–0.9 |
| 10 | Make it yours, plus release hardening | 0.10 |
| 11 | Real conversation: a call, not a walkie-talkie | 0.11 |
| 12 | Deeper memory and her life | 0.12 |
| 13 | Coding partner depth | 0.13 |
| 14 | Everywhere: Gmail, Calendar and more through official APIs and MCP | 0.14 |
| 15–16 | A tidy app shell; easy phone sign-in | 0.15–0.16 |
| 17–19 | iPhone and Android apps, polish and store readiness | 0.17–0.19 |
| 20 | Google and GitHub depth | 0.20 |
| 21 | Personalization studio | 0.21 |
| 22 | Find and organize everything | 0.22 |
| 23 | Beginner install and self-care (health checks, repairs) | 0.23 |
| 24 | Security review before 1.0 | 0.24 |
| 26 | Calls both ways: you call her, she calls you | 0.26 |
| 27 | Voice and presence polish | 0.27 |
| 28 | Smarter safety and checks | 0.28 |
| 29 | Home and places | 0.29 |
| 30 | Upkeep: updates, backups, restore drills | 0.30 |
| 31 | More than one companion | 0.31 |
| 32 | "She remembers": memory and continuity | 0.32 |
| 33 | Desktop apps for Windows and macOS | 0.33 |
| 34 | Personality studio: easy, deep, unique | 0.34 |
| 35 | Relationship and intimacy tuning (adults only, with model-enforced limits) | 0.35 |
| 36 | Avatar studio | 0.36 |
| 37 | Her voice and her life | 0.37 |
| 38 | The right model for each job | 0.38 |
| 39 | Sara leads a team of helper agents | 0.39 |
| 40 | Coding workflows: issues, pull requests, reviews | 0.40 |
| 41 | Help everywhere: a ? tip on every setting, guided tours | 0.41 |
| 42 | License and polish | 0.42 |
| 43 | Remote work from Discord and Telegram | 0.43 |
| 44 | Her library: your documents become her memory | 0.44 |
| 45 | Release candidate: code and installers checked end to end | 0.45 |
| 46 | Run Sara's server on Windows and macOS | 0.46 |
| 47 | Working with other bots on Discord, with loop limits | 0.47 |
| 48 | OpenAI live voice, next to Grok | 0.48 |
| 49 | Live preview and testing in a browser | 0.49 |
| 50 | She knows your code: a codebase map and recipes | 0.50 |
| 51 | Bring your ChatGPT or Claude history; the character gallery; a work-mode personality | 0.51 |
| 52 | Terminal client, VS Code extension, cost tracking, project starters | 0.52 |
| 53 | Your story, and the app in six languages | 0.53 |
| 54 | Benchmarks, an extending guide and contributor docs | 0.54 |
| 55 | Desktop apps that connect to a Sara elsewhere | 0.55 |
| 56 | Model lists that stay current by themselves | 0.56 |
| 57 | Plug in anywhere: an OpenAI-compatible API, an MCP server, character cards, Home Assistant, install packages | 0.57 |
| 58 | 1.0: the public release, installers and the Docker image | 1.0 |

## Since 1.0

| Phase | What it added | Version |
|---|---|---|
| 59 | Install anywhere: Homebrew, winget, HACS, Unraid, CasaOS, Umbrel, TrueNAS, Proxmox; first sign-in in the browser; a Docker image for ARM | 1.1 |
| 61 | Fully in your language: the help guide and every server message in all six languages | 1.2 |
| 62 | Smarter checks in every language, and a bigger coding benchmark on real-size projects | 1.3 |
| 63 | Smoothness: tool calls that stream as they happen, a more expressive talking portrait, server logs | 1.4 |
| 65 | Bring her from another app: import chats and characters from other companion apps | 1.5 |
| 66 | Group chats with two or more of your companions | 1.6 |
| 67 | A private local mode in the desktop apps: the model runs on that computer, nothing leaves it | 1.7 |
| 68 | Several servers in one app: the desktop, phone and other apps switch between your Saras without signing out | 1.8 |
| 69 | Video calls with her moving avatar | 1.9 |
| 70 | Our moments: a shared photo album with her captions | 1.10 |
| 71 | Household mode: several people on one server, each with their own companions | 2.0 |
| 72 | Her voice in the home: Alexa, Android's assistant and Google Home, Siri Shortcuts, smart-home presence | 2.1 |
| 73 | Work on your other servers over SSH: password or key; after a password login she makes and uses her own key and keeps the password only if you insist | 2.2 |
| 74 | Big documents: 500–1,000-page PDFs and books in her library, every scanned page read, answers with page numbers | 2.3 |
| 75 | The new look: her work and results on screen, a presence panel, Today as tiles, dark by default; the same on phones; Windows and Mac apps with native glass, a quick-ask window and richer tray menus | 2.5–2.8 |
| 76 | Ranked memory: each note she uses says why it came to mind and how sure that is; old notes fade unless used or pinned | 2.9 |
| 77 | Contradiction check: before she acts, a planned step that goes against something you decided stops and asks | 2.10 |
| 78 | Run snapshots: every step of her work recorded (prompt, tools, files, memory, cost) | 2.11 |
| 79 | Hard cost budgets per task, with a graceful slow-down instead of a surprise bill | 2.12 |
| 80 | Sandbox gate: her code runs in a throwaway copy before it touches your workspace | 2.13 |
| 81 | Security pass: code checks, secret scan and live dependency advisories, with a fix branch for each finding | 2.14 |
| 82 | Threat-model second pass: a dedicated pass that fixes the risky spots it finds in her new code | 2.15 |
| 83 | Time-travel: rewind a run to any step, change one thing, branch | 2.16 |
| 84 | Eval loop: define "done", rerun her, see which prompt, tools or memory setting won, with evidence | 2.17 |
| 85 | Active recall: she brings up what worked last time when a task looks like an earlier one | 2.18 |
| 86 | Red-team mode: before shipping, she tries to break her own app inside the sandbox and fixes what broke | 2.19 |
| 87 | Computer use 1: her own browser on your computer (through the desktop app): look, read, console logs, live view | 2.20 |
| 88 | Computer use 2: she clicks and types in it, with approvals (or *Always allowed*), a Stop button and takeover | 2.21 |
| 89 | Computer use 3: debug your web project in it (your dev server, hot reload) | 2.22 |
| 90 | Computer use 4: saved logins, only when you say so, encrypted on your computer | 2.23 |
| 91 | Computer use 5: use your password manager (Bitwarden, 1Password, KeePassXC…) to fill logins | 2.24 |
| 92 | Computer use 6: she sees your desktop (screenshots and the accessibility tree) | 2.25 |
| 93 | Computer use 7: she uses your mouse and keyboard | 2.26 |
| 94 | Computer use 8: guided "tune up my computer" tasks | 2.27 |
| 95 | Computer use 9: the same on Linux desktops (browser mode) | 2.28 |
| 96 | Skills in the open Agent Skills format (recipes become skills; import and export) | 2.29 |
| 97 | Skills she learns: notices what you ask again and again and offers to make it a skill | 2.30 |
| 98 | Plugins and hooks: installable, each with only the permissions it asks for | 2.31 |
| 99 | Kanban board: hand her a card and she works it in the background | 2.32 |
| 100 | A2A: talk to other agents (and let listed agents talk to her) | 2.33 |
| 101 | People: a card for each person in your life, used by her memory | 2.34 |
| 102 | Webhooks: any service can start a task or tell her something | 2.35 |
| 103 | Her own agenda (opt-in): goals and follow-ups she keeps with you | 2.36 |
| 104 | Move in from another agent 1: Hermes Agent and OpenClaw (personality, memories, profile, history, skills, schedules), preview and Undo | 2.37 |
| 105 | Move in 2: custom memory stores (SQLite, Postgres): she proposes how tables map, you confirm | 2.38 |
| 106 | Move in 3: settings, channels and custom hooks translated (never run), with a full report of what came over | 2.39 |
| 107 | Chat commands everywhere: /new, /reset, /stop, /status, /help in Telegram, Discord and later channels | 2.40 |
| 108 | A tidy session list: a project per channel (Telegram, Discord…), and *See more* in long projects | 2.41 |
| 109 | Session titles that improve as the conversation goes on (your own titles stay) | 2.42 |
| 110 | She keeps up with the room: in Discord channels and Telegram groups she follows the whole conversation (opt-in per channel), so she joins what's happening now, not an hour-old topic, remembers the room and its people over time, and keeps older weeks as a searchable archive in her Library | 2.43 |
| 111 | Today, rethought: a designed layout (your day, needs you, with her, work), tiles you can arrange, a Mail tile that shows what changed | 2.44 |
| 112 | Today on phones: one column in priority order, swipe rows, pull to refresh | 2.45 |
| 113 | Report a problem or suggest something from inside Sara, no GitHub account needed (with an anonymous install count you can switch off) | 2.46 |
| 114 | The polish pass: clearer personality dials with examples, better guidance on every page, visual consistency, a beginner path and a coder path | 2.47 |
| 115 | Chat apps catch up: photos and files both ways, a live progress message | 2.48 |
| 116 | Talk to her while she works (steer, queue, /btw) and a loop guard | 2.49 |
| 117 | Signal and email | 2.50 |
| 118 | Keep going until it's done, and repeating loops | 2.51 |
| 119 | "When it comes up" reminders; pick up a chat in another app | 2.52 |
| 120 | Coding precision: language-server checks after edits, @-references | 2.53 |
| 121 | Beginner setup: a routines gallery and a one-click safety check-up | 2.54 |

## Coming next

In build order; one release per phase. The computer use track is complete (2.20–2.28); the agent staples are complete (2.29–2.36); moving in from other agents is complete (2.37–2.39); chats and sessions are complete (2.40–2.43); Today, rethought, is out (2.44–2.45); reporting a problem from inside Sara (2.46) and the polish pass (2.47) are out; chat apps caught up (2.48) and you can talk to her while she works (2.49), Signal and email (2.50), keep going until it's done (2.51), "when it comes up" reminders (2.52), coding precision (2.53), routines and a safety check-up (2.54), WhatsApp, Matrix and iMessage (2.55); SMS waits for its provider; a lean tool list and `/compact` (2.56), the Sara Store (2.57–2.58), "Hey Sara" on Windows (2.59), companion packs (2.60); next, a second polish pass over everything since 2.47.

| Phase | Plan | Version |
|---|---|---|
| R2 | Easy for anyone to start: a five-minute guided setup, examples to look at, starter packs and a download page that picks the right installer | next |
| 60 | Phones: locked-screen calls on iPhone (CallKit), one-tap pairing on iPhone, the iPhone app in the App Store (when Apple approves it) | after Apple's approval |
| 64 | Be found: app stores, NAS catalogs, Home Assistant's store and directories | ongoing |
| 122 | WhatsApp (official API), iMessage via BlueBubbles, SMS via AgentText, Matrix | 2.55 |
| 123 | Big tool sets: a lean tool list, /compact | 2.56 |
| 124 | The Sara Store: plugins, skills and MCP servers (ComfyUI, Blender, Playwright…) at backstagecoding.com/sara/store | 2.57 |
| 125 | One-click installs from Settings, and submit your own plugins and MCP entries | 2.58 |
| 126 | "Hey Sara" on desktop and Android | 2.59 |
| 127 | Companion packs to share | 2.60 |
| 128 | A second polish pass | 2.61 |
| V1 | A professional new look: palettes (Graphite, Midnight, Slate, Nord, Solarized, Paper, Ember, High contrast, Sara Classic) in Night and Day, your own accent colour, compact layout | next |
| C5 | Open Responses (`/v1/responses`) for apps on the Responses API, and a single-replica Helm chart for Kubernetes | next |
| C7 | Bring your companion from Character.AI, Replika, Kindroid or Nomi: her character, memories and chats | next |

Ideas and requests are welcome in [Discussions](https://github.com/farena-ai/sara/discussions)
and [issues](https://github.com/farena-ai/sara/issues). See [CONTRIBUTING.md](../CONTRIBUTING.md).
