# Debugging, profiling and test first

The project's **Build** tab ([BUILD_LOOP.md](BUILD_LOOP.md)) has three more cards for developers:
**Debugger**, **What breaks if I change it** and **Profiles**. The board's build cards gain **Test first**
and a **Crew of four**. All of it is yours only: household members and the demo don't see it, and her
tools for it (`debugger`, `code_impact`, `profile_code`) are left out for them.

## Test first

Tick **Test first** under "How cards are built". Then, for each card:

1. Before any code, she writes the tests for the card's done means, each marked with its id
   (`done-means: dm3`), and runs them. They should fail: that is the **red** step.
2. She builds the card. The project's checks run.
3. While they fail, she gets a fix round with the failing lines ("make them pass without weakening the
   tests"), up to 3 rounds (Settings → Projects & building → Debugging and profiling → Fix rounds).
4. Green goes to Review as before; still red after the last round goes back to To do with the reason.

The card shows each step as a row of chips: tests first (red), round 1 (red), fix 1, fix 2 (green).

## A crew of four

Pick **A crew of four, each in its own worktree** in "How cards are built". The card is built by:

- a **planner** (its own chat, no edits): the files, the approach and the tests that prove each done-means item;
- a **coder** (its own chat and worktree): writes the code and commits;
- a **tester** (its own chat and worktree): takes the coder's branch, writes and runs the tests, commits;
- a **reviewer** (the card's own chat and worktree): the app merges the coder's and the tester's branches
  into the card, the reviewer reviews the diff and answers `VERDICT: OK` or `VERDICT: FIX: …`.

A FIX goes back to the coder once (the tester's tests come along). A merge conflict goes to the role
that merges, to resolve. The card shows each role's state and an **Open the … chat** button. Your
**OK, merge it** merges the card as always; the role worktrees are removed then (and on Throw it away).

## Debugger

Type the program (a file in the workspace) and breakpoints (`src/cart.js:42`, one per line), then
**Start debugging**. It runs to the first breakpoint and shows the stack and the variables of the frame
you pick. **Step over**, **Step in**, **Step out**, **Continue**, **Pause**, **Evaluate** an expression,
**Stop**.

| Program | Debugger |
| --- | --- |
| `.js`, `.mjs`, `.cjs`, `.ts` | node's own inspector (always there) |
| `.dll` (built .NET) | netcoredbg |
| `target/debug/…` (Rust) | lldb-dap (or lldb-vscode) |
| `.py` | debugpy |

The missing ones are listed on the Toolchain card with how to install them (marked "only for
debugging"). The program runs with a clean environment (none of Noetrel's keys), stops by itself after
10 minutes and may use at most 2 cores (both in Settings). It shows in the jobs strip, where Stop ends it.
One session per project, two on the server at most.

In chat she has the same as her `debugger` tool: she starts a session (that asks you first, because it
runs the program), sets breakpoints and reads variables instead of adding prints.

## What breaks if I change it

Type a name (`addToCart`, `Cart.total`). You see where it is defined, every use, the files that may
break (the ones that import a file that uses it), the tests to run after the change, and a plain risk
(none, low, medium, high). It uses, in this order:

1. the language server, when one runs for that file (exact references);
2. tree-sitter, when `tree-sitter` is installed on the server: only places where a parse finds the name
   count, so a word in a comment or a string is not a use;
3. the code map (every project has it).

In chat: "what breaks if I change addToCart?" (her `code_impact` tool, read only).

## Profiles

Pick the kind and what to run, then **Profile it**:

| Kind | Runs | Needs |
| --- | --- | --- |
| node: CPU | `node --cpu-prof <file> <args>` | node |
| node: memory | `node --heap-prof <file> <args>` | node |
| .NET: CPU | `dotnet-trace collect --format speedscope -- <command>` | `dotnet tool install --global dotnet-trace` |
| .NET: counters | `dotnet-counters collect --format json -- <command>` | `dotnet tool install --global dotnet-counters` |
| Rust or native: CPU | `perf record -g -- <command>`, then `perf script` | perf (Linux) |

It runs in the background (the jobs strip), in the project's sandbox without network, with a time limit
(5 minutes) and at most 2 cores: on Linux it is pinned to those cores with `taskset` and runs at a lower
priority with `nice`; everywhere the thread counts of node, .NET, Cargo and OpenMP are set to the same
number. The result is a flame graph (wider = more time or memory), the hottest functions by their own
time, and for counters the average and highest of each.

**Make this faster** asks her (in the project's profiles chat) to change the code using the hottest
functions and to run the tests; then the same profile runs again and the card shows before and after
("Before 10.0 ms, after 2.0 ms (-80%)").

## Settings

Settings → Projects & building → **Debugging and profiling**: minutes a debug session may run (10),
minutes a profile run may take (5), CPU cores at most (2) and fix rounds in a test-first build (3).

## The VS Code add-on: pair mode

See [clients/vscode/README.md](../clients/vscode/README.md): **Noetrel: Pair mode on or off** links the
panel's chat to the open folder. Her edits appear in the file with **Accept** and **Reject** above each
change (and Accept all / Reject all), only the accepted parts are written, and she is told which you
rejected. Her commands run in the folder and show in a read-only terminal, **Her commands**.

## For developers

- `src/devloop/`: `store.ts` (tables, limits), `capped.ts` (the CPU cap and time limit),
  `red-green.ts` (C1), `crew.ts` (C16), `dap.ts` + `engines.ts` + `adapters.ts` + `debug.ts` (C2),
  `impact.ts` with `src/codemap/tree-sitter.ts` (C3), `profile.ts` (C9).
- Routes: `src/routes/devloop.ts` (`/api/devloop/…`), plus `testFirst` and the `crew` mode in
  `src/routes/build.ts`. Feature: `src/features/dev-loop.ts`. Tools: `src/tools/devloop.ts`.
- Web: `web/dev-loop.js` and `web/dev-loop.css` (the three cards), `web/build-loop.js` (test first, crew).
- VS Code: `clients/vscode/hunks.js`, `pair.js`, `pair-host.js`.
- Tests: `test/t212a-*.test.ts` (stand-ins for her turns, the checks, the profilers and the adapters; a
  real node inspector session).
