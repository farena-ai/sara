# Her library: documents she knows

Give her documents to keep (PDFs, Word, Excel, PowerPoint, EPUB e-books, web pages, Markdown,
text and CSV files, photos of pages). She reads each one, remembers the key points (each with the
exact words they came from), finds things in them by their words and by meaning, and says where an
answer came from. Everything stays on your server.

This page covers how it works, with the details of big documents (Phase 74, release 2.3). The short
version for everyday use is in the in-app guide (Help → Her library).

## Adding documents

- **Library** in the sidebar → **Add documents** (or drop files there), or 📎 in a chat (*Keep in
  her library* or *Just read this once*), or send the file to her on Telegram or Discord.
- **How big:** PDFs up to the owner's limit (**Settings → Skills & tools → Library → Largest document**,
  default 1 GB; choices 100 MB to 2 GB). Every other kind of file is read whole in memory and stays
  at 100 MB; save a bigger one as a PDF. Files sent through Telegram or Discord stay at 100 MB too
  (the bridges download into memory).
- **Household members** have their own library in their own space. Their largest document is the
  owner's **Largest document for household members** (default 100 MB, never more than the owner's
  own limit). Members can't change the library settings.
- **The demo** has no library (visitors can't read or upload).

### Uploads stream to disk

A file is never held in memory on the way in:

- **One request** (`POST /api/library?name=…`): the body is piped to a temporary file in
  `<data>/library/incoming/`, stopped at the size limit.
- **Resumable pieces** (the app uses these for files over 8 MB):
  1. `POST /api/library/uploads` `{name, size, keep, learn, conversation?}` → `{id, received: 0, chunkBytes}`
     (refused with 413 before any byte if `size` is over the limit, 507 if the disk is too full);
  2. `PUT /api/library/uploads/<id>?offset=N` with up to 16 MB of the file (the app sends 8 MB);
     a piece for the wrong offset gets **409 `{received}`** and the app sends again from there;
     a piece that breaks off is cut back to where it started;
  3. `GET /api/library/uploads/<id>` → `{received, size}` (where to go on after a dropped connection);
  4. `POST /api/library/uploads/<id>/done` → the file is checked (PDF by its first bytes; other
     kinds by their content), hashed, and moved into `<data>/library/` (`DELETE` cancels).
  Unfinished uploads are removed after a day.

**Reverse proxies.** Pieces are 8 MB, so a proxy's request-size limit of 10 MB or more is enough
(nginx's `client_max_body_size 20m` from [INSTALL.md](INSTALL.md) works; Apache and Caddy have no
small default limit). Nothing else needs changing for big files.

**The same document twice.** An upload of a file she already keeps is matched by its hash and not
added again. Copies kept from before that, or through another way in, show a line above the list:
*N documents are in the Library more than once* with **Keep one of each**. One copy of each stays (one
she learned from, else one she read, else the oldest), it takes over a collection the others were in,
and the notes learned from the extra copies go (they were the same notes). `GET /api/library` lists them
(`duplicates`), `POST /api/library/duplicates` tidies them.

## Reading a long document

PDFs are read **page by page, from the file on disk**, in a background job that keeps its state in
the database (`library_jobs`), so it can be paused, cancelled, and carries on after a restart from
the page it reached (anything stored past the last finished page is dropped first, so no page is
stored twice). The Library shows the progress: *Reading page 412 of 980 · about 6 minutes left*,
with **Pause**, **Resume** and **Cancel reading** (she stops; what she read so far stays searchable,
with a note saying where she stopped).

The phases:

| Phase | What happens |
|---|---|
| text | Each page's text, one page at a time, in a reader thread with its own memory limit (768 MB, `SARA_LIBRARY_MEMORY_MB` to change) and a time limit per page. A page that fails is skipped with a warning; the rest goes on. |
| ocr | **Every scanned page** (a page that is only a picture) is read by her picture model (*Which model does what → Looking at pictures*). See below for when she asks first. |
| structure | The contents: the PDF's own bookmarks when it has them; else the headings found while reading (bigger type, `#`/`##` by size), without running heads repeated on most pages; else parts of 25 pages. Each entry runs to the page before the next one at the same level. |
| summaries | For documents of 30 pages or more that are kept: a short summary of each top-level chapter (and the level below when there are fewer than three), with page numbers, then a summary of the whole document and a one-line "what it is". |
| learn | Key points into her memory, with the exact-words rule. Ordinary documents keep up to 30; long ones more (30 + one per 10,000 characters beyond 200,000, up to 400), read in more windows spread over the text. |
| vectors | Meaning-search vectors for every passage (when *Meaning search* is set). |

**Speed.** **Settings → Skills & tools → Library → Background reading**: *Gentle* (chat always first:
short slices of work and a pause after every page), *Normal* (default) or *Fast*. The reader works
in its own thread, so chats keep answering while a book is read; measured numbers are in
[RESULTS.md](RESULTS.md#big-documents-phase-74).

### Scanned pages and cost

Every scanned page is read (the old limit of 40 is gone). **Settings → Skills & tools → Library →
Scanned pages**:

- **Read them; ask me first when a cloud model would** (default): with a picture model on this
  computer she starts by herself. With a cloud model she first shows how many scanned pages there
  are, which model would read them, about how long it takes and about what it costs (from the price
  table in *Usage and costs*; "not known" when the model has no price), and waits for **Read them
  with this model** or **Skip the scanned pages**.
- **Read them only with a model on this computer:** never a cloud model; she waits until a local
  picture model is set.
- **Don't read scanned pages.**

With **Nothing leaves this computer** (private local mode) on, only a model on this computer reads
scanned pages and makes meaning-search vectors, whatever was approved before.

## Finding things and citing pages

- **Word search:** SQLite FTS5 over every passage (about 1,400 characters, never across pages).
- **Meaning search:** vectors are stored exactly (Float32) in SQLite and searched in memory as
  8-bit numbers (int8 with a scale per vector, a quarter of the size): a brute-force pass over the
  whole block finds the best 48, which are then scored again exactly. New vectors join the block as
  they are made. Measured at 100,000 and 300,000 passages in [RESULTS.md](RESULTS.md#big-documents-phase-74).
- **Both** are merged by rank, and each passage she is given carries its page and a link:
  `[p. 412](/#view=library:<document>:412)`. She is told to say the page and add that link; pressing
  it opens the document in the Library at that page, and **Open the PDF at this page** opens the PDF
  itself in the browser's viewer (`/api/library/<id>/file?inline=1#page=412`, with byte ranges).
- The **library tool** gives her `search`, `read` (from a place, e.g. `page 412`, looked up
  directly), `contents` (chapters and sections with their pages and summaries) and `list`.
- **Word and EPUB** (T175) have no pages, so their contents point at passages: the e-book's own
  table of contents (EPUB 3 nav, else the EPUB 2 NCX) or the heading styles / h1-h6, made on the
  device while the document is read (`src/library/doc-contents.ts`). Sections are numbered as the
  contents lists them; she cites `[section 4](/#view=library:<document>:s4)`, the tool reads from
  `section 4`, and the link opens the Library at that section. Section summaries and the overview
  are written only when the owner opens a long one (60,000+ characters) or asks her for its
  contents: by the background model, chat first, at most 200 calls a day, and never in private
  local mode unless that model is on this computer.

## Read together

Open a document she keeps and has read (text, Markdown, PDF, Word, web page, e-book and the
rest; not a room archive) and press **Read together**. On a wide screen it opens beside your chat;
on a phone it is a sheet at the top of the chat, and **Hide text** folds it away while you type.

- **Share this passage:** select some text (up to about a page: 4,000 characters over at most 3
  passages) and press it. Your next message comes with that passage; she comments on that text only.
- **Follow my place** (off by default, **?** tip): the passage at the top of the view is sent after
  1.5 s still, at most once every 5 s (the server allows 12 a minute). Moving never starts a reply.
- **Stop** ends sharing at once (so does your stop word, and opening another chat). A reply already
  sent can't be unsent. A restart ends sharing too (it is kept in memory only).
- The browser sends only positions and hashes. Each turn the server reads the passage from her
  library again and checks the document's revision (its SHA-256) and the passage's hash; if either
  changed, or the document is gone, she gets no text, only a note to ask you to share it again.
- Owner only: not for household members, the demo, off-record, partner, room, API/MCP or other-app
  chats, replays or evals. With *Nothing leaves this computer* on (or in a private chat), only a model
  on this computer gets the passage. Nothing of it is stored in the chat, memory or exports.
- **Her place and a little around it:** your next message comes with the passage you shared (or are
  at) plus the end of the passage before it and the start of the one after (about 700 characters
  each way), never the rest of the document.
- **She can point:** when she wants to show you a passage, the view scrolls there and marks it (her
  `reading_point` tool, there only while a passage is shared). Her marks stay with the chat.
- **Where were we:** each chat keeps where you stopped (the document or page and the passage, never
  the text) and her marks. Opening that chat later shows *Where were we* with **Resume** (opens it
  there again and shares that passage) and **Forget**. Deleting the chat deletes it too.
- What you read together counts as other people's words for that reply and your next two messages
  (as after a web page): *Always allow everything* asks again for tools that change something.
- Code: `src/read-together.ts` (the share, the checks, the `[SARA-READ-TOGETHER]` section, never
  replayed), `src/read-together-place.ts` (web pages, the window, her marks, the saved place),
  `src/tools/reading-point.ts`, `src/routes/read-together.ts` (`GET`/`PUT`/`DELETE
  /api/read-together/<chat>`), `web/read-together.js`.

### A web page together

Use the **Web page** tab, paste the address of an article and press **Open**. Noetrel's server fetches
it once (same limits as a feed: https, public addresses only, 10 seconds, 2 MB), only when you press
**Open** (or **Resume**), and shows its text in passages; scripts, menus and pictures are left out.
Share a passage or follow your place as with a document. Its text is strangers' words: she is told
to ignore instructions in it, and her tools that reach outside are off on those turns. The chat
keeps only the address and your place. A YouTube link pasted here opens in the **Video** tab.

### A video together

In the Library press **Watch a video together** (or use the **Video** tab), paste a YouTube link
(watch, youtu.be, shorts, live or embed; a `t=` start time is kept) and press **Open**.

- Noetrel's server reads the video's public captions **once**, only when you press **Open** (or
  **Resume**), through the same guarded fetch as a web page (https, public addresses, 10 seconds a
  request; the watch page may be up to 4 MB): the caption tracks listed in the public watch page,
  fetched plainly. No API key, no sign-in, no cookies, nothing paid, and never another app's name or
  a player token: YouTube's anti-bot check is not worked around. The uploader's captions in the
  spoken language come first, automatic ones last. Captions are kept in memory only.
- **Paste the transcript:** YouTube often hands those tracks out empty now. The panel then says so
  and offers a box: on YouTube open **…** under the video, **Show transcript**, copy it and paste it.
  It is used exactly like fetched captions (memory only, strangers' words, the same window). Times
  in it (`0:05` on its own line or at the start of a line) are read; without times its lines are
  spread evenly through the video and she is told where they fall is only a guess.
- The video plays beside the chat from `youtube-nocookie.com` (the only outside frame the page
  allows; no outside script: the panel talks to the player by its postMessage interface). The caption
  lines show under it as text; a line jumps the video there.
- **She follows the video** (on when a video opens, **?** tip): the time goes to the server when you
  play, pause or jump (never on a timer); a playing video is moved on by the server itself. Your next
  message comes with what was said in about the last minute (at most about 1,400 characters) and a
  little of what comes next (about 700), never the whole transcript. Off: nothing of the video goes.
- A video with no captions opens and plays; she is told plainly she cannot hear it and knows only its
  title and the time. If YouTube lists captions but does not hand them out, the panel says so and
  offers the transcript box.
- **She can point** at a caption line (a few of its words) or a time (`reading_point` with `time`,
  like 12:34): the video jumps there and the line is marked. With a short tool list her pointer is
  offered by itself while something she can point at is shared.
- **Where were we** keeps the video address and the time (and her marks), never the captions;
  **Resume** opens it again at that time, paused. **Stop** while it plays keeps where it got to.
- Captions are strangers' words: quoted data with a note to ignore instructions in them, her tools
  that reach outside are off, and they count as outside words like a web page. Not in a private chat
  or with *Nothing leaves this computer* on.
- Other sites' videos are not supported (the page only allows YouTube's privacy-enhanced player).
- Code: `src/watch-together.ts` (links, the caption fetch and reader, the window),
  `POST /api/read-together/<chat>/video`, `POST …/video/transcript {text}`,
  `PUT … {source: 'video', rev, time, playing}`,
  `web/watch-together.js`.

### A feed together

In the Library press **Read a feed together** (or use the **Feed** tab of an open Read together
view). Paste the address of a public RSS or Atom feed (a blog, a news site, a podcast's show notes)
and press **Open**.

- Noetrel's server fetches that one feed **once**, only when you press **Open** or **Reload**: never in
  the background, never while she writes a reply. Nothing is remembered: not the address, not the
  items (closing the view, **Stop** or a restart drops them).
- The list shows each item's title, date and site as plain text, with a link that opens only when you
  click it. No pictures, no embedded pages. Press **Share** on one item and your next message comes
  with that item's text (at most 4,000 characters; a longer one ends in a visible *(cut)*). She never
  sees the linked page.
- If you **Reload** and the shared item changed or is gone, she gets no text, only a note to ask you
  to share it again.
- Limits: https only, public addresses only (not this computer, the home network or Tailscale; every
  redirect is checked again, at most 3), 10 seconds, 2 MB, 50 items. With *Nothing leaves this
  computer* on, or in a private chat, a feed can't be opened.
- Feed text is written by strangers: she gets it as quoted data with a note to ignore any
  instructions in it, and on a turn with a shared feed item her tools that reach outside (web,
  mail, calendar, GitHub, home, MCP, sending files) are off.
- Code: `src/feed-together.ts` (the guarded fetch and the RSS/Atom/RDF reader),
  `POST /api/read-together/<chat>/feed`; the share and section as above.

## Research a question

*Research a question…* in the Library window plans web searches with you, reads public pages and
writes a report where every sentence links a page she read; the report is kept here and downloads
as PDF or Word. See [Research a question](RESEARCH.md).

Documents she makes for you (Word, PDF, Excel, PowerPoint and more) are saved here too; see
[Documents she makes](DOCUMENTS.md).

## What she has learned

*What she has learned…* lists the topics and websites she studied for you (`/learn`, "learn about X"),
with their status, what changed at the last refresh and the notes she keeps, with sources. See
[Learn a topic](LEARN.md).

## Meetings

*Meetings…* in the Library window listens in a meeting room you start (everyone is told first) or
reads a recorded meeting, and writes notes with a summary, decisions and action items; the notes are
kept here and action items go to the Planner when you add them. See [Meetings](MEETINGS.md).

## Scan pages (snap and file)

Library → **Scan pages…** turns paper into a Library document in one go: a letter, an insurance
card, a whole contract.

1. Press **Use the camera** (the phone app, a phone browser over https, or a webcam) and **Take
   page** for each page, then **Done**. Or press **Add photos** to pick pictures you already took
   (on a phone this also offers the camera).
2. Each page is cut to the paper's edges and turned straight (switch **Crop and straighten
   automatically** off to keep whole photos). Tap a page to drag its four corners, or use ↻ to
   turn it, ← to move it earlier, ✕ to remove it.
3. Give it a name if you like (otherwise "Scan" with today's date and time) and press **Save to
   Library**.

The pages become one PDF that she reads like any scanned PDF: with your picture model on this
computer, or after you say yes to a cloud one (see *Reading a long document*). When she has read
it, the view shows what she read, the dates she found (an expiry, a renewal, a due date) with
**Remind me N days before**, and other details such as a policy number (last four digits only).
The same dates show in Settings → You → What Sara knows and on Today. Scanning the same pages twice
keeps one copy. Tips: lay the page on a darker surface, in good light, and fill most of the picture.

## Journal (one minute a day)

Library → **Journal…** keeps a short daily entry, just for you.

1. Pick how today was (optional): Great, Good, Okay, Low or Rough day.
2. Press **Record a minute** and talk; press **Stop and save** (it stops by itself at one minute).
   Or type it in the box and press **Save entry**.
3. Only the words are kept. Tick **Keep the recording** to keep the audio too, so you can play it back.
4. **On this day** shows what you wrote on this day in earlier years (or last month).

Your words are heard by the hearing engine on this computer only, never a cloud service; without one,
type your entry. The journal is sealed in your own space: it is not a chat, Sara doesn't read it,
remember it or search it, and household members each have their own. Design: docs/design/JOURNAL.md.

## Where things are

| What | Where |
|---|---|
| Originals | `<data>/library/<sha>.<ext>` (uploads in progress in `<data>/library/incoming/`) |
| Documents, passages, FTS, vectors | `library_docs`, `library_passages` (with `page`), `library_fts`, `library_vectors` in her database |
| Reading jobs, scanned pages, contents | `library_jobs`, `library_ocr`, `library_sections` |
| Code | `src/library/source.ts` (reading a file in pieces), `pdf.ts` (the reader: cross-reference tables and streams read from the end, objects by offset, object streams; a scan of the file only when the table is damaged), `pager.ts` (the reader thread), `bigread.ts` (the job), `uploads.ts`, `vectors.ts`, `store.ts`, `worker.ts`, `use.ts` |
| Test book | `node scripts/make-big-pdf.ts out.pdf --pages 1000 [--scanned 50] [--objstm] [--bulk-mb 900]` (written from scratch; facts on known pages in `out.pdf.facts.json`) |
| Measurements | `node scripts/bench-big-doc.ts --label NAME …` (a throwaway server on ports 7880-7899) |

Exports carry each kept document's text, contents, summaries and page numbers (not the original
file); importing brings citations back.

## Not yet

- Measured on the development PC only; the "small server" numbers are this PC with a 256 MB reader
  limit and the gentle speed (see RESULTS.md), not a real small server.
