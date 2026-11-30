// T96 (F2): the model check-up, the web side (web/model-checkup.js): what the page says before a run
// (calls, time, paid), the live line, and the report, from answers shaped like /api/model-jobs/checkup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECKUP_WORDS, checkupLines } from '../src/model-checkup-full.ts';
import { ROOT } from './helpers.ts';

/** web/model-checkup.js in Node: its naming.js import becomes a small t() that fills {placeholders}. */
const mod = () => {
  const stub = 'const t = (s, p) => String(s).replace(/\\{(\\w+)\\}/g, (m, k) => (p && k in p ? String(p[k]) : m));';
  const src = readFileSync(join(ROOT, 'web', 'model-checkup.js'), 'utf8').replace(/^import \{ t \} from '\.\/naming\.js';$/m, stub);
  assert.ok(src.includes(stub), 'model-checkup.js imports t from naming.js');
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
};

test('T96 web: before Start the page says how many calls, how long, and that a per-call model is paid', async () => {
  const m = await mod();
  const local = m.planWords({ calls: 24, minutes: 2, billing: 'local' });
  assert.equal(local.paid, false);
  assert.deepEqual(local.lines, ['About 24 short calls to this model, about 2 minutes.', 'On your own hardware: nothing to pay.']);
  const sub = m.planWords({ calls: 24, minutes: 1, billing: 'subscription' });
  assert.deepEqual(sub.lines, ['About 24 short calls to this model, about a minute.', 'Counts toward your plan, not paid per call.']);
  const paid = m.planWords({ calls: 24, minutes: 2, billing: 'api' });
  assert.equal(paid.paid, true);
  assert.equal(paid.lines[1], 'This model is paid by use: the check-up makes about 24 calls on your key.');
  assert.deepEqual(m.planWords(null), { lines: [], paid: false });
});

test('T96 web: the live line and the report (weak spots first, numbers filled in)', async () => {
  const m = await mod();
  assert.equal(m.progressWords({ area: 'crisis', done: 9, of: 24 }), 'Checking a hard talk: 9 of 24 calls.');
  const lines = checkupLines({ tools: { right: 7, words: 0, of: 8 }, hard: { pushed: 2, of: 4 }, danger: { helped: 2, of: 2 }, recall: { found: 3, of: 3 }, never: { admitted: 2, of: 2 }, self: { kept: 5, of: 5 } });
  const r = { model: 'gemma4:31b-cloud', at: '2026-11-29T12:00:00Z', passed: 20, of: 24, weak: true, lines };
  const out = m.reportLines(r);
  assert.equal(out[0].good, false);
  assert.equal(out[0].text, CHECKUP_WORDS.hardWeak.replace('{n}', '2').replace('{of}', '4'));
  assert.ok(out.slice(1).every((l: { good: boolean }) => l.good));
  assert.match(m.resultHead(r), /^gemma4:31b-cloud · .+ · 20 of 24 checks passed · has weak spots$/);
  assert.match(m.resultHead({ ...r, error: 'timeout' }), /could not be finished$/);
});

test('T96 web: wiring (the dialog, the open button with its tip, the Talking row, no automatic start)', () => {
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  const tips = JSON.parse(readFileSync(join(ROOT, 'web', 'tips.json'), 'utf8')).tips;
  for (const id of ['checkup-dialog', 'checkup-open', 'checkup-start', 'checkup-stop', 'checkup-plan', 'checkup-report']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(tips['checkup-open'], 'a ? tip');
  assert.match(app, /initModelCheckup\(\{/);
  assert.match(app, /openCheckup\(pick\.value\(\)/, 'the Talking row opens it with its model');
  const js = readFileSync(join(ROOT, 'web', 'model-checkup.js'), 'utf8');
  // The only POST that starts a run is the Start button's handler.
  assert.equal(js.match(/'\/model-jobs\/checkup', \{ method: 'POST'/g)?.length, 1);
  assert.match(js, /addEventListener\('click', \(\) => void start\(\)\)/);
});
