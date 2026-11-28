// 3.52 "Alive look" P3 (the Alive look design 3.3-3.5): the client broker.
// The pure parts (web/alive-logic.js: the asset table, the seamless loop's timing, the decode budget, the
// Moving video setting and Wi-Fi only, reduced motion) and source checks of the wiring (lookChanged →
// faceBroker.refresh(), the icons, the per-companion key, the Appearance row, the mounts in web/avatar.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import '../web/companion-keys.js';
// @ts-expect-error plain JS module shared with the browser
import * as A from '../web/alive-logic.js';

const L = A as Record<string, any>;
const web = (f: string) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/alive/assets.json', import.meta.url), 'utf8'));
const KEYS = (globalThis as unknown as { saraKeys: { KEYS: string[]; scoped(k: string, id: string): string } }).saraKeys;

test('Alive: the fixtures are real (tiny mp4s, a poster, a manifest of design 3.2)', () => {
  for (const f of ['idle.mp4', 'idle-256.mp4', 'listen.mp4', 'greet.mp4', 'laugh.mp4']) {
    const b = readFileSync(new URL(`./fixtures/alive/${f}`, import.meta.url));
    assert.equal(b.subarray(4, 8).toString('latin1'), 'ftyp', `${f} is an MP4`);
    assert.ok(b.length < 20_000, `${f} stays tiny`);
  }
  assert.ok(L.usableManifest(fixture), 'the fixture manifest is usable');
  for (const k of ['v', 'version', 'lookFp', 'stills', 'frames', 'loops', 'iconTag']) assert.ok(k in fixture, k);
  assert.match(fixture.loops.idle.src, /^\/sara\/alive\/idle\.mp4\?v=7$/);
});

test('Alive: the asset table (role × mode × allowed × manifest × WebGL)', () => {
  const m = fixture;
  const ask = (o: object) => L.chooseAsset({ manifest: m, webgl: true, allowed: true, mode: 'portrait', ...o }).kind;
  // tiny: never video
  assert.equal(ask({ role: 'tiny' }), 'rig');
  assert.equal(ask({ role: 'tiny', webgl: false }), 'still');
  assert.equal(ask({ role: 'tiny', mode: 'orb' }), 'orb');
  assert.equal(ask({ role: 'tiny', mode: 'still' }), 'still');
  // still role: the picture, or the orb
  assert.equal(ask({ role: 'still' }), 'still');
  assert.equal(ask({ role: 'still', mode: 'orb' }), 'orb');
  // card: loop when allowed, else rig, else still, else orb
  assert.equal(ask({ role: 'card' }), 'loop');
  assert.equal(ask({ role: 'card', allowed: false }), 'rig');
  assert.equal(ask({ role: 'card', allowed: false, webgl: false }), 'still');
  assert.equal(ask({ role: 'card', manifest: null }), 'rig', 'no manifest: today exactly');
  assert.equal(ask({ role: 'card', manifest: { v: 1, version: 1, loops: {} } }), 'rig', 'no loops: today exactly');
  assert.equal(ask({ role: 'card', manifest: { v: 1, loops: { listen: fixture.loops.listen } } }), 'rig', 'no idle loop: the rig');
  assert.equal(ask({ role: 'card', mode: 'own' }), 'rig', 'your picture: its rig (warp/breathe), never her videos');
  assert.equal(ask({ role: 'card', mode: 'vrm' }), 'rig');
  assert.equal(ask({ role: 'card', mode: 'still' }), 'still');
  assert.equal(ask({ role: 'card', mode: 'orb' }), 'orb');
  // the card takes the small copy; a call on a computer the full one, on a phone the small one
  const card = L.chooseAsset({ role: 'card', mode: 'portrait', allowed: true, manifest: m });
  assert.equal(card.src, fixture.loops.idle.small);
  assert.equal(card.poster, fixture.loops.idle.poster);
  assert.equal(L.chooseAsset({ role: 'call', mode: 'portrait', allowed: true, manifest: m }).src, fixture.loops.idle.src);
  assert.equal(L.chooseAsset({ role: 'call', mode: 'portrait', allowed: true, manifest: m, phone: true }).src, fixture.loops.idle.small);
  // a mood idle when made, else idle
  const moods = { ...m, loops: { ...m.loops, 'idle-happy': { src: '/sara/alive/idle-happy.mp4?v=7', dur: 2 } } };
  assert.equal(L.chooseAsset({ role: 'card', mode: 'portrait', allowed: true, manifest: moods, mood: 'happy' }).clip, 'idle-happy');
  assert.equal(L.chooseAsset({ role: 'card', mode: 'portrait', allowed: true, manifest: m, mood: 'happy' }).clip, 'idle');
  // garbage is no manifest
  for (const bad of [null, 'x', {}, { v: 0, loops: { idle: { src: 'a' } } }, { v: 1 }, { v: 1, loops: { idle: {} } }]) assert.equal(L.usableManifest(bad), null);
  assert.equal(L.roleForSize(30), 'tiny');
  assert.equal(L.roleForSize(38), 'tiny');
  assert.equal(L.roleForSize(96), 'card');
});

test('Alive: her picture mode as the broker sees it (only her moving portrait plays videos)', () => {
  assert.equal(L.pictureModeFrom('rig', 'portrait'), 'portrait');
  assert.equal(L.pictureModeFrom('rig', null), 'portrait', 'nothing picked: her portrait');
  assert.equal(L.pictureModeFrom('rig', 'vrm'), 'vrm', 'a .vrm still loading is not her portrait');
  assert.equal(L.pictureModeFrom('warp', 'own'), 'own');
  assert.equal(L.pictureModeFrom('breathe', 'own'), 'own');
  assert.equal(L.pictureModeFrom(null, 'portrait-still'), 'still');
  assert.equal(L.pictureModeFrom(null, 'orb'), 'still');
});

test('Alive: allowed = portrait + Moving video + network + Background motion + no reduced motion + visible + on screen', () => {
  const base = { mode: 'portrait', setting: 'on', connection: null, motion: 'on', reduce: false, hidden: false, onScreen: true };
  assert.deepEqual(L.videoAllowed(base), { ok: true, why: '' });
  const no = (o: object) => L.videoAllowed({ ...base, ...o }).why;
  assert.equal(no({ mode: 'still' }), 'mode');
  assert.equal(no({ mode: 'own' }), 'mode');
  assert.equal(no({ mode: 'orb' }), 'mode');
  assert.equal(no({ setting: 'off' }), 'off');
  assert.equal(no({ setting: 'wifi', connection: { type: 'cellular' } }), 'network');
  assert.equal(no({ motion: 'off' }), 'motion');
  assert.equal(no({ reduce: true }), 'reduce', 'prefers-reduced-motion stops them');
  assert.equal(no({ hidden: true }), 'hidden');
  assert.equal(no({ onScreen: false }), 'offscreen');
});

test('Alive: Moving video defaults (On on a computer, Wi-Fi only on a phone that can tell) and Wi-Fi only', () => {
  assert.equal(L.aliveDefault({ phone: false, connection: { type: 'wifi' } }), 'on');
  assert.equal(L.aliveDefault({ phone: true, connection: { type: 'wifi' } }), 'wifi');
  assert.equal(L.aliveDefault({ phone: true, connection: null }), 'on', 'no navigator.connection (iPhone): On');
  assert.equal(L.aliveSetting('off', { phone: false }), 'off');
  assert.equal(L.aliveSetting('wifi', { phone: false }), 'wifi');
  assert.equal(L.aliveSetting('bogus', { phone: true, connection: {} }), 'wifi');
  assert.equal(L.aliveSetting(null, { phone: false }), 'on');
  assert.equal(L.isPhone({ coarse: true, short: 390 }), true);
  assert.equal(L.isPhone({ coarse: true, short: 820 }), false, 'a tablet is not a phone');
  assert.equal(L.isPhone({ coarse: false, short: 390 }), false);
  // the network
  assert.equal(L.onWifi(null), null);
  assert.equal(L.onWifi({ type: 'wifi' }), true);
  assert.equal(L.onWifi({ type: 'ethernet' }), true);
  assert.equal(L.onWifi({ type: 'cellular' }), false);
  assert.equal(L.onWifi({ type: 'none' }), false);
  assert.equal(L.onWifi({ type: 'wifi', saveData: true }), false, 'Data Saver wins');
  assert.equal(L.onWifi({ effectiveType: '2g' }), false);
  assert.equal(L.onWifi({ effectiveType: '4g' }), null, 'a computer that only knows its speed: unknown');
  assert.equal(L.networkAllows('wifi', { type: 'wifi' }), true);
  assert.equal(L.networkAllows('wifi', { type: 'cellular' }), false);
  assert.equal(L.networkAllows('wifi', null), true, 'where the browser can’t tell, it plays');
  assert.equal(L.networkAllows('on', { type: 'cellular' }), true);
  assert.equal(L.networkAllows('off', { type: 'wifi' }), false);
});

test('Alive: the seamless loop: the twin starts at 0 and fades in 250 ms before the end', () => {
  assert.equal(L.FADE_MS, 250);
  assert.equal(L.SWAP_MS, 400);
  assert.equal(L.seamAt(6), 5.75);
  assert.equal(L.seamAt(2), 1.75);
  assert.equal(L.seamAt(0.4), null, 'shorter than two fades: the native loop');
  assert.equal(L.seamAt(NaN), null);
  assert.equal(L.seamDelayMs(0, 6), 5750);
  assert.equal(L.seamDelayMs(5, 6), 750);
  assert.equal(L.seamDelayMs(5.9, 6), 0, 'late: at once');
  assert.equal(L.seamDelayMs(0, 6, { rate: 0.8 }), 5750 / 0.8, 'thinking plays listen at 0.8×: the seam waits longer');
  assert.equal(L.seamDelayMs(0, 0.3), null);
  assert.equal(L.shouldSeam(5.74, 6), false);
  assert.equal(L.shouldSeam(5.75, 6), true);
  assert.deepEqual(L.crossfade(0), [1, 0]);
  assert.deepEqual(L.crossfade(125), [0.5, 0.5]);
  assert.deepEqual(L.crossfade(250), [0, 1]);
  assert.deepEqual(L.crossfade(900), [0, 1]);
  assert.deepEqual(L.crossfade(200, 400), [0.5, 0.5], 'a new look: 400 ms');
  assert.deepEqual(L.crossfade(10, 0), [0, 1]);
});

test('Alive: at most 2 videos decode at once (1 in a call on a phone); a call first, then the biggest', () => {
  assert.equal(L.MAX_DECODERS, 2);
  assert.equal(L.maxDecoders({}), 2);
  assert.equal(L.maxDecoders({ callActive: true, phone: false }), 2);
  assert.equal(L.maxDecoders({ callActive: true, phone: true }), 1);
  assert.equal(L.maxDecoders({ callActive: false, phone: true }), 2);
  const e = (id: string, role: string, px: number, wants = true, onScreen = true, order = 0) => ({ id, role, px, wants, onScreen, order });
  const three = [e('panel', 'card', 160, true, true, 1), e('today', 'card', 112, true, true, 0), e('page', 'card', 220, true, true, 2)];
  assert.deepEqual([...L.decodeBudget(three)], ['page', 'panel'], 'the two biggest');
  assert.deepEqual([...L.decodeBudget([...three, e('call', 'call', 100)])], ['call', 'page'], 'the call first');
  assert.deepEqual([...L.decodeBudget([...three, e('call', 'call', 100)], 1)], ['call']);
  assert.deepEqual([...L.decodeBudget([e('a', 'card', 100, false), e('b', 'card', 100, true, false), e('c', 'card', 90)])], ['c'], 'not wanting or off screen: no decoder');
  assert.deepEqual([...L.decodeBudget([e('x', 'card', 100, true, true, 2), e('y', 'card', 100, true, true, 1)], 1)], ['y'], 'a tie: the first registered');
  assert.equal(L.decodeBudget([], 2).size, 0);
  assert.equal(L.decodeBudget(three, 0).size, 0);
});

test('Alive: the call states → clips (P4 plays them through faceBroker.callStage)', () => {
  const m = fixture;
  assert.deepEqual(L.clipForState('speak', m), { rig: true, clip: null, loop: false, rate: 1 }, 'she speaks: the A1 rig');
  const idle = L.clipForState('idle', m);
  assert.equal(idle.clip, 'idle');
  assert.equal(idle.loop, true);
  const listen = L.clipForState('listen', m);
  assert.equal(listen.clip, 'listen');
  assert.equal(listen.loop, true);
  const think = L.clipForState('thinking', m);
  assert.equal(think.clip, 'listen');
  assert.equal(think.rate, 0.8);
  for (const s of ['greet', 'laugh']) {
    const c = L.clipForState(s, m);
    assert.equal(c.clip, s);
    assert.equal(c.oneShot, true);
    assert.equal(c.loop, false);
    assert.equal(c.then, 'idle');
  }
  const onlyIdle = { v: 1, loops: { idle: m.loops.idle } };
  assert.equal(L.clipForState('laugh', onlyIdle).clip, 'idle', 'a missing clip: idle');
  assert.equal(L.clipForState('laugh', onlyIdle).oneShot, false);
  assert.equal(L.clipForState('idle', null).rig, true, 'no loops: the rig');
  assert.equal(L.cardState('speaking'), 'speak');
  assert.equal(L.cardState('listening'), 'idle');
  assert.equal(L.cardState('idle'), 'idle');
});

test('Alive: the icons carry ?v=<iconTag>', () => {
  assert.equal(L.iconHref('/app-icon.png?s=64', '7'), '/app-icon.png?s=64&v=7');
  assert.equal(L.iconHref('/app-icon.png?s=180&shape=square&v=3', 8), '/app-icon.png?s=180&shape=square&v=8');
  assert.equal(L.iconHref('/app-icon.png', 'a b'), '/app-icon.png?v=a%20b');
  assert.equal(L.iconHref('/app-icon.png?s=64', ''), '/app-icon.png?s=64');
  assert.equal(L.iconHref('/app-icon.png?s=64', null), '/app-icon.png?s=64');
});

test('Alive wiring: lookChanged → faceBroker.refresh() and the icons; Moving video is per companion', () => {
  const app = web('app.js');
  assert.match(app, /import \{ faceBroker, setIconTag \} from '\.\/her-face\.js';/);
  const look = app.slice(app.indexOf('function lookChanged()'), app.indexOf('function lookChanged()') + 1400);
  assert.match(look, /faceBroker\.refresh\(\)\.then\(\(m\) => setIconTag\(m\?\.iconTag \?\? v\)/, 'lookChanged re-fetches the manifest and updates the icons');
  const face = web('her-face.js');
  assert.match(face, /link\[rel="icon"\], link\[rel="apple-touch-icon"\]/, 'both the tab icon and the home-screen icon');
  assert.match(face, /fetch\('\/api\/look\/assets'/);
  assert.ok(KEYS.KEYS.includes('sara.alive'), 'sara.alive follows the companion');
  assert.equal(KEYS.scoped('sara.alive', 'ana'), 'sara.alive@ana');
  assert.equal(L.ALIVE_KEY, 'sara.alive');
  assert.match(face, /keys\?\.get\(ALIVE_KEY\)/, 'read through saraKeys (per companion)');
  assert.match(face, /keys\?\.set\(ALIVE_KEY, v\)/);
});

test('Alive wiring: the Appearance row (Moving video: On / Wi-Fi only / Off, with a tip)', () => {
  const html = web('index.html');
  const i = html.indexOf('id="ap-alive-row"');
  assert.ok(i > html.indexOf('id="ap-herpic"'), 'under Her picture');
  const row = html.slice(i, html.indexOf('</label>', i));
  assert.match(row, /Moving video/);
  assert.match(row, /<option value="on">On<\/option><option value="wifi">Wi-Fi only<\/option><option value="off">Off<\/option>/);
  const tip = /data-tip="([^"]+)"/.exec(row)?.[1] ?? '';
  assert.ok(tip.length > 40 && tip.length <= 260, `tip length ${tip.length}`);
});

test('Alive wiring: the mounts in web/avatar.js (tiny never video, cards over their picture, her page, the cover hook)', () => {
  const av = web('avatar.js');
  assert.match(av, /import \{ faceBroker \} from '\.\/her-face\.js';/);
  for (const [h, role] of [['#her-face', 'tiny'], ['#brand-today', 'tiny'], ['#open-sara', 'tiny'], ['#td-face-btn', 'card'], ['#hp-open-her', 'card']]) assert.ok(av.includes(`['${h}', `) && new RegExp(`\\['${h}', '[^']+', '${role}'\\]`).test(av), `${h} is ${role}`);
  assert.match(av, /faceBroker\.register\(presence\.root, \{ role: 'card' \}\)/, 'her page is a card');
  assert.match(av, /if \(m\.covered\) continue;/, 'a covered mount does not draw under the video');
  assert.match(av, /faceBroker\.configure\(\{ motion: config\.motion, expression: config\.expression \}\)/);
  const face = web('her-face.js');
  assert.match(face, /if \(\(r === 'card' \|\| r === 'call'\) && doc\)/, 'only cards and calls get a video stage');
  assert.match(face, /decodeBudget\(list, max\)/);
  assert.match(face, /callStage: \(el, opts = \{\}\) => callController\(el, opts\)/);
  // P4's contract: callStage(el, { role, preload, solo, crossfadeMs }) → loops / has / ready / play / pause / resume / destroy; pauseOthers.
  for (const k of ['play(state, { rate = 1, mood, clip, poster = false } = {})', 'preload(states', 'get loops()', 'has: (id) =>', '    ready,', 'pause() {', 'resume() {', 'destroy() {', 'opts.solo ? faceBroker.pauseOthers(el)', 'opts.crossfadeMs', 'Array.isArray(opts.preload)', 'new Promise((resolve) => (ending = { seq: e.seq, resolve }))']) assert.ok(face.includes(k), `callStage controller has ${k}`);
  assert.match(face, /pauseOthers\(el\) \{/);
  assert.match(face, /globalThis\.faceBroker = faceBroker;/, 'P4 feature-detects globalThis.faceBroker?.callStage');
  const css = web('v4.css');
  assert.match(css, /\.alive-vid \{[^}]*transition: opacity 250ms/);
  assert.match(css, /\.alive-call \.alive-vid \{ object-position: var\(--vc-face-x, 50%\) var\(--vc-face-y, 50%\); \}/);
});
