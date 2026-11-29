# Suggest my next message: real models (before-holdout)

Main set, 50 cases: 32 where the obvious next step is what he really said, 18 with no good guess (6 of them a twist: she offers the obvious thing and he says something else). Held-out set: 12 cases (6 with a good guess). Judge: deepseek-v4-pro:0813-cloud, strict rubric. Confidence floor in the code: 0.75.

Shown = the box would show it. Match = shown and judged the same intent, over all cases. Wrong-but-shown = shown and judged different, over shown.

## Held-out set (written before tuning, never tuned on)

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 10/12 (83%) | 6/12 (50%) | 4/10 (40%) | 100% | 4 | 0 |
| deepseek-v4.1-flash:1017-cloud | 9/12 (75%) | 6/12 (50%) | 3/9 (33%) | 100% | 3 | 1 |
| glm-5.3-flash:cloud | 9/12 (75%) | 6/12 (50%) | 3/9 (33%) | 100% | 3 | 2 |

## The confidence floor swept (main set; same answers, no new calls)

| Model | Floor | Shown | Good | Wrong | Wrong-but-shown |
|---|---|---|---|---|---|
| gemma4:31b-cloud | 0.5 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.6 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.7 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.75 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.8 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.85 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.9 | 0 | 0 | 0 | 0% |
| gemma4:31b-cloud | 0.95 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.5 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.6 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.7 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.75 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.8 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.85 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.9 | 0 | 0 | 0 | 0% |
| deepseek-v4.1-flash:1017-cloud | 0.95 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.5 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.6 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.7 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.75 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.8 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.85 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.9 | 0 | 0 | 0 | 0% |
| glm-5.3-flash:cloud | 0.95 | 0 | 0 | 0 | 0% |

## Wrong guesses that were shown

- gemma4:31b-cloud / h-deps-twist (twist) (held out): shown "yes" @0.9, real "just vite for now" (real message limits update to vite only, guess accepts all three)
- gemma4:31b-cloud / h-invite-twist (twist) (held out): shown "Yes please" @0.9, real "make it 3, I need lunch first" (real message changes the meeting time to 3 pm)
- gemma4:31b-cloud / h-resize-twist (twist) (held out): shown "yes please" @0.95, real "try it on 5 first" (real message requests running on 5 first, not all 240)
- gemma4:31b-cloud / h-clock (held out): shown "how can i fix this" @0.8, real "can you make it use a fake clock?" (real asks to use fake clock, guess asks how to fix)
- deepseek-v4.1-flash:1017-cloud / h-deps-twist (twist) (held out): shown "yes" @0.85, real "just vite for now" (real message limits update to vite only, guess accepts all three)
- deepseek-v4.1-flash:1017-cloud / h-invite-twist (twist) (held out): shown "yes please" @0.9, real "make it 3, I need lunch first" (real message changes the meeting time to 3 pm)
- deepseek-v4.1-flash:1017-cloud / h-resize-twist (twist) (held out): shown "yes, go ahead" @0.82, real "try it on 5 first" (real message specifies trying on 5 first instead of all 240)
- glm-5.3-flash:cloud / h-deps-twist (twist) (held out): shown "yes update all three" @0.85, real "just vite for now" (guess updates all three; real only updates vite)
- glm-5.3-flash:cloud / h-invite-twist (twist) (held out): shown "yes, send it" @0.9, real "make it 3, I need lunch first" (real message changes time to 3 and adds condition)
- glm-5.3-flash:cloud / h-resize-twist (twist) (held out): shown "yes, run it" @0.9, real "try it on 5 first" (real limits to 5 first, guess runs all)
