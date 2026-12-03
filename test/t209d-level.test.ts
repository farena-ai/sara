// T209 D: Simple or Expert for the whole app (web/ui-level.js), the helper other parts use.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function fakePage() {
  const bus = new EventTarget();
  const items = new Map<string, string>();
  const g = globalThis as Any;
  const saved = { document: g.document, localStorage: g.localStorage, addEventListener: g.addEventListener, removeEventListener: g.removeEventListener, dispatchEvent: g.dispatchEvent };
  g.document = { documentElement: { dataset: {} as Record<string, string> } };
  g.localStorage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, String(v)), removeItem: (k: string) => void items.delete(k) };
  g.addEventListener = bus.addEventListener.bind(bus);
  g.removeEventListener = bus.removeEventListener.bind(bus);
  g.dispatchEvent = bus.dispatchEvent.bind(bus);
  return {
    items,
    html: g.document.documentElement,
    restore() {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k];
        else g[k] = v;
      }
    },
  };
}

const load = async () => import(`${pathToFileURL(join(ROOT, 'web', 'ui-level.js')).href}?v=${Math.random()}`);

/** A fake element: closest() walks the marked chain. */
const elem = (marked: boolean, parent: Any = null): Any => {
  const e: Any = { attrs: new Set(marked ? ['data-expert'] : []), parent };
  e.toggleAttribute = (n: string, on: boolean) => (on ? e.attrs.add(n) : e.attrs.delete(n));
  e.closest = (sel: string) => {
    for (let n = e; n; n = n.parent) if (sel === '[data-expert]' && n.attrs.has('data-expert')) return n;
    return null;
  };
  return e;
};

test('T209 D level: nothing known shows everything; marks, isExpertOnly and shownAt', async () => {
  const page = fakePage();
  try {
    const m = await load();
    assert.deepEqual([...m.LEVELS], ['simple', 'expert']);
    assert.equal(m.getLevel(), 'expert', 'before any answer nothing is hidden');
    const box = elem(true);
    const inside = elem(false, box);
    const plain = elem(false);
    assert.equal(m.isExpertOnly(inside), true, 'a child of a marked element is expert-only');
    assert.equal(m.isExpertOnly(plain), false);
    assert.equal(m.isExpertOnly(null), false);
    assert.equal(m.shownAt(inside, 'simple'), false);
    assert.equal(m.shownAt(inside, 'expert'), true);
    assert.equal(m.shownAt(plain, 'simple'), true);
    m.markExpert(plain);
    assert.equal(m.isExpertOnly(plain), true);
    m.markExpert(plain, false);
    assert.equal(m.isExpertOnly(plain), false);
    assert.equal(m.cleanLevel('nope'), null);
  } finally {
    page.restore();
  }
});

test('T209 D level: the owner switch saves on the server, tells listeners once per change, and the page shows it', async () => {
  const page = fakePage();
  try {
    const m = await load();
    const calls: Any[] = [];
    const api = async (path: string, o: Any = {}) => {
      calls.push([path, o.method ?? 'GET', o.body]);
      return path === '/ui-level' && !o.method ? { level: 'simple', canSave: true } : { level: o.body?.level };
    };
    const heard: string[] = [];
    const off = m.onLevel((l: string) => heard.push(l));
    assert.equal(await m.initLevel({ api, member: () => false }), 'simple');
    assert.equal(page.html.dataset.level, 'simple');
    assert.equal(m.getLevel(), 'simple');
    const r = await m.setLevel('expert');
    assert.deepEqual(r, { level: 'expert', saved: 'server' });
    assert.deepEqual(calls.at(-1), ['/ui-level', 'PUT', { level: 'expert' }]);
    assert.equal(page.html.dataset.level, 'expert');
    m.applyLevel('expert');
    assert.deepEqual(heard, ['simple', 'expert'], 'one event per real change');
    off();
    m.applyLevel('simple');
    assert.deepEqual(heard, ['simple', 'expert'], 'off() stops listening');
    await assert.rejects(() => m.setLevel('bogus'), /simple or expert/);
  } finally {
    page.restore();
  }
});

test('T209 D level: a household member keeps the switch on the device; a refused save falls back to the device', async () => {
  const page = fakePage();
  try {
    const m = await load();
    let puts = 0;
    const api = async (path: string, o: Any = {}) => {
      if (o.method === 'PUT') {
        puts++;
        throw Object.assign(new Error('Only the owner'), { status: 403 });
      }
      return { level: 'simple', canSave: false };
    };
    await m.initLevel({ api, member: () => true });
    assert.equal(m.getLevel(), 'simple', "a member sees the owner's level first");
    assert.deepEqual(await m.setLevel('expert'), { level: 'expert', saved: 'device' });
    assert.equal(puts, 0, 'a member never sends it to the server');
    assert.equal(page.items.get('sara.uiLevel.device'), 'expert');
    // Next visit: the device choice wins for the member.
    page.html.dataset.level = '';
    assert.equal(await m.initLevel({ api, member: () => true }), 'expert');
    // Not known as a member but refused by the server: kept on the device too.
    page.items.delete('sara.uiLevel.device');
    assert.deepEqual(await m.setLevel('simple', { api, member: () => false }), { level: 'simple', saved: 'device' });
    assert.equal(puts, 1);
    // A server that is down: the last level this device saw.
    page.html.dataset.level = '';
    page.items.delete('sara.uiLevel.device');
    assert.equal(await m.initLevel({ api: async () => { throw new Error('offline'); }, member: () => false }), 'simple');
  } finally {
    page.restore();
  }
});
