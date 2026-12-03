// T209 F (docs/design/T209_POLISH.md): the rest of the harness, tidied. Behaviour of the small new
// web helpers (one Library part at a time, the file button, the Compact switch, the shortcut list, the
// date chip's name in the app's language) and the wiring the walk-through fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.ts';
// @ts-expect-error plain JS module shared with the browser
import { showLibSection } from '../web/lib-sections.js';
// @ts-expect-error plain JS module shared with the browser
import { friendlyFile } from '../web/file-pick.js';
// @ts-expect-error plain JS module shared with the browser
import { addDensityToggle, DENSE_VIEWS, nextDensity } from '../web/density-toggle.js';
// @ts-expect-error plain JS module shared with the browser
import { isKeyListKey, keyGroups, keyLabel, renderKeyList } from '../web/key-list.js';
// @ts-expect-error plain JS module shared with the browser
import { dateChip } from '../web/date-chip.js';
import { fromServer } from '../scripts/i18n-extract.ts';

const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

type Fn = (e?: unknown) => void;
type El = {
  tagName: string; id: string; hidden: boolean; textContent: string; className: string; type: string; value: string;
  dataset: Record<string, string>; children: El[]; parentNode: El | null; files?: { name: string }[];
  attrs: Record<string, string>; listeners: Record<string, Fn[]>; isContentEditable?: boolean; title?: string;
  setAttribute(k: string, v: string): void; getAttribute(k: string): string | null;
  addEventListener(type: string, fn: Fn): void; dispatchEvent(e: { type: string }): boolean;
  append(...kids: El[]): void; before(...kids: El[]): void; insertBefore(k: El, ref: El): void;
  querySelector(sel: string): El | null; click(): void; focus(): void; showPicker(): void;
  replaceChildren(...kids: El[]): void; classList: { add(c: string): void; toggle(c: string, on?: boolean): void };
};
/** A few elements and a document: enough for the helpers (no real DOM in Node). */
function fakeDom() {
  const docListeners: Record<string, Fn[]> = {};
  const make = (tag: string): El => {
    const n: El = {
      tagName: tag.toUpperCase(), id: '', hidden: false, textContent: '', className: '', type: '', value: '',
      dataset: {}, children: [], parentNode: null, attrs: {}, listeners: {},
      setAttribute(k, v) { n.attrs[k] = String(v); },
      getAttribute(k) { return k in n.attrs ? n.attrs[k] : null; },
      addEventListener(type, fn) { (n.listeners[type] ??= []).push(fn); },
      dispatchEvent(e) { for (const fn of n.listeners[e.type] ?? []) fn(e); return true; },
      append(...kids) { for (const k of kids) { if (k.parentNode) k.parentNode.children = k.parentNode.children.filter((x) => x !== k); k.parentNode = n; n.children.push(k); } },
      before(...kids) { const p = n.parentNode!; for (const k of kids) { k.parentNode = p; p.children.splice(p.children.indexOf(n), 0, k); } },
      insertBefore(k, ref) { k.parentNode = n; n.children.splice(n.children.indexOf(ref), 0, k); },
      querySelector(sel) {
        const want = (x: El) => (sel.startsWith('.') ? x.className.split(' ').includes(sel.slice(1)) : sel.startsWith('#') ? x.id === sel.slice(1) : x.tagName === sel.toUpperCase());
        const walk = (x: El): El | null => { for (const c of x.children) { if (want(c)) return c; const d = walk(c); if (d) return d; } return null; };
        return walk(n);
      },
      click() { for (const fn of n.listeners.click ?? []) fn(); },
      focus() {}, showPicker() {},
      replaceChildren(...kids) { n.children = []; n.append(...kids); },
      classList: { add() {}, toggle() {} },
    };
    return n;
  };
  const root = make('html');
  const doc = {
    documentElement: root,
    createElement: make,
    addEventListener(type: string, fn: Fn) { (docListeners[type] ??= []).push(fn); },
    fire(type: string) { for (const fn of docListeners[type] ?? []) fn(); },
    querySelector: (sel: string) => root.querySelector(sel),
  };
  return { make, doc, root };
}

test('Library: opening one part hides every other top-level part (Journal then Study showed both)', () => {
  const parts = ['lib-home', 'lib-journal', 'lib-study', 'lib-scan', 'lib-apps', 'lib-records'].map((id) => ({ id, hidden: id !== 'lib-journal' }));
  let asked = '';
  const lib = { querySelectorAll: (sel: string) => { asked = sel; return parts; } };
  const root = { querySelector: (sel: string) => (sel === '#library' ? lib : null) };
  const shown = showLibSection('lib-study', root);
  assert.equal(shown?.id, 'lib-study');
  assert.deepEqual(parts.filter((p) => !p.hidden).map((p) => p.id), ['lib-study']);
  assert.match(asked, /^:scope > form > section/, 'only the top-level parts, never sections inside them');
  assert.equal(showLibSection('lib-home', { querySelector: () => null }), null, 'no Library window: nothing happens');
});

test('Library: every opener uses the one helper', () => {
  const openers: Record<string, string> = {
    'web/study.js': 'lib-study', 'web/scan.js': 'lib-scan', 'web/journal.js': 'lib-journal', 'web/records.js': 'lib-records',
    'web/media-studio.js': 'lib-media', 'web/learn.js': 'lib-topics', 'web/research.js': 'lib-research', 'web/meetings.js': 'lib-meetings',
    'web/library.js': 'lib-doc', 'web/lang-learn.js': 'lib-lang', 'web/my-apps.js': 'lib-apps',
  };
  for (const [file, id] of Object.entries(openers)) {
    const src = read(file);
    assert.match(src, /import \{ showLibSection \} from '\.\/lib-sections\.js';/, file);
    assert.ok(src.includes(`showLibSection('${id}')`), `${file} opens ${id}`);
  }
});

test('File button: the app’s words, the picked file’s name, cleared when the page empties the field', () => {
  const { make, doc } = fakeDom();
  const row = make('div');
  const input = make('input');
  input.id = 'mn-file';
  input.setAttribute('aria-label', 'Bank or card export file');
  row.append(input);
  // The module's t() is the app's (English until a language loads).
  const r = friendlyFile(input as never, undefined, doc as never);
  assert.ok(r);
  const [btn, name] = row.children;
  assert.equal(btn.tagName, 'BUTTON');
  assert.equal(btn.dataset.pick, 'mn-file', 'the shared data-pick handler opens the hidden field');
  assert.equal(btn.textContent, 'Choose a file');
  assert.equal(btn.getAttribute('aria-label'), 'Choose a file: Bank or card export file');
  assert.equal(name.textContent, 'No file picked yet');
  assert.equal(input.hidden, true, 'the field stays in the page, hidden');
  input.files = [{ name: 'chase-2026-11.csv' }];
  input.dispatchEvent({ type: 'change' });
  assert.equal(name.textContent, 'chase-2026-11.csv');
  input.files = [];
  input.dispatchEvent({ type: 'change' });
  assert.equal(name.textContent, 'No file picked yet');
  assert.equal(friendlyFile(input as never, undefined, doc as never), null, 'once only');
});

test('Compact switch: flips the Appearance layout pick-list both ways and says its state', () => {
  assert.deepEqual(DENSE_VIEWS, ['#team', '#findings', '#evals']);
  assert.equal(nextDensity('comfy'), 'compact');
  assert.equal(nextDensity('compact'), 'comfy');
  assert.equal(nextDensity(undefined), 'compact');
  const { make, doc, root } = fakeDom();
  root.dataset.density = 'comfy';
  const sel = make('select');
  sel.id = 'ap-density';
  sel.addEventListener('change', () => { root.dataset.density = sel.value; }); // what web/app.js does
  root.append(sel);
  const dialog = make('dialog');
  const h2 = make('h2');
  h2.textContent = 'Evals';
  dialog.append(h2);
  const r = addDensityToggle(dialog as never, undefined, doc as never);
  assert.ok(r);
  const b = h2.children[0];
  assert.equal(b.textContent, 'Compact');
  assert.equal(b.getAttribute('aria-pressed'), 'false');
  b.click();
  assert.equal(root.dataset.density, 'compact');
  assert.equal(b.getAttribute('aria-pressed'), 'true');
  assert.match(b.title ?? '', /Settings, Appearance, Layout/);
  b.click();
  assert.equal(root.dataset.density, 'comfy');
  assert.equal(addDensityToggle(dialog as never, undefined, doc as never), null, 'one switch per title');
  assert.equal(addDensityToggle(make('dialog') as never, undefined, doc as never), null, 'no title: nothing added');
});

test('Shortcuts: every Alt place key in web/app.js is in the list, and the list names no key that is not wired', () => {
  const app = read('web/app.js');
  const line = app.split('\n').find((l) => l.startsWith('const SHORTCUTS = {'))!;
  const wired = new Set([...line.matchAll(/Key([A-Z]):/g)].map((m) => `Alt+${m[1]}`));
  wired.add('Alt+Q'); // web/day-flow.js: quick capture
  const groups = keyGroups() as [string, [string, string][]][];
  const listed = new Set(groups.flatMap(([, rows]) => rows.map(([k]) => k)).filter((k) => /^Alt\+[A-Z]$/.test(k)));
  assert.deepEqual([...wired].sort(), [...listed].sort());
  for (const k of ['Alt+G', 'Alt+I', 'Alt+V']) assert.ok(wired.has(k), `${k} is wired`);
  assert.match(app, /team: 'Alt\+G', findings: 'Alt\+I', evals: 'Alt\+V'/, 'Ctrl K shows the new keys beside the places');
  assert.match(read('web/paper-cuts.js'), /e\.shiftKey && !e\.altKey && e\.code === 'KeyO'/, 'Ctrl+Shift+O is wired');
});

test('Shortcuts: keys as this computer writes them; the ? key only outside text boxes and windows', () => {
  assert.equal(keyLabel('Ctrl+K', false, 'en'), 'Ctrl+K');
  assert.equal(keyLabel('Ctrl+K', false, 'de'), 'Strg+K');
  assert.equal(keyLabel('Ctrl+Shift+O', true, 'en'), '⌘⇧O');
  assert.equal(keyLabel('Alt+V', true, 'de'), '⌥V');
  const noDialog = { querySelector: () => null };
  const withDialog = { querySelector: () => ({}) };
  const press = (over: Record<string, unknown>) => ({ key: '?', ctrlKey: false, metaKey: false, altKey: false, target: { tagName: 'BODY' }, ...over });
  assert.equal(isKeyListKey(press({}), noDialog), true);
  assert.equal(isKeyListKey(press({ target: { tagName: 'TEXTAREA' } }), noDialog), false, 'typing a ? in the message box');
  assert.equal(isKeyListKey(press({ target: { tagName: 'DIV', isContentEditable: true } }), noDialog), false);
  assert.equal(isKeyListKey(press({}), withDialog), false, 'a window is open');
  assert.equal(isKeyListKey(press({ key: '/' }), noDialog), false);
  assert.equal(isKeyListKey(press({ ctrlKey: true }), noDialog), false);
  const { make, doc } = fakeDom();
  const box = make('div');
  renderKeyList(box as never, undefined, doc as never);
  assert.equal(box.children.length, 5, 'five groups');
  assert.equal(box.children[0].children[0].textContent, 'Anywhere');
  const help = read('web/index.html');
  assert.match(help, /<h3 id="hm-keys-h" tabindex="-1">Keyboard shortcuts <button type="button" class="tip"/);
  assert.match(help, /<div id="hm-keys" class="keys-list"><\/div>/);
});

test('Date chip: the field’s name is in the app’s language and follows a language change', () => {
  const { make, doc } = fakeDom();
  const g = globalThis as { document?: unknown; Event?: unknown };
  const before = g.document;
  g.document = doc;
  try {
    const label = make('label');
    const input = make('input');
    input.type = 'date';
    input.setAttribute('aria-label', 'Due date (optional)');
    label.append(input);
    let lang = 'en';
    const tr = (s: string) => (lang === 'de' ? ({ 'Due date (optional)': 'Fällig am (optional)', 'No date': 'Kein Datum' } as Record<string, string>)[s] ?? s : s);
    const chip = dateChip(input as never, tr)!;
    const btn = (chip.el as unknown as El).children[0];
    assert.equal(btn.getAttribute('aria-label'), 'Due date (optional): No date');
    lang = 'de';
    doc.fire('sara-language');
    assert.equal(btn.getAttribute('aria-label'), 'Fällig am (optional): Kein Datum');
  } finally {
    g.document = before;
  }
  assert.match(read('web/naming.js'), /new CustomEvent\('sara-language', \{ detail: next \}\)/, 'setLanguage says so');
});

test('Walk-through fixes: /#view=findings, one close on the day sheet, one Evals intro, the stylesheet order', () => {
  const app = read('web/app.js');
  const views = app.split('\n').find((l) => l.startsWith('const VIEWS = {'))!;
  assert.match(views, /findings: \(\) => \$\('#open-findings'\)\.click\(\)/);
  const html = read('web/index.html');
  const day = html.slice(html.indexOf('<dialog id="day-recall"'), html.indexOf('</dialog>', html.indexOf('<dialog id="day-recall"')));
  assert.doesNotMatch(day, /aria-label="Close"/, 'the corner ✕ is the close');
  assert.doesNotMatch(html, /An eval replays your own past tasks with other settings and scores both/);
  assert.ok(html.indexOf('/t209-polish.css') < html.indexOf('/refresh.css') && html.indexOf('/refresh.css') < html.indexOf('/settings3.css'));
  const css = read('web/t209-polish.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}/, 'colours come from the theme tokens');
  assert.doesNotMatch(html, /<h2>What Sara remembers<\/h2>\n\s*<div class="tabs/, 'Memory has its one line under the title');
  assert.match(html, /<p id="cal-sub" class="muted small page-sub cal-sub">/);
});

test('Today’s first steps: the three English-only lines are marked for translation', () => {
  const src = read('src/checklist.ts');
  const found = fromServer(src);
  for (const s of ['Turn on a routine', 'A morning briefing, a weekly review, a reminder…', 'An encrypted backup off this server, in case the server is lost, or run the safety check-up.']) {
    assert.ok(found.includes(s), s);
    for (const lang of ['de', 'es', 'fr', 'it', 'pt-BR']) {
      const dict = JSON.parse(read(`web/i18n/${lang}.json`)) as Record<string, string>;
      assert.ok(dict[s] && dict[s] !== s, `${lang}: ${s}`);
    }
  }
});
