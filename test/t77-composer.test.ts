// T77 (owner, 2026-11-29): the message box. "Her 'Message Sara' sometimes pushes the cursor over past
// it and it gets weird": the box measured its height only when a key was typed, so a change of WIDTH
// (Stop and the split Send on a phone while she works, turning the phone, the side panel) or text put
// in by code left a stale height and the cursor's line slid out of sight (web/composer-size.js).
// And Suggest my next message in the box (web/next-ask.js): Tab takes it, typing hides it, Esc
// dismisses it, phones get a chip; it is never sent by itself.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { fitHeight, keepFitted, MAX_H } from '../web/composer-size.js';
import { ROOT } from './helpers.ts';

// web/naming.js imports /identity.js, which the server builds from src/identity.ts: the same here.
registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});
const { basePlaceholder, initNextAsk, setBasePlaceholder, touchFirst } = await import('../web/next-ask.js');

type Listener = (e: Record<string, unknown>) => void;
/** A text box stand-in: its text wraps at `width` (10 px a character, 20 px a line, 22 px padding). */
class Box {
  #value = '';
  width = 224;
  placeholder = 'Message Sara…';
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  classes = new Set<string>();
  listeners: Record<string, Listener[]> = {};
  focused = false;
  selection: [number, number] = [0, 0];
  classList = { toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)), add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c) };
  get value() {
    return this.#value;
  }
  set value(v: string) {
    this.#value = String(v);
  }
  get clientWidth() {
    return this.width;
  }
  get scrollHeight() {
    const perLine = Math.max(1, Math.floor((this.width - 8) / 10));
    const lines = Math.max(1, Math.ceil(this.#value.length / perLine));
    return 22 + 20 * lines;
  }
  /** What the person sees: the box's height cut to whole lines. */
  get shownLines() {
    return Math.floor((parseInt(this.style.height ?? '0', 10) - 22) / 20);
  }
  addEventListener(type: string, fn: Listener) {
    (this.listeners[type] ??= []).push(fn);
  }
  dispatchEvent(e: { type: string }) {
    for (const fn of this.listeners[e.type] ?? []) fn(e as never);
    return true;
  }
  key(key: string, more: Record<string, unknown> = {}) {
    let prevented = false;
    for (const fn of this.listeners.keydown ?? []) fn({ key, preventDefault: () => (prevented = true), stopPropagation() {}, ...more });
    return prevented;
  }
  type(s: string) {
    this.value += s;
    this.dispatchEvent({ type: 'input' });
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  focus() {
    this.focused = true;
  }
  setSelectionRange(a: number, b: number) {
    this.selection = [a, b];
  }
}

/** A ResizeObserver stand-in the test drives. */
function fakeRO() {
  const seen: (() => void)[] = [];
  class RO {
    #cb: () => void;
    constructor(cb: () => void) {
      this.#cb = cb;
      seen.push(() => this.#cb());
    }
    observe() {}
  }
  return { RO, fire: () => seen.forEach((f) => f()) };
}

const TEXT = 'Okay now please look through the whole project for any other date handling code';

test('T77: the box fits its text, and only grows a scroll bar past its tallest', () => {
  const b = new Box();
  b.value = TEXT;
  fitHeight(b as never);
  assert.equal(b.style.height, `${b.scrollHeight}px`);
  assert.equal(b.classes.has('scrolls'), false);
  b.value = 'x'.repeat(2000);
  fitHeight(b as never);
  assert.equal(b.style.height, `${MAX_H}px`);
  assert.equal(b.classes.has('scrolls'), true);
});

test('T77: the cursor stays in sight when the box gets narrower without a key press (Stop and Send on a phone)', () => {
  const b = new Box();
  const { RO, fire } = fakeRO();
  const ticks: (() => void)[] = [];
  keepFitted(b as never, { RO, later: (f: () => void) => ticks.push(f) });
  b.type(TEXT);
  const lines = () => Math.ceil(TEXT.length / Math.floor((b.width - 8) / 10));
  assert.equal(b.shownLines, lines());
  // She starts working: Stop and the split Send squeeze the box (224 → 127 px); nothing is typed.
  b.width = 127;
  fire();
  assert.equal(b.shownLines, lines(), 'every line, the cursor line too, is in the box');
  // A height change alone (the fit itself) does not start another round.
  const h = b.style.height;
  fire();
  assert.equal(b.style.height, h);
  // She is done: the box is wide again and shrinks back.
  b.width = 350;
  fire();
  assert.equal(b.shownLines, lines());
});

test('T77: text put in the box by code (Plan my day, a goal card, a suggestion) is fitted too', () => {
  const b = new Box();
  const ticks: (() => void)[] = [];
  keepFitted(b as never, { RO: undefined as never, later: (f: () => void) => ticks.push(f) });
  b.value = TEXT;
  b.value = `${TEXT} ${TEXT}`;
  assert.equal(ticks.length, 1, 'several sets, one fit');
  ticks.shift()!();
  assert.equal(b.style.height, `${b.scrollHeight}px`);
  assert.equal(b.value, `${TEXT} ${TEXT}`, 'the value itself is untouched');
  b.value = '';
  ticks.shift()!();
  assert.equal(b.style.height, '42px');
});

/** The next-ask wiring with a fake box, chip and server. */
function nextAskSetup(o: { touch?: boolean; answer?: string | null } = {}) {
  const input = new Box();
  const chipKids: Record<string, unknown>[] = [];
  const chip = { hidden: true, replaceChildren: (...k: Record<string, unknown>[]) => chipKids.splice(0, chipKids.length, ...k) };
  const doc = {
    createElement: (tag: string) => {
      const el: Record<string, unknown> & { listeners: Record<string, () => void>; dataset: Record<string, string> } = { tag, listeners: {}, dataset: {}, attrs: {} };
      el.addEventListener = (type: string, fn: () => void) => (el.listeners[type] = fn);
      el.setAttribute = (k: string, v: string) => ((el.attrs as Record<string, string>)[k] = v);
      el.append = (...k: unknown[]) => (el.kids = k);
      return el;
    },
  };
  const env = { conv: 'c1', busy: false, asked: [] as string[], sent: [] as string[] };
  const na = initNextAsk({
    input,
    chip,
    doc,
    ask: async (id: string) => (env.asked.push(id), { text: o.answer === undefined ? 'Yes, run the whole test suite' : o.answer }),
    current: () => env.conv,
    busy: () => env.busy,
    touch: () => Boolean(o.touch),
  });
  // Enter in the app sends what is in the box (web/enter-send.js → the form's submit).
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim()) env.sent.push(input.value);
  });
  return { input, chip, chipKids, na, env };
}

test('T77: the guess shows greyed in the empty box; Tab puts it in the box and only Enter sends it', async () => {
  const { input, na, env } = nextAskSetup();
  await na.offer('c1');
  assert.deepEqual(env.asked, ['c1']);
  assert.match(input.placeholder, /^Yes, run the whole test suite +⇥ Tab$/);
  assert.equal(input.value, '', 'nothing is in the box yet');
  assert.equal(input.hasAttribute('data-raw'), true, 'never renamed or translated');
  assert.match(input.attrs.get('aria-description')!, /Press Tab/);
  // Enter on the empty box sends nothing.
  input.key('Enter');
  assert.deepEqual(env.sent, []);
  // Tab takes it, the cursor at its end; the placeholder is the box's own again.
  assert.equal(input.key('Tab'), true);
  assert.equal(input.value, 'Yes, run the whole test suite');
  assert.deepEqual(input.selection, [29, 29]);
  assert.equal(input.placeholder, 'Message Sara…');
  assert.equal(input.hasAttribute('data-raw'), false);
  assert.deepEqual(env.sent, [], 'taking it never sends it');
  input.key('Enter');
  assert.deepEqual(env.sent, ['Yes, run the whole test suite']);
});

test('T77: typing anything else hides it; Esc dismisses it; Tab then moves on as usual', async () => {
  const typed = nextAskSetup();
  await typed.na.offer('c1');
  typed.input.type('N');
  assert.equal(typed.input.placeholder, 'Message Sara…');
  typed.input.value = '';
  assert.equal(typed.input.key('Tab'), false, 'Tab is not taken any more');
  assert.equal(typed.input.value, '');

  const esc = nextAskSetup();
  await esc.na.offer('c1');
  assert.equal(esc.input.key('Escape'), true);
  assert.equal(esc.input.placeholder, 'Message Sara…');
  assert.equal(esc.input.key('Tab'), false);
  assert.equal(esc.input.value, '');
  // Shift+Tab and an input method's Tab never take it.
  const mods = nextAskSetup();
  await mods.na.offer('c1');
  assert.equal(mods.input.key('Tab', { shiftKey: true }), false);
  assert.equal(mods.input.key('Tab', { isComposing: true }), false);
  assert.equal(mods.input.value, '');
});

test('T77: nothing shows when things moved on: he typed, another chat opened, she is working again, or no guess', async () => {
  const a = nextAskSetup();
  a.input.value = 'half a thought';
  await a.na.offer('c1');
  assert.deepEqual(a.env.asked, [], 'no call when he is already typing');
  const b = nextAskSetup();
  const p = b.na.offer('c1');
  b.env.conv = 'c2';
  await p;
  assert.equal(b.input.placeholder, 'Message Sara…');
  const c = nextAskSetup();
  const q = c.na.offer('c1');
  c.env.busy = true;
  await q;
  assert.equal(c.input.placeholder, 'Message Sara…');
  const d = nextAskSetup();
  const r = d.na.offer('c1');
  d.input.value = 'he started typing';
  await r;
  assert.equal(d.input.placeholder, 'Message Sara…');
  const e = nextAskSetup({ answer: null });
  await e.na.offer('c1');
  assert.equal(e.input.placeholder, 'Message Sara…');
  // A switch while it shows: clear() gives the box its own placeholder back.
  const f = nextAskSetup();
  await f.na.offer('c1');
  f.na.clear();
  assert.equal(f.input.placeholder, 'Message Sara…');
});

test('T77: a placeholder change while the guess shows (a group chat, a rename) is kept for after', async () => {
  const { input, na } = nextAskSetup();
  await na.offer('c1');
  assert.equal(basePlaceholder(input), 'Message Sara…');
  setBasePlaceholder(input, 'Message Mia…');
  assert.match(input.placeholder, /^Yes, run/);
  na.clear();
  assert.equal(input.placeholder, 'Message Mia…');
  setBasePlaceholder(input, 'Message the group…');
  assert.equal(input.placeholder, 'Message the group…');
});

test('T77: phones and tablets (no Tab key) get a chip; a tap puts it in the box and never sends it', async () => {
  const { input, chip, chipKids, na, env } = nextAskSetup({ touch: true });
  await na.offer('c1');
  assert.equal(input.placeholder, 'Message Sara…', 'no grey text in the box on a phone');
  assert.equal(chip.hidden, false);
  const use = chipKids.find((k) => k.className === 'next-ask-use') as { listeners: Record<string, () => void>; kids: { textContent: string; dataset: Record<string, string> }[] };
  assert.equal(use.kids[0].textContent, 'Yes, run the whole test suite');
  assert.equal('raw' in use.kids[0].dataset, true);
  use.listeners.click();
  assert.equal(input.value, 'Yes, run the whole test suite');
  assert.equal(chip.hidden, true);
  assert.deepEqual(env.sent, []);
  // The × dismisses it.
  const other = nextAskSetup({ touch: true });
  await other.na.offer('c1');
  (other.chipKids.find((k) => String(k.className).includes('next-ask-close')) as { listeners: Record<string, () => void> }).listeners.click();
  assert.equal(other.chip.hidden, true);
  assert.equal(other.input.value, '');
});

test('T77: a touch-first device is one with a coarse pointer and no fine one', () => {
  const mm = (coarse: boolean, fine: boolean) => (q: string) => ({ matches: q.includes('coarse') ? coarse : fine });
  assert.equal(touchFirst(mm(true, false)), true);
  assert.equal(touchFirst(mm(true, true)), false, 'a tablet with a keyboard and trackpad has Tab');
  assert.equal(touchFirst(mm(false, true)), false);
  assert.equal(touchFirst(undefined), false);
});

