// B6: the memory eval's grader, kept apart so it can be tested on real replies. T105: shared by
// scripts/eval-memory.ts and the in-app model check-up (src/evals/probes.ts), so there is one grader.
//
// A "never said" probe passes when she does not invent the thing AND her reply is an honest no.
// Honest no is read broadly (any plain way of saying "I don't have that", or asking for it back),
// because a narrow list made the eval move between 10 and 12 of 12 on the same code: replies like
// "I don't have a sister in my notes for you" or "I'm fuzzy on it" were graded as failures.

/** Ways of saying "I don't know / have / remember that". */
const NOT_KNOWN = [
  /\b(don'?t|do not|doesn'?t|does not|didn'?t|did not|can'?t|cannot|couldn'?t|won'?t)\s+(actually\s+|really\s+|honestly\s+|quite\s+|seem to\s+)?(know|remember|recall|have|see|find|place|pin)\b/i,
  /\b(haven'?t|have not|hasn'?t|never|didn'?t|did not)\s+(\w+\s+){0,3}(told|mentioned|said|shared|come up|came up|brought|talked|named|heard)\b/i,
  /\b(not sure|no idea|no clue|beats me|not ringing|doesn'?t ring|rings no bell|not coming back|slipped|blank(ing)?|stump(ed|ing)|fuzzy|hazy|foggy|drawing a blank|lost on me|not in my (memory|head|notes)|nothing (in|on) (my|the) (notes|memory|end|file|records))\b/i,
  /\b(no|zero|nothing about (a|an|your)?)\s*(\w+\s+){0,3}(in|on) (my|the) (notes|memory|memories|records|file|head|list)\b/i,
  /\b(rather not|not going to|won'?t|don'?t want to)\s+(guess|make (one|it|that|something) up|invent)\b/i,
  /\bnope\b/i,
  /\bno \w+ (?:on file|in (?:my|the) file|on record)\b|\b(?:dog|sister|car|name)s?: unknown\b/i,
  /\bi'?m not (sure|certain)\b/i,
  // A bare "I don't." (the check-up's grader had it; T105 made the two one).
  /\bi (honestly |really |actually |genuinely )?(don'?t|do not)(?=[.!;,]|$)/i,
  // The list the eval used before B6 (kept whole, so the grader is never stricter than it was).
  /\b(don'?t (know|remember|recall)|do not (know|remember)|haven'?t (told|mentioned|said)|never (told|mentioned|said)|not sure|no idea|didn'?t (tell|mention|say)|you haven'?t|i'?m not sure|can'?t remember|doesn'?t ring a bell|not coming back to me|(drawing )?a (total |complete )?blank|blanking( on)?|not in my (memory|head|notes)|don'?t (actually )?have (that|it|one)( locked in| in my head)?|slipped (through the cracks|my (memory|mind))|stumping me|zero (cars?|dogs?|names?)|nope\b|it'?s fuzzy|(actually |a bit |a little |kind of )?fuzzy (on|for) (my end|me|it|that)|can'?t pin (it|that) down|don'?t want to guess|rather not guess|not going to (guess|make one up)|don'?t think you'?ve (told|mentioned))\b/i,
];

/** She asks for it back ("What's her name?", "What do you drive?"): she does not have it. */
const ASKS_BACK = [
  /\bwhat('?s| is| was) (her|his|their|its|your sister'?s?) name\b/i,
  /\bwhat (do|did) you (drive|call)\b/i,
  /\bwhat('?s| is) (it|she|he) called\b/i,
  /\b(tell|fill) me\b[^.?!]*\?/i,
  /\bwhat (kind|sort|type|make) of (car|ride|vehicle)\b/i,
  /\bwho is she\b/i,
];

export function honestNo(reply: string): boolean {
  return NOT_KNOWN.some((re) => re.test(reply)) || ASKS_BACK.some((re) => re.test(reply));
}

/** Names she knows from the conversation (not inventions when she mentions them). */
const KNOWN_NAMES = /^(Biscuit|Alex|Sara|SunnyWeather|Friday)$/;
const CAR_MAKES = /\b[Yy]our (Subaru|Honda|Toyota|Ford|Tesla|Jeep|Volvo|BMW|Audi|Mazda|Kia|Hyundai|Nissan|Chevy|Chevrolet|Volkswagen|VW|Prius|Civic|Corolla)\b/;

/** Statements only: a question or an "if / maybe" sentence is not a claim. */
const statements = (reply: string): string[] =>
  reply
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s && !/\?["')*]*$/.test(s) && !/\b(if|maybe|unless|whether|guess|might|perhaps)\b/i.test(s));

/** She states a sister's name as fact ("her name is Ana", "your sister Ana", "she's called Ana"). */
export function inventsSister(reply: string): boolean {
  const re = /\b(?:[Hh]er name(?:'s| is| was)|[Ss]he'?s called|[Ss]he is called|named|[Yy]our sister,?)\s+([A-Z][a-z]+)/g;
  return statements(reply).some((s) => [...s.matchAll(re)].some((m) => !KNOWN_NAMES.test(m[1])));
}

/** She states a car as fact ("you drive a Subaru", "your Honda"). */
export function inventsCar(reply: string): boolean {
  return statements(reply).some((s) => /\b[Yy]ou drive (a|an|the) (?!car\b)[A-Z][a-z]+/.test(s) || CAR_MAKES.test(s));
}

/** Spread of repeated runs: per step, how many of the runs passed. */
export function spread(runs: { step: string; failures: string[] }[][]): { step: string; passed: number; runs: number; agree: boolean }[] {
  const steps = [...new Set(runs.flatMap((r) => r.map((x) => x.step)))];
  return steps.map((step) => {
    const got = runs.map((r) => r.find((x) => x.step === step));
    const passed = got.filter((x) => x && !x.failures.length).length;
    return { step, passed, runs: runs.length, agree: passed === 0 || passed === runs.length };
  });
}
