# Lessons and mistakes per project

Each coding project has its own short list of **lessons** (what works here) and **mistakes** (what
went wrong, and what to do instead). She reads the list every time she works on that project, so a
mistake she made once is not made again.

## Where you see it

Settings → Projects & building → **Coding projects**. Each project's card has a fold-out
**Lessons and mistakes (n)** under "Her notes". There you can:

- add a line (a lesson, or a mistake with "what to do instead"),
- edit a line, change its kind, or **pin** it (pinned lines always go first in her prompt),
- remove a line.

Lines she wrote say so. A mistake that comes up again is counted ("came up 3 times") instead of
being added twice.

## What she does

Her tool `project_lesson`:

- `list`: the project's lines;
- `add`: one short line. Right after she made a mistake and fixed it, she adds it as a mistake with
  the fix, so it does not happen again. The same line again is counted, not added;
- `remove`: a line she added (or one you asked her to remove), only in the chat's own workspace.

In chat you can say "add a lesson: run the type check before committing" or "what mistakes are on the
list for this project?".

## What goes into her prompt

Under "This project", before her notes: the pinned lines, then the mistakes, then the most-seen, at
most 12 lines, as "Mistake to avoid: … Instead: …" and "Lesson: …".

## Limits

- 300 characters for a line and 300 for its fix.
- 60 lines per project. When there are more, the least-seen unpinned lines go first.
- The owner's only, like the rest of the coding projects (members get 403).

## Files

- `src/project-lessons.ts`: the store (table `project_lessons`), `lessonsSection` for her prompt.
- `src/projectknow.ts`: `ProjectKnowledgeStore.lessons`, and the line in `projectSection`.
- `src/routes/project-lessons.ts`: `GET/POST /api/code-projects/lessons`, `PATCH/DELETE /api/code-projects/lessons/:id`.
- `src/tools/platform-plus.ts`: `project_lesson`.
- `web/project-lessons.js`: the card's list editor.
- Tests: `test/t212k-lessons.test.ts`.
