# Document projects

A project can be written as a document: a report, a proposal, a memo, a plan, or a format learned from
your own past documents. Open the project's page and find the **Document** card.

## Starting one

Pick a title and what to **Start from**, then **Start the document**. Each section becomes a card on the
project's board, in To do. A section has a stage: **outline → draft → review → final**. Moving the card
on the board moves the stage, and changing the stage on the Document card moves the card. The writing
itself happens in Create → Writing (the **Write** button opens it), where the document's sections are its
chapters. When it is done, the whole document is assembled and every export is kept in the Library.

**Learn a format from past documents**: pick one to eight of your own documents of the same kind from
the Library. Headings found in at least half of them become the outline, paragraphs repeated word for
word become boilerplate in the new sections, and a short note on the tone goes to her drafts. Learned
formats come first in Start from.

## Readers and style

Under **Document tools** (in Writing) → **Readers and style**: who reads it, the tone, the reading level,
the template, and how citations show. They are kept in the project brief (`brief.style`), so her drafts
and review notes follow them. The template is a Word file or .dotx from the Library (it dresses the Word
export with its fonts, colours and page size) or a learned format.

## Her drafts and suggestions

**Ask for a draft** under a section's outline: she writes it from the outline, the style and the sources.
It never replaces your words. It arrives as suggested changes, each one ticked to take or left to
drop; **Apply the ticked changes** applies them and keeps a version "Before changes to …" first. A
suggestion made before the section changed is marked and can't be applied.

## Sources and claims

Attach a link (read once and kept), a Library document or pasted text. Each gets a number; write [1]
after a sentence to cite it. **Check the claims** lists sentences without a source and sentences whose
source says nothing about them (the same check research uses), plus citations of sources that aren't
attached. Exports show numbered notes with a Sources list (only the cited ones), or the source's title in
brackets.

## Versions and changes

**Keep this version** saves the whole document. **Compare with now** shows the words added and taken out.
**Word file with changes** makes a .docx with real tracked changes (insertions and deletions with author
and date) to accept or reject in Word. Every export also keeps a version.

## Read it as…

She reads the document as your boss, a client, legal, a first-time reader or someone you describe, and
leaves notes in the margin, each tied to the exact words it is about. The notes show in Writing with the
reader's name.

## Check and export

Checks run first: skipped heading levels, empty headings and sections, missing pictures, citations
without a source, suggestions still open. Serious ones stop the export until you fix them or say export
anyway. **Preview** shows the export's look. Formats: Word (with your template), PDF, Markdown, a web
page, slides (.pptx, a slide per section with its main points), a spreadsheet (.xlsx: sections with word
counts and stages, the board's tasks, and the document's tables, totals as real formulas), and a new
Google Doc, Google Slides or Google Sheet through your Google connection.

### Google Docs, Slides and Sheets

The Word (with your company template), slides or spreadsheet export is made here first, then put in
your Google Drive and turned into Google's own kind, so the Google Doc has the same headings, lists,
tables and look as the Word file. The result shows the link. Each time it asks you first.

- **Not connected**: the Google row says so, with **Open Connections** (Settings → Connections →
  Google).
- **Docs and Sheets not allowed yet**: the same, allow them there first.
- **A Google sign-in from before 3.79** has no permission to save files to your Drive. A Google Doc is
  then still made the old way (its text and headings, without tables or the template). Google Slides
  and Sheets ask you to sign in to Google again (Settings → Connections → Google → **Allow Drive
  files**).

The Drive permission is `drive.file`: she only sees the files she makes there, never the rest of your
Drive.

## In chat

Her `doc_project` tool: "start a proposal for this project", "draft the Summary section", "add this link
as a source", "check the claims", "read it as legal", "keep a version called Sent to Alex", "compare with
the last version", "learn a format from these three reports", "export it as Word", "make slides from it",
"make a spreadsheet of it", "put it in Google Slides", "make it a Google Sheet". Anything into your
Google account (formats `gdoc`, `gslides`, `gsheet`) asks you first.

## Who sees what

Owner only, like the project brief. Household members and the demo get 403.

## For developers

- `src/creating/doc-projects.ts`: the link between a Planner project and a writing project, sections and
  stages (board sync through `boardOf`), sources, claims (`research.ts checkClaims`), versions,
  suggestions (word hunks from `run-diff.ts`), personas, preflight, preview and export. Schema
  `doc-projects`. Test seams: `docProjectDeps.fetch` and `docProjectDeps.google` (tests use fakes).
- Google export (T209 B): `#toGoogle` renders .docx, .pptx or .xlsx and calls `GoogleAccount.upload`
  (`src/google.ts`: Drive `files.create` with `uploadType=multipart` up to 5 MB, else `resumable`; the
  second request only to Google's own upload address) with the conversion type
  (`application/vnd.google-apps.document`, `.presentation`, `.spreadsheet`). `GET
  /api/doc-projects/google` says what the buttons can do (`connected`, `docs`, `drive`). Tests:
  `test/t209b-google-export.test.ts` (a fake Drive; Google is never called).
- `src/creating/doc-formats.ts`: learned formats (schema `doc-formats`).
- `src/documents/redline.ts`: tracked-changes .docx (`w:ins`/`w:del`), brand template application
  (styles, theme, page), Markdown checks.
- `src/routes/doc-projects.ts` (families `doc-projects`, `doc-formats`), `src/tools/doc-project.ts`,
  `src/features/doc-projects.ts`, `web/doc-project.js`.
- Tests: `test/t208e-docs.test.ts`, `test/t208e-routes.test.ts`.
