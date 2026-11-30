# Headless runs: `sara-chat run`

`sara-chat run` gives Sara one task on the folder you are in and exits when she is done, without
asking anything. It is for scripts, git hooks and CI. It uses the same link as editors and
`sara-chat code`: her file tools and commands run **on this computer, in this folder**; her memory,
personality and the conversation stay on your Noetrel server. Nothing is copied into the server's
workspaces.

```sh
sara-chat run "Fix the failing test in add.js" --dir . --json --allow shell,edits
echo $?
```

## Options

| Option | What it does |
|---|---|
| `--dir <folder>` | The folder she works on (default: the one you are in). |
| `--json` | One JSON event per line on stdout (below). Without it, her reply goes to stdout and her steps to stderr. |
| `--allow <tools>` | What may run without a question: tool names (`shell`, `write_file`, `edit_file`, `web_fetch`…), comma separated or repeated; `edits` means `write_file` and `edit_file`. Reading, listing and searching files never need it. |
| `--server <name>` | One of your saved servers (`sara-chat servers`). |

Anything she wants to do that is not in `--allow` and would need your OK stops the run (exit 2).
Nothing is allowed by default. Your approval settings on the server still apply: a tool set to
*Never* stays never. `.env` files, keys and credentials are never read or written.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done, and the checks passed. |
| 1 | Checks failed (below). |
| 2 | Stopped for an approval: something not in `--allow` needed your OK. |
| 3 | Could not run: not signed in, server not reachable, no task, the folder is missing, or the AI disclosure not accepted yet. |
| 130 | Stopped with Ctrl+C. |

The checks of a run, from what really happened (her tool receipts), not from what she says:

- the last test run (`npm test`, `node --test`, `pytest`, `go test`, `cargo test`…) exited with 0,
  and its own summary shows no failing tests (so `npm test; echo done` can't hide a failure);
- no file changed after the last test run;
- if she changed files and the folder has a `test` script in `package.json`, the tests ran;
- no claim in her reply lacks a receipt from her tools (the receipt check);
- no errors left by the server's type checks, and the turn did not end with an error.

A question that changes nothing and runs no tests passes.

## JSON events

One object per line. The fields are stable; new fields may be added.

```json
{"type":"start","conversation":"…","dir":"/home/me/app","server":"sara.example.com","allow":["shell","write_file","edit_file"]}
{"type":"tool_call","step":1,"id":"c1","name":"read_file","summary":"read add.js","args":{"path":"add.js"}}
{"type":"ran_here","id":"c1","name":"read_file","ok":true}
{"type":"tool_result","id":"c1","name":"read_file","status":"ok","output":"1| export const add = (a, b) => a - b;"}
{"type":"approval","id":"c2","name":"edit_file","summary":"Edit add.js","answer":"allowed","where":"local"}
{"type":"approval","id":"c3","name":"shell","summary":"$ node --test","answer":"allowed","where":"card"}
{"type":"notice","text":"…"}
{"type":"reply","text":"Fixed add(); the test passes now."}
{"type":"checks","passed":true,"problems":[],"claims":0,"filesChanged":["add.js"],"tests":{"runs":1,"lastExit":0,"afterLastChange":true}}
{"type":"end","exit":0,"reason":"done","conversation":"…"}
```

- `tool_call.step` counts her tool calls in the run.
- `ran_here`: the call ran on this computer (`ok: false`: it failed or was refused here).
- `tool_result.output` is cut at 4,000 characters; a command's output starts with
  `[exit code N, 1.2s, in the local terminal]`.
- `approval.answer` is `allowed` or `stopped`; `where` is `card` (her approval card on the
  server) or `local` (a write or command checked here).
- `end.reason` is `done`, `checks_failed`, `approval` (with `approval: {name, summary}`),
  `could_not_run` (with `message`) or `cancelled`.

## Signing in

On the computer that runs it, either sign in once as that user (`sara-chat login
https://your-server-address`, approve the code in Settings → Devices and sign-in), or set
`SARA_URL` and `SARA_TOKEN` (a device token from such a sign-in; signing that device out in
Settings ends it). Accept the AI disclosure once in the app or with `sara-chat` before the first
headless run. Runs use the owner's account; household members can't use this.

## GitHub Actions on a self-hosted runner

This example runs on **your own runner** (no paid CI). Put it in your project as
`.github/workflows/sara.yml` only if you want it; nothing in Noetrel's own repository runs it.
`SARA_URL` is a repository variable and `SARA_TOKEN` a repository secret. The old `sara` command, the
`farena-ai/sara` repository address and the `ghcr.io/farena-ai/sara` image keep working.

```yaml
name: Sara fixes failing tests
on:
  workflow_dispatch:
    inputs:
      task:
        description: What Sara should do
        required: true
        default: Run the tests and fix what fails.

permissions:
  contents: read

jobs:
  sara:
    runs-on: self-hosted
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - name: Get the sara-chat client
        uses: actions/checkout@v4
        with:
          repository: farena-ai/noetrel
          path: .sara-client
          sparse-checkout: clients/cli
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - name: Sara works on the checkout
        id: sara
        env:
          SARA_URL: ${{ vars.SARA_URL }}
          SARA_TOKEN: ${{ secrets.SARA_TOKEN }}
          TASK: ${{ inputs.task }}
        run: node .sara-client/clients/cli/sara.ts run "$TASK" --dir . --json --allow shell,edits | tee sara-run.jsonl
        shell: bash
      - name: Keep her events
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: sara-run
          path: sara-run.jsonl
```

`set -o pipefail` is on in GitHub's `bash` shell, so the step fails with her exit code (1 checks
failed, 2 stopped for an approval). Her changes stay in the runner's checkout; add your own step
to commit them or open a pull request if you want that.
