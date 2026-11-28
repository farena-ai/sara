// 3.52 Alive look (P2): /sara/alive/* (Range/206/416, caching, adult, traversal) and GET /api/look/assets,
// per companion by the sara_companion cookie through the front server (src/server.ts pickCompanion).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { readAliveManifest, writeAliveLoop } from '../src/alive-manifest.ts';
import { parseRange } from '../src/alive-serve.ts';
import { appFaceOf } from '../src/app-face.ts';
import { OwnerAuth } from '../src/auth.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, type Companion } from '../src/companions.ts';
import { LookBuilder, LOOK_PATHS } from '../src/look.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const WEB = join(ROOT, 'web');
const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-28T12:00:00Z') };
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const companions = new CompanionManager(dir);
const mainApp = makeApp(dir, clock);

function build(id: string, cdir: string): Companion {
  const app: TestApp = id === MAIN_ID ? mainApp : makeApp(cdir, clock);
  if (id !== MAIN_ID) {
    app.settings = new CompanionSettings(cdir, mainApp.settings);
    app.tools = new LinkedToolRegistry(mainApp.tools);
    app.persona = { ...mainApp.persona, name: 'Mia', pronouns: 'she' };
  }
  app.look = new LookBuilder({ dataDir: app.dataDir, key: async () => undefined }) as never;
  app.rootDir = dir;
  app.companionId = id;
  app.companions = companions;
  return { id, app, server: createSaraServer({ app, auth, webDir: WEB, companions }), start() {}, async stop() {} };
}
companions.build = build;
companions.add(build(MAIN_ID, dir));
const miaDir = join(dir, 'companions-test', 'mia');
mkdirSync(miaDir, { recursive: true });
companions.add(build('mia', miaDir));
const front: Server = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
let base = '';

const VIDEO = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
const jpg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(tag)]);
const LOOP = { w: 720, h: 720, fps: 24, dur: 6, engine: 'comfy', usd: 0 };
function makeLook(dataDir: string, tag: string, loops: Record<string, Buffer>, extra: string[] = []): string {
  const look = join(dataDir, 'look');
  mkdirSync(join(look, 'sara', 'frames'), { recursive: true });
  mkdirSync(join(look, 'alive'), { recursive: true });
  for (const rel of LOOK_PATHS) writeFileSync(join(look, rel), jpg(`${tag}:${rel}`));
  for (const f of extra) writeFileSync(join(look, 'alive', f), jpg(`${tag}:${f}`));
  for (const [id, b] of Object.entries(loops)) {
    writeFileSync(join(look, 'alive', `${id}.mp4`), b);
    writeAliveLoop(look, id, LOOP);
  }
  return look;
}

before(async () => {
  mainApp.settings.update({ disclosureAcceptedAt: clock.now.toISOString(), setupDone: true } as never);
  makeLook(dir, 'sara', { idle: VIDEO, greet: Buffer.from('sara greet') }, ['idle.jpg', 'job.mp4']);
  makeLook(miaDir, 'mia', { idle: Buffer.from('mia idle video') });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
});
after(() => {
  front.close();
  for (const c of companions.all()) c.app.store.close();
  cleanup();
});

const get = async (path: string, o: { headers?: Record<string, string>; signedIn?: boolean; method?: string } = {}) => {
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.signedIn !== false) headers.authorization = `Bearer ${token}`;
  const r = await fetch(base + path, { headers, method: o.method ?? 'GET' });
  return { status: r.status, h: r.headers, body: Buffer.from(await r.arrayBuffer()) };
};
const version = () => readAliveManifest(join(dir, 'look')).version;

test('parseRange: start-end, open end, suffix, unsatisfiable, ignored', () => {
  assert.deepEqual(parseRange('bytes=0-', 1000), { start: 0, end: 999 });
  assert.deepEqual(parseRange('bytes=100-199', 1000), { start: 100, end: 199 });
  assert.deepEqual(parseRange('bytes=900-5000', 1000), { start: 900, end: 999 }, 'an end past the file is clamped');
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 });
  assert.equal(parseRange('bytes=1000-', 1000), 'unsatisfiable');
  assert.equal(parseRange('bytes=-0', 1000), 'unsatisfiable');
  assert.equal(parseRange(undefined, 1000), undefined);
  assert.equal(parseRange('bytes=5-1', 1000), undefined, 'malformed: the whole file');
  assert.equal(parseRange('bytes=0-1,5-9', 1000), undefined, 'several ranges: the whole file');
  assert.equal(parseRange('items=0-1', 1000), undefined);
});

test('/sara/alive: whole file, Range 0-, mid, suffix and 416, with accept-ranges, ETag and HEAD', async () => {
  const whole = await get('/sara/alive/idle.mp4');
  assert.equal(whole.status, 200);
  assert.equal(whole.h.get('content-type'), 'video/mp4');
  assert.equal(whole.h.get('accept-ranges'), 'bytes');
  assert.deepEqual(whole.body, VIDEO);
  const etag = whole.h.get('etag')!;
  assert.ok(etag);

  const open = await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=0-' } });
  assert.equal(open.status, 206);
  assert.equal(open.h.get('content-range'), 'bytes 0-999/1000');
  assert.equal(open.h.get('content-length'), '1000');
  assert.deepEqual(open.body, VIDEO);

  const mid = await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=100-199' } });
  assert.equal(mid.status, 206);
  assert.equal(mid.h.get('content-range'), 'bytes 100-199/1000');
  assert.deepEqual(mid.body, VIDEO.subarray(100, 200));

  const suffix = await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=-10' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.h.get('content-range'), 'bytes 990-999/1000');
  assert.deepEqual(suffix.body, VIDEO.subarray(990));

  const past = await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=1000-' } });
  assert.equal(past.status, 416);
  assert.equal(past.h.get('content-range'), 'bytes */1000');

  const head = await get('/sara/alive/idle.mp4', { method: 'HEAD', headers: { range: 'bytes=0-1' } });
  assert.equal(head.status, 206);
  assert.equal(head.body.length, 0);
  assert.equal((await get('/sara/alive/idle.mp4', { headers: { 'if-none-match': etag } })).status, 304);
  // If-Range with an old validator: the whole (new) file, never a piece of it.
  assert.equal((await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=0-1', 'if-range': '"old"' } })).status, 200);

  const poster = await get('/sara/alive/idle.jpg');
  assert.equal(poster.status, 200, 'an existing poster is picked up by the manifest');
  assert.equal(poster.h.get('content-type'), 'image/jpeg');
});

test('/sara/alive: immutable only for the current ?v=; signed out, unknown, traversal: 404', async () => {
  const v = version();
  assert.match((await get(`/sara/alive/idle.mp4?v=${v}`)).h.get('cache-control')!, /^private, max-age=31536000, immutable$/);
  assert.equal((await get('/sara/alive/idle.mp4')).h.get('cache-control'), 'private, no-cache');
  assert.equal((await get('/sara/alive/idle.mp4?v=1')).h.get('cache-control'), 'private, no-cache', 'an old version is checked');
  assert.equal((await get('/sara/alive/idle.mp4', { signedIn: false })).status, 404);
  assert.equal((await get('/sara/alive/job.mp4')).status, 404, 'a file no loop names');
  assert.equal((await get('/sara/alive/laugh.mp4')).status, 404);
  for (const p of ['/sara/alive/..%2Fsara-portrait.jpg', '/sara/alive/..%5Csara-portrait.jpg', '/sara/alive/%2E%2E%2F%2E%2E%2Fsettings.json', '/sara/alive/idle.mp4%00.jpg', '/sara/alive/sub/idle.mp4', '/sara/alive/'])
    assert.equal((await get(p)).status, 404, p);
});

test('per companion by cookie: assets and files come from the open companion\'s look', async () => {
  const sara = await get('/api/look/assets');
  assert.equal(sara.status, 200);
  const a = JSON.parse(sara.body.toString()) as { version: number; custom: boolean; loops: Record<string, { src: string; small: string | null; poster: string }>; stills: { count: number }; frames: { have: number; of: number }; iconTag: string; lookFp: string; v: number };
  assert.equal(a.v, 1);
  assert.equal(a.custom, true);
  assert.deepEqual(Object.keys(a.loops).sort(), ['greet', 'idle']);
  assert.equal(a.loops.idle.src, `/sara/alive/idle.mp4?v=${a.version}`);
  assert.equal(a.loops.idle.poster, `/sara/alive/idle.jpg?v=${a.version}`);
  assert.equal(a.loops.greet.poster, '/sara-portrait.jpg', 'no poster: the portrait');
  assert.deepEqual(a.stills, { count: 7 });
  assert.deepEqual(a.frames, { have: 30, of: 30 });
  assert.equal(a.iconTag, appFaceOf(mainApp).tag);
  assert.match(a.iconTag, new RegExp(`-v${a.version.toString(36)}$`), 'the icon tag carries the manifest version');

  const cookie = { cookie: 'sara_companion=mia' };
  const mia = JSON.parse((await get('/api/look/assets', { headers: cookie })).body.toString()) as typeof a;
  assert.deepEqual(Object.keys(mia.loops), ['idle']);
  assert.notEqual(mia.lookFp, a.lookFp);
  assert.equal((await get('/sara/alive/idle.mp4', { headers: cookie })).body.toString(), 'mia idle video');
  assert.equal((await get('/sara/alive/greet.mp4', { headers: cookie })).status, 404, 'Mia has no greet loop');
  assert.deepEqual((await get('/sara/alive/idle.mp4')).body, VIDEO, 'no cookie: the first companion');
});

test('adults-only look: loops 404 and left out of the assets unless Adult mode is on (never in the phone app)', async () => {
  const look = join(dir, 'look');
  writeFileSync(join(look, 'meta.json'), JSON.stringify({ adult: true }));
  mainApp.settings.update({ adultMode: { on: false } } as never);
  const off = JSON.parse((await get('/api/look/assets')).body.toString()) as { adult: boolean; adultHidden: boolean; loops: Record<string, unknown> };
  assert.equal(off.adult, true);
  assert.equal(off.adultHidden, true);
  assert.deepEqual(off.loops, {});
  assert.equal((await get('/sara/alive/idle.mp4')).status, 404);
  assert.equal((await get('/sara/alive/idle.mp4', { headers: { range: 'bytes=0-' } })).status, 404);

  mainApp.settings.update({ adultMode: { on: true, confirmedAt: clock.now.toISOString() } } as never);
  const on = JSON.parse((await get('/api/look/assets')).body.toString()) as typeof off;
  assert.deepEqual(Object.keys(on.loops).sort(), ['greet', 'idle']);
  assert.equal((await get('/sara/alive/idle.mp4')).status, 200);
  assert.equal((await get('/sara/alive/idle.mp4', { headers: { 'user-agent': 'SaraPhone/3.52 (iOS)' } })).status, 404, 'adult looks never in the phone app');
  // Another companion's (not adult) look is unaffected.
  assert.equal((await get('/sara/alive/idle.mp4', { headers: { cookie: 'sara_companion=mia' } })).status, 200);
  mainApp.settings.update({ adultMode: { on: false } } as never);
  writeFileSync(join(look, 'meta.json'), JSON.stringify({}));
});

test('web manifest: no-cache, her icons carry the face tag (with the alive version)', async () => {
  const r = await get('/manifest.webmanifest');
  assert.equal(r.h.get('cache-control'), 'no-cache');
  const m = JSON.parse(r.body.toString()) as { icons: { src: string }[] };
  const tag = encodeURIComponent(appFaceOf(mainApp).tag);
  assert.ok(m.icons.length >= 3 && m.icons.every((i) => i.src.startsWith('/app-icon.png?') && i.src.endsWith(`&v=${tag}`)));
  const before = appFaceOf(mainApp).tag;
  writeFileSync(join(dir, 'look', 'alive', 'laugh.mp4'), Buffer.from('laugh'));
  writeAliveLoop(join(dir, 'look'), 'laugh', LOOP);
  assert.notEqual(appFaceOf(mainApp).tag, before, 'a new loop moves the tag');
});
