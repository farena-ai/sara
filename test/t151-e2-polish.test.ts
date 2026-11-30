// T151 (E2 leftovers, docs/design/POLISH.md V7 and P5/P6): the Planner's date field is a chip ("No date"
// or the date) that opens the picker, and Name and personality is three tabs (Who she is, Personality,
// Her life) with the relationship as one line pointing at its own page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error plain JS module shared with the browser
import { dateChipLabel } from '../web/date-chip.js';
// @ts-expect-error plain JS module shared with the browser
import { hcTabOf, HC_TABS, showHcTab, syncYouTwo } from '../web/her-tabs.js';

test('T151 V7 date chip: "No date" when empty, the date in the browser\'s words otherwise', () => {
  assert.equal(dateChipLabel(''), 'No date');
  assert.equal(dateChipLabel(undefined), 'No date');
  assert.equal(dateChipLabel('not a date'), 'No date');
  const y = new Date().getFullYear();
  assert.equal(dateChipLabel(`${y}-12-04`, 'en-US'), new Date(y, 11, 4, 12).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
  assert.match(dateChipLabel('2031-03-07', 'en-US'), /2031/, 'another year says the year');
});

/** Just enough of an element for the tab code. */
class El {
  dataset: Record<string, string> = {};
  hidden = false;
  tabIndex = 0;
  textContent = '';
  attrs: Record<string, string> = {};
  classes = new Set<string>();
  classList = { toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)) };
  kids: El[] = [];
  selectedOptions?: { textContent: string }[];
  constructor(init: Partial<El> = {}) {
    Object.assign(this, init);
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  querySelectorAll(sel: string): El[] {
    const key = sel === '[data-hc-tab]' ? 'hcTab' : sel === '[data-hc]' ? 'hc' : '';
    return this.kids.filter((k) => key && k.dataset[key] !== undefined);
  }
  querySelector(sel: string): El | null {
    return this.kids.find((k) => k.attrs.id === sel.slice(1)) ?? null;
  }
}

test('T151 P5 tabs: one tab of blocks shows at a time; a Settings search shows them all', () => {
  const tabs = HC_TABS.map((t: string) => new El({ dataset: { hcTab: t } }));
  const blocks = ['who', 'personality', 'life', 'personality', 'who'].map((t) => new El({ dataset: { hc: t } }));
  const page = new El({ kids: [...tabs, ...blocks] });
  showHcTab(page, 'personality', { remember: false });
  assert.deepEqual(blocks.map((b: El) => b.hidden), [true, false, true, false, true]);
  assert.deepEqual(tabs.map((b: El) => b.attrs['aria-selected']), ['false', 'true', 'false']);
  assert.deepEqual(tabs.map((b: El) => b.tabIndex), [-1, 0, -1], 'one tab stop (arrow keys move between tabs)');
  showHcTab(page, 'all', { remember: false });
  assert.ok(blocks.every((b) => !b.hidden), 'search: everything visible');
  showHcTab(page, 'nonsense', { remember: false });
  assert.deepEqual(blocks.map((b: El) => b.hidden), [false, true, true, true, false], 'unknown: the first tab');
  assert.equal(hcTabOf('life'), 'life');
  assert.equal(hcTabOf(null), 'who');
});

test('T151 P6 the relationship is one line under Personality, from the current choice', () => {
  const rel = new El({ attrs: { id: 'st-rel' }, selectedOptions: [{ textContent: 'Close friend' }] });
  const name = new El({ attrs: { id: 'hc-rel' } });
  const line = new El({ attrs: { id: 'hc-you-two' }, hidden: true, kids: [name] });
  syncYouTwo(new El({ kids: [rel, line] }));
  assert.equal(name.textContent, 'Close friend');
  assert.equal(line.hidden, false);
  rel.selectedOptions = [];
  syncYouTwo(new El({ kids: [rel, line] }));
  assert.equal(line.hidden, true, 'nothing picked yet: no line');
});
