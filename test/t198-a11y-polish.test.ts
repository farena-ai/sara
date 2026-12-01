// T198: the accessibility and polish pass over the 3.66–3.69 screens. Behaviour of the fixes that are
// not CSS, in Node with a small fake document: a long step's progress reaches a screen reader at each
// quarter only, the Now line's seconds stay out of its live region, replies take their direction per
// paragraph (Arabic / Hebrew), contents buttons say which chapter they open, the room call says who
// speaks once per change, Our moments' Find says what it found, and one "Stop sharing" per person.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';
import { hookWebIdentity, installFakeDom, type FakeElement } from './helpers/fake-dom.ts';

hookWebIdentity();
// web/business-i18n.js reads the brand like web/naming.js; the large picture view (web/lightbox.js) builds
// itself from innerHTML, which the small document has not: a stand-in (as in t190).
registerHooks({
  resolve: (spec, context, next) =>
    spec === './identity.js' && String(context.parentURL).endsWith('/web/business-i18n.js')
      ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context)
      : spec === './lightbox.js' && /\/web\/(moments|photo-folder)\.js$/.test(String(context.parentURL))
        ? { url: 'data:text/javascript,export function openLightbox() {}', shortCircuit: true }
        : next(spec, context),
});
const w = installFakeDom();
const doc = w.document;
process.on('exit', () => w.restore());

const own = (e: FakeElement) => e.textContent.slice(0, e.textContent.length - e.children.map((c) => c.textContent).join('').length);
/** What a screen reader gets from an element: its text without aria-hidden parts. */
const heard = (e: FakeElement): string => (e.getAttribute('aria-hidden') === 'true' ? '' : own(e) + e.children.map(heard).join(''));
/** What is on screen: its text without the screen-reader-only parts. */
const seen = (e: FakeElement): string => (e.classList.contains('sr-only') ? '' : own(e) + e.children.map(seen).join(''));

test('T198 step progress: on screen at every update, heard by a screen reader at the first report and each quarter', async () => {
  const { stepLine, addStep, progressStep, progressMark, finishStep } = await import(pathToFileURL(join(ROOT, 'web', 'steps.js')).href);
  assert.equal(progressMark({ done: 1, total: 100 }), 'q0');
  assert.equal(progressMark({ done: 26, total: 100 }), 'q1');
  assert.equal(progressMark({ done: 100, total: 100 }), 'q4');
  assert.equal(progressMark({ done: 5 }), 'started', 'no total: only the first report is heard');
  assert.equal(progressMark({}), '');

  const box = stepLine();
  addStep(box, { id: 'c1', name: 'ssh_upload', summary: 'Copy backup.tar.gz', args: { path: 'backup.tar.gz' } });
  const text = box.querySelector('.steps-text') as FakeElement;
  const verb = box.querySelector('.step-verb') as FakeElement;
  const MB = 1024 * 1024;
  const heardAt: string[] = [];
  for (const mb of [5, 20, 25, 33, 45, 60, 61, 90, 120]) {
    progressStep(box, { id: 'c1', done: mb * MB, total: 120 * MB });
    assert.match(seen(text), new RegExp(`${mb} MB of 120 MB`), 'the step line shows every update');
    assert.match(seen(verb), new RegExp(`${mb} MB of 120 MB`), 'and so does the step row');
    assert.doesNotMatch(heard(verb), / MB /, 'the row never speaks the progress');
    heardAt.push(heard(text).replace(/^.*· /, ''));
  }
  // Heard: 5 MB (first), 33 MB (≥ 25 %), 60 MB (≥ 50 %), 90 MB (≥ 75 %), 120 MB (done): five times, not nine.
  assert.deepEqual([...new Set(heardAt)], ['5 MB of 120 MB (4%)', '33 MB of 120 MB (27%)', '60 MB of 120 MB (50%)', '90 MB of 120 MB (75%)', '120 MB of 120 MB (100%)']);
  assert.equal(text.dataset.progress, '120 MB of 120 MB (100%)');
  assert.doesNotMatch(text.dataset.now, / MB /, 'the words without progress, for her panel');
  finishStep(box, { id: 'c1', status: 'ok', output: 'copied', ms: 3200 });
  assert.doesNotMatch(text.textContent, / MB /, 'a finished step has no progress left');
  assert.equal(text.dataset.progress, '');
});

test('T198 her panel Now line: the words are heard when they change; the seconds and progress are on screen only', async () => {
  const { nowText } = await import(pathToFileURL(join(ROOT, 'web', 'her-panel.js')).href);
  const line = doc.createElement('p');
  nowText(line, 'Copying a file…', ' · 45 MB of 120 MB (37%) · 3 s');
  const words = line.children[0] as FakeElement;
  const spoken = words.children[0] as FakeElement;
  assert.equal(heard(line), 'Copying a file…');
  assert.equal(line.textContent, 'Copying a file… · 45 MB of 120 MB (37%) · 3 s');
  nowText(line, 'Copying a file…', ' · 46 MB of 120 MB (38%) · 4 s');
  assert.equal(words.children[0], spoken, 'the same node: nothing new for the live region');
  assert.equal(spoken.textContent, 'Copying a file…');
  assert.equal(heard(line), 'Copying a file…');
  nowText(line, 'Here with you. Nothing running.');
  assert.equal(line.textContent, 'Here with you. Nothing running.');
});

test('T198 replies right to left: each paragraph, heading, list item and table cell takes its own direction; code does not', async () => {
  const { parse, toDom } = await import(pathToFileURL(join(ROOT, 'web', 'markdown.js')).href);
  const frag = toDom(parse('## عنوان\n\nمرحبا! English (123).\n\n- الخطوة الأولى\n- Step two\n\n| a | b |\n|---|---|\n| ש | x |\n\n```js\nconst x = 1;\n```'), doc) as FakeElement;
  const all: FakeElement[] = [];
  const walk = (e: FakeElement) => {
    for (const c of e.children) if (typeof c !== 'string') (all.push(c), walk(c));
  };
  walk(frag);
  const dirOf = (tag: string) => all.filter((e) => e.tagName === tag).map((e) => e.getAttribute('dir'));
  assert.deepEqual(dirOf('H4'), ['auto']);
  assert.deepEqual(dirOf('P'), ['auto']);
  assert.deepEqual(dirOf('LI'), ['auto', 'auto']);
  assert.deepEqual([...dirOf('TH'), ...dirOf('TD')], ['auto', 'auto', 'auto', 'auto']);
  assert.deepEqual(dirOf('PRE'), [null], 'code keeps its own direction');
});

test('T198 Library contents: each button is named with its chapter, and opens it', async () => {
  const { contentsItem } = await import(pathToFileURL(join(ROOT, 'web', 'lib-contents.js')).href);
  const opened: unknown[] = [];
  const go = (sec: unknown, n: number) => opened.push([sec, n]);
  const sec = { title: 'Chapter 2: Spring', level: 1, pos: 12, summary: 'They plant the garden.' };
  const li = contentsItem(sec, 3, go, doc) as FakeElement;
  doc.body.append(li);
  const b = li.querySelector('.lib-sec-page') as FakeElement;
  assert.equal(b.textContent, 'section 3');
  const name = (b.getAttribute('aria-labelledby') ?? '').split(' ').map((id) => doc.getElementById(id)?.textContent).join(' ');
  assert.equal(name, 'Chapter 2: Spring section 3');
  assert.equal(li.querySelector('.lib-sec-title')?.getAttribute('dir'), 'auto', 'a title in Arabic or Hebrew reads right to left');
  b.click();
  assert.deepEqual(opened, [[sec, 3]]);
  const pdf = contentsItem({ title: 'Intro', level: 1, page: 4, pageEnd: 9 }, 1, go, doc) as FakeElement;
  doc.body.append(pdf);
  const pb = pdf.querySelector('.lib-sec-page') as FakeElement;
  assert.equal(pb.textContent, 'pages 4–9');
  assert.notEqual(pb.getAttribute('aria-labelledby'), b.getAttribute('aria-labelledby'), 'ids are unique per row');
  assert.equal(contentsItem({ title: 'No place', level: 2 }, 2, go, doc).querySelector('.lib-sec-page'), null);
});

test('T198 room call: "{name} is speaking" once per change of voice, not for her next sentence', async () => {
  const { speakerLine } = await import(pathToFileURL(join(ROOT, 'web', 'room-call.js')).href);
  const { t } = await import(pathToFileURL(join(ROOT, 'web', 'naming.js')).href);
  const name = (id: string) => ({ a: 'Mira', b: 'Leo' })[id as 'a' | 'b'] ?? '';
  assert.equal(speakerLine(null, 'a', name, t), 'Mira is speaking');
  assert.equal(speakerLine('a', 'a', name, t), '', 'the same voice goes on: nothing new');
  assert.equal(speakerLine('a', 'b', name, t), 'Leo is speaking');
  assert.equal(speakerLine('b', null, name, t), '', 'quiet: nothing said');
  assert.equal(speakerLine(null, 'gone', name, t), '', 'no name: nothing said');
});

test('T198 Our moments Find: says how many it found once typing pauses; nothing while empty', async () => {
  const { foundWords } = await import(pathToFileURL(join(ROOT, 'web', 'moments.js')).href);
  const items = [
    { caption: 'Sunset at the lake', takenAt: '2026-11-29' },
    { caption: 'Coffee before the drive', takenAt: '2026-11-28' },
    { caption: 'The lake in winter', takenAt: '2026-10-20' },
  ];
  assert.equal(foundWords(items, ''), '');
  assert.equal(foundWords(items, '  '), '');
  assert.equal(foundWords(items, 'lake'), '2 photos found.');
  assert.equal(foundWords(items, 'coffee'), 'One photo found.');
  assert.equal(foundWords(items, 'zebra'), 'Nothing matches. Try another word.');
});

test('T198 business sharing: one "Stop sharing" per person says whose share it ends', async () => {
  const { renderShareBox } = await import(pathToFileURL(join(ROOT, 'web', 'business-shares.js')).href);
  const host = doc.createElement('div');
  const api = async (path: string) => {
    if (path.startsWith('/workspaces/w1/shares')) return { canShare: false, shares: [{ id: 1, recipient: 'Dana', permission: 'view', sharedBy: 'Alex' }, { id: 2, recipient: '', permission: 'comment', sharedBy: 'Alex' }], comments: [] };
    throw new Error(`unexpected ${path}`);
  };
  await renderShareBox({ api, run: async () => {}, host, workspace: 'w1', kind: 'document', id: 5, role: 'manager' });
  const stops = host.querySelectorAll('button').filter((b) => b.textContent === 'Stop sharing');
  assert.deepEqual(stops.map((b) => b.getAttribute('aria-label')), ['Stop sharing: Dana', 'Stop sharing: Former member']);
});
