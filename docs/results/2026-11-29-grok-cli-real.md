# Grok CLI for real (T86, 2026-11-29)

Track F item 12 (docs/ROADMAP_AFTER_3.42.md). 3.53's Grok work had only been tested against a fake
Grok CLI. This pass was meant to run real turns on the owner's Grok subscription. **It could not:
the Grok CLI on the test PC is not signed in.** What was checked for real, what was fixed, and what
still waits are below.

## What the real CLI showed

| Check | Grok CLI 1.0.25 (test PC) | Grok CLI 1.0.70 (owner's server version) |
|---|---|---|
| Signed in? | No: `grok models` says "You are not authenticated"; the last sign-in in its log is from 2026-09-15, no `auth.json` anywhere | Same (it reads the same `~/.grok`) |
| Sara's flags accepted (`--tools ''`, `--disallowed-tools`, `--deny`, `--disable-web-search`, `--no-subagents`, `--no-plan`) | Yes; no check of the names, no warning | Yes; it checks every `--disallowed-tools` name and warns on stderr about names that are no tool there, never fatal |
| Names in Sara's list that are no tool | (not checked by this version) | `write_file`, `edit_notebook`, `delete_file`, `video_gen`, `memory_search`, `memory_get`, `session_search` (kept: they may be tools in 1.0.25) |
| Not signed in: output | an init line with no tools, then `{"type":"result","subtype":"error_during_execution","is_error":true,"errors":["Not signed in. ..."]}`, the same words on stderr | the same |
| Real turns with her tools, steps, time, use_tool without search_tool | **not run** (not signed in) | **not run** |

The 1.0.70 binary was taken from npm (`@xai-official/grok@1.0.70`, platform package) and run from a
private folder. Its own documentation (extracted on first start) and its name check were used to
find the tools it added: the hashline file tools (`hashline_read`, `hashline_edit`,
`hashline_grep`), `apply_patch`, `view_image`, `workflow`, `wait_tasks`, `send_feedback`,
`reference_to_video`, the sandbox access tools (`get_access`, `request_access`) and the names its
"daemon route" shows (`Shell`, `StrReplace`, `EditNotebook`, `Delete`, `Write`, `ReadLints`,
`SwitchMode`, `AskQuestion`, `CreatePlan`, `GenerateImage`, `Task`, `WebSearch`, `WebFetch`, ...).
The names Sara's own tools go through are never in the list: `search_tool`, `use_tool`, and on the
daemon route `CallMcpTool`, `GetMcpTools`, `FetchMcpResource`, `ListMcpResources`.
`--disable-web-search` removes only Grok's own web search and fetch (its docs: "Drop the web_search
tool for this process"); Sara's tools are MCP tools and are not named by it. Sara already passed it
whenever "Let Grok search the web itself" is off, and still does.

## Fixed

1. **The deny list is right for both versions** (src/grok-search.ts): the 1.0.70 tools above added,
   the MCP way kept out of it.
2. **A warning was taken for a refusal**: after any failed run, 1.0.70's stderr warning (it contains
   "--disallowed-tools") switched the deny list off for good. Only a real refusal does now
   (`refusedDenyList`).
3. **Long chats could not start on Windows**: Sara hands Grok her instructions and the conversation
   so far as one argument (`--system-prompt-override`; the CLI has no file option for it). Windows
   allows about 32,000 characters per command line, so a chat past that failed with
   "spawn ENAMETOOLONG" (seen in a test on this PC). When it is too long now, the conversation so
   far goes into the prompt file first, then the rest of her instructions (`fitGrokPrompt`; Linux
   allows about 128 KB per argument, the limit used is 110 KB). A test turn's instructions are about
   14,000 characters before any conversation.
4. **Grok's own memory and background workflows are off** (`GROK_MEMORY=0`, `GROK_WORKFLOWS=0`):
   its memory would keep notes of her chats outside Sara.
5. The fake CLI (test/fixtures/fake-grok.ts) now speaks the real shapes: the full init line, the
   not-signed-in answer (`FAKE_GROK_SIGNED_OUT=1`) and 1.0.70's name check and warning
   (`FAKE_GROK_VERSION=1.0.70`). Tests: test/t86-grok-cli-versions.test.ts.

## Not done (needs a signed-in Grok)

- Part 1, real tool turns: `node scripts/probe-grok-tools.ts --run --grok-home <folder> [--bin <grok>]`
  (new) runs three tool turns with the 3.52 arguments and with 3.53's and prints the debug line of
  each CLI run (steps, search_tool and use_tool counts, her calls, its own tools used anyway, time).
  It was run end to end against both CLI versions and stopped at "Grok isn't signed in".
  `--grok-home` must be a folder of its own with a copy of a signed-in `.grok/auth.json`, never a
  real home: Sara writes her bridge into that folder's `.grok/config.toml` and removes other MCP
  servers there.
- Part 2, `node scripts/eval-grok-search.ts --run`: not run. A fresh install has **no web search
  set up** (`settings.search` is empty, so her `web_search` tool and the web part of "Look it up
  first" are off). The free path for Sara's side is a SearXNG of one's own
  (`--search searxng --search-url <url>`); none runs on this PC (no Docker). Brave, Tavily and
  Ollama's web search all need a key and were not configured.
- Part 3, "Let Grok search the web itself" end to end (sources named, taint, Look it up first):
  covered only by the fake-CLI and turn tests (test/f12-grok-search-turn.test.ts, all pass).

## Recommendation

**Keep "Let Grok search the web itself" off by default.** Nothing about Grok's own search has been
seen on a real run yet: not its sources, not its speed against Sara's search, not whether 1.0.70's
search results arrive in the `server_tool_use` / `web_search_tool_result` shape Sara reads. Turn it
on by default only after the 15-question eval has been run and graded.
