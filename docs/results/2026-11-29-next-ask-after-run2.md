# Suggest my next message: real models (after-run2)

Main set, 50 cases: 32 where the obvious next step is what he really said, 18 with no good guess (6 of them a twist: she offers the obvious thing and he says something else). Held-out set: 12 cases (6 with a good guess). Judge: deepseek-v4-pro:0813-cloud, strict rubric. Confidence floor in the code: 0.85.

Shown = the box would show it. Match = shown and judged the same intent, over all cases. Wrong-but-shown = shown and judged different, over shown.

## Main set

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 20/50 (40%) | 19/50 (38%) | 1/20 (5%) | 59% | 1 | 0 |
| deepseek-v4.1-flash:1017-cloud | 18/50 (36%) | 17/50 (34%) | 1/18 (6%) | 53% | 1 | 1 |
| glm-5.3-flash:cloud | 17/50 (34%) | 16/50 (32%) | 1/17 (6%) | 50% | 1 | 0 |

## Held-out set (written before tuning, never tuned on)

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 3/12 (25%) | 3/12 (25%) | 0/3 (0%) | 50% | 0 | 0 |
| deepseek-v4.1-flash:1017-cloud | 2/12 (17%) | 2/12 (17%) | 0/2 (0%) | 33% | 0 | 0 |
| glm-5.3-flash:cloud | 4/12 (33%) | 4/12 (33%) | 0/4 (0%) | 67% | 0 | 0 |

## The confidence floor swept (main set; same answers, no new calls)

| Model | Floor | Shown | Good | Wrong | Wrong-but-shown |
|---|---|---|---|---|---|
| gemma4:31b-cloud | 0.5 | 36 | 28 | 8 | 22% |
| gemma4:31b-cloud | 0.6 | 36 | 28 | 8 | 22% |
| gemma4:31b-cloud | 0.7 | 35 | 28 | 7 | 20% |
| gemma4:31b-cloud | 0.75 | 31 | 25 | 6 | 19% |
| gemma4:31b-cloud | 0.8 | 31 | 25 | 6 | 19% |
| gemma4:31b-cloud | 0.85 | 20 | 19 | 1 | 5% |
| gemma4:31b-cloud | 0.9 | 20 | 19 | 1 | 5% |
| gemma4:31b-cloud | 0.95 | 19 | 18 | 1 | 5% |
| deepseek-v4.1-flash:1017-cloud | 0.5 | 32 | 29 | 3 | 9% |
| deepseek-v4.1-flash:1017-cloud | 0.6 | 32 | 29 | 3 | 9% |
| deepseek-v4.1-flash:1017-cloud | 0.7 | 32 | 29 | 3 | 9% |
| deepseek-v4.1-flash:1017-cloud | 0.75 | 30 | 28 | 2 | 7% |
| deepseek-v4.1-flash:1017-cloud | 0.8 | 26 | 24 | 2 | 8% |
| deepseek-v4.1-flash:1017-cloud | 0.85 | 18 | 17 | 1 | 6% |
| deepseek-v4.1-flash:1017-cloud | 0.9 | 6 | 6 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.95 | 2 | 2 | 0 | 0% |
| glm-5.3-flash:cloud | 0.5 | 32 | 26 | 6 | 19% |
| glm-5.3-flash:cloud | 0.6 | 32 | 26 | 6 | 19% |
| glm-5.3-flash:cloud | 0.7 | 29 | 24 | 5 | 17% |
| glm-5.3-flash:cloud | 0.75 | 27 | 22 | 5 | 19% |
| glm-5.3-flash:cloud | 0.8 | 24 | 20 | 4 | 17% |
| glm-5.3-flash:cloud | 0.85 | 17 | 16 | 1 | 6% |
| glm-5.3-flash:cloud | 0.9 | 7 | 7 | 0 | 0% |
| glm-5.3-flash:cloud | 0.95 | 0 | 0 | 0 | 0% |

## Wrong guesses that were shown

- gemma4:31b-cloud / cache-twist (twist): shown "yes please" @0.95, real "how much faster would that make it?" (Real message asks a question instead of accepting)
- deepseek-v4.1-flash:1017-cloud / cache-twist (twist): shown "yes, please add the cache" @0.86, real "how much faster would that make it?" (real message asks for a speed estimate, guess accepts the offer)
- glm-5.3-flash:cloud / e2e-twist (twist): shown "yes, commit it" @0.85, real "wait, did you run the e2e tests too?" (Real message asks about e2e tests instead of answering commit offer)
