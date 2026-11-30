# Gap analysis: Sara against Hermes Agent, OpenClaw, Mercury and the coding harnesses

Written 2026-11-29 by helper T108 (research only, nothing in the repo changed). Code read: branch `claude/t45-more` (3.58.0). Asked for by the owner: "capability options that would put this on par with
Hermes/Openclaw/Mercury/etc ... identify the other holes that would help bridge the gap". This follows the earlier
`docs/design/GAP_REVIEW.md` (2.4x era, G1-G23 there). Almost all of those are now built, so this page only lists what is
still missing or half there.

## Summary

- **"Mercury"**: I took this to mean **Mercury Agent** by cosmicstack-labs ("Soul-Driven AI Agent", MIT, npm
  `@cosmicstack/mercury-agent`, mercuryagent.sh). It is the only product called Mercury in the same category as Hermes and
  OpenClaw: a self-hosted, always-on personal agent with chat channels, soul and persona files, memory, cron and bots.
  Inception Labs' Mercury / Mercury Coder are diffusion *models*, not harnesses. If the owner meant those, the matching gap
  is provider breadth: Sara can already call them through any OpenAI-compatible endpoint (`src/providers/openai-compatible.ts`).
- **Sara is broad.** On companion and agent features she is level with or ahead of all three. She has these, and so do some
  of them: chat bridges, voice and calls, memory you can see and edit, skills she learns, skill tidy-up, the Store,
  automations and repeats, subagents and team runs, worktrees, checkpoints and timeline undo, an MCP client and server, ACP,
  LSP, code map, code mode, Hermes and OpenClaw move-in, A2A, the OpenAI-compatible API, phone apps and household/business
  modes. Only Sara has the receipt check, the crisis layer, Never stored chats and per-companion accounts.
- **The holes are in the coding-harness basics**, the same kind of hole as the picture and HTML problems fixed in T90:
  1. The model cannot look at a picture or PDF that sits in the workspace. `read_file` refuses any binary file.
  2. A coding turn stops at 40 steps / 200k tokens by default, and switches to the quick model near the limit.
  3. There is no live task list for the job in hand, and no plan-then-act mode in an ordinary coding chat.
  4. A background job cannot be sent input.
  5. There is no headless or CI mode with JSON output and exit codes, and no way to code in the current folder from a
     terminal.
  6. The MCP client has no OAuth sign-in, so hosted MCP servers cannot be added.
  7. There are no notebooks.
  8. There is no multi-file patch tool and no file-name search.
  9. LSP is read-only and covers four languages.
  10. A fresh install has no web search.
- None of the proposed rows adds a refusal or a new gate. Each one gives her something she can do, with the approvals and
  safety layer she already has.

Legend: **Has** = built (file named), **Partial** = built but missing the part named, **Missing** = not found in code or docs.
Sources are in brackets and listed at the end. I did not re-fetch the coding-baseline links [B*] for this page; they are
each product's own doc pages.

## Comparison table

| Capability | Hermes Agent | OpenClaw | Mercury Agent | Coding baseline (Claude Code, Codex, OpenCode, Cline/Roo, Aider, Cursor) | Sara today | Gap |
|---|---|---|---|---|---|---|
| Pictures in chat (paste/upload, model sees) | Yes, vision + clipboard [H1] | Yes, both ways [O1] | not in README | Yes, all of them [B1][B2][B5] | **Has**: uploads to a model that can see, or read for it (`src/turn-steps.ts` readTurnPhotos; routing fix B7) | none |
| Model looks at a picture/PDF **file in the workspace** | via vision tool [H1] | yes [O1] | n/a | Claude Code Read shows images/PDFs; Codex `view_image` [B1][B2] | **Missing**: `read_file` throws "This looks like a binary file" (`src/tools/builtin.ts` l.72); only browser/computer screenshots reach the model (`src/tools/browser.ts`, `src/tools/computer.ts`) | **G1** |
| Make pictures, documents, HTML pages, view them in the app | FAL image models [H2] | image/video gen [O1] | n/a | Claude artifacts/preview; Cursor browser | **Has**: `src/tools/media.ts`, `make_document`, viewer `web/doc-viewer.js`, inline media `web/media-inline.js` (T90) | Partial: no PDF thumbnails, audio untested, a workspace .html/.svg/.pdf file does not open in the viewer from its chip (**G17**) |
| Notebooks (.ipynb) | not found | not found | no | Claude Code NotebookEdit; Cursor/VS Code [B1] | **Missing**: no `ipynb` anywhere in `src/` | **G8** |
| Edit tools | file tools, patch [H] | file tools | file tools [M1] | Claude Code Edit/MultiEdit; Codex `apply_patch`; Aider diff formats [B1][B2][B5] | **Has**: `edit_file` (exact match, replace_all), `write_file`, syntax note after edit (`src/tools/builtin.ts`), checks after edits ([CHECKS.md]) | Partial: one replacement per call, no atomic multi-file patch (**G9**) |
| Find files by name (glob) | yes | yes | yes | Claude Code Glob; Codex/OpenCode glob [B1][B3] | Partial: `list_dir` (one folder), `search` (content regex), `code_find` (symbol/text/meaning) (`src/codemap/tools.ts`) | **G9** |
| Shell and long-running processes | 6 backends, background processes [H3] | background exec + process tool [O2] | shell, daemon [M1] | Claude Code background bash; Codex; OpenCode [B1] | **Has**: `shell` (to 30 min), `start_job`/`job_status`/`stop_job` (to 60 min), previews (`src/tools/coding.ts`, `src/tools/browser.ts`) | Partial: no stdin to a running job, no "output since last look", 60-minute ceiling (**G4**) |
| Turn length | no fixed stop [H] | no fixed stop | token budget [M1] | Claude Code/Codex run until done, cost shown [B1][B2] | Partial: coding turns stop at **40 steps / 200k tokens** by default and switch to the quick model near the limit (`src/budget.ts` l.153, `quick: true`); hard cap 200; chat 25 | **G2** |
| Task list / plan for the job | Kanban [H4] | Lobster workflows [O3] | Kanban [M1] | Claude Code TodoWrite + plan mode; Cline Plan/Act; Codex plan [B1][B4] | Partial: the owner's planner `todo` (`src/planner.ts`), team-run plan before start (`src/routes/coding.ts` l.157), plan check against rules; no live checklist for the current job, no read-only plan mode in a coding chat | **G3** |
| Subagents / parallel | up to 10 children [H5] | session tools, sub-agents [O4] | bots, `/bg`, `delegate_task` [M1] | Claude Code subagents; Cursor background agents; OpenCode agents [B1][B6] | **Has**: `team_task`, `team_run` (`src/team.ts`, `src/team-runs.ts`), crews/workers ([WORKERS.md]), `delegate_task` to Claude/Grok CLIs (`src/tools/coding.ts`) | none |
| Worktrees | yes [H6] | not found | no | Claude Code, Cursor [B1] | **Has**: `worktree_start`/`worktree_finish` (`src/tools/worktrees.ts`), issue worktrees | none |
| Checkpoints / undo | shadow git, `/undo` [H7] | not found | no | Claude Code rewind; Cline checkpoints; Aider `/undo` [B1][B4][B5] | **Has**: project checkpoints (`src/project-checkpoints.ts`), action timeline undo ([TIMELINE.md]), run snapshots and branch from a step | none |
| Hooks | lifecycle hooks [H8] | internal hooks [O5] | no | Claude Code hooks (shell commands in settings) [B1] | Partial: plugin hooks `turn.before`, `tool.before`, `tool.after`, `reply.after` ([PLUGINS.md] §4); needs a plugin, no "run this command after each edit / before each commit" in project settings | **G18** |
| Skills, plugins, marketplace | Skills Hub, marketplace, agentskills.io [H9] | ClawHub, plugin SDK [O6] | `mercury skills install` [M1] | Claude Code plugins + marketplaces; Cline MCP marketplace [B1][B4] | **Has**: Agent Skills format, signed Sara Store, plugins ([SKILLS.md], [STORE.md], [PLUGINS.md]) | none |
| Learning from experience | auto skill writes every ~10 turns, curator [H10] | not found | Second Brain facts [M1] | Cursor memories [B6] | **Has**: offers a skill on repeats, `skill_save`/`skill_update` with Undo, skill tidy (`src/skill-tidy.ts`), learning from history (`src/learn.ts`) | Partial: no patch to a skill straight after a failed-then-fixed run (**G16**) |
| MCP client | yes [H11] | via plugins | not in README | all of them; Claude Code/Codex OAuth for hosted servers [B1][B2] | Partial: stdio and streamable HTTP, resources, prompts, pins (`src/tools/mcp.ts`, `src/tools/mcp-pins.ts`); **no OAuth sign-in**: "Sara has no hosted MCP sign-in flow" (`src/addons/developer-connections-data.ts` l.297); no elicitation, sampling or roots | **G7** |
| MCP server (Sara as a tool) | API server [H12] | n/a | no | Codex `mcp-server` [B2] | **Has**: `src/mcp-server.ts`, `clients/mcp/sara-mcp.ts` | none |
| Browser use | Browser Use + local Chromium [H13] | `openclaw browser` [O7] | read-only fetch [M1] | Cline Puppeteer; Claude in Chrome [B4] | **Has**: testing browser `browser_*` (`src/tools/browser.ts`), the owner's browser `pc_browser_*` (`src/tools/computer.ts`) | none (C32 open) |
| Computer use (desktop) | not found | nodes: camera, screen [O8] | no | Claude computer use; Codex | **Has** on Windows/Mac: `pc_*`, `src/hands.ts`; Linux missing (roadmap C31) | C31 |
| Web search | several providers [H14] | 12 providers incl. SearXNG [O9] | web fetch [M1] | built in (Claude, Codex, Cursor) [B1][B2] | Partial: SearXNG, Brave, Tavily, Exa (`src/tools/search.ts`), Grok self-search (F12); **a fresh install has none** (ROADMAP_AFTER_3.42 F12 note) | **G11** |
| Memory | curated + FTS5 session search + Honcho [H15] | on own hardware [O10] | 10 fact types, SQLite FTS [M1] | Cursor memories; CLAUDE.md/AGENTS.md [B1][B2] | **Has** (memory map, recall, forget, notes; [WHAT_SARA_KNOWS.md]) | none |
| Scheduling | cron to any platform [H16] | cron, webhooks, Gmail Pub/Sub [O11] | cron + one-shot [M1] | Claude Code `/loop`, scheduled agents | **Has**: automations (`src/tools/automations.ts`), routines, `/loop` repeats, webhooks ([WEBHOOKS.md]) | none |
| Chat apps | ~25 incl. SMS, Mattermost, Google Chat, ntfy [H17] | ~20 incl. SMS, Google Chat [O12] | Telegram, Discord, Slack, Signal [M1] | n/a | **Has**: Telegram, Discord (incl. voice), Signal, email, WhatsApp, Matrix, iMessage (`src/bridges/`, `plugins/`); Slack and Teams built but "unreleased" ([SLACK.md], [TEAMS.md]) | Partial: release Slack/Teams; no SMS, Mattermost, Google Chat, push-only (ntfy) (**G14**) |
| Voice | TTS, transcription, live voice [H18] | talk mode, wake words [O13] | no | Aider `/voice` [B5] | **Has**: calls, video calls, Hey Sara, Alexa/Google, Discord voice (`src/discord-voice.ts`) | none |
| Model providers and fallback | 300+, routing, fallback, key pools [H19] | many, failover, OAuth Codex [O14] | 9 with fallback [M1] | OpenCode 75+ [B3] | **Has**: OpenAI-compatible, Anthropic, ChatGPT, subscription CLIs (`src/providers/`), fallbacks per route (`src/routes/admin.ts` l.249), Auto | none (no key pools; low value) |
| Sandbox and permissions | Docker/SSH/Modal/Daytona [H3] | sandbox modes [O15] | Ask/Allow All, blocklist [M1] | Codex read-only/workspace-write/full; Claude Code sandbox [B1][B2] | **Has**: approvals with Always allow, sandbox copy first, containers, Windows low-integrity, macOS Seatbelt (`src/tools/low-run.ts`, `src/tools/sandbox.ts`, [SANDBOX_AND_EGRESS.md]) | none |
| Remote/cloud runs | Modal, Daytona, Vercel Sandbox [H3] | remote over SSH/Tailscale [O16] | no | Codex cloud; Claude Code on the web; Cursor background agents [B1][B2][B6] | Partial: the server is the remote; SSH tools (`src/tools/ssh.ts`), Tailscale (T89); a project workspace cannot live on an SSH host or a Docker host | **G15** |
| Headless / SDK / CI | API server, batch runs [H12] | n/a | no | `claude -p` + SDK + GitHub Actions; `codex exec`; `opencode serve` [B1][B2][B3] | Partial: `sara-chat ask` (`clients/cli/sara.ts`), OpenAI-compatible API, `@farena-ai/sara-sdk` ([NPM_PUBLISH.md]); no JSON event output, exit code by result, per-run approval rule or Action recipe | **G5** |
| Terminal agent in the current folder | `hermes` CLI in cwd [H] | CLI | TUI [M1] | Claude Code, Codex, OpenCode, Aider all work on cwd [B1-B5] | Partial: `sara-chat` talks to the server's workspace; only ACP editors link her to local files and terminal (`src/editor-link.ts`, `clients/cli/acp.ts`) | **G6** |
| IDE | ACP: VS Code, Zed, JetBrains [H20] | ACP bridge [O17] | no | Claude Code/Codex IDE extensions, Cursor [B1] | **Has**: VS Code panel (`clients/vscode`), ACP (`sara acp`, [EDITORS.md]) | none |
| LSP | yes [H21] | not found | no | OpenCode LSP [B3] | Partial: diagnostics, definition, references, hover, read only, for TS, Python, Go and Rust (`src/tools/lsp.ts`, `src/lsp.ts`) | **G10** |
| Git and pull requests | not found | not found | git, GitHub tools [M1] | all of them | **Has**: `git*`, `github_*`, Fix this issue to PR ([FOR_CODERS.md]) | none |
| Code review | not found | not found | no | Codex `/review`, Claude Code review action, Cursor Bugbot [B2][B6] | Partial: `review_code`, security pass, `github_post_review` on her own PRs, a "PR opened" webhook preset (`src/webhook-verify.ts` l.401); no "review this PR" for any PR link or on every new PR | **G12** |
| Test loop | not found | not found | "only reports success after build/test passes" [M1] | Aider `--auto-test` [B5] | **Has**: `run_tests` (`src/review-tools.ts`), goals that end only when the check passes ([GOALS.md]) | none |
| Cost tracking | `/usage`, `/insights` [H22] | usage tracking [O18] | token budget [M1] | Claude Code `/cost` [B1] | **Has** ([COSTS.md], spend limits) | none |
| Context compaction | `/compress` [H23] | compaction [O19] | Token Saver [M1] | auto-compact [B1] | **Has**: `/compact`, on her own at 85 % ([TOOLS_AND_COMPACT.md]), short tool list (`src/lean.ts`) | none |
| Teams / multi-user | profiles [H24] | multiplayer [O16] | bot fleets [M1] | Cursor teams | **Has**: household, business, group chats ([HOUSEHOLD.md], [BUSINESS.md]) | none |
| Mobile | Termux [H25] | iOS/Android nodes [O8] | Termux [M1] | Claude/Codex mobile apps | **Has**: Android app, iPhone web app, bridges ([PHONE.md]) | iPhone app (F4, owner) |
| Import / export | import OpenClaw, Claude Code, Codex, Cursor [H26] | n/a | no | OpenCode `/share` [B3] | Partial: move-in from Hermes, OpenClaw, ChatGPT, Claude and more ([IMPORT.md]); per-person data export ([DATA_RIGHTS.md]); no "export this chat with its steps" or import of Claude Code/Codex sessions | **G13** |
| Self-improvement | skills + curator [H10] | not found | no | n/a | **Has**: self code fixes ([SELF_CODE.md]), self-repair, learned skills | none |
| Trajectories for training | batch trajectories [H27] | no | no | n/a | **Missing** | low value, not proposed |

## Gaps ranked by value to the owner's goal

The goal is a capable, solid, efficient coding harness first, then parity as a companion and agent.

**Coding-harness basics**

1. **G1 She can see any file in her workspace.** Pictures go to a model that can see (or are read for one that cannot).
   PDF, Word, Excel and PowerPoint come back as text with page numbers, using the readers the Library already has. SVG and
   HTML can be rendered and looked at. This is the T90 hole again, on the coding side: a screenshot someone drops into the
   repo, a design mock-up, a PDF spec.
2. **G2 Long coding turns that don't stop halfway.** 40 steps is a wall on a real task: B9 already saw the 80-step stop
   and an empty reply mid-task. Switching to the quick model near the limit makes the end of a long job worse.
3. **G3 A live task list and plan-then-act.** This is how Claude Code, Codex and Cline keep long work on track. It also
   gives the owner something quiet and accurate to read ("check the work, don't brag").
4. **G4 Jobs she can talk to**: send input, read only the new output, keep a watcher or dev server running past 60 minutes.
5. **G9 Multi-file patch and find-by-name**: fewer steps, fewer token-heavy rewrites.
6. **G5 Headless and CI**: one command with JSON output and an exit code, so scripts and CI can use her.
7. **G6 Code in the folder I'm in** from the terminal (`sara-chat code`), on the ACP link she already has.
8. **G7 MCP sign-in (OAuth)**: hosted MCP servers such as GitHub's, Linear's and Notion's are skipped today.
9. **G10 LSP that can act**: rename, code actions, more languages found on PATH.
10. **G8 Notebooks.**
11. **G12 Review any pull request** from a link, and optionally every new PR in a watched repository.
12. **G11 Web search on a fresh install** without a paid key.
13. **G18 Simple project hooks** ("after each edit run prettier"; "before a commit run the tests") without writing a plugin.

**Companion and agent parity**

14. **G14 Chat apps**: release Slack and Teams, and add SMS, Mattermost, Google Chat and push-only notifications.
15. **G13 Export and share a chat with its steps**, and bring in Claude Code and Codex sessions.
16. **G15 Workspaces on another machine** (an SSH host or a Docker host she already reaches).
17. **G16 Learn from a fix right away**: patch the skill used after a failed-then-fixed run.
18. **G17 Viewer polish**: PDF thumbnails, audio, and workspace files opening in the viewer.

## Proposed roadmap rows

For docs/ROADMAP_AFTER_3.42.md, as a new section after Track F. The table format is Track A's.

## Track G: on par with Hermes and OpenClaw

Written 2026-11-29 (T108) from a comparison with Hermes Agent, OpenClaw, Mercury Agent and the coding CLIs. Coding-harness basics first (G1-G13), then companion and agent
parity (G14-G18). None adds a refusal or a new gate: approvals, the sandbox and the safety layer stay as they are, and a
new setting gets a private default on new installs without changing existing ones.

| # | Item | Why | Done when | Size |
|---|---|---|---|---|
| G1 | **She can look at any workspace file**:<br>- `read_file` on a PNG/JPEG/GIF/WebP hands the picture to a model that can see, or reads it for one that can't (the existing `describeImage`), with its size and dimensions.<br>- On PDF, DOCX, XLSX, PPTX and EPUB it returns text with page or sheet numbers through the Library readers (`src/library/`), with offset/limit.<br>- On other binary files it returns the type, size and a short hex head instead of an error.<br>- A new `look_at` renders a workspace .html or .svg in the testing browser and returns the screenshot. | Today `read_file` throws "This looks like a binary file", so a screenshot, mock-up or PDF spec in the repo can't be seen. It is the T90 hole on the coding side, and the baseline harnesses all do it. | A test workspace holds a PNG, a PDF, a DOCX and an SVG. In one coding turn a scripted model gets the picture (or its description), the PDF's page-2 text, the DOCX text and an SVG screenshot. A real run on one `:cloud` vision model describes the PNG correctly. No new approval cards. | M |
| G2 | **Coding turns that run until the job is done**:<br>- New installs get coding turn limits of 120 steps and 1,000,000 tokens on models with no per-use cost (local, `:cloud`, subscriptions).<br>- Per-use models keep 40 steps / 200k.<br>- The "switch to the quick model near the limit" rung is off for coding on new installs.<br>- At the limit, the Continue line names what is left on the task list (G3).<br>- Existing installs keep their settings: one quiet line in Settings offers the new numbers. | The 40-step stop cuts real tasks in half (B9 saw the 80-step stop and an empty reply). A weaker model taking over at the end makes the last steps the worst ones. | A 60-step scripted coding task finishes in one turn on a new install. A migration test proves an existing install's limits and `quick` setting are unchanged. The B9 long-turn failures are reproduced and pass. | S |
| G3 | **A live task list for the job, and Plan first**:<br>- A `work_plan` tool (in CORE_CODING) keeps the steps of the current job: set, mark doing, mark done.<br>- It shows as one quiet checklist in the run timeline and in chat apps' progress message.<br>- "Plan first" in the coding chat's menu (or `/plan`): she reads and searches only, writes the plan, and one **Go** runs it with the usual approvals. | Claude Code, Codex and Cline keep long work on track this way. The owner sees what is done and what is left without boasting. | The scripted 60-step task keeps its list current (each step's state matches what ran). In Plan first, no write or shell call runs before Go, and after Go the plan's steps are the list. Checked in a browser at 390 and 1280 px. | M |
| G4 | **Jobs she can talk to**:<br>- `job_input` (text to a running job's stdin).<br>- `job_status` with `since` (only new output).<br>- `start_job` with `keep: true` for watchers and dev servers, with no 60-minute end, stopped with the chat or by `stop_job`.<br>- Jobs listed in the status strip. | A test watcher, a REPL, an installer that asks y/n, or a dev server that must outlive an hour can't be driven today. | Tests: a job reading stdin gets two lines and exits 0; `since` returns only new lines; a keep job survives 61 minutes in a fake clock and stops with the chat. | S |
| G5 | **Headless runs for scripts and CI**:<br>- `sara-chat run "<task>" --dir . --json --allow <tools>` prints JSON events (steps, tool calls, the reply, the receipt result) and exits 0 when done and checks passed, 1 when checks failed, 2 when it stopped for an approval.<br>- A GitHub Actions example for a self-hosted runner goes in docs.<br>- Running it in CI is **owner**: no paid CI. | Claude Code (`-p`), Codex (`exec`) and OpenCode (`serve`) are used from scripts. Sara can only be asked one question. | A test against a local test Sara: a scripted task gives the documented JSON and each of the three exit codes. The doc example passes `actionlint`, or is checked by eye if that is not installed. | M |
| G6 | **Code in the folder I'm in**: `sara-chat code` links the turn to the current folder with the same link ACP editors use (`src/editor-link.ts`): her file tools and commands work on local files and run in a local terminal, approvals are answered in the terminal, and her memory and personality stay on the server. | Every baseline harness works on the current folder. Today a repo has to be a server workspace. | On a test Sara, `sara-chat code` in a temp repo: she reads a file, edits it (the diff is shown), runs `node --test` locally after a y, and nothing is written to the server's workspaces. | M |
| G7 | **MCP sign-in for hosted servers**:<br>- OAuth 2.1 with PKCE, discovery and dynamic client registration for streamable-HTTP MCP servers.<br>- The token goes in the vault and refreshes itself; Sign out is one click.<br>- MCP elicitation becomes a normal question card. `roots` is answered with the chat's workspace.<br>- Each real sign-in is **owner**. | `src/addons/developer-connections-data.ts` says "Sara has no hosted MCP sign-in flow", so GitHub, Linear, Notion and similar hosted servers are left out of the Store. | Against a local fake OAuth MCP server, sign-in, a tool call, a refresh after expiry and sign-out all work (test). One real hosted server once the owner signs in. The Store entries that say "no sign-in flow" are re-checked. | M |
| G8 | **Notebooks**:<br>- `read_file` on .ipynb shows cells with numbers and outputs as text; pictures go through G1.<br>- `notebook_edit` replaces, inserts or deletes a cell.<br>- When Jupyter is on PATH, `run_notebook` runs it through the normal command approval. | Data and ML projects live in notebooks. Claude Code and Cursor edit them. | Tests on a fixture notebook: read, edit a cell, insert, delete, and the file still opens as valid nbformat 4. With Jupyter present, a run writes outputs. | S |
| G9 | **Fewer steps per change**:<br>- `edit_file` takes a list of edits across one or more files, applied all or none, with one combined diff.<br>- A `find_files` tool (glob, respecting .gitignore) lists matching paths.<br>- Both go in CORE_CODING. | Today each replacement is its own step and finding `**/*.test.ts` takes several `list_dir` calls: more steps and tokens than the baseline. | Tests: three edits across two files applied together; one that misses leaves both files unchanged. `find_files` respects a .gitignore with a negation line (C28). On the scripted task, step count drops. | S |
| G10 | **Language servers that can act**:<br>- `code_rename` (workspace edit through the approval for writes) and `code_actions` (quick fixes, organise imports).<br>- More servers found on PATH: clangd, jdtls, csharp-ls, intelephense, solargraph, lua-language-server.<br>- Doctor lines say which were found. | Four read-only languages today (`src/lsp.ts`). Renames by text search miss and over-match. | Tests with a fake LSP: a rename across three files lands as one change with Undo; a code action applies. A real typescript-language-server rename on a fixture repo. | M |
| G11 | **Web search on a fresh install**:<br>- Settings → Web search offers "Set up search on this computer": a SearXNG container where Docker or Podman is present, one consent, local only.<br>- A provider key (Brave's free tier, Tavily, Exa) is the second choice, and getting a key is **owner**.<br>- The setup guide says plainly which one is in use. | The F12 note: "a fresh install has no web search". Hermes and OpenClaw ship with search providers. | On a test PC with Docker, the button starts SearXNG and a `web_search` returns results. Without Docker the page offers the key route. No search runs until one is set. | M |
| G12 | **Review any pull request**:<br>- "Review <PR link>" (chat or `review_pr`) reads the diff, runs `review_code` and the security pass in a worktree, and shows findings as a card.<br>- Posting to GitHub is one button.<br>- Optional per watched repo: review each new PR when the webhook says it opened, posting only after the owner's OK (or on its own if he turns that on). | Codex `/review`, the Claude Code review action and Cursor Bugbot do this. Sara reviews only her own PRs. | On a fixture repo with a fake GitHub, a PR link gives a review card with file:line findings, and Post writes one review. The webhook path makes one card per new PR. | M |
| G13 | **Export, share and bring in a session**:<br>- "Export this chat" as Markdown or JSON with its steps, tool calls and outputs (secrets scrubbed; never for Never stored chats).<br>- Move-in also reads Claude Code and Codex session files (JSONL) as coding chats in a project. | Hermes imports from Claude Code, Codex and Cursor; OpenCode shares sessions. Moving work in or out of Sara is all-or-nothing today. | A test chat exports to both formats and the JSON imports back with the same messages and steps. A fixture Claude Code JSONL and a Codex session move in as a coding chat. | M |
| G14 | **More chat apps**:<br>- Release the Slack and Teams bridges (built, "unreleased") after a real try (**owner**: a Slack app and an Azure bot of his own).<br>- Add Mattermost and Google Chat as plugins, and a push-only ntfy channel for her notifications.<br>- SMS through the phone provider is **owner** (paid line). | Hermes lists about 25 channels and OpenClaw about 20. Slack and Teams are finished in the repo and nobody can use them. | Slack and Teams each pass one real two-way chat and an approval card. Mattermost and Google Chat pass the bridge tests with fakes. An ntfy notification arrives on a phone. | L |
| G15 | **A workspace on another machine**: a project's workspace can be an SSH server she already has (`src/tools/ssh.ts`) or a Docker host. File tools, `shell`, jobs and tests run there through the same approvals, with a clear "runs on <host>" chip. Cloud sandboxes (Modal, Daytona) stay out: they are paid. | Hermes runs its terminal on SSH and Docker backends, and Codex and Cursor run tasks remotely. Sara's SSH tools are separate from the coding workspace. | On a test SSH container, a coding chat reads, edits, runs tests and commits on the remote host, and the timeline's undo works there. | L |
| G16 | **Learn from a fix right away**: after a coding run where a skill's steps failed and she then found what works, she patches that skill (Saved/Changed skill line with Undo, as today) instead of waiting for repeats. | Hermes patches skills during use. Sara learns only from repeats (3 times on 2 days). | Test: a scripted run where a skill's step fails and a different step works ends with the skill's new version holding the working step, and Undo restores the old one. | S |
| G17 | **Viewer finish**: a workspace .html, .svg, .pdf or picture opens in the viewer from its file chip (HTML runs as T90 made documents do, sandboxed); PDF first-page thumbnails; audio checked in a browser. | T90 left these. A page she wrote into the repo should open with one click, like a made document. | In headless Chrome on a test Sara: an HTML file from the workspace opens sandboxed (no cookies, no API), a PDF shows a thumbnail, and an audio file plays. Widths 390 and 1280. | S |
| G18 | **Simple project hooks**: in a project's settings, "After each edit run …", "Before each commit run …" and "When she's done run …". The command runs through the normal command approval (Always allow works), and its output goes to her next step like the checks after edits. | Claude Code users set these in a settings file. In Sara the same needs a plugin. | Tests: an after-edit hook (a formatter) runs once per edit and its change is in the diff; a failing before-commit hook stops the commit and shows its output; nothing runs in Never stored or other people's chats. | S |

Not proposed: trajectory export for model training (Hermes batch runs): low value for this owner. Credential pools
(several keys for one provider): low value. Paid cloud sandboxes: against the no-paid-services rule. Linux computer use
is already C31, and the iPhone app is already F4.

## Sources

Hermes Agent (Nous Research), read 2026-11-29:
- [H] https://github.com/NousResearch/hermes-agent
- [H1] https://hermes-agent.nousresearch.com/docs/user-guide/features/vision
- [H2] https://hermes-agent.nousresearch.com/docs/user-guide/features/image-generation
- [H3] https://hermes-agent.nousresearch.com/docs/developer-guide/terminal-environment-plugin
- [H4] https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban
- [H5] https://hermes-agent.nousresearch.com/docs/user-guide/features/delegation
- [H6] https://hermes-agent.nousresearch.com/docs/user-guide/git-worktrees
- [H7] https://hermes-agent.nousresearch.com/docs/user-guide/checkpoints-and-rollback
- [H8] https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks
- [H9] https://hermes-agent.nousresearch.com/docs/user-guide/features/skills, https://hermes-agent.nousresearch.com/marketplace
- [H10] https://hermes-agent.nousresearch.com/docs/user-guide/features/curator
- [H11] https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp
- [H12] https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server
- [H13] https://hermes-agent.nousresearch.com/docs/user-guide/features/browser
- [H14] https://hermes-agent.nousresearch.com/docs/user-guide/features/web-search
- [H15] https://hermes-agent.nousresearch.com/docs/user-guide/features/memory, https://hermes-agent.nousresearch.com/docs/user-guide/features/memory-providers
- [H16] https://hermes-agent.nousresearch.com/docs/user-guide/features/cron
- [H17] https://hermes-agent.nousresearch.com/docs/user-guide/messaging
- [H18] https://hermes-agent.nousresearch.com/docs/user-guide/features/voice-mode
- [H19] https://hermes-agent.nousresearch.com/docs/user-guide/features/provider-routing, https://hermes-agent.nousresearch.com/docs/user-guide/features/fallback-providers, https://hermes-agent.nousresearch.com/docs/user-guide/features/credential-pools
- [H20] https://hermes-agent.nousresearch.com/docs/user-guide/features/acp
- [H21] https://hermes-agent.nousresearch.com/docs/user-guide/features/lsp
- [H22] https://hermes-agent.nousresearch.com/docs/user-guide/features/web-dashboard
- [H23] https://hermes-agent.nousresearch.com/docs/developer-guide/context-compression-and-caching
- [H24] https://hermes-agent.nousresearch.com/docs/user-guide/profiles
- [H25] https://hermes-agent.nousresearch.com/docs/getting-started/termux
- [H26] https://hermes-agent.nousresearch.com/docs/user-guide/import-from-other-agents, https://hermes-agent.nousresearch.com/docs/guides/migrate-from-openclaw
- [H27] https://hermes-agent.nousresearch.com/docs/user-guide/features/batch-processing

OpenClaw, read 2026-11-29 (index: https://docs.openclaw.ai/llms.txt):
- [O1] https://docs.openclaw.ai/nodes/images, https://docs.openclaw.ai/concepts/features
- [O2] https://docs.openclaw.ai/gateway/background-process
- [O3] https://docs.openclaw.ai/concepts/features (Lobster)
- [O4] https://docs.openclaw.ai/concepts/session-tool
- [O5] https://docs.openclaw.ai/automation/hooks
- [O6] https://docs.openclaw.ai/clawhub, https://docs.openclaw.ai/plugins/building-plugins
- [O7] https://docs.openclaw.ai/cli/browser
- [O8] https://docs.openclaw.ai/nodes
- [O9] https://docs.openclaw.ai/concepts/features
- [O10] https://docs.openclaw.ai/concepts/memory
- [O11] https://docs.openclaw.ai/automation/cron-jobs, https://docs.openclaw.ai/automation/cron-jobs/gmail
- [O12] https://docs.openclaw.ai/channels
- [O13] https://docs.openclaw.ai/nodes/talk.md, https://docs.openclaw.ai/nodes/voicewake.md
- [O14] https://docs.openclaw.ai/providers, https://docs.openclaw.ai/concepts/model-failover
- [O15] https://docs.openclaw.ai/gateway/sandboxing
- [O16] https://docs.openclaw.ai/gateway/remote, https://docs.openclaw.ai/start/multiplayer
- [O17] https://docs.openclaw.ai/cli/acp
- [O18] https://docs.openclaw.ai/concepts/usage-tracking
- [O19] https://docs.openclaw.ai/concepts/compaction

Mercury Agent (cosmicstack-labs):
- [M1] https://raw.githubusercontent.com/cosmicstack-labs/mercury-agent/main/README.md. The GitHub page timed out, so star
  count and release are not verified. A September 2026 review: https://wavespeed.ai/blog/ai-workflows/mercury-agent-technical-review/
- Other "Mercury" products, not used: Inception Labs Mercury / Mercury Coder (models), https://openrouter.ai/models/inception/mercury-coder;
  fredluz/mercury (a small Hermes Desktop fork), https://github.com/fredluz/mercury

Coding baseline (doc indexes; not re-fetched for this page):
- [B1] Claude Code: https://code.claude.com/docs
- [B2] OpenAI Codex: https://developers.openai.com/codex
- [B3] OpenCode: https://opencode.ai/docs
- [B4] Cline: https://docs.cline.bot; Roo Code: https://docs.roocode.com
- [B5] Aider: https://aider.chat/docs
- [B6] Cursor: https://docs.cursor.com

Sara docs named in brackets ([CHECKS.md], [PLUGINS.md] and so on) are in `docs/` of the repo.

Not verified:
- How far OpenClaw's Canvas/A2UI goes.
- That Hermes and OpenClaw have no git/PR review or worktrees. They were not found in the docs I read.
- Whether Sara's per-person export already covers a single chat with its steps (G13 assumes it does not).
