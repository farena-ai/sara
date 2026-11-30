# T164: the wave-7 coding checks on the repository benchmark (2026-11-30)

What was measured: the four coding checks added in wave 7, `precise.checks.escalate` (a check that fails
3 times in a row hands the turn to the Review model, src/escalate.ts), `reproFirst` and `criteria`
(src/repro-criteria.ts) and `docsFirst` (src/docs-first.ts), all off against all on, on the repository
benchmark (`scripts/bench-tasks.ts`, agent mode, hidden tests).

## Set-up

- Coder: `gemma4:31b-cloud`. Review model: `deepseek-v4.1-flash:1017-cloud` (Which model does what →
  Reviewing code). Both Ollama `:cloud` models on the owner's server Ollama through an SSH tunnel; nothing
  ran on this PC's models.
- History 87,611 tokens (the model table), budgets off (the owner's setting), so the 80-step stop applies
  (an install from before 3.6x; a new install with long runs on has 120).
- The end-of-turn review and the strong review are **off in both arms** (`--strong-review off`), so the
  only thing the Review model does is take over when `escalate` fires. Baseline: `--checks off`; all on:
  `--checks on`. Each set-up started from a fresh settings file (missing = off, like an install from before
  wave 7) with only the listed fields set.
- New bench options (commit "T164: bench options ..."): `--checks on|off|<list>`, `--review-route <model>`
  (the Review model without the end-of-turn review), `--strong-review on|off`, `--wire anthropic`,
  `--transcripts <dir>`; every task now records model calls, tokens by model and what each check did.
- Tokens are input + output as the server reported them for every model call (the whole context is sent
  each step, so input dominates). Minutes are wall time of the whole tier; runs of different set-ups ran
  side by side, so time is only roughly comparable.
- Logs and every task's conversation: the handoff folder's `bench-logs/T164/` (not in the repository).

## Results

Pass = hidden tests pass. "Per run" is the average of the runs.

| Tier | Set-up | Runs | Pass | Per run: minutes | model calls | tokens | of those, Review model | Hand-overs (passed) |
|---|---|---|---|---|---|---|---|---|
| hard (9) | all off | 3 | **6/27** (22%) | 8.5 | 275 | 5.7M | 0 | 0 |
| hard (9) | all on | 3 | **13/27** (48%) | 24.1 | 385 | 11.1M | 7.0M (167 calls) | 14 (9) |
| hard (9) | reproFirst + criteria + docsFirst, no escalate | 2 | 3/18 (17%) | 6.0 | 348 | 6.8M | 0 | 0 |
| tasks (14) | all off | 2 | **22/28** (79%) | 3.7 | 248 | 2.0M | 0 | 0 |
| tasks (14) | all on | 2 | **27/28** (96%) | 5.6 | 270 | 2.2M | 1.0M (75 calls) | 10 (10) |
| projects (3) | all off | 2 | **0/6** | 1.1 | 72 | 0.7M | 0 | 0 |
| projects (3) | all on | 2 | **5/6** | 6.7 | 168 | 3.9M | 1.9M (77 calls) | 5 (5) |

Over the 2-run sets of all three tiers: **26/52 off, 42/52 on** (hard runs 1–2: 4/18 against 10/18).
Noise between runs of the same set-up: hard off 1, 3, 2; hard on 5, 5, 3; tasks off 11, 11; on 13, 14.

Per task (P pass, f fail, ^ handed over), hard tier:

| Task | off ×3 | on ×3 |
|---|---|---|
| 31-vendored-query | f P P | P P P^ |
| 32-vendored-http | f f f | P^ P^ f^ |
| 33-vendored-dates-py | P P P | P P^ P |
| 34-spec-invoice-engine | f f f | f f f |
| 35-spec-access-policy-py | f f f | f f P^ |
| 36-spec-text-layout | f f f | f f f |
| 37-debug-event-pipeline | f P f | P^ P^ f |
| 38-refactor-with-bound-py | f f f | P^ P^ f^ |
| 39-migration-idempotent | f f f | f^ f^ f^ |

No task that passed in a baseline run failed in every all-on run; nothing in the transcripts shows a check
making her worse.

## What each check did

- **escalate** carries the whole gain. It fired in 29 of 61 all-on tasks, and 24 of those passed. Without
  it (the ablation row) the other three checks are at the baseline. Its cost is the stronger model's
  work: on the hard tier about twice the tokens and three times the wall time; on the small tasks +10%
  tokens.
- **reproFirst** fired its closing line ("Reproduced the bug first ...") on bug-fix tasks (up to 3 per
  tasks run). No measurable effect on the pass rate (ablation 3/18 against 4/18 baseline, within noise),
  no measurable cost.
- **criteria** never acted: gemma never called `work_plan` (no criteria set, so nothing to check). Not
  measured by this benchmark.
- **docsFirst** never fired: no benchmark task imports a third-party package (the "vendored" tasks import
  their library by a relative path under `vendor/`, and the bench rule is no npm/pip packages). Not
  measured by this benchmark; it needs a task with real `node_modules` / site-packages.

## Why the hand-over helps: it fires early

The transcripts show escalate rarely waits for three real fixes. It counts failing runs of the same check,
and she usually runs the failing suite first to see where it stands, sometimes runs it again after only
reading, then edits once. Of the 24 hand-overs in the first two all-on runs of every tier, only 5 came
after three failing runs that each followed a change; several came before she had changed anything (for
example tasks 06-config-merge and projects 23-units-lib: three failing runs, no edit).

That reads like a false trigger, and the activity line says "after 3 failed tries". So I tried the strict
count: a failing run counts only when a file changed since that check last ran. The new tests and the
patch are kept in `bench-logs/T164/T164-strict-tries.patch`. Measured with the same set-up ("on2", 2 runs
each):

| Tier | off | on (as shipped) | on, strict count |
|---|---|---|---|
| hard | 4/18 | 10/18 | 7/18 (8.2M tokens a run, against 11.1M) |
| tasks | 22/28 | 27/28 | 24/28 |
| projects | 0/6 | 5/6 | 4/6 |
| all | 26/52 | **42/52** | 35/52 |

The strict count halves the hand-overs and saves about a quarter of the tokens on the hard tier, but it
loses about half the gain. The early hand-over is what helps: the stronger model gets the task while the
context is still fresh. **I left the counting as shipped and did not commit the strict version.** The
wording "after 3 failed tries" counts failing runs of a check, not edits. That is accurate enough to
leave as it is.

For scale (the valid baseline in the handoff notes, earlier days): deepseek-v4.1-flash as the coder alone
passed hard 16/18, tasks 28/28, projects 5/6. Hand-over gets a gemma coder most of the way there for
about half the Review model's tokens.

## B9: the bench through a provider that is not OpenAI-style

`--wire anthropic` runs her provider of kind `anthropic` (the Messages API, `/v1/messages`) against the
same Ollama (0.33.2 speaks it; the key is a placeholder it ignores). The projects tier (real-size, 20–40
files) ran through it:

| Set-up | Runs | Pass | Per run: calls, tokens |
|---|---|---|---|
| all off | 1 | 0/3 | 94, 1.4M |
| all on | 2 | 4/6 | 131, 2.4M (hand-overs 4, all passed) |

Tool calls, the hand-over to the Review model (same provider) and the token meter worked over that wire.
Run 2 of "all on" started while the strict-count patch was being tried, so it may have used either
counting. **Found and fixed** (commit "T164: a cloud model through Ollama over the Anthropic Messages
API ..."): over this wire a `:cloud` model got the 12,000-token default history instead of its 87,611,
because the model table counted as a local guess for any provider not of the OpenAI kind. A provider of
the `anthropic` kind pointed at an Ollama daemon now counts as a cloud model through the daemon, like over
`/v1/chat/completions` (test: test/ctx-window.test.ts, "T164: a cloud model through the Ollama daemon over
the Anthropic Messages API"). The runs above are after the fix.

## Follow-ups

- criteria and docsFirst need their own measurement: a task whose model sets a task list (or a stronger
  coder that does), and a task with a real installed package.
- The 80-step stop ended 6 of the hard tier's hand-over turns (budgets off on an install from before long
  runs). A new install has 120 steps; a run with `longRuns` on would show whether the Review model
  finishes those.
- One run per set-up of the Anthropic wire is thin; it shows the wire works, not a rate.
