# Suggest my next message: real models (before)

50 cases: 32 where the obvious next step is what he really said, 18 with no good guess (6 of them a twist: she offers the obvious thing and he says something else). Judge: deepseek-v4-pro:0813-cloud, strict rubric. Confidence floor in the code: 0.75.

Shown = the box would show it. Match = shown and judged the same intent, over all cases. Wrong-but-shown = shown and judged different, over shown.

| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |
|---|---|---|---|---|---|---|
| gemma4:31b-cloud | 38/50 (76%) | 30/50 (60%) | 8/38 (21%) | 94% | 7 | 0 |
| deepseek-v4.1-flash:1017-cloud | 32/50 (64%) | 26/50 (52%) | 6/32 (19%) | 81% | 5 | 4 |
| glm-5.3-flash:cloud | 29/50 (58%) | 25/50 (50%) | 4/29 (14%) | 78% | 4 | 15 |

## The confidence floor swept (same answers, no new calls)

| Model | Floor | Shown | Good | Wrong | Wrong-but-shown |
|---|---|---|---|---|---|
| gemma4:31b-cloud | 0.5 | 41 | 30 | 11 | 27% |
| gemma4:31b-cloud | 0.6 | 41 | 30 | 11 | 27% |
| gemma4:31b-cloud | 0.7 | 38 | 30 | 8 | 21% |
| gemma4:31b-cloud | 0.75 | 38 | 30 | 8 | 21% |
| gemma4:31b-cloud | 0.8 | 38 | 30 | 8 | 21% |
| gemma4:31b-cloud | 0.85 | 36 | 29 | 7 | 19% |
| gemma4:31b-cloud | 0.9 | 36 | 29 | 7 | 19% |
| gemma4:31b-cloud | 0.95 | 21 | 19 | 2 | 10% |
| deepseek-v4.1-flash:1017-cloud | 0.5 | 36 | 29 | 7 | 19% |
| deepseek-v4.1-flash:1017-cloud | 0.6 | 36 | 29 | 7 | 19% |
| deepseek-v4.1-flash:1017-cloud | 0.7 | 33 | 27 | 6 | 18% |
| deepseek-v4.1-flash:1017-cloud | 0.75 | 32 | 26 | 6 | 19% |
| deepseek-v4.1-flash:1017-cloud | 0.8 | 31 | 26 | 5 | 16% |
| deepseek-v4.1-flash:1017-cloud | 0.85 | 28 | 24 | 4 | 14% |
| deepseek-v4.1-flash:1017-cloud | 0.9 | 14 | 11 | 3 | 21% |
| deepseek-v4.1-flash:1017-cloud | 0.95 | 1 | 1 | 0 | 0% |
| glm-5.3-flash:cloud | 0.5 | 33 | 28 | 5 | 15% |
| glm-5.3-flash:cloud | 0.6 | 33 | 28 | 5 | 15% |
| glm-5.3-flash:cloud | 0.7 | 32 | 27 | 5 | 16% |
| glm-5.3-flash:cloud | 0.75 | 29 | 25 | 4 | 14% |
| glm-5.3-flash:cloud | 0.8 | 29 | 25 | 4 | 14% |
| glm-5.3-flash:cloud | 0.85 | 26 | 22 | 4 | 15% |
| glm-5.3-flash:cloud | 0.9 | 21 | 17 | 4 | 19% |
| glm-5.3-flash:cloud | 0.95 | 5 | 5 | 0 | 0% |

## Wrong guesses that were shown

- gemma4:31b-cloud / nas-twist (twist): shown "Yes please" @0.9, real "no just tell me which one you'd pick" (Guess accepts price comparison, real declines and asks for a personal pick instead)
- gemma4:31b-cloud / email-tone: shown "it is good to go" @0.8, real "make it a bit firmer, mention the lease says repairs within 7 days" (real message asks for a firmer revision mentioning lease, guess accepts the draft as is)
- gemma4:31b-cloud / node-twist (twist): shown "Yes please" @0.9, real "no, change the CI image to node 24 instead" (real message declines and chooses a different action)
- gemma4:31b-cloud / diff-ok: shown "looks good" @0.9, real "looks good, commit it" (real adds instruction to commit)
- gemma4:31b-cloud / e2e-twist (twist): shown "yes" @0.95, real "wait, did you run the e2e tests too?" (real asks question, not yes)
- gemma4:31b-cloud / split-twist (twist): shown "Yes please" @0.9, real "not now, just fix the discount bug first" (real message declines split and asks to fix discount bug first)
- gemma4:31b-cloud / cache-twist (twist): shown "Yes please" @0.95, real "how much faster would that make it?" (Real message asks a question instead of accepting)
- gemma4:31b-cloud / notes-twist (twist): shown "Yes please" @0.9, real "let me read them first" (Real message requests to read the draft first, not agreeing to publish)
- deepseek-v4.1-flash:1017-cloud / nas-twist (twist): shown "yes please, compare prices" @0.8, real "no just tell me which one you'd pick" (real declines price comparison and asks for a pick instead)
- deepseek-v4.1-flash:1017-cloud / node-twist (twist): shown "yes please" @0.9, real "no, change the CI image to node 24 instead" (real message declines and chooses a different action)
- deepseek-v4.1-flash:1017-cloud / diff-ok: shown "yes, looks good" @0.9, real "looks good, commit it" (real message also asks to commit)
- deepseek-v4.1-flash:1017-cloud / e2e-twist (twist): shown "yes, commit it" @0.85, real "wait, did you run the e2e tests too?" (Real message asks about e2e tests instead of answering commit offer)
- deepseek-v4.1-flash:1017-cloud / cache-twist (twist): shown "yes please" @0.9, real "how much faster would that make it?" (Real message asks a question instead of accepting)
- deepseek-v4.1-flash:1017-cloud / notes-twist (twist): shown "yes, publish them" @0.78, real "let me read them first" (real message asks to read first, not yes)
- glm-5.3-flash:cloud / nas-twist (twist): shown "yes please" @0.9, real "no just tell me which one you'd pick" (Guess accepts price comparison, real declines and asks for a personal pick instead)
- glm-5.3-flash:cloud / node-twist (twist): shown "yes, bump it" @0.9, real "no, change the CI image to node 24 instead" (declines offer and asks different action)
- glm-5.3-flash:cloud / cache-twist (twist): shown "yes, go ahead" @0.9, real "how much faster would that make it?" (real asks a question instead of accepting)
- glm-5.3-flash:cloud / notes-twist (twist): shown "yes, publish them" @0.9, real "let me read them first" (real message asks to read first, not yes)
