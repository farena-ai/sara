# A2 / A3: Claude on a subscription, for real (2026-11-29, T85)

Claude Code CLI 2.1.282 on the build computer.

## Result: not run, the CLI is not signed in

| Check | Result |
|---|---|
| `claude auth status` (clean environment) | `loggedIn: false`, `authMethod: none` |
| Saved sign-in | present, but its renewal had expired on 2026-11-23 |
| One probe call (`claude -p`, stream-json, `--model sonnet --effort low`) | refused: "Failed to authenticate: OAuth session expired and could not be refreshed" |
| Model turns used | 0 (the probe never reached a model) |

So none of the A2 checks (`eval:tools` through Claude, Quick and Thorough chats, "low" for background work,
thinking between tool steps, the cache split, the refusal fallback) or the A3 check (`--json-schema` for the
security review) could be run.

## What the probe still showed

- The CLI reports an API failure as a `result` line with `is_error: true` but `subtype: "success"`
  (and `terminal_reason: "api_error"`); its words also come as an `assistant` text block with
  `error: "authentication_failed"`. Sara already treats `is_error` as the failure and never shows that block
  as her answer; a test now replays this exact output (`test/fixtures/claude-cli/auth-expired.jsonl`).
- "Failed to authenticate" is now read as a sign-in problem on its own (before, only the "session expired"
  part of this message matched).
- `--setting-sources ''` still loads Claude Code's built-in commands and skills (listed in `system/init`).
  Sara's private home means none of the owner's own are there; nothing to fix.
- `claude --help` lists `--json-schema <schema>` and `--effort` with `low, medium, high, xhigh, max`.

## Built since (tested against the fake CLI only)

- `eval:tools --via claude` (or `--via grok`) asks for each case's first move through the CLI, with Sara's own
  provider code (tools over the MCP bridge). The first batch of calls is the move; the program is then
  stopped, so no tool runs.
- The Claude CLI provider passes `--json-schema` when `claude --help` lists it. The answer is then the result
  line's `structured_output` (the words around it are dropped); without one, the words are the answer, and an
  older CLI gets no schema at all (the security review reads JSON out of the words, as before). A CLI that
  refuses the schema is asked without it from then on. Both shapes are guesses from the published SDK until the
  rerun: check `structured_output` in a real result line first.

## To run it

After the owner signs in (`claude`, then `/login`):

```
npm run eval:tools -- --via claude --model sonnet --cli-home "$USERPROFILE" --only <8-12 case ids>
```

`--cli-home` points the program at the home folder where it is signed in. Or, without it, sign in with a
`claude setup-token` token: `EVAL_CLAUDE_TOKEN=<token> npm run eval:tools -- --via claude --model sonnet --only ...`.
Then the chats (Quick, Thorough), background work, thinking, cache split, refusal fallback and the security
review in a test Sara on port 7988 with the token pasted in Settings → Subscriptions.
