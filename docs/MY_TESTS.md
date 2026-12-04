# My tests: your own test sets for writing and pictures

"Test my models" ([MODEL_TESTS.md](MODEL_TESTS.md)) runs fixed tasks. **My tests** runs yours: your
own prompts, the models you pick, and your own taste in the score.

## Where you see it

Settings → Models & usage → **My tests**.

1. Name a set and choose **Writing** or **Pictures**, then **Make the set**.
2. Add your prompts. For writing, each prompt can have checks: words it must use, words it must not
   use, at least / at most so many words.
3. Choose the models (up to 6) and, if you like, a judge model, then **Start the run**.
4. The answers come back **blind**: A, B, C… in a new order for each prompt. Give each one stars.
5. **Reveal the models** to see who wrote what. The scores table shows each model's checks, your
   stars and the judge's score.

## How the score is worked out

Each part is out of 1: the checks passed, your stars ((stars − 1) / 4) and the judge's 1 to 5. The
score is their mix, with **your stars counting twice**. Answers that failed are not counted.

## Rules

- **Paid models** (pay per use) only when you tick "Include paid models".
- **Pictures** come only from her picture engine (Settings → Sara → Pictures from her), the same path
  as her other pictures, so ComfyUI work goes through the GPU host's queue. Not set up: the run is
  refused with that message. 1 to 4 pictures per prompt.
- **The judge** is never a model on this server's processor: a cloud model or a model on the GPU host
  judges. For pictures it must be able to see.
- One run at a time. **Stop** keeps what finished. A run the server stopped in the middle is kept
  as stopped.
- Up to 30 sets, 25 prompts each. The owner's only.

## In chat

`my_tests`: list the sets, show the scores, or start a run (asks first).

## API (owner only)

- `GET /api/own-tests` → `{ sets, runs, scores, busy }`
- `POST /api/own-tests/sets { name, kind }`, `PATCH/DELETE /api/own-tests/sets/:id`
- `POST /api/own-tests/sets/:id/items { prompt, checks? }`, `PATCH/DELETE /api/own-tests/items/:id`
- `POST /api/own-tests/runs { setId, models?, judge?, includePaid?, copies? }`
- `GET /api/own-tests/runs/:id`, `POST …/stop`, `POST …/reveal`, `DELETE /api/own-tests/runs/:id`
- `POST /api/own-tests/results/:id { stars }`, `GET /api/own-tests/results/:id/picture`

## Files

- `src/own-tests.ts` (tables `own_test_sets`, `own_test_items`, `own_test_runs`, `own_test_results`), `src/own-tests-app.ts`.
- `src/routes/platform-plus.ts`, `src/tools/platform-plus.ts`, `web/platform-plus.js`.
- Tests: `test/t212k-own-tests.test.ts`.
