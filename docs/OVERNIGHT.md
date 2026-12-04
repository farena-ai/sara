# Overnight runs and the morning report

Long jobs (a full build, the whole test suite, a data job, a long script) can run overnight, one step
at a time, with a CPU cap, hard stops and a report in the morning.

## Where you see it

Sidebar → **Runs and approvals** (after Projects) → **Overnight**:

- each run with its steps, where it is, why it stopped, what it cost, and **Stop**, **Resume now**,
  **Resume tonight** and **Remove**;
- **New overnight run**: a name, one command per line (up to 12), the workspace, "Start now, not in
  my quiet hours", "Stop at the first failed step" and a cost limit for this run;
- **Limits**: processor cores (2 by default), pause above this processor use (90 %), the cost limit
  per run ($5) and the morning report time (07:00).

The **Morning report** tab shows the last report; earlier ones fold out below it.

## How a run works

1. It waits for your quiet hours (Settings → Her life) unless you chose "Start now".
2. Each step runs as a background job in the run's chat (the jobs strip, its job card, Stop), with a
   time limit (60 minutes by default, at most 120), pinned to the allowed cores at a low priority
   (Linux: `taskset` and `nice`; every OS: thread caps for Rust, .NET, libuv, OpenMP and make).
3. **Checkpoints**: after each step its result is saved (done, exit code, last lines). A run that
   stopped for any reason resumes from the next step not done; a done step never runs again.
4. **Hard stops**: three checks in a row above the processor limit, or model spending since the run
   started above its cost limit, stop the step and pause the run with the reason.
5. A failed step pauses the run (unless "Stop at the first failed step" is off: then the next step
   runs).
6. After a restart, a run that was running waits, paused, for your **Resume**. It never resumes by
   itself.
7. Only one overnight step runs at a time on the server.

## The morning report

Once a day, after the report time, one note says what ran: each run, its steps, why it stopped, what
it cost and what is next, plus the picture batches that ended. A morning with nothing to say gets
no report. It is kept on the page and sent as one notification.

## In chat

- `overnight_run`: she makes a run ("run the tests and the build tonight"). It always asks first,
  with the commands on the card.
- `overnight_runs`: the runs and the last report; stop one; resume one (asks first).

## API (owner only; members 403, the demo 404)

- `GET /api/overnight` → `{ runs, reports, limits }`
- `POST /api/overnight` `{ title?, workspace?, steps: [{ label?, command, minutes? }], now?, stopOnFail?, maxUsd? }`
- `POST /api/overnight/:id/stop`, `POST /api/overnight/:id/resume { now? }`, `DELETE /api/overnight/:id`
- The limits are the owner setting `overnight` (`PUT /api/settings { overnight: { cores, cpuStopPct, maxUsd, reportAt } }`).

## Files

- `src/overnight.ts` (tables `overnight_runs`, `overnight_reports`), `src/overnight-app.ts` (per space, the reminder tick).
- `src/routes/platform-plus.ts`, `src/tools/platform-plus.ts`, `web/runhub.js`.
- Tests: `test/t212k-overnight.test.ts`.
