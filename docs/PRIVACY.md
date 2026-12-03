# What leaves your server

Noetrel keeps your conversations, memories, notes, documents and keys on your own server. This page
lists every connection Noetrel makes to anything outside it, when it happens, and how to turn it off.
It was made by searching the code (`src/` and `deploy/`) for every outgoing address.

Short version: **nothing leaves until you set something up**, with two exceptions you control: a
reply you report with ⚑ is also sent to the app's developer unless you untick the box, and an
**anonymous daily check-in you can switch off** (announced the first time you open Noetrel; see below).

<a id="while-she-runs"></a>

## While it runs

| What | Goes to | When | How to turn it off |
|---|---|---|---|
| **Your messages** (with the context she needs: her character, the memories that fit, recent messages) | The model provider you chose: your own Ollama/vLLM/llama.cpp (stays on your hardware), or OpenAI, Anthropic, xAI, OpenRouter, Ollama Cloud, a subscription | Every reply, and background work (memory notes, summaries, her diary, the library) on the model you picked for that job | Use a local model. Private conversations only ever use models on your own hardware |
| **Reports** (⚑ on a reply) | The developer's report inbox, `sara.backstagecoding.com` | Only when you press ⚑ and send a report. Sent: that reply's text (secrets scrubbed), the reason, your note, the model name, the Noetrel version and whether it came from the web or a phone app. Nothing else from the conversation | Untick **Also send it to the app's developer** in the report box (it's ticked by default), or set `SARA_REPORT_TO=off` on the server. The report always stays in Settings → Privacy & system → Reports |
| **Anonymous daily check-in** (2.46) | Noetrel's support desk at `backstagecoding.com` | Once a day (at a random time, the first one 10 to 60 minutes after Noetrel starts, and only after you've seen the notice about it). Sent: a random install ID made on your server (not derived from anything on it), the Noetrel version, how it was installed (installer, Docker, source, desktop app, Homebrew, winget), Windows/Mac/Linux and the processor type, the app language, how many companions and household members, which bridges and features are on (on/off only, by name such as `telegram` or `plugins`), and whether your models are local, cloud or both. **Never** names, chats, memories, addresses, file paths, model names or keys. The desk reads a country from the connection and doesn't keep the IP address | Settings → Privacy & system → Privacy → *Anonymous daily check-in* (or *Turn off* on the first-run notice). *Show what's sent* shows the exact text; *Reset the install ID* starts over. Never sent from the demo, from household members' spaces (the server checks in once), or while *Nothing leaves this computer* is on |
| **Report a problem / Suggest something** (2.46) | Noetrel's support desk at `backstagecoding.com` | Only when you press *Send* in Help → Report a problem (or `/bug`, `/idea`). Sent: the kind, your title and text, your email only if you typed one, the version, system and language, and the diagnostics parts you ticked (version and platform, the last 200 log lines, the error, which settings are on without their values, the tool names and results of the failed reply). Every part is made on your server and shown to you in full first; keys, tokens, emails, internet addresses and your folder names are replaced before it leaves. *My reports* asks the desk for replies only while you have it open | Don't send one. Refused while *Nothing leaves this computer* is on and in the demo. [SUPPORT.md](SUPPORT.md) |
| **Update checks** | GitHub (`api.github.com` on Windows and macOS; `git fetch` from github.com on Linux) | When you press *Check for updates* (Settings → Privacy & system → Updates) or run `noetrel check-updates` / `noetrel update` | Don't press it. Noetrel doesn't check on its own |
| **Weather** | Open-Meteo (`api.open-meteo.com`, `geocoding-api.open-meteo.com`), free, no account | Once you set a city for the morning briefing: finding the city, then the forecast for the briefing (and, at most hourly, for her outfit when *Dress automatically* is on) | Leave the city empty (Settings → You → Briefing and reminders) |
| **Place look-ups and travel times** | OpenStreetMap: `nominatim.openstreetmap.org` (address search) and `routing.openstreetmap.de` (travel time) | When you save a place by address (Planner → Reminders → Places), and for leave-by reminders on calendar events with an address | Save places with "Save where I am" in the phone app; leave Leave-by reminders off (Settings → You) |
| **Web search and web pages** | The search service you set (Brave, Tavily, Ollama web search or your SearXNG), and the pages she opens with `web_fetch` | Only when web tools are on and she searches or reads a page, or when "Look it up first" (Settings → Models & usage, on by default) searches for a factual question before she answers: the search words only, never from a private conversation, each search shown in the chat | Settings → Skills & tools → Tools and approvals; leave Web search empty. Never in private conversations |
| **Gmail and Google Calendar** | Google (`googleapis.com`, `accounts.google.com`), through your own Google app | After you connect it (Settings → Connections → Apps and services → Gmail and Calendar), when she reads mail or the calendar, organizes mail you approved (archive, labels, trash; a log of which emails changed stays on your server 30 days for Undo), or for Today and the briefing | Disconnect it there |
| **GitHub** | `api.github.com`, `github.com` | After you add a GitHub token: issues and pull requests, push, watched repositories (every 15 minutes or hourly, if you chose any) | Remove the token (Settings → Connections → Apps and services → GitHub) |
| **Home Assistant** | Your own Home Assistant address | After you connect it, when she reads or changes something | Settings → Connections → Apps and services → Home Assistant |
| **Spotify** | `accounts.spotify.com` and `api.spotify.com` (searches, playlist names, songs to add, player commands) through your own Spotify app | After you connect it, when she looks something up or you ask for music | Settings → Connections → Apps and services → Spotify |
| **Other programs (MCP)** | Whatever MCP servers you add (for example a CalDAV calendar) | When she uses their tools | Settings → Skills & tools → Other programs (MCP) |
| **Telegram and Discord** | `api.telegram.org`; `discord.com` and `gateway.discord.gg` | While a bot token is set | Settings → Connections → Apps and services → Telegram / Discord |
| **Notifications in the browser or the home-screen app** | Your browser's push service (Google for Chrome, Microsoft for Edge, Mozilla for Firefox, Apple for Safari), end-to-end encrypted | When she has something to tell you and you allowed notifications | Turn notifications off (Settings → Connections → Phone and notifications). Your phone's own settings can hide the message text on the lock screen |
| **iPhone app notifications and calls** | Apple's push service (`api.push.apple.com`) | Only if an Apple push key is set on the server | Leave the APNs key out |
| **Android app** | Nothing: the app checks your server itself (no Google services) | | |
| **Voices and hearing** | The voice service you choose: xAI (Grok voice), OpenAI, ElevenLabs, or local voice on the server (Linux) | When she speaks, hears a voice note, or you press a voice sample | Settings → Sara → Voice: choose local voice or none |
| **Live calls** | xAI (Grok voice) or OpenAI Realtime, relayed through your server | Only during a call | Don't start calls. (In 1.0, calls are refused on private conversations) |
| **Your camera on a video call** (Phase 69) | Only while you have the camera on in a video call, and only if the model on that call can look at pictures: a still (at most 512 px) every few seconds or when you press *Look at this*, to your server, then to OpenAI Realtime (live calls) or the model answering (classic calls). Never saved anywhere. Grok voice and models that can't see get nothing (self-view only) | When you turn the camera on | Leave the camera off (it starts off), or *On video calls she looks → Only when I press Look at this* (Settings → Sara → Voice). Refused in the demo, in group chats, for cloud models while *Nothing leaves this computer* is on, and after a safety block. [VIDEO_CALLS.md](VIDEO_CALLS.md) |
| **Pictures of her** | xAI Grok Imagine (`api.x.ai`): her portrait and a short scene description | When you make a new look, or she takes a new picture (she asks first unless you allow it) | Settings → Sara → Pictures from her. Sharing an existing portrait sends nothing |
| **Off-server backups** | The folder or S3-compatible storage you chose, encrypted with your passphrase before it leaves | After each daily backup, once you set it up | Settings → Privacy & system → Backups |
| **Subscription programs** | OpenAI (Sign in with ChatGPT), Anthropic (Claude Code), xAI (Grok) | When a subscription is your model for a job | Sign out in Settings → Models & usage → Providers and plans → Subscriptions |
| **The testing browser** | Only her own previews, plus public websites when web tools are on and the conversation isn't private | When she tests an app she built | Settings → Skills & tools → Tools and approvals |
| **A model on this computer** (Settings → Models & usage → On this computer) | Ollama's model library (`registry.ollama.ai`, fetched by your Ollama); for *Install Ollama with winget*, winget's sources | Only when you press **Download this model** or **Install Ollama with winget**. Finding Ollama and looking at the hardware sends nothing (`127.0.0.1:11434`, `nvidia-smi`, the Windows registry or `/sys/class/drm` for AMD and Intel graphics, `sysctl`) | Don't press them (both are refused while *Nothing leaves this computer* is on) |
| **Tailscale** | Tailscale's coordination servers (that's how Tailscale works) | If you chose "Tailscale" for how you reach Noetrel | `noetrel access local` (or another way) |
| **Certificates for your own web address** | Let's Encrypt (through Caddy) | If you chose "My own web address" on Linux | `noetrel access local` (or another way) |

The old `sara` command, the `farena-ai/sara` repository address and the `ghcr.io/farena-ai/sara`
image keep working.

Commands she runs in her workspace (builds, tests, `npm install`) can reach the internet only if
**Allow internet access for shell commands** is on (Settings → Skills & tools → Tools and approvals),
and never in private conversations.

The demo server (`SARA_DEMO=1`) and the developer's report inbox (`SARA_REPORT_INBOX=1`) are
separate modes you won't run unless you set them up on purpose.

## While installing

| What | Goes to |
|---|---|
| Noetrel itself | `github.com` / `raw.githubusercontent.com` (the one-command installer and `git clone`), or the releases page for the Windows and Mac installers |
| Its own Node.js (Linux) | `nodejs.org` (a pinned version checked against its SHA-256) |
| System packages you agree to (git, curl, bubblewrap, bzip2, Caddy) | Your Linux distribution's package mirrors |
| Local voice (optional) | `github.com` (the sherpa-onnx releases with the speech models), checked by SHA-256 |
| Testing browser on Linux (optional script) | `storage.googleapis.com` (Google's Chrome for Testing), checked by SHA-256 |
| Browser Noetrel downloads itself (first use, when none is installed) | `registry.npmjs.org` (the pinned `playwright-core`) and Playwright's download servers (`cdn.playwright.dev`, `playwright.download.prss.microsoft.com`); on dnf systems missing libraries come from the distribution's own repositories, signature-checked |
| Subscription programs (optional) | `registry.npmjs.org` (Claude Code and the Grok program, pinned by a lockfile) |
| Docker (optional) | Docker Hub (the `node:24-slim` image, and `ollama/ollama` with the Ollama profile) |
| Tailscale (optional) | Tailscale, if you install it |

## Bringing her from another app

Importing chats (*Settings → Privacy & system → Move in and export → Bring her from another app*, [IMPORT.md](IMPORT.md)) sends
nothing anywhere until you press **Let her read them**; then the chosen conversations go, with
secrets blanked out, to the companion's background model. With **Only models on this server** (on
by default) that is only ever a model on your own hardware; untick it and it can be a cloud model,
whose estimated cost you see first. **Read without a model** sends nothing.

What is kept: only the notes you tick and press Save on (facts about you, dated summaries of your
history together, and, if you tick it, lines for her personality). The chats themselves are kept
only if you tick *Also keep the chats* (off by default), archived and never shown to other apps,
MCP or the API. The uploaded file is deleted as soon as it's read, and the parsed chats are held
in the server's memory for two hours at most. *Remove imported history* (Privacy & system → Move in and
export) deletes everything an import kept.

## Group chats

In a group chat ([GROUP_CHATS.md](GROUP_CHATS.md)) each companion's reply goes to **her own** model
and provider, with her own memories, so what reaches a cloud model depends on each member's model
choice; a group chat made **Private** uses only models on your own hardware for every member. Each
member keeps her own copy of the chat in her own database and remembers it as she heard it: your
lines as yours, the other companions' lines as theirs, tagged with the chat's name. Companions who
aren't in the chat learn nothing from it. Group chats are never shown to other apps, MCP or the API,
and deleting one deletes every member's copy.

## Voice assistants and presence (2.1)

| What | Goes to | When | How to turn it off |
|---|---|---|---|
| **What you say to Alexa** (as text) and **her reply** | Amazon: Alexa turns your voice into text and sends it to your server's `/alexa`; her reply goes back through Amazon to the speaker. Your server downloads Amazon's signing certificate from `s3.amazonaws.com` (cached) and may ask `api.amazonalexa.com` to say "One moment" | Only after the owner set up the skill and you linked your Alexa with a code, each time you talk to it | Unlink it (Settings → Other apps → Alexa), delete the skill in the Alexa developer console, or clear the skill ID. Paused in private local mode |
| **What you say to Siri** ("Ask Sara") | Apple turns your voice into text on its side; the iPhone app then sends the text to your own server and Siri speaks her reply | When you use the Ask Sara shortcut | Don't use it |
| **Android assistant** | Nothing new: the app opens on your phone as usual | When you long-press home with Noetrel as your assistant | Pick another assistant in the phone's settings |
| **Presence** | Your own Home Assistant (states of the entities you picked, once a minute; `tts.speak` for announcements). A Google Home or Nest speaker receives the audio Home Assistant sends it | Only when switched on (per companion) | Settings → Connections → Apps and services → Home Assistant → Presence |

Noetrel keeps of an Alexa link only a hash of Alexa's user id, which person and companion it belongs
to, and when it was linked and last used. Codes are kept as hashes for 10 minutes. Presence keeps
only the time each kind of event last fired. The words said through Alexa, Siri and Home Assistant
are in her conversations (named *Alexa*, *Siri*, *Home Assistant*) like any message, so you can
read or delete them. More: [VOICE_ASSISTANTS.md](VOICE_ASSISTANTS.md).

## Your other servers over SSH (2.2)

| What | Goes to | When | How to turn it off |
|---|---|---|---|
| **A host key check** (`ssh-keyscan`) | The server you added | When you add a server or press *Read it again* | Don't add servers |
| **The commands you approve, Noetrel's public key line, the password once** | The server you named, over SSH | Each command you approve; the password only at the one sign-in you type it for | Revoke its key or remove the server (Settings → Projects & building → Servers over SSH). Refused in private local mode for anything not on this computer |

Kept on your server: the server list, the approved host keys and Noetrel's keys in `<data>/ssh/`, and a
password only if you asked her to save it (encrypted in the vault). The commands and their output
are in the conversation like any tool result. Nothing of it is shown to other apps, MCP or the
OpenAI-compatible API. More: [SSH.md](SSH.md).

## More than one person (household)

If the owner of a server invites other adults ([HOUSEHOLD.md](HOUSEHOLD.md)), each person's
companions, conversations, memories, planner, notes, library, moments, devices, API keys and
notifications live in their own folder with their own databases, and the app only ever opens the
signed-in person's folder. The owner sees how many messages each person sends per day and an
estimated cost per model, nothing they wrote. Members' companions use the models the owner allowed,
so what reaches a cloud model depends on those models, as above. Whoever runs a server can still
read its disk, and the owner's server backups contain every space (encrypted when they leave the
server); a member who wants more than that should run a server of their own. A member can download
their data or delete their whole space at any time; when the owner removes someone, they have a few
days to download it first.

## Photos you send

A photo goes only to models you set up: the model of that job, or, when it can't see, one of your
other models that can (the *Looking at pictures* model first) to read it into text for her. That
text is kept with your message in her conversation history on your server. In a private conversation
(or with *Nothing leaves this computer*) only a model on your own computer is used for this; if none
can see, the photo goes to no model and she tells you so. A model you never picked for anything is
never sent your photo, and a household member's photos only go to the models the owner allowed them.

## Our moments

The photo album ([MOMENTS.md](MOMENTS.md)) stays on your server, per companion. Her captions are
written by the companion's background model (or the *Looking at pictures* model for photos you sent,
which then receives that photo) with the few lines of conversation around it; if that is a cloud
model, those lines and that photo go to it, and the album says which model it is and roughly what it
costs. Photos from private conversations, group chats, other people's chats, shared channels,
imported history and other apps never enter the album by themselves (you can add one from a private
conversation or a group chat by hand), and nothing from the album is shared with other apps, MCP or
the API. *Delete photo everywhere* deletes the file from the server.

<a id="her-logs"></a>

## Noetrel's logs

Noetrel's logs stay on your server (`<data>/logs/sara.log`, the system journal or `docker logs`, and a
`SARA_LOG_FILE` if you set one); nothing sends them anywhere. They record what the server does
(started, which model failed and why, backups, updates, connections), never what you say: your
messages, her replies, memories, documents, photos and tool output are not logged. Every line, on
the console and in every log file, first has your saved keys and anything shaped like a key or token
replaced. The owner token and setup code are printed once at start-up straight to the console (the journal or
`docker logs` on a server), never into its log files. Before
you share a log (for a bug report), still read it: it can name your server's folders, models and
connected services. See [INSTALL.md → Logs](INSTALL.md#logs).

## Off the record and Never stored

**Off the record** keeps a chat only in the server's memory: no memory notes, not in backups, gone
when you close it or the server restarts. **Never stored** (the arrow beside Off the record, or
"Never stored" in Ctrl+K) is the stricter kind: the chat runs in a context built from an allowlist
(`src/never-stored.ts`), so nothing that could write is there: no memory, people, plans, skills or
learning, no search index, no run records, no log lines about it (not even its id at the Debug level), no
plugins, no notifications, no health or usage line linked to it, and it keeps no title on disk.
Its messages live in memory only. What still happens: the safety layer works as everywhere (crisis
help, the minor block, the adult gate), and the cost of each model call is counted with no link to
the chat, so spend limits keep working. A model's context size, learned from any chat, may be
cached. Proven by `test/t101-never-stored.test.ts`: after such a chat no file in the data folder
(databases with their WAL, logs) holds a word of it. Off the record replies are no longer quoted in
the "Sara finished" phone notification either.

## Deleting, editing or forgetting while she is still working

A reply can take many model calls (tool rounds, a retry when a server is busy, another model taking
over). If you delete or edit a message, or have her forget something, while a reply is still being
written, this is what holds:

- **The next model call of that reply goes without it.** Before each call (and each retry) Noetrel
  checks whether the conversation changed; only then is the history read again, and a deleted,
  edited or forgotten message is left out or sent as it is now. A part of the chat that was tidied
  up into a summary and is undone by the forget goes too, and a memory note you removed leaves her
  instructions. In your own chats with Session continuity on (the default), a change while she
  waits before a call stops the reply instead, and you send your message again.
- **Nothing made from it is saved.** A chat title, a tidied-up summary, a memory summary or note,
  a skill draft or a second opinion whose model was answering while you made the change is dropped
  and made again later from what is there then. Earlier tool results you had her forget no longer
  back what she says she did.
- **Forgotten messages stay out of side work too:** titles, side questions (/btw) and second
  opinions never send them.

What it can't do:

- **What was already sent cannot be called back.** A model call that went out before your change
  had the old text; a model provider in the cloud has it under its own terms. Only a model on this
  computer keeps it on this computer.
- The words she is writing at that moment are not rewritten; the change counts from the next call.
- Her instructions for a reply keep "last time" and the lines she looked up from the past
  (recalled lines) that were picked when the reply began; they follow the change on the next reply.
- A bridge's room lines (what others said in a shared channel) are read once when the reply begins.
- A skill draft written before you had her forget an ask keeps its text until you edit or decline it.

## What left this server

**Settings → Privacy & system → Privacy → What left this server** shows, one day at a time, every
request the server sent to another computer: the place (a host name like `api.openai.com`), why it
went (AI models, web search, mail and calendar, phone notifications, chat apps, voices, Noetrel's makers,
GitHub, add-ons, your home network, other), how many requests and about how much was sent. The
count is made in the same place every request goes through (the net guard), so a feature can't skip it.

- Only the host name, the purpose, a count, the sizes and the first/last time are kept, for 30 days,
  in `privacy-ledger.json` in its data folder. Never what was in a request (messages, mail, search
  words), its path or address details, or who asked. **Clear the list** forgets it all.
- Things that only connect to this computer (a model running here) are not listed: they never
  leave. With **Nothing leaves this computer** on, the list stays empty and a *Stopped before
  leaving* card counts what the switch refused.
- Not counted: programs Noetrel starts that go online themselves (Ollama's own model downloads, coding
  CLIs, add-on programs and sandboxed jobs, which have their own allowlist and refusal rows in the
  audit trail).

## Turning everything off at once

**Nothing leaves this computer** (Settings → Models & usage → On this computer, or `SARA_PRIVATE_LOCAL=1`)
does it with one switch, enforced in Noetrel's code: while it's on, the server connects only to the
computer it runs on (`127.0.0.0/8`, `::1`, `localhost`), decided by the address before any DNS
lookup, and every table row above that would reach another computer is refused or paused (cloud
models and subscriptions, web search and pages, reports to the developer, the daily check-in and
Report a problem, update checks, weather
and travel times, Gmail and Calendar, GitHub, MCP and Home Assistant on other computers, Telegram
and Discord, notifications through browser and Apple push services, voices and calls, pictures of
her, off-server S3 backups, the testing browser's public web, and internet for her commands). The
same page finds Ollama on that computer and downloads a model that fits it. What it guarantees and
what it can't (her commands on Windows, the system itself, your browser):
[PRIVATE_LOCAL.md](PRIVATE_LOCAL.md).

To do it by hand instead, with nothing leaving the server: a local model (Ollama on the same machine or your own
network) for every job, local voice or no voice, no city for the weather, no connected accounts, no
bridges, web tools off, reports set to `SARA_REPORT_TO=off`, and "Just this computer" or your home
network for how you reach Noetrel. Private conversations already enforce most of this per
conversation.

See also: [DISCLOSURES.md](DISCLOSURES.md) (what to know before you use Noetrel) and
[THREAT_MODEL.md](THREAT_MODEL.md) (how the data is protected).
