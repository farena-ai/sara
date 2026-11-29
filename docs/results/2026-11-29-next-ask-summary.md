# Suggest my next message: real models, before and after tuning (T83, 2026-11-29)

Eval: `scripts/eval-next-ask.ts` (not run by itself). Each case goes through the real code path
(`suggestNextAsk`: gating, prompt, quick route, parsing, confidence floor, safety checks). A second cloud
model (deepseek-v4-pro:0813-cloud) judges each guess against the person's real next message with a strict
rubric: "same" only if sending the guess would make her do exactly the same next thing.

Cases: a main set of 50 (32 where the obvious answer is what the person really said, 18 with no good
guess: 10 where her reply was finished and he went somewhere new, 6 twists where she offered the obvious
thing and he said something else, 2 where he had to act or rewrite himself) and a held-out set of 12
(6 good, 3 twists, 3 with no good guess) written before any tuning and never tuned on.

- Shown: the box would show a guess.
- Match: shown and judged the same intent, over all cases.
- Wrong-but-shown: shown and judged different, over shown. Target: under 10%.

Predictors ran on Ollama cloud models through a tunnel to the server's Ollama (read-only). The Claude
Code CLI (`--claude haiku`) and the Grok CLI could not be run: neither is signed in on this PC (the Claude
CLI says its sign-in expired). Nothing paid was used.

## Before (3.53 code: floor 0.75, 120 tokens, the original prompt)

| Model | Set | Shown | Match | Wrong-but-shown | Errors |
|---|---|---|---|---|---|
| gemma4:31b-cloud | main 50 | 38 | 30 (60%) | 8/38 (21%) | 0 |
| deepseek-v4.1-flash:1017-cloud | main 50 | 32 | 26 (52%) | 6/32 (19%) | 4 |
| glm-5.3-flash:cloud | main 50 | 29 | 25 (50%) | 4/29 (14%) | 15 |
| gemma4:31b-cloud | held-out 12 | 10 | 6 | 4/10 (40%) | 0 |
| deepseek-v4.1-flash:1017-cloud | held-out 12 | 9 | 6 | 3/9 (33%) | 1 |
| glm-5.3-flash:cloud | held-out 12 | 9 | 6 | 3/9 (33%) | 2 |

"Errors" were mostly models that think first and spent all 120 tokens thinking (no words came back).
Every twist was shown as "Yes please" at 0.85 to 0.95; on finished answers gemma offered "thanks".

## After (floor 0.85, 1,200 tokens, no call unless her reply ends with a question or an offer, new prompt)

Two full runs (main + held-out, 62 cases each):

| Model | Run | Main: shown / match / wrong | Held-out: shown / match / wrong | All 62: wrong-but-shown |
|---|---|---|---|---|
| gemma4:31b-cloud | 1 | 22 / 21 / 1 | 3 / 3 / 0 | 1/25 (4%) |
| gemma4:31b-cloud | 2 | 20 / 19 / 1 | 3 / 3 / 0 | 1/23 (4%) |
| deepseek-v4.1-flash:1017-cloud | 1 | 16 / 16 / 0 | 3 / 2 / 1 | 1/19 (5%) |
| deepseek-v4.1-flash:1017-cloud | 2 | 18 / 17 / 1 | 2 / 2 / 0 | 1/20 (5%) |
| glm-5.3-flash:cloud | 1 | 19 / 17 / 2 | 4 / 3 / 1 | 3/23 (13%) |
| glm-5.3-flash:cloud | 2 | 17 / 16 / 1 | 4 / 4 / 0 | 1/21 (5%) |

Both runs together: gemma 2 wrong of 48 shown (4%), deepseek 2 of 39 (5%), glm 4 of 44 (9%).
Every wrong guess left is a twist (for example "Want me to add a cache?" answered with "how much faster
would that make it?"), which no guess can know.

The price: fewer good guesses shown. On the main set gemma's good guesses went from 30 to 19-21 of 50, deepseek
from 26 to 16-17, glm from 25 to 16-17 (about 60% of the 32 guessable cases, was 80-94%). The floor sweep
(in each run's file) shows why 0.85: at 0.8 gemma shows 32 with 6 wrong (19%); at 0.9 deepseek and glm show
only 6-8.

## What changed in src/next-ask.ts

1. No model call when the end of her reply has no question mark and no offer ("want me to", "shall I",
   "let me know if", ...). Before, every guess made on a finished answer was wrong.
2. `maxTokens` 120 to 1,200: thinking models now finish (errors went from 15 of 50 to 0-1 for glm).
3. Prompt: a wrong guess is worse than none; lists the endings where people often say something else
   (asked to do or check something themselves, an offer off the request, publish/send/delete/run on
   everything before seeing it, commit work only partly checked, a plan they may want only part of, a
   careful person would ask first); asks for the most likely "other" reply before the guess, and for
   confidence as the share of people who would send it; the guess names the action ("yes, run the
   whole suite", not "yes").
4. Floor 0.75 to 0.85.

Files: `2026-11-29-next-ask-before.md`, `-before-holdout.md`, `-after-run1.md`, `-after-run2.md` and their
`next-ask-*.json` (every case, raw guess, confidence and verdict).
