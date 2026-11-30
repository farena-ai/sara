// T170: the browser polish pass over the 3.63–3.67 screens. Behaviour of the small fixes that are not CSS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
// @ts-expect-error plain JS module shared with the browser
import { showHcFilter } from '../web/her-tabs.js';
// @ts-expect-error plain JS module shared with the browser
import { dateChipLabel } from '../web/date-chip.js';
import { ROOT } from './helpers.ts';

// web/naming.js (which tickers.js uses) reads the brand from the server's own identity module in Node.
registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});
const { showStep, stepBy } = await import(pathToFileURL(join(ROOT, 'web', 'tickers.js')).href);

/** Just enough of a ticker item or group tag. */
const node = (cls: string) => ({ hidden: false, classList: { contains: (c: string) => c === cls } });
/** A ticker bar in step mode (reduced motion) holding the given children. */
function bar(kids: ReturnType<typeof node>[], stepping = true) {
  return {
    dataset: { step: '0' } as Record<string, string>,
    classList: { contains: (c: string) => c === 'tk-stepping' && stepping },
    querySelectorAll: (sel: string) => (sel.endsWith('.tk-item') ? kids.filter((k) => k.classList.contains('tk-item')) : kids),
  };
}

test('T170 tickers: one item at a time never shows a group tag alone; the tag shows with its first item', () => {
  const kids = [node('tk-group'), node('tk-item'), node('tk-item'), node('tk-group'), node('tk-item')];
  const b = bar(kids);
  showStep(b);
  assert.deepEqual(kids.map((k) => k.hidden), [false, false, true, true, true], 'start: "Markets" and the first stock');
  stepBy(b, 1);
  assert.deepEqual(kids.map((k) => k.hidden), [true, true, false, true, true], 'next: the second stock alone');
  stepBy(b, 1);
  assert.deepEqual(kids.map((k) => k.hidden), [true, true, true, false, false], 'next group: its tag and its first item');
  stepBy(b, 1);
  assert.deepEqual(kids.map((k) => k.hidden), [false, false, true, true, true], 'round again to the start');
  const moving = [node('tk-group'), node('tk-item')];
  showStep(bar(moving, false));
  assert.ok(moving.every((k) => !k.hidden), 'a running bar shows everything');
});

test('T170 gallery filter: one Tab stop (the picked one), like the tabs above it', () => {
  const btn = (f: string) => ({ dataset: { hcFilter: f }, tabIndex: 0, attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } });
  const buttons = ['all', 'full', 'vibe'].map(btn);
  const page = { dataset: {} as Record<string, string>, querySelectorAll: () => buttons };
  showHcFilter(page, 'vibe', { remember: false });
  assert.deepEqual(buttons.map((b) => b.tabIndex), [-1, -1, 0]);
  assert.deepEqual(buttons.map((b) => b.attrs['aria-checked']), ['false', 'false', 'true']);
  assert.equal(page.dataset.hcGallery, 'vibe');
});

test('T170 date chip: the date in the language it is given (the app language), not only the browser\'s', () => {
  const y = new Date().getFullYear();
  assert.equal(dateChipLabel(`${y}-12-08`, 'de'), new Date(y, 11, 8, 12).toLocaleDateString('de', { weekday: 'short', month: 'short', day: 'numeric' }));
});

test('T170 news categories: names that read right in German (health, business, the United States)', () => {
  const de = JSON.parse(readFileSync(join(ROOT, 'web', 'i18n', 'de.json'), 'utf8')) as Record<string, string>;
  assert.equal(de.Health, 'Gesundheit');
  assert.equal(de['United States'], 'USA');
  assert.equal(de['Business and markets'], 'Wirtschaft und Börse');
});
