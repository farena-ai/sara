// T106: the product's name ({brand} in built-in words, BRAND in src/identity.ts) is never the companion's
// name. With a companion called Mira (she, he or they), brand words still say Noetrel and her words say
// Mira, in English and in translations, in the browser (web/naming.js, web/help-i18n.js) and on the
// server (tr, personalize). A different BRAND shows in brand words only. Owners whose companion is
// still called Sara see the same words as before.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRAND, personalize, personalizeTranslation, swapName, useBrand, withBrand, type Identity } from '../src/identity.ts';
import { tr } from '../src/i18n.ts';
import { send } from '../src/http.ts';
import { ROOT, tempDir } from './helpers.ts';

// Real keys of the app: one about the product, one about her.
const APP = 'A new version of {brand} is ready: open Settings → Updates';
const HER = 'What Sara remembers';
const dict = (lang: string) => JSON.parse(readFileSync(join(ROOT, 'web', 'i18n', `${lang}.json`), 'utf8')) as Record<string, string>;
const MIRAS: Identity[] = [
  { name: 'Mira', pronouns: 'she' },
  { name: 'Mira', pronouns: 'he' },
  { name: 'Mira', pronouns: 'they' },
];
after(() => useBrand());

test('BRAND is Noetrel (T126), and the two keys exist in every translation', () => {
  assert.equal(BRAND, 'Noetrel');
  for (const l of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    assert.match(dict(l)[APP], /\{brand\}/, `${l}: the product stays a placeholder`);
    assert.match(dict(l)[HER], /\bSara\b/, `${l}: her name is still written Sara`);
  }
});

test('server: with Mira (she, he, they) brand words say Noetrel and hers say Mira, in en, es, fr and de', () => {
  for (const who of MIRAS) {
    assert.equal(tr(APP, 'en', undefined, who), 'A new version of Noetrel is ready: open Settings → Updates');
    assert.equal(tr(HER, 'en', undefined, who), 'What Mira remembers');
    assert.equal(tr(APP, 'es', undefined, who), 'Hay una versión nueva de Noetrel: abre Ajustes → Actualizaciones');
    assert.equal(tr(HER, 'es', undefined, who), 'Lo que Mira recuerda');
    assert.equal(tr(APP, 'fr', undefined, who), 'Une nouvelle version de Noetrel est prête : ouvrez Réglages → Mises à jour');
    assert.equal(tr(HER, 'fr', undefined, who), 'Ce dont Mira se souvient');
    assert.equal(tr(APP, 'de', undefined, who), 'Eine neue Version von Noetrel ist bereit: Einstellungen → Updates öffnen');
    assert.equal(tr(HER, 'de', undefined, who), 'Woran Mira sich erinnert');
  }
  // Mixed sentences: the app stays Noetrel, she is Mira.
  assert.equal(personalize('Install the {brand} app for Windows or Mac and switch on "Let Sara use this computer" in it.', MIRAS[1]), 'Install the Noetrel app for Windows or Mac and switch on "Let Mira use this computer" in it.');
  assert.equal(
    personalizeTranslation('Sara is using the {brand} browser on your computer.', 'Sara utilise le navigateur de {brand} sur ton ordinateur.', MIRAS[1], 'fr'),
    'Mira utilise le navigateur de Noetrel sur ton ordinateur.',
  );
  // No guessing any more: a bare "Sara" in built-in words is her name, even next to "app".
  assert.equal(swapName('Sara app', 'Mira'), 'Mira app');
});

test('server: a companion still called Sara is Sara in her words, and the app is Noetrel', () => {
  const sara: Identity = { name: 'Sara', pronouns: 'she' };
  for (const l of ['en', 'es', 'fr', 'de', 'pt-BR', 'it']) {
    const plain = l === 'en' ? APP : dict(l)[APP];
    const before = plain.split('{brand}').join(BRAND);
    assert.equal(tr(APP, l), before, `${l} without an identity`);
    assert.equal(tr(APP, l, undefined, sara), before, `${l} for Sara`);
    assert.doesNotMatch(tr(APP, l, undefined, sara), /\{brand\}/);
  }
  // Values are filled after the brand, so text from the owner that holds "{brand}" stays as written.
  assert.equal(tr('Restart {brand}: {x}', 'en', { x: 'my {brand} note' }), 'Restart Noetrel: my {brand} note');
});

test('server: another BRAND shows in brand words only, never in hers or as her name', () => {
  useBrand('Kithra');
  try {
    for (const who of [...MIRAS, { name: 'Sara', pronouns: 'she' } as Identity]) {
      assert.equal(tr(APP, 'en', undefined, who), 'A new version of Kithra is ready: open Settings → Updates');
      assert.equal(tr(APP, 'fr', undefined, who), 'Une nouvelle version de Kithra est prête : ouvrez Réglages → Mises à jour');
      assert.equal(tr(HER, 'en', undefined, who), `What ${who.name} remembers`);
      assert.doesNotMatch(tr(HER, 'es', undefined, who), /Kithra/);
    }
    assert.equal(withBrand('{brand} Classic'), 'Kithra Classic');
  } finally {
    useBrand();
  }
  assert.equal(withBrand('{brand} Classic'), 'Noetrel Classic');
});

test('server: an error naming the product reads right everywhere and keeps its key for the app', () => {
  let body = '';
  const res = { writeHead() {}, end(b: string) { body = b; } } as unknown as Parameters<typeof send>[0];
  send(res, 400, { error: 'Restart {brand} to open it again.' });
  assert.deepEqual(JSON.parse(body), { error: 'Restart Noetrel to open it again.', errorKey: 'Restart {brand} to open it again.' });
  send(res, 200, { text: 'Restart {brand}' });
  assert.deepEqual(JSON.parse(body), { text: 'Restart {brand}' }, 'other replies are left for the app to show');
});

// ---- Browser: web/naming.js and web/help-i18n.js on a small stand-in page ----
class Tx {
  nodeType = 3;
  parentElement: El | null = null;
  nodeValue: string;
  constructor(v: string) {
    this.nodeValue = v;
  }
}
class El {
  nodeType = 1;
  attrs = new Map<string, string>();
  children: (El | Tx)[] = [];
  parentElement: El | null = null;
  localName: string;
  constructor(tag: string, kids: string[] = []) {
    this.localName = tag;
    for (const k of kids) this.append(new Tx(k));
  }
  append(n: El | Tx) {
    n.parentElement = this;
    this.children.push(n);
  }
  get open() {
    return false;
  }
  get childNodes() {
    return this.children;
  }
  hasAttribute(a: string) {
    return this.attrs.has(a);
  }
  getAttribute(a: string) {
    return this.attrs.get(a) ?? null;
  }
  setAttribute(a: string, v: string) {
    this.attrs.set(a, v);
  }
  matches(sel: string) {
    return sel.split(',').some((s) => s.trim() === this.localName);
  }
  closest(sel: string): El | null {
    for (let e: El | null = this; e; e = e.parentElement) if (e.matches(sel)) return e;
    return null;
  }
  get text(): string {
    return this.children.map((c) => (c instanceof Tx ? c.nodeValue : c.text)).join('');
  }
}
// Like the browser's: SHOW_TEXT (4) alone gives text nodes only.
const walker = (root: El, what = 5) => {
  const list: (El | Tx)[] = [];
  const visit = (e: El) => {
    for (const c of e.children) {
      if (c instanceof Tx || what !== 4) list.push(c);
      if (c instanceof El) visit(c);
    }
  };
  visit(root);
  let i = 0;
  return { nextNode: () => list[i++] ?? null };
};
const identityUrl = JSON.stringify(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href);

/** A page with one product heading and one about her, and the globals the web modules use. */
function standIn(lang: string, session: unknown) {
  const app = new El('h2', [APP]);
  const her = new El('h3', [HER]);
  const body = new El('body', []);
  body.append(app);
  body.append(her);
  const g = globalThis as Record<string, unknown>;
  g.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  g.NodeFilter = { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  g.MutationObserver = class {
    observe() {}
    disconnect() {}
  };
  const store = new Map([['sara.lang', lang]]);
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  g.document = {
    readyState: 'complete',
    documentElement: { lang: 'en' },
    body,
    title: 'Help · {brand}',
    querySelector: () => null,
    querySelectorAll: (sel: string) => (sel.includes('main h2') ? [app, her] : []),
    createTreeWalker: walker,
    addEventListener() {},
  };
  g.addEventListener = () => {};
  g.location = { hash: '' };
  g.fetch = async (url: string) => {
    if (String(url).startsWith('/i18n/')) return new Response(readFileSync(join(ROOT, 'web', 'i18n', `${String(url).slice(6)}`), 'utf8'), { status: 200 });
    return new Response(JSON.stringify(session), { status: 200 });
  };
  return { app, her };
}
async function load(file: string) {
  const src = readFileSync(join(ROOT, 'web', file), 'utf8').replace("'./identity.js'", identityUrl);
  const tmp = tempDir();
  const out = join(tmp.dir, file.replace(/\.js$/, '.mjs'));
  writeFileSync(out, src);
  try {
    return (await import(`${pathToFileURL(out).href}?${Math.random()}`)) as Record<string, (...a: unknown[]) => unknown>;
  } finally {
    tmp.cleanup();
  }
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('browser (naming.js): Mira is named in her words only, in en, es and fr; another BRAND only in brand words', async () => {
  const { app, her } = standIn('en', {});
  const n = await load('naming.js');
  for (const who of MIRAS) {
    n.setIdentity(who);
    await n.setLanguage('en');
    assert.equal(app.text, 'A new version of Noetrel is ready: open Settings → Updates');
    assert.equal(her.text, 'What Mira remembers');
    assert.equal(n.t('Download {brand} {latest}', { latest: '9.9.9' }), 'Download Noetrel 9.9.9');
    await n.setLanguage('es');
    assert.equal(app.text, 'Hay una versión nueva de Noetrel: abre Ajustes → Actualizaciones');
    assert.equal(her.text, 'Lo que Mira recuerda');
    await n.setLanguage('fr');
    assert.equal(app.text, 'Une nouvelle version de Noetrel est prête : ouvrez Réglages → Mises à jour');
    assert.equal(her.text, 'Ce dont Mira se souvient');
  }
  useBrand('Kithra');
  try {
    await n.setLanguage('en');
    assert.equal(app.text, 'A new version of Kithra is ready: open Settings → Updates');
    assert.equal(her.text, 'What Mira remembers');
    n.setIdentity({ name: 'Sara', pronouns: 'she' });
    assert.equal(her.text, 'What Sara remembers', 'her default name is not the brand');
    assert.equal(n.t('The {brand} team'), 'The Kithra team');
  } finally {
    useBrand();
  }
  n.setIdentity({ name: 'Sara', pronouns: 'she' });
  await n.setLanguage('en');
  assert.equal(app.text, 'A new version of Noetrel is ready: open Settings → Updates', 'the default owner sees what he saw before');
});

test('browser (help-i18n.js): the guide fills {brand} for everyone and names Mira only in her words', async () => {
  // Signed out, English: the brand is filled at once, her default name stays.
  let page = standIn('en', {});
  await load('help-i18n.js');
  await settle();
  assert.equal(page.app.text, 'A new version of Noetrel is ready: open Settings → Updates');
  assert.equal(page.her.text, HER);
  assert.equal((globalThis as { document: { title: string } }).document.title, 'Help · Noetrel');
  // Signed in with Mira, in French and German.
  for (const lang of ['fr', 'de']) {
    page = standIn(lang, { identity: { name: 'Mira', pronouns: 'he' } });
    await load('help-i18n.js');
    await settle();
    assert.equal(page.app.text, lang === 'fr' ? 'Une nouvelle version de Noetrel est prête : ouvrez Réglages → Mises à jour' : 'Eine neue Version von Noetrel ist bereit: Einstellungen → Updates öffnen');
    assert.equal(page.her.text, lang === 'fr' ? 'Ce dont Mira se souvient' : 'Woran Mira sich erinnert');
  }
});
