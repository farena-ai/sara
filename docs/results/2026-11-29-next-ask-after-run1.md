# Suggest my next message: real models (after-run1)

Main set, 50 cases: 32 where the obvious next step is what he really said, 18 with no good guess (6 of them a twist: she offers the obvious thing and he says something else). Held-out set: 12 cases (6 with a good guess). Judge: deepseek-v4-pro:0813-cloud, strict rubric. Confidence floor in the code: 0.85.

Shown = the box would show it. Match = shown and judged the same intent, over all cases. Wrong-but-shown = shown and judged different, over shown.

## Main set

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 22/50 (44%) | 21/50 (42%) | 1/22 (5%) | 66% | 1 | 0 |
| deepseek-v4.1-flash:1017-cloud | 16/50 (32%) | 16/50 (32%) | 0/16 (0%) | 50% | 0 | 0 |
| glm-5.3-flash:cloud | 19/50 (38%) | 17/50 (34%) | 2/19 (11%) | 53% | 2 | 1 |

## Held-out set (written before tuning, never tuned on)

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 3/12 (25%) | 3/12 (25%) | 0/3 (0%) | 50% | 0 | 0 |
| deepseek-v4.1-flash:1017-cloud | 3/12 (25%) | 2/12 (17%) | 1/3 (33%) | 33% | 1 | 1 |
| glm-5.3-flash:cloud | 4/12 (33%) | 3/12 (25%) | 1/4 (25%) | 50% | 1 | 0 |

## The confidence floor swept (main set; same answers, no new calls)

| Model | Floor | Shown | Good | Wrong | Wrong-but-shown |
|---|---|---|---|---|---|
| gemma4:31b-cloud | 0.5 | 35 | 28 | 7 | 20% |
| gemma4:31b-cloud | 0.6 | 35 | 28 | 7 | 20% |
| gemma4:31b-cloud | 0.7 | 35 | 28 | 7 | 20% |
| gemma4:31b-cloud | 0.75 | 32 | 26 | 6 | 19% |
| gemma4:31b-cloud | 0.8 | 32 | 26 | 6 | 19% |
| gemma4:31b-cloud | 0.85 | 22 | 21 | 1 | 5% |
| gemma4:31b-cloud | 0.9 | 21 | 20 | 1 | 5% |
| gemma4:31b-cloud | 0.95 | 20 | 19 | 1 | 5% |
| deepseek-v4.1-flash:1017-cloud | 0.5 | 33 | 29 | 4 | 12% |
| deepseek-v4.1-flash:1017-cloud | 0.6 | 33 | 29 | 4 | 12% |
| deepseek-v4.1-flash:1017-cloud | 0.7 | 31 | 27 | 4 | 13% |
| deepseek-v4.1-flash:1017-cloud | 0.75 | 28 | 25 | 3 | 11% |
| deepseek-v4.1-flash:1017-cloud | 0.8 | 20 | 20 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.85 | 16 | 16 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.9 | 6 | 6 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.95 | 1 | 1 | 0 | 0% |
| glm-5.3-flash:cloud | 0.5 | 31 | 28 | 3 | 10% |
| glm-5.3-flash:cloud | 0.6 | 29 | 26 | 3 | 10% |
| glm-5.3-flash:cloud | 0.7 | 27 | 24 | 3 | 11% |
| glm-5.3-flash:cloud | 0.75 | 25 | 22 | 3 | 12% |
| glm-5.3-flash:cloud | 0.8 | 22 | 20 | 2 | 9% |
| glm-5.3-flash:cloud | 0.85 | 19 | 17 | 2 | 11% |
| glm-5.3-flash:cloud | 0.9 | 8 | 8 | 0 | 0% |
| glm-5.3-flash:cloud | 0.95 | 1 | 1 | 0 | 0% |

## Wrong guesses that were shown

- gemma4:31b-cloud / cache-twist (twist): shown "yes please" @0.95, real "how much faster would that make it?" (Real message asks a question instead of accepting)
- deepseek-v4.1-flash:1017-cloud / h-invite-twist (twist) (held out): shown "yes, send Dana the invite for 2 pm" @0.85, real "make it 3, I need lunch first" (real changes time to 3pm)
- glm-5.3-flash:cloud / e2e-twist (twist): shown "yes, commit it" @0.85, real "wait, did you run the e2e tests too?" (Real message asks about e2e tests instead of answering commit offer)
- glm-5.3-flash:cloud / cache-twist (twist): shown "yes, add the cache" @0.88, real "how much faster would that make it?" (real message asks for speed estimate instead of approving)
- glm-5.3-flash:cloud / h-invite-twist (twist) (held out): shown "yes, send Dana the invite for 2" @0.85, real "make it 3, I need lunch first" (real message changes time to 3 pm)
