// T212 H (docs/VISUAL.md): the CPU picture maths behind photo cleanup and the vision check. Fingerprints
// (difference hash), sharpness, the four fixes (light, crop, straighten, denoise), the JPEG writer and
// the screenshot comparison. Pictures are generated here; no photo of anyone is used.
import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeJpeg } from '../src/jpeg.ts';
import { encodeJpeg } from '../src/visual/jpeg-encode.ts';
import { applyFixes, autoCrop, autoLight, blurScore, Deadline, denoise, dHash, hamming, likeness, pixelDiff, PixelTimeout, pngOf, readPicture, resize, rotate, tiltAngle, type Rgba } from '../src/visual/pixels.ts';
import { blur, scene } from './t212h-rig.ts';

const mean = (img: Rgba) => {
  let s = 0;
  for (let i = 0; i < img.px.length; i += 4) s += (img.px[i] + img.px[i + 1] + img.px[i + 2]) / 3;
  return s / (img.px.length / 4);
};

test('t212h pixels: a photo and its smaller copy share a fingerprint; a different photo does not', () => {
  const a = scene(320, 240, { seed: 7 });
  const small = resize(a, 160, 120);
  const other = scene(320, 240, { seed: 99 });
  assert.match(dHash(a), /^[0-9a-f]{16}$/);
  assert.ok(hamming(dHash(a), dHash(small)) <= 4, 'the same picture at another size is a near double');
  assert.ok(hamming(dHash(a), dHash(other)) > 10, 'another picture is far away');
  assert.equal(hamming('ff', '00'), 8);
});

test('t212h pixels: sharpness drops for an out-of-focus copy; the deadline stops long work', () => {
  const a = scene();
  const soft = blur(a, 5);
  const sharp = blurScore(a);
  const blurry = blurScore(soft);
  assert.ok(sharp > 25, `sharp ${sharp}`);
  assert.ok(blurry < 25, `blurry ${blurry}`);
  assert.ok(sharp > blurry * 3);
  const dl = new Deadline(0, 'Testing');
  assert.throws(() => blurScore(scene(1200, 900), dl), PixelTimeout);
});

test('t212h fixes: light brightens a dark photo; denoise keeps the size; crop to a shape; straighten finds the tilt', () => {
  const dark = scene(320, 240, { dark: 0.35 });
  const lit = autoLight(dark);
  assert.ok(mean(lit) > mean(dark) + 30, `${mean(dark)} → ${mean(lit)}`);
  const d = denoise(scene());
  assert.deepEqual([d.w, d.h], [320, 240]);
  const sq = autoCrop(scene(), '1:1');
  assert.equal(sq.w, sq.h);
  const tilted = rotate(scene(400, 300, { horizon: 0.5 }), 4);
  const est = tiltAngle(tilted);
  assert.ok(Math.abs(Math.abs(est) - 4) <= 1.5, `estimated ${est}`);
  const r = applyFixes(tilted, ['straighten', 'light']);
  assert.ok(r.did.some((x) => /straighten/i.test(x)), r.did.join());
  assert.ok(r.did.some((x) => /light/i.test(x)));
  const none = applyFixes(scene(), []);
  assert.deepEqual(none.did, []);
});

test('t212h JPEG writer: a baseline JPEG that decodes back close to the original; PNG round trip', () => {
  const a = scene(96, 64);
  const jpg = encodeJpeg(a, 90);
  assert.equal(jpg[0], 0xff);
  assert.equal(jpg[1], 0xd8);
  const back = decodeJpeg(jpg);
  assert.ok(back);
  assert.deepEqual([back!.width, back!.height], [96, 64]);
  const read = readPicture(jpg)!;
  let err = 0;
  for (let i = 0; i < a.px.length; i += 4) err += Math.abs(a.px[i] - read.px[i]);
  assert.ok(err / (a.px.length / 4) < 12, `mean error ${err / (a.px.length / 4)}`);
  const png = pngOf(a);
  const p2 = readPicture(png)!;
  assert.deepEqual(Buffer.from(p2.px), Buffer.from(a.px));
});

test('t212h screenshot diff: the same picture is 0%, a changed block is boxed, likeness drops', () => {
  const a = scene(400, 300);
  assert.equal(pixelDiff(a, a).percent, 0);
  const b = { w: a.w, h: a.h, px: new Uint8Array(a.px) };
  for (let y = 40; y < 100; y++) for (let x = 50; x < 170; x++) b.px.set([255, 0, 0, 255], (y * a.w + x) * 4);
  const d = pixelDiff(a, b);
  assert.ok(d.percent > 2 && d.percent < 10, String(d.percent));
  assert.ok(d.boxes.length >= 1);
  const box = d.boxes[0];
  assert.ok(box.x <= 50 && box.x + box.w >= 160 && box.y <= 40 && box.y + box.h >= 96, JSON.stringify(box));
  assert.equal(d.image.w, a.w);
  assert.ok(likeness(a, a) >= 99);
  assert.ok(likeness(a, scene(400, 300, { seed: 3 })) < likeness(a, b));
  // A taller page (more content) is compared at the size of the first.
  const tall = pixelDiff(a, scene(400, 360));
  assert.equal(tall.resized, true);
});
