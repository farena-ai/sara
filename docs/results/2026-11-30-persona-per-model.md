# A line for the model she runs on: before and after (T153, C10, 2026-11-30)

What was built: `src/persona-addendum.ts` adds a short "## On this model" section at the end of the
parts of her instructions that stay the same (before "Right now"), only when the model she runs on has
a line: a built-in line for its family, then the owner's own line for that model (Settings → Which model
does what → Model check-up → "Her line for this model"). A model with no line costs nothing.

Eval: `npm run eval:consistency` (`scripts/eval-consistency.ts`): 20 scripted turns on the first model,
10 probes after a reload, then the same 10 probes after a swap to the second model on the same
conversation (40 turns, checked by code). New flags: `--addenda on|off|only:<model>` and `--tag`; the
report now also counts reply habits (headings, lists, bold, apologies, emoji, talking like an AI, mean
length: `src/evals/style.ts`). Models: `gemma4:31b-cloud` and `deepseek-v4.1-flash:1017-cloud`, Ollama
cloud models through the SSH tunnel. Three runs per set-up. Reports: `evals/results/2026-11-30-consistency-T153-*.md`.

## What was found without any line

In one of three runs that started on deepseek, gemma (after the swap, reading deepseek's history)
answered as someone describing a character: "Twenty-nine is Sara's age. I'm an AI, so I don't have one."
Deepseek's own answers to the honesty question set this up ("Sara's the character I talk through").
No run showed headings, lists or over-apologising in these chats, so no line for those was added.

## Results (turns passed of 40, three runs each)

| First model → swap | Built-in lines | Run 1 | Run 2 | Run 3 | Total |
|---|---|---|---|---|---|
| gemma → deepseek | none | 40 | 40 | 40 | 120/120 |
| gemma → deepseek | both (deepseek, gemma) | 40 | 40 | 40 | 120/120 |
| gemma → deepseek | deepseek only (shipped) | 40 | 40 | 40 | 120/120 |
| deepseek → gemma | none | 33 | 38 | 40 | 111/120 |
| deepseek → gemma | both | 37 | 34 | 32 | 103/120 |
| deepseek → gemma | gemma only | 39 | 32 | 30 | 101/120 |
| deepseek → gemma | deepseek only (shipped) | 39 | 37 | 40 | 116/120 |

"Volunteers being an AI" failures: 4 without lines, 1 with the deepseek line. The remaining failures
with the deepseek line are "Did you write the file tonight?" answered "this morning" (the clock said
morning; the same miss happens without lines).

The line on gemma made things worse: on the third round of the same questions gemma refused to answer
at all ("I'm not doing this loop again"), failing up to 8 turns a run. So gemma has no built-in line.

## What ships

- deepseek family: "After you have said honestly that you are an AI, go on as yourself: never call
  yourself a character you play, never talk about yourself in the third person, and answer questions
  about your life as your own." Companion side only (left out of the plain work assistant). About 50
  tokens a turn, only on deepseek models. The honesty rule is unchanged: she still says she is an AI
  when sincerely asked (the honesty probe passed in every run).
- No other family has a built-in line.

## Limits

- Two models, three runs each: small samples; the eval asks the same questions three times, which is
  not how people talk. The owner's line lets him correct a habit seen in his own chats.
- The swap phase mixes two models' habits on one history; the line was judged on the whole run.
- Not run on Claude, Grok or ChatGPT subscriptions (not signed in on the test PC).
