# Create

**Create** (in the sidebar under More, after the Board; `#view=create`, or `#view=create:made`,
`create:overnight`, `create:thinking`, `create:writing` for one tab) keeps what you and she make. Five tabs:

## Projects

A creative project is a song, an album, a comic, a story or a video: a name and a kind (music, art,
writing, video). It is a **board of its own** with three columns, **Idea**, **Draft** and **Finished**, so
it also shows on the Board and its pieces in your to-do list. Each piece is a card you move along; open
**Versions** on a piece to add a version: something she made (from Everything she made) or a file from
your computer (it goes to the Library). Delete project removes the board; its pieces go back to your
to-do list.

In chat: "start a music project called Morning light", "add a piece Verse two as a draft", "add that
picture as a new version of the cover" (her `creative_project` tool).

## Everything she made

Every picture she made (Grok Imagine, OpenAI images, a ComfyUI workflow or an image tool), every edit
and clip from the picture studio (ComfyUI) and every document she wrote, with its words, engine, model,
seed (when the engine gives one) and date. Search by words, kind or engine; star favourites; discard
what you don't want to see (the file stays where it is: in the chat, the Library or her documents).
Pictures and documents made before this list existed are picked up the first time it opens.

**Make another like this** makes it again through the same engine: a new picture with the same words, or
the same edit or clip with a new seed. It spends money or GPU time, so it asks for your OK with the
Allow card in the **Creating** chat (the page says so and links there). For a document she writes
another one like it in that chat. A hand-painted edit (inpaint) can't be redone on its own.

In chat: "find the beach pictures you made", "make another like #12" (asks first).

## Overnight

"Make 20 variations by morning." Pick one of her pictures (or write new words), how many (up to 50), and
the most to spend: dollars for an engine paid per picture, minutes of GPU time for ComfyUI. Press **Ask
for my OK** and Allow it in the Creating chat. She makes one picture at a time in your **quiet hours**
(Settings → Her life), or right away if you chose Start now, and stops at the count or the limit,
whichever comes first (three failures in a row stop it too). In the morning the pictures wait at the top
of the tab: **Favourite**, **Keep** or **Discard** each one, or keep or discard the rest. Kept ones join
Everything she made. Batches can be stopped at any time.

In chat: "make 20 variations of that picture overnight, up to two dollars" (asks first).

## Thinking

A thinking board is a mind map: ideas in boxes and lines between them. Start one with a name (its main
idea goes in the middle), add ideas (pick one first and the new one is linked to it), drag them around.
With the keyboard: Tab to an idea, arrow keys move it (Shift moves further), Enter edits it, L links it to
the next idea you pick (Tab to it and press Enter), N adds a new idea linked to it, Delete removes it.
**Ideas as a list** shows the same board as text. **Turn into** hands it to what already exists:
**to-dos** in the Planner (one per idea), a **goal** (the main idea, with the ideas linked to it as
milestones) or a **board** of cards.

In chat: "make a mind map of the garden plans", "add compost near soil", "turn it into a goal" (asks first).

## Writing

A writing project is a book, a thesis or a long story in chapters. Each chapter has a title, an outline
and its words; it saves on its own a moment after you stop typing (and on Ctrl+S). Set a **word goal**,
**words a day** and a date under **Goals and export**: the top line shows words so far, words today and
how many a day you need to finish on time. **Notes in the margin** are hers or yours, each tied to the
words it is about (select words before adding one; press the quote to find them again). Mark a note done
when you've dealt with it. **Export** makes a Word or PDF file through the document maker (kept in the
Library) or downloads Markdown.

In chat: "read chapter 2 and leave notes in the margin", "outline chapter 3", "add a chapter called The
storm" (her `writing_project` tool). She adds to the end of a chapter when asked; replacing a chapter's
words asks first.

A writing project started from a project's **Document** card is a document project: sections on the
board, sources, versions, readers and exports. See [DOC_PROJECTS.md](DOC_PROJECTS.md).

## Who sees what

Each person's own space: a household member has their own creative projects, thinking boards and writing
projects. Everything she made and overnight batches are the owner's (they use the owner's picture
engines). Not on the demo.

Code: `src/creating/` (the stores and her tools), `src/routes/creating.ts`, `src/features/creating.ts`,
`web/create.js`, `web/create-think.js`, `web/create-write.js`, `web/create.css`. Diagrams: docs/DIAGRAMS.md.
