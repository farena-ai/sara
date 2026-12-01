# Group chats

Since 1.6 (Phase 66) two to four of your companions can talk with you in one conversation, each in
her own voice and personality, taking turns sensibly. The safety layer works per companion and per
message, exactly as in a one-to-one chat.

## Starting one

With two companions or more, press **👥 Group** above your conversations. Give the chat a title,
pick who's in it (2 to 4, as cards), and choose:

| Setting | What it does |
|---|---|
| **Who answers** | **Whoever fits** (default): a cheap router step (your *Quick helpers* model, else the default) reads the last few lines and the members' one-line descriptions and picks one or two. **Everyone answers**: each member, in order. **Take turns**: one per message, round-robin. **@mention only**: who you name (`@Mia`, accents and capitals don't matter, names with spaces work); without a name, the router. In every style, naming someone with @ asks her. |
| **Banter** (0–2, default 0) | How many extra companion-to-companion replies may follow without you. A banter reply that has nothing to add answers `(pass)`, is taken back and ends the banter. |
| **Private** | Every member's copy is a private conversation: models on your own hardware only, no web or add-on tools. Set at creation. |

Who answers, banter and the title can be changed later (the ⋯ menu, the line under the title or
**Members** in the strip under the title: *Group chat settings*); they save as you change them.

**Members can change later (C24)**: tick or untick companions in the settings (2 to 4; it saves once
there are two again, and not while a round runs). A companion who joins gets her own copy from now
on (she never sees what was said before) and her AI notice shows again; one who leaves keeps her copy
as it was (what she heard there stays hers) but answers there no more, and writing from her copy is
refused. Every copy gets a line: *Mia joined the group chat.* / *Mia left the group chat.* If you make
a group chat from a companion who isn't in it, the app switches to the first member.

On a phone (390 px wide and up), a strip under the title shows who is in the room (face, name and
colour), marks who is writing now, lists the linked chats and has a **Members** button.

Hard limits, whatever the settings: at most 4 direct replies plus 2 banter replies per owner
message (6 in all), one round at a time per room, and **Stop** ends the whole round.

## How each reply is made

Each reply is a normal turn of that companion (`runTurn` with the `group` option): **her own** model
and provider (her *companion model*, or your routes), personality, speech style, memories, mood and
the full safety block (`SAFETY_BOUNDARIES` is always in her instructions). She also gets a short
room line: who is in the chat, that the others are separate AI characters, how their lines are
labelled, and to write only her own reply.

The shared transcript reaches her with speaker labels: your lines as `[Alex]: …`, another
companion's as `[Mia, another AI companion]: …` (never as you, never as her own), her own lines as
her own. A reply that starts writing lines for others (`\nMia: …`) is cut there, and her own name
tag in front is removed.

Each bubble shows the companion's face (`/api/companions/<id>/face`: her own picture or look), name
and colour (1–4, by her place in the room). Replies stream one after the other; each starts with a
`speaker` event. With *Read her replies aloud* (🔈) on, each line is spoken in that companion's own voice (her Settings → Voice); this wasn't tried with a real voice engine on the dev PC (no local voice on Windows).

## Safety

- **AI notice**: shown once per companion when the room starts, and again for each after 3 hours,
  in your language. A new companion's own first-use notice still applies in her one-to-one chats.
- **Honesty**: each companion's instructions keep the rule to say she's an AI when sincerely asked.
- **Crisis**: a message from you that sounds like a crisis shows the crisis resources at once (988
  marked US-only, like everywhere), the first time in the chat (B4: once per conversation); then every
  member answers, supportively, with no banter, whatever the turn style, every time.
- **Minors**: a message that fails the minors check gets no replies at all (one refusal for the room,
  no model is asked). A companion's reply that fails it is replaced in every copy and ends the round.
- **Adult content** is allowed only when **every** companion in the room has Adult mode on (strictest
  wins); otherwise each gets the "Adult mode is off" note. Never in the demo.

## Tools

Group chats have **no write tools**. Only read-only tools are offered: `recall` (her past chats),
`web_search` (not in private rooms) and `library`. C24: one of them set to *Ask first* is offered on
**your own** messages only; its approval card shows in the round (your answer goes to whichever
companion asked, `decideAnyCompanion` in `src/group-round.ts`). Never on someone else's line from a
linked chat, never for banter, and *Always allow* is never offered in a group. Coding mode and the
coding agent stay in one-to-one chats.

## Photos

C24: photos can be sent in a group chat (the app's Photo button; up to 4). Each member keeps her
own copy in her own uploads and sees it like a photo in a one-to-one chat. Documents are still
refused in the app's own group chats; in a linked Telegram group or Discord channel they work (T78,
below).

## Memory: what each companion remembers

Every member keeps **her own copy** of the room in her own database (channel `group`, channelKey =
the room id), so each remembers only what was said in her presence, with her own memory pipeline:

- your lines are yours (facts about you come only from your own lines, quoted);
- her own lines are hers (things about herself come only from her own lines);
- the other companions' lines are stored as theirs (`meta.groupFrom`) and are never a fact about you
  or her; the summary starts with *In the group chat "…"*, so the note is tagged with the room.

Companions who aren't in the room have no copy and learn nothing from it. Her look-back (`recall`)
and "last time" lines name the other companion when quoting her. Deleting the chat deletes every
member's copy (and, if you tick it, what each learned there).

## Usage and cost

Every model call in a group chat (each reply and the router step) is recorded in that companion's
meter with purpose **group** (Settings → Privacy & system → Usage shows *Group chats*). Private rooms
use each companion's Private route.

## Other apps, phones, bridges

- **Other apps (MCP, the OpenAI-compatible `/v1`)**: group chats are excluded like private chats
  (`sharedWithApps` is false for channel `group`); their messages and the notes learned there never
  reach another app.
- **Phone apps**: the API returns group messages with speaker info: `GET /api/conversations/:id`
  has `group` (`id`, `title`, `turnStyle`, `banter`, `private`, `members[]` with `id`, `name`,
  `color`, and `links[]`) and every reply's `meta.speaker` (`id`, `name`, `color`); another companion's line also has
  `meta.groupFrom`, someone else's line from a linked chat `meta.guest`. Sending: `POST /api/conversations/:id/messages` (`images` allowed) streams the round (`speaker`,
  `token`, `notice`, `done`, `retract`, `group_done` events). The web app works at phone width; the
  **native Android and iPhone apps have no room screen yet** (later).
- **Not in group chats yet**: documents from the app itself, regenerate / edit / continue, calls,
  background replies from a notification.

## Telegram groups and Discord channels (C24)

A group chat can be **linked** to a Telegram group or a Discord channel where her bot is (*Group chat
settings* → *Linked chats*; the list shows the groups and channels the main companion's bot has been
in, from the rooms table). A chat links to one group chat at a time (linking it again moves it). The
code is `src/bridges/group-room.ts`; the bridges hand it a message, it runs a normal round
(`runGroupRound`) and posts each reply.

- **When the room answers**: a line that names her bot (@mention or a reply to it), names a member
  (`Mia, …`, `@Mia`) or says @all / @everyone. Other lines are left alone. Bots never start a round. On Telegram the bot sees lines that don't name it only with its privacy mode off (BotFather → /setprivacy), as for *Answer to her name*.
- **Who it answers**: you always (your Telegram / Discord owner ids, never a name). Anyone else only
  when *Answer other people* (Telegram) or *Answer in servers* (Discord) is on.
- **How each companion speaks**: Telegram has one bot per server, so each reply is posted with her
  name in front (`Mia: …`). On Discord (T78) each companion posts under her own name through one
  webhook per linked channel: her bot makes it (or finds the one it made before) when the channel is
  linked or on the first reply, which needs the **Manage Webhooks** permission there. Without it, or
  when Discord refuses, the bot posts `**Mia:** …` and the room settings say why in plain words (a
  failed try is repeated after 10 minutes, or at once when the channel is linked again). Her
  picture: only where the app already shows it to anyone, i.e. the built-in look at the server's
  public https address (`SARA_ACCESS=domain`); a custom look or an uploaded picture is for the
  signed-in owner only, so those companions get Discord's plain picture. The webhook's id and token
  are a secret like the bot token: kept in the vault (`bridge:discord:hook:<channel id>`), never
  logged or put in settings; unlinking the channel (or her bot leaving the server) deletes the
  webhook in Discord and forgets it. Its posts come back through the gateway and are ignored; a
  reply to one of them calls on the room. Posts go through the same pacer and delivery ledger as the
  bot's; a refused webhook post falls back to the bot's line, an unknown outcome is not repeated.
  The AI notices and crisis help are posted by the bot.
- **Someone else's line** is stored in each copy as theirs (`meta.guest`: name, app, id) and reaches
  her model as `[Priya, another person in this group, not Alex]: …`. It is checked as someone else's
  words (the minors check for others), answered with **no tools**, **never adult**, with the
  exclusivity check per author; the memory worker labels it as that person's and never takes a fact,
  date or promise from it (`theirs()` in `src/memory-worker.ts`); recall and "elsewhere" name them.
- **Adult**: only when every member has Adult mode on **and** the place is adult (an adult Telegram
  group, an age-restricted Discord channel) **and** it is your own line.
- **Your OK**: a card is never posted in the group. It goes to your private chat with the bot
  (Allow / Deny buttons); with no private chat linked, the request is denied.
- **Photos**: yours reach every member (her own copy each). Someone else's only where *Photos from
  others* is on for that chat, described first and never shown to the talking model. A picture sent
  "as a file" on Telegram counts as a photo.
- **Documents (T78)**: yours go to each member's own library through the same path as a document in
  her one-to-one chat (kept, or read once when the caption says so; companions sharing one library
  share it), and the line names them for each. A document is **outside words** (`src/taint.ts`): the
  message is stored with `meta.outside`, so in every copy that turn and your next two messages are
  held (no "Always allow" shortcut, an unseen address asks first). Someone else's document is refused
  with *I only keep documents for the person who runs me.* (their words still reach the room).
- **Voice notes (T78)**: heard by the same transcription as one-to-one voice notes (Settings → Voice)
  and stored as `🎤 …`, a line of whoever sent it (yours as yours, someone else's as theirs, with the
  same checks). Yours are always heard and answered when the words call on the room; someone else's
  only when it replies to her bot (or a companion's webhook post), so nobody can make the room spend
  on transcription. Replies in rooms are text.
- **People joining and leaving**: Telegram's join / leave lines put *Sam joined the group on
  Telegram.* / *… left …* in every member's copy. Discord (T78): while at least one channel is linked
  the bridge also asks for the **Server Members** intent (it connects again when that changes), and
  `GUILD_MEMBER_ADD` / `GUILD_MEMBER_REMOVE` of that channel's server put the same lines (bots left
  out). The intent is privileged: if it is off in the Discord Developer Portal, Discord closes with
  4014; the bridge connects again without it, Discord keeps working, and the room settings say how to
  turn it on (then turn Discord off and on). Without the intent a join shows from the server's
  welcome line in the linked channel, and leaves are not seen. Her bot removed from the group (or the
  server) unlinks it; the group chat stays.
- **Room settings**: each linked chat shows plain notes under it: on Discord how the companions post
  there (own names, or the name in front and why) and the Server Members hint when it is refused; on
  Telegram, while her bot's privacy mode is on (`getMe` says so), that naming a companion ("Mia, …" or
  "@Mia") needs privacy mode off, with the BotFather steps (/setprivacy → Disable, then remove the bot
  from the group and add it back). `GET /api/groups` returns them as `links[].notes`.
- **Commands** (`/new`, `/status`…) keep working on that chat's own session as before; `/new` never
  unlinks the room (the link lives on the group chat, not on a session).
- A linked chat takes over the room for her: owner work in that group (*Owner work in groups*) and
  keep-up turns are not used there while it is linked (keep-up logging still runs).

Not tried against the real Telegram or Discord services: tested with fake Bot API, Discord REST and
gateway clients only (`test/t71-group-rooms.test.ts`, `test/t78-rooms-more.test.ts`).

## Voice rooms: a call with the group (C19)

The phone button on a group chat starts a hands-free call with the room (it shows when her hearing
and her voice are set up in Settings → Voice; a group call is always the classic kind, because a live
call has one voice). You talk; what you say goes to the room as your line, and the room's own rules
pick who answers and how many (turn style, @mentions, banter, the cap). Each companion who answers is
spoken in her own voice, one at a time: after a reply the page tells the server it finished speaking
it, and only then does the next companion start (a page that went away never holds the room: the
round goes on by itself after about the time the reply takes to say, two minutes at most). The call
screen shows everyone in the room, rings whoever you hear now and shows who is answering.

Talking over whoever is speaking stops her voice and the round: nobody else answers, and her line
stays in every member's copy marked cut off (her next turn knows where she was interrupted, the app
folds it under "She was saying…"). While someone is still writing, what she had so far is kept the
same way. The transcript is the room's normal lines with who said each one; nothing else is kept (no
recording). While the call is on, each companion's room note says her words are spoken (short, no
lists or links). The AI notice, the minors block, crisis help, the adult gate (only when every
companion and the place allow it) and her exclusivity are the round's own, exactly as for typed
lines. Leaving the group chat or hanging up ends the call and the round. Code: `src/voice-room.ts`
(the pace), `src/group-round.ts` (`voice`), `web/room-call.js`.

Shorter pauses (T192): while a companion's reply is being spoken, the next companion's turn already
runs, out of sight (`AheadTurn` in `src/voice-room.ts`). Her first spoken piece goes to the page ahead
(`voice_ahead`, cut the same way the page's voice cuts sentences), so the page fetches its audio while
the one before is still talking; nothing of her is shown, spoken or copied to anyone until the page
says the reply before was spoken, so two voices never overlap. A turn run ahead stops before its first
tool (a tool never runs before it is her turn). Talking over whoever speaks cancels the turn run ahead
too: none of it reaches the page and whatever it saved in her copy is deleted (only the cut-off line
stays). Leaving or hanging up ends it the same way.

The video call screen (T192): the video button on a group chat (or "Video" on the call screen) shows
the room's call full size with every companion's own face; whoever you hear is ringed and lifted,
whoever is answering is half-ringed, the background is the face of whoever speaks, and the captions
name who says what. Each face follows what she herself is saying for a moment (the same face cues as
a one-to-one video call, kept per companion; `web/room-video.js`). There is no camera on a room call
(the round takes no pictures).

Telegram voice notes (T192): a voice note to a linked Telegram group is heard as before, and the room
answers with voice notes, each companion in her own voice with her name under it, where voice notes
for that bot are on (Settings → Voice, answering voice notes with voice). A companion whose voice
can't make voice notes answers in text; code and very long replies go as text; AI notices stay text.

Live (realtime) voices in a room: not built, on purpose. A Grok or OpenAI realtime session hears the
microphone and answers by itself, speaking audio the model makes directly. For a room that would mean
one paid session per companion listening to the whole call (the cost times the number of
companions while only one talks); each session would start its own reply to the same words, and the
server would have to hold all but one back (the Grok voice session as we use it, src/live.ts, has no
switch for that); the round's choice of who answers (turn style, mentions, the router, banter, the
cap) and its checks before a reply (the minors block, crisis, exclusivity) work on text, while a
realtime voice is already speaking; and every companion's session would need the others' words fed
in as text to know the room. A group call therefore stays the classic kind: hearing, the normal
round, each companion's own voice, now with the shorter pauses above.

Not yet: a Discord voice channel as the room (src/discord-voice.ts has no voice transport, see
docs/PHONE_CALLS.md), Telegram voice chats, voice replies in a linked Discord channel, and the
person's own voice from a linked chat app.

## The demo

The demo has no group chats (like companions and the other server features it leaves out): `/api/groups`
is refused there.

## API

| Route | |
|---|---|
| `GET /api/groups` | rooms with their members (`id`, `name`, `color`) and the turn styles |
| `POST /api/groups` | `{ title, members: [ids], turnStyle, banter, private }` → `{ room, conversationId, companion }` (`companion` set when the app should switch to that member) |
| `PATCH /api/groups/:id` | `{ title?, turnStyle?, banter?, members? }` (renames every copy; C24: `members` is the new line-up, 2 to 4) |
| `GET /api/groups/places` | C24: the Telegram groups and Discord channels her bot has been in (`bridge`, `key`, `title`, `adult`, `linkedTo`) |
| `POST /api/groups/:id/links` | C24: `{ bridge, key }` links that chat (one she has been in) |
| `DELETE /api/groups/:id/links` | C24: `{ bridge, key }` unlinks it |
| `GET /api/companions/:id/face` | that companion's picture, for bubbles |
| `POST /api/conversations/:id/stop` | stops the whole round (from any member's copy) |
| `POST /api/conversations/:id/messages` with `voice: true` | C19: a round on a call: each reply waits until the page says it was spoken; a stopped round keeps the line being said, cut off |
| `POST /api/conversations/:id/spoken` | C19: the page finished speaking the newest reply; the next companion may start (`{ ok }`: someone was waiting) |
| `DELETE /api/conversations/:id` | deletes every member's copy and the room (`?forget=1` also what each learned there) |
