// T125: companion mode off shows the orb, never a photo; on again shows her own picture exactly as
// before. Owner report: off showed a generic picture, and on again showed a different picture. The
// cause: /api/sara/state left out whether her own picture exists when the companion side (or inner
// life) is off, so every page drew the built-in or look face, and the Today face kept the look's
// portrait it copied while the page was starting. Nothing was deleted; this proves the switch still
// deletes, replaces and regenerates nothing.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { appFaceOf } from '../src/app-face.ts';
import { OwnerAuth } from '../src/auth.ts';
import { CompanionManager } from '../src/companions.ts';
import { defaultLookFile, defaultLookFor } from '../src/default-look.ts';
import { LookBuilder } from '../src/look.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const WEB = join(ROOT, 'web');
const { dir, cleanup } = tempDir();
const app = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
app.look = new LookBuilder({ dataDir: dir, key: async () => undefined, builtin: (rel) => defaultLookFile(WEB, rel, defaultLookFor(app.settings.get().defaultLook, app.persona.pronouns)) }) as never;
const auth = new OwnerAuth(dir);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: WEB });
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});
const call = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, json: () => JSON.parse(buf.toString()) as Record<string, unknown> };
};

/** A small valid JPEG-looking file (her picture's bytes are compared, never decoded here). */
const jpeg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`T125 ${tag} `.repeat(40)), Buffer.from([0xff, 0xd9])]);

/** Every file of her picture: the uploaded one, her look, and the closet (library) of saved looks. */
function pictureFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const f = join(d, n);
      if (statSync(f).isDirectory()) walk(f);
      else out[relative(dir, f).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(f)).digest('hex');
    }
  };
  for (const n of readdirSync(dir)) {
    if (/^avatar\./.test(n)) out[n] = createHash('sha256').update(readFileSync(join(dir, n))).digest('hex');
    if (n === 'look' || n === 'looks') walk(join(dir, n));
  }
  return out;
}

test('T125: companion mode off and on again keeps her photo, her look, her closet and every other setting', async () => {
  // Her own picture, a custom look, and a saved look in her closet.
  const up = await fetch(`${base}/api/sara/avatar`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' }, body: jpeg('her own photo') });
  assert.equal(up.status, 200);
  mkdirSync(join(dir, 'look'), { recursive: true });
  writeFileSync(join(dir, 'look', 'sara-portrait.jpg'), jpeg('look portrait'));
  writeFileSync(join(dir, 'look', 'sara-avatar.jpg'), jpeg('look avatar'));
  mkdirSync(join(dir, 'looks', 'abc123'), { recursive: true });
  writeFileSync(join(dir, 'looks', 'abc123', 'sara-portrait.jpg'), jpeg('closet portrait'));
  writeFileSync(join(dir, 'looks', 'abc123', 'look.json'), JSON.stringify({ id: 'abc123', name: 'Evening', savedAt: '2026-11-01T00:00:00Z' }));
  app.settings.update({ ownerName: 'Alex', wardrobe: { auto: false, custom: [] } as never });

  // T65: her current look is listed in the closet the first time the look page is read (not the switch).
  await call('/api/look');
  const files = pictureFiles();
  assert.ok(files['avatar.jpg'] && files['look/sara-avatar.jpg'] && files['looks/abc123/sara-portrait.jpg'], 'the pictures are there');
  const settingsBefore = structuredClone(app.settings.get());
  const faceOn = appFaceOf(app);
  assert.equal(faceOn.kind, 'custom');
  const on = (await call('/api/sara/state')).json();
  assert.equal(on.customAvatar, true);

  // Off, through the same route the Settings page saves with.
  assert.equal((await call('/api/settings', 'PUT', { companion: { on: false } })).status, 200);
  // What the page asks for while it is off: her state still says her own picture exists (it was
  // left out, so the page drew the built-in face), her picture is still served, nothing is rebuilt.
  const off = (await call('/api/sara/state')).json();
  assert.equal(off.enabled, false);
  assert.equal(off.customAvatar, true, 'her own picture is still hers while the companion side is off');
  assert.deepEqual((await call('/api/sara/avatar')).buf, jpeg('her own photo'));
  for (const p of ['/api/look', '/api/session', '/api/companions', '/sara-avatar.jpg', '/sara-portrait.jpg', '/app-icon.png?s=64']) await call(p);
  // The apps' icon is not a photo of her while off (her initial), and comes back after.
  const faceOff = appFaceOf(app);
  assert.equal(faceOff.kind, 'initial');
  assert.notEqual(faceOff.tag, faceOn.tag);
  assert.deepEqual(pictureFiles(), files, 'nothing written, replaced or deleted while off');

  // On again.
  assert.equal((await call('/api/settings', 'PUT', { companion: { on: true } })).status, 200);
  assert.deepEqual(pictureFiles(), files, 'her photo, her look and her closet are byte for byte the same');
  assert.deepEqual(appFaceOf(app), faceOn, 'the same face as before, with the same tag');
  const back = (await call('/api/sara/state')).json();
  assert.equal(back.customAvatar, true);
  assert.deepEqual((await call('/api/sara/avatar')).buf, jpeg('her own photo'));
  // Every other setting is untouched (the switch saves only itself).
  const { companion: _a, ...restBefore } = settingsBefore as unknown as Record<string, unknown>;
  const { companion: c, ...restAfter } = structuredClone(app.settings.get()) as unknown as Record<string, unknown>;
  assert.deepEqual(c, { on: true });
  assert.deepEqual(restAfter, restBefore);
});

test('T125: with inner life off her own picture is still said to be there (it was dropped the same way)', async () => {
  app.settings.update({ persona: { ...app.settings.get().persona, innerLife: false } } as never);
  const st = (await call('/api/sara/state')).json();
  assert.equal(st.enabled, false);
  assert.equal(st.customAvatar, true);
  app.settings.update({ persona: { ...app.settings.get().persona, innerLife: true } } as never);
});

test('T125: the companion lists mark a companion whose companion mode is off (the orb is drawn there)', () => {
  const cm = new CompanionManager(dir);
  cm.add({ id: 'main', app, server: undefined as never, start: () => undefined, stop: async () => undefined });
  const view = () => cm.view('main').find((x) => x.id === 'main');
  app.settings.update({ companion: { on: false } });
  assert.equal(view()?.companionOff, true);
  app.settings.update({ companion: { on: true } });
  assert.equal(view()?.companionOff, undefined);
});

test('T125: the picture shown is always the orb with companion mode off, and unchanged with it on', async () => {
  const { herPictureNow, herPictureMode } = (await import(pathToFileURL(join(WEB, 'v4-picture.js')).href)) as {
    herPictureNow: (o: { companionOff?: boolean; classic?: boolean; stored?: string | null; custom?: boolean; ownLook?: boolean }) => string;
    herPictureMode: (stored: string | null, custom: boolean, ownLook?: boolean) => string;
  };
  for (const classic of [false, true])
    for (const stored of [null, 'orb', 'portrait', 'portrait-still', 'own', 'vrm'])
      for (const custom of [false, true])
        for (const ownLook of [false, true]) {
          assert.equal(herPictureNow({ companionOff: true, classic, stored, custom, ownLook }), 'orb', `off: ${classic} ${stored} ${custom} ${ownLook}`);
          // On: exactly what the page drew before T125.
          const before = classic ? (custom ? 'own' : 'orb') : herPictureMode(stored, custom, ownLook);
          assert.equal(herPictureNow({ companionOff: false, classic, stored, custom, ownLook }), before, `on: ${classic} ${stored} ${custom} ${ownLook}`);
        }
});
