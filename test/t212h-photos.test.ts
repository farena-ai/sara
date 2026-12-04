// T212 H I7 (docs/VISUAL.md): photo cleanup on the Photo library. A generated folder (no photo of
// anyone): the look pass fingerprints each photo in its own thread (inline here), doubles (the same file,
// the same picture smaller) with the best one marked, blurry shots under the line, "not doubles" and
// "meant to be soft" remembered, fixed copies into the Library with the originals untouched, the AI
// touch-up only on the GPU host (the connect state without one), and the day and screenshot albums.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { closePhotoLibraries, madeAlbums, photoLibraryOf } from '../src/photo-library.ts';
import { encodeJpeg } from '../src/visual/jpeg-encode.ts';
import { blurry, cleanFixAsk, doubles, fixedCopies, fixPhotos, groupDoubles, keepSoft, lookNext, lookStatus, notDoubles, touchUpWorkflow } from '../src/visual/photo-cleanup.ts';
import { PhotoThread } from '../src/visual/photo-worker.ts';
import { waitVisualJob } from '../src/visual/jobs.ts';
import { pngOf, resize, readPicture } from '../src/visual/pixels.ts';
import { blur, fakeComfy, fakeGate, infoFor, noGpu, scene, visualApp } from './t212h-rig.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function folder(t: { after: (fn: () => void) => void }) {
  const r = visualApp(t);
  PhotoThread.inline = true;
  t.after(() => {
    PhotoThread.inline = false;
    closePhotoLibraries();
  });
  const photos = join(r.dir, 'Photos');
  mkdirSync(join(photos, 'Trip'), { recursive: true });
  const beach = scene(480, 360, { seed: 11 });
  writeFileSync(join(photos, 'Trip', 'IMG_20250601_101000.jpg'), encodeJpeg(beach, 92));
  copyFileSync(join(photos, 'Trip', 'IMG_20250601_101000.jpg'), join(photos, 'IMG_20250601_101000 copy.jpg'));
  writeFileSync(join(photos, 'beach-small.jpg'), encodeJpeg(resize(beach, 240, 180), 80));
  writeFileSync(join(photos, 'IMG_20250602_090000.jpg'), encodeJpeg(blur(scene(480, 360, { seed: 23 }), 6), 90));
  writeFileSync(join(photos, 'park.png'), pngOf(scene(400, 300, { seed: 41 })));
  writeFileSync(join(photos, 'Screenshot 2025-06-03 at 10.00.00.png'), pngOf(scene(300, 600, { seed: 51 })));
  writeFileSync(join(photos, 'Screenshot_20250604-120000.png'), pngOf(scene(300, 600, { seed: 52 })));
  return { ...r, photos };
}

test('t212h photos: the look pass fingerprints every photo; doubles are grouped with the best one first', async (t) => {
  const { app, photos } = folder(t);
  const lib = photoLibraryOf(app);
  lib.setFolder(photos);
  await lib.scan();
  assert.equal(lookStatus(lib).looked, 0);
  let n = 0;
  while ((await lookNext(lib, () => app.now(), { max: 3 })) > 0) n++;
  assert.ok(n >= 2, 'a few photos per pass');
  const st = lookStatus(lib);
  assert.equal(st.looked, st.total);
  assert.equal(st.total, 7);
  const g = doubles(lib);
  assert.equal(g.length, 1, JSON.stringify(g.map((x) => x.photos.map((p) => p.name))));
  assert.deepEqual(g[0].photos.map((p) => p.name).sort(), ['IMG_20250601_101000 copy.jpg', 'IMG_20250601_101000.jpg', 'beach-small.jpg']);
  assert.equal(g[0].kind, 'near', 'the smaller copy makes it a near double');
  assert.notEqual(g[0].photos.find((p) => p.id === g[0].best)?.name, 'beach-small.jpg', 'the bigger one is the best');
  // "These are not doubles" is remembered.
  notDoubles(lib, g[0].photos.map((p) => p.id), () => app.now());
  assert.equal(doubles(lib).length, 0);
  // Pure grouping: the same SHA-1, or hashes a few bits apart with the same shape.
  const rows = [
    { id: 1, sha1: 'a', dhash: '0000000000000000', blur: 100, w: 400, h: 300, size: 1 },
    { id: 2, sha1: 'a', dhash: 'ffffffffffffffff', blur: 100, w: 400, h: 300, size: 1 },
    { id: 3, sha1: 'b', dhash: '0000000000000003', blur: 100, w: 200, h: 150, size: 1 },
    { id: 4, sha1: 'c', dhash: '0000000000000001', blur: 100, w: 150, h: 400, size: 1 },
  ];
  const grouped = groupDoubles(rows);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].ids.sort(), [1, 2, 3], 'a tall photo with a close hash is not the same picture');
});

test('t212h photos: blurry shots under the line, "meant to be soft" leaves the list, the line moves it', async (t) => {
  const { app, photos } = folder(t);
  const lib = photoLibraryOf(app);
  lib.setFolder(photos);
  await lib.scan();
  while ((await lookNext(lib, () => app.now(), { max: 10 })) > 0);
  const soft = blurry(lib, 25);
  assert.deepEqual(soft.map((p) => p.name), ['IMG_20250602_090000.jpg']);
  assert.equal(blurry(lib, 1).length, 0, 'a lower line finds fewer');
  keepSoft(lib, soft[0].id, () => app.now());
  assert.equal(blurry(lib, 25).length, 0);
  assert.throws(() => keepSoft(lib, 99999, () => app.now()), /not found/);
});

test('t212h photos: fixed copies go to the Library, the originals are untouched; members cannot', async (t) => {
  const { app, photos } = folder(t);
  const lib = photoLibraryOf(app);
  lib.setFolder(photos);
  await lib.scan();
  const before = readFileSync(join(photos, 'park.png'));
  const mtime = statSync(join(photos, 'park.png')).mtimeMs;
  const park = lib.search('park')[0];
  assert.ok(park);
  assert.throws(() => cleanFixAsk({ ids: [park.id], fixes: [] }), /at least one fix/);
  assert.throws(() => cleanFixAsk({ ids: Array.from({ length: 51 }, (_, i) => i + 1), fixes: ['light'] }), /At most 50/);
  const j = await fixPhotos(app as Any, { ids: [park.id], fixes: ['light', 'straighten', 'denoise', 'crop'], aspect: '1:1' });
  assert.ok(!('gpu' in j));
  const done = await waitVisualJob(app as Any, (j as Any).id, 20_000);
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.made.length, 1);
  const doc = (app as Any).library.get(done.made[0]);
  assert.match(doc.name, /^park \(fixed\)\.jpg$/);
  const pic = readPicture((app as Any).library.file(doc))!;
  assert.equal(pic.w, pic.h, 'cropped square');
  assert.deepEqual(readFileSync(join(photos, 'park.png')), before, 'the photo itself is never changed');
  assert.equal(statSync(join(photos, 'park.png')).mtimeMs, mtime);
  assert.equal(fixedCopies(lib)[0].libraryId, done.made[0]);
  // A household member never gets this.
  (app as Any).member = { id: 'm1' };
  await assert.rejects(() => fixPhotos(app as Any, { ids: [park.id], fixes: ['light'] }), /Only the owner/);
});

test('t212h photos: the AI touch-up runs only on the GPU host (image turn); without one the connect state', async (t) => {
  const { app, photos } = folder(t);
  const lib = photoLibraryOf(app);
  lib.setFolder(photos);
  await lib.scan();
  const park = lib.search('park')[0];
  const none = await fixPhotos(app as Any, { ids: [park.id], fixes: [], engine: 'gpu' }, { gpu: noGpu });
  assert.equal((none as Any).gpu.state, 'connect');
  const out = pngOf(scene(200, 150, { seed: 77 }));
  const info = infoFor(touchUpWorkflow('x', 'y', 1) as Any, { ckpt_name: ['sdxl-base.safetensors'] });
  const c = await fakeComfy(t, info, [{ key: 'images', filename: 'fixed_00001_.png', body: out }]);
  const gate = fakeGate(c.url);
  const j = await fixPhotos(app as Any, { ids: [park.id], fixes: [], engine: 'gpu' }, { gpu: gate, sleep: async () => undefined, pollMs: 1 });
  const done = await waitVisualJob(app as Any, (j as Any).id, 20_000);
  assert.equal(done.status, 'done', done.error);
  assert.equal(gate.specs.length, 1);
  assert.equal(gate.specs[0].kind, 'image');
  assert.equal(gate.specs[0].source, 'photo-fix');
  assert.deepEqual((gate.specs[0].payload as Any).ids, [park.id], 'Run again after a restart knows the photo');
  assert.equal(c.st.uploads, 1);
  assert.equal(c.st.prompts[0]['6'].inputs.denoise, 0.28, 'a gentle touch-up, not a new picture');
  assert.match((app as Any).library.get(done.made[0]).name, /park \(fixed\)\.png/);
  assert.equal(touchUpWorkflow('m', 'i', 1)['8'].class_type, 'SaveImage');
});

test('t212h albums: a busy day gets its own album, screenshots are kept apart', async (t) => {
  const r = visualApp(t);
  t.after(() => closePhotoLibraries());
  const photos = join(r.dir, 'Photos');
  mkdirSync(photos, { recursive: true });
  for (let i = 0; i < 9; i++) writeFileSync(join(photos, `IMG_20250710_1${i}0000.jpg`), encodeJpeg(scene(64, 48, { seed: i + 1 }), 70));
  writeFileSync(join(photos, 'Screenshot 2025-07-11 at 09.00.00.png'), pngOf(scene(40, 80, { seed: 90 })));
  writeFileSync(join(photos, 'Screenshot_20250712-100000.png'), pngOf(scene(40, 80, { seed: 91 })));
  const lib = photoLibraryOf(r.app);
  lib.setFolder(photos);
  await lib.scan();
  const albums = madeAlbums(lib);
  const day = albums.find((a) => a.kind === 'day');
  assert.ok(day, JSON.stringify(albums.map((a) => a.kind)));
  assert.equal(day.day, '2025-07-10');
  assert.equal(day.ids.length, 9);
  const shots = albums.find((a) => a.kind === 'screenshots');
  assert.equal(shots?.ids.length, 2);
  assert.ok(!day.ids.some((id) => shots!.ids.includes(id)));
});
