// 3.52 "Alive look" P5 (the Alive look design §4, §7 P5): the Look page's card
// "Her moving pictures" (web/alive-card.js) on a fake page and a fake server, source checks of its wiring,
// and the routes it needs (GET /api/look/alive?engines=1, GET/PUT /api/look/alive/settings). Fakes only:
// no xAI, no ComfyUI, no network.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { aliveSettings, configureAlive } from '../src/alive.ts';
import { loadAliveTemplate } from '../src/alive-comfy.ts';
import { OwnerAuth } from '../src/auth.ts';
import { CompanionSettings, COMPANION_KEYS } from '../src/companions.ts';
import { LOOK_PATHS, LookBuilder } from '../src/look.ts';
import { setNetTransport } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore } from '../src/settings.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

// ------------------------------------------------------------------------------------------------
// the card in Node: a fake page, a fake api(), translation stand-ins
// ------------------------------------------------------------------------------------------------

class FakeEl {
  id: string;
  tagName: string;
  hidden = false;
  disabled = false;
  checked = false;
  value = '';
  textContent = '';
  dataset: Record<string, string> = {};
  children: FakeEl[] = [];
  handlers: Record<string, (() => void)[]> = {};
  constructor(id: string, tag = 'div') {
    this.id = id;
    this.tagName = tag;
  }
  addEventListener(ev: string, fn: () => void) {
    (this.handlers[ev] ??= []).push(fn);
  }
  fire(ev: string) {
    for (const f of this.handlers[ev] ?? []) f();
  }
  replaceChildren(...n: FakeEl[]) {
    this.children = n;
  }
}

const IDS = ['alive-card', 'alive-status', 'alive-engine-why', 'alive-moods', 'alive-go', 'alive-pause', 'alive-resume', 'alive-cancel', 'alive-confirm', 'alive-confirm-yes', 'alive-confirm-no', 'alive-msg', 'alive-open-usage', 'alive-items', 'alive-auto', 'alive-device', ...['comfyui', 'xai', 'none'].flatMap((k) => [`alive-eng-${k}-row`, `alive-eng-${k}`, `alive-eng-${k}-input`])];

function fakePage() {
  const els = new Map(IDS.map((id) => [id, new FakeEl(id)]));
  const $ = (sel: string) => els.get(sel.replace(/^#/, ''));
  const doc = { createElement: (tag: string) => new FakeEl('', tag) };
  return { els, $, doc, el: (id: string) => els.get(id)! };
}

/** web/alive-card.js with its naming.js import swapped for small t() / serverText() stand-ins. */
async function loadCard(): Promise<Record<string, any>> {
  const stub = [
    'const t = (s, p = {}) => String(s).replace(/\\{(\\w+)\\}/g, (m, k) => (k in p ? String(p[k]) : m));',
    'const serverText = (d, f = "") => { const k = d?.errorKey ?? d?.error; return k ? t(String(k), d?.params ?? {}) : f; };',
  ].join('\n');
  const src = web('alive-card.js').replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, stub);
  assert.ok(src.includes(stub), 'naming.js import replaced');
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}

/** A view as GET /api/look/alive gives it (numbers the page could never work out itself). */
function view(o: Record<string, unknown> = {}) {
  const est = (usd: number, min: [number, number]) => ({ comfyui: { engine: 'comfyui', usd: 0, minutes: min, resolution: '720p' }, 'xai-lite': { engine: 'xai-lite', usd, usdHigh: usd * 1.3, minutes: [4, 12], resolution: '720p' }, 'xai-1.5': { engine: 'xai-1.5', usd: 9.99, minutes: [4, 12], resolution: '720p' } });
  return {
    job: null,
    custom: true,
    adult: false,
    needsConfirm: false,
    loops: ['idle'],
    missing: { base: ['listen', 'greet', 'laugh'], moods: ['idle-happy', 'idle-caring', 'idle-sleepy', 'idle-hurt', 'idle-playful'] },
    stills: { count: 7, of: 7 },
    frames: { have: 28, of: 30 },
    estimate: { base: est(0.43, [4, 11]), withMoods: est(1.47, [9, 26]) },
    ...o,
  };
}
const ENG_ALL = { comfyui: { ok: true, reachable: true }, xai: { ok: true } };
const ENG_NONE = { comfyui: { ok: false, reachable: false, message: "Your PC didn't answer: is it on, with ComfyUI running?" }, xai: { ok: false, message: 'Add an xAI key (Settings → Pictures from her) or sign in to Grok to make her videos with Grok Imagine.' } };

/** A fake api(): answers from a script, records every call; errors carry .data like web/app.js api(). */
function fakeApi(answer: (path: string, opts: { method?: string; body?: any }) => unknown) {
  const calls: { path: string; method: string; body?: any }[] = [];
  const api = async (path: string, opts: { method?: string; body?: any } = {}) => {
    calls.push({ path, method: opts.method ?? 'GET', ...(opts.body !== undefined ? { body: opts.body } : {}) });
    const r = answer(path, opts);
    if (r instanceof Error) throw r;
    return structuredClone(r);
  };
  return { api, calls };
}
const httpError = (status: number, message: string, data: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, data: { error: message, ...data } });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('P5 status line: pictures n/7 · moving frames n/30 · video loops n/4, moods only when present', async () => {
  const C = await loadCard();
  assert.equal(C.statusText(view()), 'pictures 7/7 · moving frames 28/30 · video loops 1/4');
  assert.equal(C.statusText(view({ loops: ['idle', 'listen', 'idle-happy'] })), 'pictures 7/7 · moving frames 28/30 · video loops 2/4 · mood videos 1/5');
  assert.match(C.statusText(view({ loops: [], job: { moods: true, items: [] } })), /mood videos 0\/5$/, 'a job making moods shows them');
});

test('P5 engine choice: the server estimate as given; My PC and Grok only when the server says they work', async () => {
  const C = await loadCard();
  const all = C.engineChoices(view({ engines: ENG_ALL }), false);
  assert.equal(all.comfyui.show, true);
  assert.equal(all.comfyui.text, 'My PC (ComfyUI) — free, about 4–11 minutes');
  assert.equal(all.xai.text, 'Grok Imagine video — about $0.43 (720p)', "the server's dollars, never worked out here");
  assert.equal(all.none.text, 'Skip videos (moving frames only)');
  assert.deepEqual(all.why, []);
  assert.equal(C.defaultEngine(all), 'comfyui', 'his PC first');
  const moods = C.engineChoices(view({ engines: ENG_ALL }), true);
  assert.equal(moods.xai.text, 'Grok Imagine video — about $1.47 (720p)', 'the mood checkbox uses the estimate with moods');
  assert.equal(moods.comfyui.text, 'My PC (ComfyUI) — free, about 9–26 minutes');
  // Nothing reachable: only Skip videos, with the plain reasons.
  const none = C.engineChoices(view({ engines: ENG_NONE }), false);
  assert.equal(none.comfyui.show, false);
  assert.equal(none.xai.show, false);
  assert.equal(none.none.show, true);
  assert.equal(C.defaultEngine(none), 'none');
  assert.match(none.why.join(' '), /Your PC didn't answer/);
  assert.match(none.why.join(' '), /Add an xAI key/);
  // The PC answers but misses nodes: its message, and Grok offered.
  const setup = C.engineChoices(view({ engines: { comfyui: { ok: false, reachable: true, message: 'Your PC can make her videos once this is fixed: {why}', params: { why: 'ComfyUI is missing these nodes: WanFirstLastFrameToVideo.' } }, xai: { ok: true } } }), false);
  assert.equal(setup.comfyui.show, false);
  assert.equal(setup.xai.show, true);
  assert.match(setup.why.join(' '), /missing these nodes: WanFirstLastFrameToVideo\. Until then, Grok Imagine video can make them\./);
  assert.equal(C.defaultEngine(setup), 'xai');
  // Before the server said anything about the engines: no paid option at all.
  const unknown = C.engineChoices(view(), false);
  assert.equal(unknown.xai.show, false);
  assert.equal(unknown.comfyui.show, false);
  // The page never prices anything itself.
  assert.doesNotMatch(web('alive-card.js'), /0\.03|0\.14|per second|RETRY|\* 1\.3/, 'no price constants in the page');
});

test('P5 progress lines and the plain notes (spend limit, waiting for your PC)', async () => {
  const C = await loadCard();
  const job = { state: 'running', moods: false, items: [{ id: 'frames', state: 'done' }, { id: 'idle', state: 'running' }, { id: 'listen', state: 'todo' }, { id: 'greet', state: 'failed', error: "Grok's filter stopped this video" }, { id: 'idle-happy', state: 'skipped', error: 'This mood has no picture yet, so it has no video.' }] };
  assert.deepEqual(
    C.itemLines(job).map((l: any) => [l.state, l.text]),
    [
      ['done', 'Pictures and moving frames: done'],
      ['making', 'Resting video: making…'],
      ['waiting', 'Listening video: waiting'],
      ['failed', "Hello video: failed — Grok's filter stopped this video"],
      ['skipped', 'Happy mood video: skipped — This mood has no picture yet, so it has no video.'],
    ],
  );
  assert.equal(C.itemLines({ ...job, state: 'paused' })[1].state, 'waiting', 'a paused job makes nothing right now');
  const spend = C.jobNote({ state: 'paused', reason: 'The monthly limit for her-video ($5.00) is reached.', reasonKey: 'The monthly limit for {tool} ({usd}) is reached.', params: { usd: '$5.00', tool: 'her-video' }, items: [] });
  assert.match(spend.text, /^The monthly limit for her-video \(\$5\.00\) is reached\. Raise the limit for her videos in Usage and costs/);
  assert.equal(spend.page, 'dh-usage');
  const pc = C.jobNote({ state: 'waiting-pc', reason: "Your PC didn't answer: is it on, with ComfyUI running?", items: [] });
  assert.match(pc.text, /Your PC didn't answer.*Turn your PC on with ComfyUI running, then press Resume\. Or cancel and pick Grok Imagine video\./);
  assert.match(C.jobNote({ state: 'running', items: [] }).text, /You can leave this page/);
  assert.match(C.jobNote({ state: 'done', items: [{ state: 'failed' }, { state: 'done' }] }).text, /1 could not be made/);
  assert.equal(C.jobNote({ state: 'failed', reason: 'ComfyUI said 400: bad', items: [] }).text, 'ComfyUI said 400: bad');
});

test('P5 the card: loads the real state, hides what is unavailable, follows look-progress, never blocks', async () => {
  const C = await loadCard();
  const p = fakePage();
  let state = view();
  let engines: unknown = ENG_NONE;
  const { api, calls } = fakeApi((path) => (path === '/look/alive/settings' ? { auto: 'pc' } : path.includes('engines=1') ? { ...state, engines } : state));
  const pending: (() => void)[] = [];
  const card = C.aliveCard({ $: p.$, api, doc: p.doc, later: (fn: () => void) => pending.push(fn), deviceSetting: () => 'wifi' });
  card.wire();
  await card.load({ open: true });
  assert.equal(calls[0].path, '/look/alive?engines=1', 'the engines are asked when the page opens');
  assert.equal(p.el('alive-card').hidden, false);
  assert.equal(p.el('alive-status').textContent, 'pictures 7/7 · moving frames 28/30 · video loops 1/4');
  assert.equal(p.el('alive-eng-comfyui-row').hidden, true, 'My PC hidden: it did not answer');
  assert.equal(p.el('alive-eng-xai-row').hidden, true, 'Grok hidden: no key');
  assert.equal(p.el('alive-eng-none-row').hidden, false);
  assert.equal(p.el('alive-eng-none-input').checked, true);
  assert.match(p.el('alive-engine-why').textContent, /Your PC didn't answer.*Add an xAI key/);
  assert.equal(p.el('alive-go').disabled, false, 'the frames can still be made');
  // Every frame there and Skip videos the only choice: nothing to press, and why.
  state = view({ frames: { have: 30, of: 30 } });
  await card.load({ open: true });
  assert.equal(p.el('alive-go').disabled, true);
  assert.equal(p.el('alive-msg').textContent, 'Her pictures and moving frames are all there: her videos need My PC or Grok Imagine video.');
  state = view();
  assert.equal(p.el('alive-auto').value, 'pc');
  assert.equal(p.el('alive-device').textContent, 'Moving video on this device: Wi-Fi only. Change it in Appearance.');
  // Engines available: My PC first, the server's estimate; the mood box switches to the bigger estimate.
  engines = ENG_ALL;
  await card.load({ open: true });
  assert.equal(p.el('alive-eng-comfyui-row').hidden, false);
  assert.equal(p.el('alive-eng-comfyui-input').checked, true);
  assert.equal(p.el('alive-eng-xai').textContent, 'Grok Imagine video — about $0.43 (720p)');
  p.el('alive-moods').checked = true;
  p.el('alive-moods').fire('change');
  assert.equal(p.el('alive-eng-xai').textContent, 'Grok Imagine video — about $1.47 (720p)');
  // A job running: progress events read the state again (one read for a burst), lines per item.
  state = view({ job: { state: 'running', moods: false, items: [{ id: 'idle', state: 'running' }, { id: 'listen', state: 'todo' }] } });
  const before = calls.length;
  card.onProgress({ type: 'look-progress', done: 0, total: 2, item: 'idle', state: 'running' });
  card.onProgress({ type: 'look-progress', done: 0, total: 2, item: 'idle', state: 'running' });
  assert.equal(calls.length, before, 'nothing awaited in the event itself');
  pending.splice(0).at(-1)!();
  await tick();
  assert.equal(calls.length, before + 1, 'one read');
  assert.equal(calls.at(-1)!.path, '/look/alive', 'progress does not ask ComfyUI again');
  assert.deepEqual(p.el('alive-items').children.map((li) => [li.dataset.state, li.textContent]), [['making', 'Resting video: making…'], ['waiting', 'Listening video: waiting']]);
  assert.equal(p.el('alive-go').hidden, true);
  assert.equal(p.el('alive-pause').hidden, false);
  assert.equal(p.el('alive-cancel').hidden, false);
  assert.equal(p.el('alive-resume').hidden, true);
  assert.equal(p.el('alive-eng-xai-input').disabled, true, 'the choice is locked while a job runs');
  assert.match(p.el('alive-msg').textContent, /You can leave this page/);
  // Done: the next state says so.
  state = view({ loops: ['idle', 'listen'], job: { state: 'done', moods: false, items: [{ id: 'idle', state: 'done' }, { id: 'listen', state: 'done' }] } });
  card.onProgress({ type: 'look-progress', done: 2, total: 2, item: 'done', state: 'done' });
  pending.splice(0).at(-1)!();
  await tick();
  assert.equal(p.el('alive-msg').textContent, 'Done: she moves on her own now.');
  assert.equal(p.el('alive-go').hidden, false);
  // Not her look page (or the demo, a member): the card hides.
  const p2 = fakePage();
  const c2 = C.aliveCard({ $: p2.$, api: fakeApi(() => httpError(403, 'Not on the demo server.')).api, doc: p2.doc });
  await c2.load({ open: true });
  assert.equal(p2.el('alive-card').hidden, true);
  const p3 = fakePage();
  const c3 = C.aliveCard({ $: p3.$, api: fakeApi((path) => (path.endsWith('settings') ? { auto: 'pc' } : view({ custom: false }))).api, doc: p3.doc });
  await c3.load({ open: true });
  assert.equal(p3.el('alive-card').hidden, true, 'the default look has no videos to make');
});

test('P5 Bring her to life: starts with the picked engine, pause/resume/cancel, plain errors', async () => {
  const C = await loadCard();
  const p = fakePage();
  const job = (s: string) => view({ job: { state: s, moods: false, items: [{ id: 'idle', state: s === 'running' ? 'running' : 'todo' }] } });
  const { api, calls } = fakeApi((path, o) => {
    if (path === '/look/alive/settings') return { auto: o.method === 'PUT' ? o.body.auto : 'pc' };
    if (path.startsWith('/look/alive?')) return { ...view(), engines: ENG_ALL };
    if (path === '/look/alive' && o.method === 'POST') return o.body.engine === 'xai' ? httpError(400, "This month's spending limit ($5.00) is reached.") : job('running');
    if (path === '/look/alive/pause') return job('paused');
    if (path === '/look/alive/resume') return job('running');
    if (path === '/look/alive/cancel') return job('cancelled');
    return view();
  });
  const card = C.aliveCard({ $: p.$, api, doc: p.doc, later: () => 0 });
  card.wire();
  await card.load({ open: true });
  p.el('alive-go').fire('click');
  await tick();
  await tick();
  const post = calls.find((c) => c.path === '/look/alive' && c.method === 'POST')!;
  assert.deepEqual(post.body, { engine: 'comfyui', moods: false }, 'only choices, never pictures');
  assert.equal(p.el('alive-pause').hidden, false);
  p.el('alive-pause').fire('click');
  await tick();
  assert.deepEqual(calls.at(-1), { path: '/look/alive/pause', method: 'POST', body: {} });
  assert.equal(p.el('alive-resume').hidden, false);
  assert.equal(p.el('alive-pause').hidden, true);
  assert.equal(p.el('alive-msg').textContent, 'Paused. Press Resume to carry on.');
  p.el('alive-resume').fire('click');
  await tick();
  assert.equal(calls.at(-1)!.path, '/look/alive/resume');
  p.el('alive-cancel').fire('click');
  await tick();
  assert.equal(calls.at(-1)!.path, '/look/alive/cancel');
  assert.equal(p.el('alive-msg').textContent, 'Cancelled. What was finished is kept.');
  assert.equal(p.el('alive-cancel').hidden, true);
  // Grok picked, the server refuses: its plain words, kept until the next press.
  p.el('alive-eng-comfyui-input').checked = false;
  p.el('alive-eng-xai-input').checked = true;
  p.el('alive-eng-xai-input').fire('change');
  assert.equal(await card.start(), false);
  assert.equal(calls.at(-1)!.body.engine, 'xai');
  assert.equal(p.el('alive-msg').textContent, "This month's spending limit ($5.00) is reached.");
  assert.equal(p.el('alive-msg').dataset.kind, 'error');
  card.render();
  assert.equal(p.el('alive-msg').textContent, "This month's spending limit ($5.00) is reached.", 'a re-render keeps the answer');
  // The automatic setting.
  p.el('alive-auto').value = 'always';
  p.el('alive-auto').fire('change');
  await tick();
  assert.deepEqual(calls.at(-1), { path: '/look/alive/settings', method: 'PUT', body: { auto: 'always' } });
  assert.equal(p.el('alive-auto').value, 'always');
});

test('P5 uploaded-photo look: the server asks (needsConfirm), the card asks once, then sends confirm:true', async () => {
  const C = await loadCard();
  const p = fakePage();
  const { api, calls } = fakeApi((path, o) => {
    if (path === '/look/alive/settings') return { auto: 'pc' };
    if (path.startsWith('/look/alive?')) return { ...view({ needsConfirm: true }), engines: ENG_ALL };
    if (path === '/look/alive' && o.method === 'POST') return o.body.confirm === true ? view({ job: { state: 'running', items: [{ id: 'idle', state: 'running' }] } }) : httpError(400, 'This look was made from an uploaded photo. Confirm it shows an adult who agreed to be animated, or an original character.', { needsConfirm: true });
    return view();
  });
  const card = C.aliveCard({ $: p.$, api, doc: p.doc, later: () => 0 });
  card.wire();
  await card.load({ open: true });
  p.el('alive-confirm').hidden = true;
  assert.equal(await card.start(), false);
  assert.equal(p.el('alive-confirm').hidden, false, 'the confirmation shows');
  assert.equal(p.el('alive-msg').textContent, '', 'no error beside it');
  // Cancel: nothing sent.
  p.el('alive-confirm-no').fire('click');
  assert.equal(p.el('alive-confirm').hidden, true);
  assert.equal(p.el('alive-msg').textContent, 'Nothing was made.');
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
  // Again, and confirm.
  await card.start();
  assert.equal(p.el('alive-confirm').hidden, false);
  assert.equal(await card.confirmYes(), true);
  const posts = calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posts.at(-1)!.body, { engine: 'comfyui', moods: false, confirm: true });
  assert.equal(p.el('alive-confirm').hidden, true);
  assert.equal(p.el('alive-pause').hidden, false);
  // The exact wording the owner chose is on the page.
  assert.ok(web('index.html').includes(C.CONFIRM_TEXT), 'the confirmation wording');
  assert.equal(C.CONFIRM_TEXT, 'This is a picture of an adult who agreed to be animated, or an original character');
});

// ------------------------------------------------------------------------------------------------
// source checks of the wiring
// ------------------------------------------------------------------------------------------------

test('P5 wiring: the card under Her look now, SSE look-progress, the Appearance link, tips, CSS', () => {
  const html = web('index.html');
  const app = web('app.js');
  const page = html.slice(html.indexOf('data-page="her-look"'), html.indexOf('</section>', html.indexOf('data-page="her-look"')));
  assert.ok(page.indexOf('id="alive-card"') > page.indexOf('id="look-now"'), 'under Her look now');
  assert.ok(page.indexOf('id="alive-card"') < page.indexOf('id="look-desc"'), 'before the look builder');
  for (const id of IDS) assert.ok(page.includes(`id="${id}"`), id);
  assert.match(page, /<h3>Her moving pictures/);
  assert.match(page, />Bring her to life</);
  assert.match(page, /Add mood videos \(\+5\)/);
  assert.match(page, /Skip videos \(moving frames only\)/);
  assert.match(page, /<option value="off">Off<\/option><option value="pc">Only on my PC<\/option><option value="always">Always<\/option>/);
  assert.match(page, /data-open-page="you-appearance"/, 'the Moving video setting is linked, not copied');
  assert.doesNotMatch(page.slice(page.indexOf('id="alive-card"')), /id="ap-alive"/);
  for (const m of page.matchAll(/data-tip="([^"]*)"/g)) assert.ok(m[1].length <= 260, `tip ≤ 260: ${m[1].length}`);
  assert.match(app, /import \{ aliveCard \} from '\.\/alive-card\.js';/);
  assert.match(app, /es\.addEventListener\('look-progress', \(e\) => herAlive\.onProgress\(JSON\.parse\(e\.data\)\)\)/);
  assert.match(app, /void herAlive\.load\(\{ open: opts\?\.opening === true \}\)/, 'refreshLook reads the real state');
  assert.match(app, /await refreshLook\(\{ opening: true \}\)/, 'opening the page asks the engines again');
  assert.match(web('v4.css'), /\.alive-card \{/);
  // The card never touches money or engines itself: only the server's routes.
  const card = web('alive-card.js');
  assert.doesNotMatch(card, /x\.ai|8188|comfy\.org|fetch\(/, 'no engine address, no fetch of its own');
  for (const path of ['/look/alive', '/look/alive/settings', '/look/alive/${kind}']) assert.ok(card.includes(`\`${path}`) || card.includes(`'${path}'`), path);
});

// ------------------------------------------------------------------------------------------------
// the routes
// ------------------------------------------------------------------------------------------------

const outside: string[] = [];
setNetTransport(async (input) => {
  const url = String(input instanceof Request ? input.url : input);
  outside.push(url);
  throw new Error(`network in a test: ${url}`);
});
test.after(() => {
  setNetTransport();
  assert.deepEqual(outside, [], 'no request left this computer');
});

const jpeg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);
function lookOn(dir: string): LookBuilder {
  const look = join(dir, 'look');
  mkdirSync(join(look, 'sara', 'frames'), { recursive: true });
  for (const rel of LOOK_PATHS) writeFileSync(join(look, rel), jpeg(rel === 'sara-portrait.jpg' ? 'her' : `her-${rel}`));
  writeFileSync(join(look, 'meta.json'), JSON.stringify({ style: 'illustrated', place: 'room' }));
  return new LookBuilder({ dataDir: dir, key: async () => 'k' });
}

/** A ComfyUI stand-in: off, missing nodes, or with every node of the template. */
function fakeComfy(mode: 'off' | 'missing' | 'ok') {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    if (mode === 'off') throw new Error('connect ECONNREFUSED');
    if (url.endsWith('/system_stats')) return Response.json({ devices: [{ name: 'RTX 5090', vram_free: 30 * 1024 ** 3 }] });
    if (url.endsWith('/object_info')) return Response.json(mode === 'ok' ? Object.fromEntries(Object.values(loadAliveTemplate()).map((n) => [String(n.class_type), { input: { required: {} } }])) : {});
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, asked };
}

async function rig(t: TestContext, o: { mode?: 'owner' | 'member' | 'demo'; comfy?: 'off' | 'missing' | 'ok'; key?: boolean } = {}) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-28T10:00:00Z') });
  app.look = lookOn(dir) as never;
  const comfy = fakeComfy(o.comfy ?? 'off');
  const xaiCalls: string[] = [];
  configureAlive(app, { xai: { key: async () => (o.key === false ? undefined : 'k'), fetch: (async (u: string) => (xaiCalls.push(u), Promise.reject(new Error('no xAI in tests')))) as never }, comfy: { base: () => 'http://127.0.0.1:1', fetch: comfy.fetch as never }, sleep: async () => {}, postProcess: async () => undefined });
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), ...(o.mode === 'demo' ? { demo: true } : {}), ...(o.mode === 'member' ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Alex', status: 'active', limits: { voice: true, pictures: true } }), apps: () => [app], deleteSelf: async () => {} } } : {}) } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const api = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { Origin: base, authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, dir, api, comfy, xaiCalls };
}

async function withLocalNet<T>(fn: () => Promise<T>): Promise<T> {
  setNetTransport(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('http://127.0.0.1:') && !url.startsWith('http://127.0.0.1:1/')) return fetch(input, init);
    outside.push(url);
    throw new Error(`network in a test: ${url}`);
  });
  try {
    return await fn();
  } finally {
    setNetTransport(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      outside.push(url);
      throw new Error(`network in a test: ${url}`);
    });
  }
}

test('P5 route: GET /api/look/alive?engines=1 says which engines work, with the plain reasons', async (t) => {
  await withLocalNet(async () => {
    const off = await rig(t, { comfy: 'off', key: false });
    const plain = await off.api('/api/look/alive');
    assert.equal(plain.status, 200);
    assert.equal(plain.body.engines, undefined, 'only when asked');
    assert.equal(off.comfy.asked.length, 0, 'a plain read never asks ComfyUI');
    const v = await off.api('/api/look/alive?engines=1');
    assert.equal(v.body.engines.comfyui.ok, false);
    assert.equal(v.body.engines.comfyui.reachable, false);
    assert.match(v.body.engines.comfyui.message, /Your PC didn't answer/);
    assert.equal(v.body.engines.xai.ok, false);
    assert.match(v.body.engines.xai.message, /Add an xAI key/);
    assert.ok(v.body.estimate.base['xai-lite'].usd > 0, 'the estimate is there for the page');
    // Asked again soon: kept (ComfyUI's node list is not fetched on every look).
    const n = off.comfy.asked.length;
    await off.api('/api/look/alive?engines=1');
    assert.equal(off.comfy.asked.length, n);
    const missing = await rig(t, { comfy: 'missing' });
    const m = (await missing.api('/api/look/alive?engines=1')).body.engines;
    assert.equal(m.comfyui.ok, false);
    assert.equal(m.comfyui.reachable, true);
    assert.equal(m.comfyui.message, 'Your PC can make her videos once this is fixed: {why}');
    assert.match(m.comfyui.params.why, /ComfyUI is missing these nodes/);
    assert.equal(m.xai.ok, true);
    const ok = await rig(t, { comfy: 'ok' });
    const e = (await ok.api('/api/look/alive?engines=1')).body.engines;
    assert.deepEqual(e.comfyui, { ok: true, reachable: true });
    // Adults-only look: Grok is not offered.
    writeFileSync(join(ok.dir, 'look', 'meta.json'), JSON.stringify({ style: 'photo', adult: true }));
    const { aliveFor } = await import('../src/alive.ts');
    const adult = await aliveFor(ok.app as never)!.engines(true);
    assert.equal(adult.xai.ok, false);
    assert.match(adult.xai.message!, /not used for adults-only looks/);
    for (const r of [off, missing, ok]) assert.deepEqual(r.xaiCalls, [], 'nothing asked of xAI');
  });
});

test('P5 route: the automatic setting, owner only, never on the demo, checked, kept per companion', async (t) => {
  await withLocalNet(async () => {
    const { api, app } = await rig(t);
    assert.deepEqual((await api('/api/look/alive/settings')).body, { auto: 'pc' }, 'Only on my PC by default');
    const put = await api('/api/look/alive/settings', 'PUT', { auto: 'off' });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body, { auto: 'off' });
    assert.equal(app.settings.get().aliveAuto, 'off');
    assert.equal(aliveSettings(app.settings.get()).auto, 'off');
    assert.equal((await api('/api/look/alive/settings', 'PUT', { auto: 'paid' })).status, 400);
    const extra = await api('/api/look/alive/settings', 'PUT', { auto: 'always', comfyUrl: 'http://evil' });
    assert.equal(extra.status, 400);
    assert.match(extra.body.error, /Unknown field comfyUrl/);
    assert.equal((await api('/api/look/alive/settings', 'DELETE')).status, 405);
    for (const mode of ['demo', 'member'] as const) {
      const r = await rig(t, { mode });
      assert.equal((await r.api('/api/look/alive/settings')).status, 403, mode);
      assert.equal((await r.api('/api/look/alive/settings', 'PUT', { auto: 'always' })).status, 403, mode);
      assert.equal((await r.api('/api/look/alive?engines=1')).status, 403, mode);
    }
  });
  // Per companion: hers alone; where ComfyUI is stays the server's.
  assert.ok((COMPANION_KEYS as readonly string[]).includes('aliveAuto'));
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const main = new SettingsStore(dir);
  main.update({ alive: { comfyUrl: 'http://pc:8188' }, aliveAuto: 'always' } as never);
  mkdirSync(join(dir, 'companions', 'mira'), { recursive: true });
  const mira = new CompanionSettings(join(dir, 'companions', 'mira'), main);
  assert.equal(aliveSettings(mira.get()).auto, 'pc', 'a new companion starts at the default');
  mira.update({ aliveAuto: 'off' });
  assert.equal(aliveSettings(mira.get()).auto, 'off');
  assert.equal(aliveSettings(main.get()).auto, 'always', "the main companion's is unchanged");
  assert.equal(aliveSettings(mira.get()).comfyUrl, 'http://pc:8188', 'the ComfyUI address is shared');
  // An older alive.auto still counts until a choice is made.
  mkdirSync(join(dir, 'old'));
  const old = new SettingsStore(join(dir, 'old'));
  old.update({ alive: { auto: 'off' } } as never);
  assert.equal(aliveSettings(old.get()).auto, 'off');
});
