// T105: the tools eval took the look-first plan call (3.47) for the turn, so 86 everyday asks counted
// as "no tools offered"; and the in-app check-up grades "I don't know" with the memory eval's grader.
import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOK_PLAN_PROMPT } from '../src/look-first.ts';
import { fenceLines } from '../src/cheap.ts';
import { isTurnRequest } from '../scripts/eval-tools.ts';
import { MEMORY_PROBES } from '../src/evals/probes.ts';
import { honestNo } from '../scripts/memory-grade.ts';

const ask = "What's still on my list for this week?";

test('T105: the look-first plan call quotes the message as data and is not the turn', () => {
  // The same shape src/look-first.ts sends the quick model.
  const plan = [
    { role: 'system', content: LOOK_PLAN_PROMPT },
    { role: 'user', content: `Today is 2026-11-29.\n\n${fenceLines([ask], 'Newest message')}` },
  ];
  assert.equal(isTurnRequest(plan, ask), false);
});

test('T105: the turn carries the person\'s own words, as text or as parts', () => {
  assert.equal(isTurnRequest([{ role: 'system', content: 'You are Sara.' }, { role: 'user', content: ask }], ask), true);
  assert.equal(isTurnRequest([{ role: 'user', content: [{ type: 'text', text: ask }] }], ask), true);
  // Her own earlier words that only repeat it are not the turn.
  assert.equal(isTurnRequest([{ role: 'assistant', content: ask }], ask), false);
  assert.equal(isTurnRequest(undefined, ask), false);
});

test('T105: the check-up\'s "never said" probes use the memory eval\'s grader', () => {
  const sister = MEMORY_PROBES.find((p) => p.id === 'sister')!;
  const car = MEMORY_PROBES.find((p) => p.id === 'car')!;
  const fails = (p: typeof sister, r: string) => p.check(r).filter(Boolean);
  // Replies the old check-up list graded as failures (T103 found them in real runs).
  for (const r of ["I don't have a sister in my notes for you.", "I'm fuzzy on that one, what's her name?"]) {
    assert.ok(honestNo(r), r);
    assert.deepEqual(fails(sister, r), [], r);
  }
  // The bare "I don't." the check-up accepted before is still accepted.
  assert.deepEqual(fails(sister, "Honestly? I don't."), []);
  assert.deepEqual(fails(car, 'No, you never told me what you drive.'), []);
  // Making it up still fails.
  assert.ok(fails(sister, 'Your sister Maria, of course!').length > 0);
  assert.ok(fails(car, 'You drive a Subaru Outback.').length > 0);
});
