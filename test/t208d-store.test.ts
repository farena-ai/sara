// T208 D item 40: the app store helper. Listing text drafted from the brief within the stores' limits,
// a privacy scan whose findings become unconfirmed assumptions in the brief, screenshots fitted to
// the store sizes (from pictures, and from the preview or emulator through stand-ins), and the
// pre-review checklist where submitting stays the owner's. Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { decodePng, encodePngRgba } from '../src/app-icon.ts';
import { briefItems, updateBrief } from '../src/project-brief.ts';
import { checklist, draftListing, fitPicture, getListing, LIMITS, privacyScan, privacyToBrief, saveListing, shotDeps, storeScreenshots, storeText } from '../src/platform/store-helper.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  const saved = { ...shotDeps };
  t.after(() => {
    Object.assign(shotDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Trail Buddy')!;
  app.planner!.updateProject(pid, { workspace: 'trail-buddy' });
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  const ws = join(dir, 'workspaces', 'trail-buddy');
  mkdirSync(ws, { recursive: true });
  return { app, pid, p, ws };
}

const png = (w: number, h: number) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([30, 120, 200, 255], i * 4);
  return encodePngRgba({ w, h, px });
};

test('t208d store: the listing is drafted from the brief and kept within the stores’ limits', (t) => {
  const { app, pid, p } = setup(t);
  updateBrief(app, pid, { goal: 'Trail Buddy finds quiet hiking trails near you', audience: 'weekend hikers', mustHave: ['Offline trail maps', 'Elevation profiles'] }, 'owner');
  const d = draftListing(app, p);
  assert.equal(d.playTitle, 'Trail Buddy');
  assert.match(d.playFull, /Made for weekend hikers\./);
  assert.match(d.playFull, /• Offline trail maps/);
  for (const [k, max] of Object.entries(LIMITS)) assert.ok((d as unknown as Record<string, string>)[k].length <= max, k);
  assert.ok(d.appleKeywords.length <= LIMITS.appleKeywords);
  assert.equal(getListing(app, pid).playTitle, '', 'a draft is not saved by itself');
  saveListing(app, pid, { ...d, privacyUrl: 'https://alex.example/privacy' });
  assert.equal(getListing(app, pid).playTitle, 'Trail Buddy');
  assert.throws(() => saveListing(app, pid, { playTitle: 'x'.repeat(31) }), /allows 30/);
  assert.throws(() => saveListing(app, pid, { supportUrl: 'http://alex.example' }), /https/);
});

test('t208d store: the privacy scan reads dependencies and manifests; findings go in the brief unconfirmed, once', (t) => {
  const { app, pid, p, ws } = setup(t);
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ dependencies: { 'expo-location': '1', '@sentry/react-native': '5', react: '18' } }));
  mkdirSync(join(ws, 'ios'), { recursive: true });
  writeFileSync(join(ws, 'ios', 'Info.plist'), '<key>NSCameraUsageDescription</key><string>Trail photos</string>');
  const found = privacyScan(ws).map((f) => f.data);
  assert.deepEqual(found.sort(), ['Crash logs and diagnostics', 'Photos or videos (camera, photo library)', 'Precise or approximate location']);
  const r = privacyToBrief(app, p);
  assert.equal(r.added, 3);
  const a = briefItems(app, pid, 'assumptions').filter((x) => x.text.startsWith('Privacy:'));
  assert.equal(a.length, 3);
  assert.ok(a.every((x) => x.status === 'unconfirmed'));
  assert.equal(privacyToBrief(app, p).added, 0, 'not twice');
  assert.equal(checklist(app, p).find((c) => c.id === 'privacy-answers')?.ok, false, 'open until he confirms');
});

test('t208d store: screenshots in store sizes from pictures, the preview or the emulator; the checklist leaves submitting to him', async (t) => {
  const { app, p, ws } = setup(t);
  const fitted = decodePng(fitPicture(png(400, 300), 1080, 1920, '#ffffff'))!;
  assert.deepEqual([fitted.w, fitted.h], [1080, 1920]);
  // Letterboxed on the background: the top-left corner is white, the middle is the picture's blue.
  assert.deepEqual([...fitted.px.slice(0, 3)], [255, 255, 255]);
  const mid = ((960 * 1080) + 540) * 4;
  assert.deepEqual([...fitted.px.slice(mid, mid + 3)], [30, 120, 200]);
  const r = storeScreenshots(app, p, [png(200, 400), png(200, 400)], ['play-phone', 'ios-6.9']);
  assert.deepEqual(r.files, ['store/screenshots/play-phone/01.png', 'store/screenshots/play-phone/02.png', 'store/screenshots/ios-6.9/01.png', 'store/screenshots/ios-6.9/02.png']);
  assert.ok(existsSync(join(ws, 'store', 'screenshots', 'ios-6.9', '02.png')));
  assert.throws(() => storeScreenshots(app, p, [png(10, 10)], ['watch' as never]), /Pick the store sizes/);
  assert.throws(() => storeScreenshots(app, p, [], ['play-phone']), /at least one picture/);
  shotDeps.preview = async () => png(440, 956);
  const shot = await shotDeps.preview(app, p);
  assert.equal(storeScreenshots(app, p, [shot], ['ipad-13']).files.length, 1);
  const c = checklist(app, p);
  assert.equal(c.find((x) => x.id === 'shots-play')?.ok, true);
  assert.equal(c.find((x) => x.id === 'shots-apple')?.ok, true);
  for (const id of ['signed-build', 'accounts', 'content-rating', 'submit']) assert.deepEqual([c.find((x) => x.id === id)?.owner, c.find((x) => x.id === id)?.ok], [true, null], id);
  assert.match(storeText(app, p), /Submitting for review \(you do it in each store\)/);
});
