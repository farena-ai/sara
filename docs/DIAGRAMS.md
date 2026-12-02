# Diagrams

She can draw diagrams: flowcharts, sequence and class diagrams, state diagrams, mind maps, timelines and
Gantt charts. In the app, a code block marked `mermaid` in her reply is drawn as a picture, with
**Show the code** underneath. The same works in the Library: a Markdown note with a ```` ```mermaid ````
block shows the diagram under its passage. Telegram, Discord and other chat apps show the code as it is.

Ask in chat: "draw this as a flowchart", "show the steps as a sequence diagram". For code: "draw the
architecture of this project" (or of one folder). Her `code_diagram` tool builds it from the project's
code map, not from memory: folders (or the files of one folder) as boxes and an arrow where one imports
from another, numbered with how many files do.

## How it works

- Mermaid ([MIT](../web/vendor/mermaid/LICENSE-mermaid.txt), version in `web/vendor/mermaid/VERSIONS.json`)
  is copied into `web/vendor/mermaid/` by `scripts/build-mermaid-vendor.mjs`. It is not an npm dependency
  of the app, and the page loads it only the first time a diagram is shown (`web/diagrams.js`).
- `securityLevel: 'strict'` and labels as plain SVG text: no links, no scripts, no HTML from the diagram.
  The finished SVG is shown as a picture (`<img>`), so it runs nothing and nothing is fetched.
- A diagram Mermaid can't read keeps its code with a short note.

To update Mermaid: follow the steps at the top of `scripts/build-mermaid-vendor.mjs` (in a scratch folder,
never in the app's own packages), then check a diagram in the chat.
