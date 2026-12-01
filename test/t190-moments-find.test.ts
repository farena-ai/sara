// T190: Find over captions on the Our moments page (web/moments.js): typing in the Find box shows only the
// photos whose caption (or what was said, the place, the outfit, the day) has every word; the album is not
// asked again; a word with no match says so; clearing it brings everything back.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { ROOT } from './helpers.ts';
import { el, FakeEvent, hookWebIdentity, installFakeDom, settle, type FakeElement } from './helpers/fake-dom.ts';

// The large picture view builds itself from innerHTML (not in the small document): a stand-in here.
registerHooks({
  resolve: (spec, context, next) => (spec === './lightbox.js' && /\/web\/(moments|photo-folder)\.js$/.test(String(context.parentURL)) ? { url: 'data:text/javascript,export function openLightbox() {}', shortCircuit: true } : next(spec, context)),
});

const ITEMS = [
  { id: 1, kind: 'photo', image: 'a.jpg', caption: 'Sunset at the beach in Lisbon', text: '', place: 'Lisbon', outfit: '', takenAt: '2026-08-02T18:00:00Z', from: 'owner', captionState: 'done' },
  { id: 2, kind: 'photo', image: 'b.jpg', caption: 'Pancakes for breakfast', text: 'look what I made', place: '', outfit: '', takenAt: '2026-09-10T08:00:00Z', from: 'owner', captionState: 'done' },
  { id: 3, kind: 'photo', image: 'c.jpg', caption: 'A walk on the beach with the dog', text: '', place: 'Porto', outfit: '', takenAt: '2026-10-01T10:00:00Z', from: 'sara', captionState: 'done' },
];

test('moments: the album page has a Find box over captions, outside autosave', () => {
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  const dialog = html.slice(html.indexOf('<dialog id="moments"'), html.indexOf('</dialog>', html.indexOf('<dialog id="moments"')));
  assert.match(dialog, /<div class="mo-ph-search" data-nodirty data-noauto><input id="mo-find" type="search"[^>]*aria-label="Find in the captions"/);
});

test('moments: matchMoment needs every word, in the caption, what was said, the place or the day', async () => {
  hookWebIdentity();
  const w = installFakeDom();
  try {
    const { matchMoment } = await import(pathToFileURL(join(ROOT, 'web', 'moments.js')).href);
    const hits = (q: string) => ITEMS.filter((m) => matchMoment(m, q)).map((m) => m.id);
    assert.deepEqual(hits(''), [1, 2, 3]);
    assert.deepEqual(hits('beach'), [1, 3]);
    assert.deepEqual(hits('BEACH dog'), [3], 'every word, any case');
    assert.deepEqual(hits('made'), [2], 'what was said with it');
    assert.deepEqual(hits('porto'), [3], 'the place');
    assert.deepEqual(hits('2026-09'), [2], 'the day');
    assert.deepEqual(hits('a'), [1, 2, 3], 'one letter alone finds everything');
    assert.deepEqual(hits('snow'), []);
  } finally {
    w.restore();
  }
});

test('moments: typing in Find redraws the album with the matches only, without asking the server again', async (t) => {
  hookWebIdentity();
  const w = installFakeDom();
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
    w.restore();
  });
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    const body = String(url).startsWith('/api/moments/folder')
      ? {}
      : { settings: { mode: 'all' }, items: ITEMS, albums: [], onThisDay: null, pending: 0, waiting: 0, hiddenAdult: 0, phoneApp: false, captioner: null };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const doc = w.document;
  // Every element the module and the photo-folder part look up, by id (a dialog for the two windows).
  const ids = new Set<string>();
  for (const f of ['moments.js', 'photo-folder.js']) for (const m of readFileSync(join(ROOT, 'web', f), 'utf8').matchAll(/\$\('#([\w-]+)/g)) ids.add(m[1]);
  const made = new Map<string, FakeElement>();
  for (const id of ids) {
    const tag = id === 'moments' || id === 'moment-edit' || id === 'scrapbook' ? 'dialog' : id === 'mo-mode' || id === 'me-cover' ? 'select' : /find|name|caption|q$|people|place-name/.test(id) ? 'input' : 'div';
    const e = el(doc, tag, { id });
    made.set(id, e);
    doc.body.append(e);
  }
  made.get('mo-otd')!.append(el(doc, 'div', { class: 'mo-grid' }));
  const mod = await import(pathToFileURL(join(ROOT, 'web', 'moments.js')).href);
  mod.initMoments({ openAtMessage: () => {} });
  await mod.openMoments();
  await settle();
  const captions = () => made.get('mo-list')!.querySelectorAll('.mo-caption').map((x: FakeElement) => x.textContent);
  assert.equal(captions().length, 3);
  const before = asked.filter((u) => u.startsWith('/api/moments?') || u === '/api/moments').length;
  const find = made.get('mo-find')! as FakeElement & { value: string };
  find.value = 'beach';
  find.dispatchEvent(new FakeEvent('input'));
  assert.deepEqual(captions(), ['Sunset at the beach in Lisbon', 'A walk on the beach with the dog']);
  find.value = 'snow';
  find.dispatchEvent(new FakeEvent('input'));
  assert.deepEqual(captions(), []);
  assert.match(made.get('mo-list')!.textContent, /Nothing matches\. Try another word\./);
  find.value = '';
  find.dispatchEvent(new FakeEvent('input'));
  assert.equal(captions().length, 3, 'cleared: everything again');
  assert.equal(asked.filter((u) => u.startsWith('/api/moments?') || u === '/api/moments').length, before, 'the album is not asked again');
});
