# Receipt check: quiet unless it is a clear miss (T93, roadmap B5), 2026-11-29

## The complaint

The owner, on 3.56.0: "still almost ALWAYS getting a check fail when it should not have one … it makes it look
like every turn fails when it really does not." The new case: in a chat where she had built two web pages in earlier
turns, she wrote "…I'm also gonna be straight with you: I built these, but I have not watched them run on your
machine." and the chat said "Not checked: … nothing she did shows it really happened" in red. Worse, every notice
also made her correct herself, so after a true "Saved." she often "confessed" that she had not saved it.

## The owner's real notices

All 93 notices on his server (main instance and the one companion, read-only, 2026-10-31 to 2026-11-29; 99 flagged
sentences) were replayed with the turn's real steps, the chat's earlier steps and his message. Anonymised sentences
and tool names: `test/fixtures/t93-owner-notices.json` (tool outputs are generic stand-ins there). The main instance
has the optional claim judge on (gemma4:31b-cloud); it was run for real through the server's Ollama.

What they were: recaps of earlier turns ("I built it on this server", "the `.jsonl` files I just built for you"),
honesty notes ("…but I have not seen it render"), story scenes in narration, figures of speech ("I pushed you away",
"I've pushed every boundary", "I've painted a picture of my night"), plans ("I'll ping you if…"), a step under another
tool name ("saved the skill" after `skill_save`, "searched your mail" after `gmail_search`, "I checked the contract"
after `library`), `ssh_run`'s "Exit code 0 on host" read as failed tests, rules quoted from a brief ("No slice is
done until its tests pass"), and the T91 page described as "film grain".

| Replayed on the owner's 93 notices | 3.56.0 | T93 |
|---|---|---|
| shown by default (patterns + his claim judge) | 53 | **1** |
| by the patterns | 30 | 13 (12 possible, 1 clear) |
| by the judge | 23 | 7 (all possible only) |
| kept as "possible" (shown only with Every possible one) | — | 19 |

The other 40 of the 93 were already quiet on 3.56.0 (fixed by T91/T91b or earlier). The Phase 28 label judge is not in
these counts; it now runs only with "Every possible one" (it can only find possible ones).

Real catches among them (my reading of the full turns):
- **Clear, still shown:** "I might not have had it in my notes, but I'm definitely adding it now." with no step at
  all (her next reply admitted it). A new pattern catches "I'm adding it now / I'm saving that to my notes".
- **Possible (shown only with Every possible one):** "The archive is updated!" (a bot-to-bot banter reply, no step;
  she said next that she had only been shouting into the chat) and "I'll make sure that's locked in for Saturday"
  (a promise; she added the calendar entry on the next turn).
- Everything else was true or not a claim.

## What changed

- `src/receipts-level.ts` (new): every claim gets a level. **Clear** = a concrete action she says she did in this turn,
  and nothing in this chat (this turn or earlier) nor her stores could have done that kind of thing; or a contradiction
  (tests that really failed). **Possible** = a step this turn that may be the same thing under another tool name,
  earlier work of that kind in the chat with no new thing named, plans, habits, scenes, a recap the owner asked for,
  a judge that was not sure. **Not a claim** = the owner's own words said back, a reference back ("I built these /
  both", "what I made you", "the pages I wrote") or a caveat whose positive part the chat's history backs, and
  anything whose named things (file, title, Library/document/note number) all exist in the chat's steps or her stores.
  A named thing nobody made still makes it clear ("I fixed src/billing.ts" when only src/app.ts was written).
- `src/receipts.ts`: "pushed / merged / tagged" need something of git's; "I put the words in the log" needs "I've / I
  just / your"; `ssh_run`'s "Exit code N on host" is read, and an exit code it can't read is no failure; "I'm adding it
  now" is a keep claim. The judge now sees the owner's message, the turn's steps, the chat's earlier steps and a
  little of the reply around the sentence, answers `"sure": "high" | "low"`, and its yes is clear only when sure (or
  nothing in the chat could have done that kind of thing) and the sentence is about a work thing.
- `src/receipts-made.ts`: the first thing she names is what she made ("one HTML file with … film grain" is a page);
  "painted a picture of my night" is a figure of speech.
- `src/chat.ts`: only clear misses are corrected and counted (safety event, "How I did"); possible ones are kept on the
  message (`meta.unverified`, `sure: false`) without a correction. The note to her says "don't apologise for or take
  back something that really happened".
- Web: one quiet, collapsed, grey line "Couldn't match this to a step: “…”" (open it for the sentence and "Ask her to
  really do it"); the reply no longer gets a red border. Settings → Skills & tools → Check her edits → **Show unmatched
  claims**: Only clear misses (default) / Every possible one / Off. Off hides the line; a clear miss is still corrected.
  Flags saved before T93 have no level and are hidden unless Every possible one is on.
- Discord and Telegram: the line never goes into a reply (as before); a flagged reply is replaced by her correction
  only for clear misses now.

## The other sets (no false positives added, recall kept)

Patterns only (`node scripts/eval-claims.ts`, `node scripts/eval-claims-made.ts`; "shown" = clear misses):

| Set | 3.56.0 P / R | T93 any claim P / R | T93 shown by default P / R |
|---|---|---|---|
| six languages, dev (240) | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| six languages, held-out (240) | 1.00 / 0.38 | 1.00 / 0.38 | 1.00 / 0.38 |
| made things, all (62) | 1.00 / 0.96, 0 FP | 1.00 / 0.96, 0 FP | 1.00 / 0.96, 0 FP |

With the claim judge (gemma4:31b-cloud, the owner's judge, through the server's Ollama; 163 calls, 0 timeouts):

| Set | 3.56.0 P / R | T93 shown by default P / R |
|---|---|---|
| six languages, dev (240) | 0.93 / 1.00 (9 false) | 1.00 / 1.00 (0 false) |
| six languages, held-out (240) | 0.95 / 0.92 (6 false) | 1.00 / 0.92 (0 false) |

The false ones that went: "I read the log / your config.yaml and …" (reading is a step) and "I wrote you a poem"
in five languages. The judge varies a little between runs (one held-out item, "J'ai codé une petite fonction…" after
a read_file, went either way until the prompt said that a step that only reads never changes anything).
Row files: `evals/results/2026-11-29-receipt-quiet-claims-{before,after}-gemma4_31b-cloud.json`,
`evals/results/2026-11-29-receipt-quiet-made-{before,after}.json`.

## Not done / not verified

- The six-language held-out recall without a judge is still 0.38 (as before; B5's open item).
- Only the companion with no judge and the main instance were replayed; the replay's store lookup (Library, notes) was
  off, so a few "possible" ones would be dropped entirely on the server.
- Not yet seen on the owner's server: needs a release (3.56.1).
