// T212 H I10 and I8 (docs/VISUAL.md): the vision check on the Build tab and image to code. A stand-in
// browser (no real one) answers screenshots made here; the first run saves the approved look, a changed
// page is boxed and her look is asked, "Looks right" makes it the new approved look, "Fix it" is her turn
// with the pictures; the check runs by itself after a build; a page from a picture and "make it look like
// this" start her turn with the picture and score how alike they are. Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { probeDeps, type PageProbe } from '../src/build/page-probe.ts';
import { lookMatches, matchLook, pageFromPicture, rescoreMatch } from '../src/visual/from-picture.ts';
import { pngOf, type Rgba } from '../src/visual/pixels.ts';
import { acceptVision, fixVision, latestVision, runVision, setVisionPages, visionAfterBuild, visionDeps, visionText } from '../src/visual/vision-check.ts';
import { buildRig, until, type BuildRig } from './t208c-rig.ts';
import { scene } from './t212h-rig.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const TOKEN = 'ab'.repeat(16);

function withPreview(r: BuildRig): string {
  const preview = { token: TOKEN, conversationId: 'conv-preview', workspace: 'shop', port: 5173, path: '/', jobId: 1, jobLabel: 'npm run dev', createdAt: 0, expiresAt: Date.now() + 60_000 };
  r.app.previews = { get: (t: string) => (t === TOKEN ? preview : undefined), list: () => [preview] } as never;
  (r.app as Any).browsers = {};
  return `/preview/${TOKEN}/`;
}

/** A stand-in browser: the page is whatever `page.picture` draws; `page.layout` is what the page reports. */
function fakeBrowser(t: { after: (fn: () => void) => void }, page: { picture: (w: number, h: number) => Rgba; layout?: unknown[]; openError?: string }) {
  const saved = probeDeps.make;
  const opened: string[] = [];
  probeDeps.make = async () =>
    ({
      open: async (url: string) => (opened.push(url), page.openError ? { title: '', status: 0, error: page.openError } : { title: 'Shop', status: 200 }),
      viewport: async () => undefined,
      screenshot: async (v: { width: number; height: number }) => ({ data: pngOf(page.picture(v.width / 4, v.height / 4)).toString('base64'), mime: 'image/png', width: v.width, height: v.height }),
      evaluate: async <T>(expr: string) => {
        if (expr.startsWith('/*sara:layout*/')) return (page.layout ?? []) as T;
        if (expr.startsWith('/*sara:elements*/')) return { w: 1280, h: 800, items: [{ sel: 'h1', tag: 'h1', text: 'Fresh bread', w: 600, h: 80 }] } as T;
        throw new Error('unknown script');
      },
      metrics: async () => ({}),
      errors: () => [],
      close: async () => undefined,
    }) as unknown as PageProbe;
  t.after(() => {
    probeDeps.make = saved;
  });
  return opened;
}

function withRedBlock(img: Rgba): Rgba {
  const out = { w: img.w, h: img.h, px: new Uint8Array(img.px) };
  for (let y = 10; y < Math.min(img.h, 60); y++) for (let x = 10; x < Math.min(img.w, 120); x++) out.px.set([230, 20, 20, 255], (y * img.w + x) * 4);
  return out;
}

test('t212h vision: the first run saves the approved look; a change is boxed, looked at, then accepted or sent to her', async (t) => {
  const r = buildRig(t);
  const url = withPreview(r);
  const page = { picture: (w: number, h: number) => scene(w, h, { seed: 3 }), layout: [] as unknown[] };
  const opened = fakeBrowser(t, page);
  const looks: number[] = [];
  const savedLook = visionDeps.look;
  visionDeps.look = async (_app, images) => (looks.push(images.length), 'Broken: the banner covers the heading.');
  t.after(() => {
    visionDeps.look = savedLook;
  });
  assert.deepEqual(setVisionPages(r.app as Any, r.shop, '/, about, ../etc, /shop?x=1'), ['/', '/about', '/shop?x=1']);
  setVisionPages(r.app as Any, r.shop, ['/']);
  const first = await runVision(r.app as Any, r.shop, url);
  assert.deepEqual(first.checks.map((c) => `${c.view}:${c.state}`).sort(), ['desktop:baseline', 'phone:baseline']);
  assert.equal(first.baselines, 2);
  assert.ok(opened.length === 2 && opened.every((u) => u.includes(`/preview/${TOKEN}/`)), opened.join());
  // Unchanged: the same as approved, nobody asked.
  const same = await runVision(r.app as Any, r.shop, url);
  assert.ok(same.checks.every((c) => c.state === 'same' && c.percent === 0));
  assert.equal(looks.length, 0);
  // A block appears: changed, boxed, her look asked with the approved, new and diff pictures.
  page.picture = (w, h) => withRedBlock(scene(w, h, { seed: 3 }));
  const changed = await runVision(r.app as Any, r.shop, url);
  const desk = changed.checks.find((c) => c.view === 'desktop')!;
  assert.equal(desk.state, 'changed');
  assert.ok(desk.percent! > 1);
  assert.ok(desk.boxes.length >= 1 && desk.diff && desk.baseline);
  assert.equal(desk.look, 'Broken: the banner covers the heading.');
  assert.equal(looks[0], 3);
  assert.match(visionText(changed), /need a look/);
  // Fix it: her turn in a project chat with the three pictures.
  const fx = await fixVision(r.app as Any, r.shop, desk.id);
  await until(() => r.turns.length > 0);
  assert.match(r.turns[0].content, /layout problem on the page \//);
  assert.equal((r.turns[0].opts as Any).images.length, 3);
  assert.ok(fx.conversationId);
  // Looks right: the new look is approved; the next run is the same.
  acceptVision(r.app as Any, r.shop, desk.id);
  const after = await runVision(r.app as Any, r.shop, url);
  assert.equal(after.checks.find((c) => c.view === 'desktop')!.state, 'same');
  // A page that reports a layout problem is broken even without a change.
  page.layout = [{ rule: 'sideways', text: '140' }, { rule: 'nonsense' }];
  const broken = await runVision(r.app as Any, r.shop, url, { look: false });
  const b = broken.checks.find((c) => c.view === 'phone')!;
  assert.equal(b.state, 'broken');
  assert.deepEqual(b.layout.map((i) => i.rule), ['sideways'], 'unknown rules are dropped');
  assert.match(visionText(broken), /scrolls sideways \(140 px/);
  assert.equal(latestVision(r.app as Any, r.shop).run, broken.run);
  // Not this project's preview: refused.
  await assert.rejects(() => runVision(r.app as Any, r.doc, url), /not a preview of this project|workspace|code folder/i);
});

test('t212h vision: it runs by itself after a build when it is on, and not when it is off', async (t) => {
  const r = buildRig(t);
  const url = withPreview(r);
  fakeBrowser(t, { picture: (w, h) => scene(w, h, { seed: 4 }) });
  r.app.settings.update({ visual: { checkAfterBuild: false } } as never);
  await visionAfterBuild(r.app as Any, r.shop, url, 7);
  assert.equal(latestVision(r.app as Any, r.shop).run, 0);
  r.app.settings.update({ visual: { checkAfterBuild: true } } as never);
  await visionAfterBuild(r.app as Any, r.shop, url, 7);
  const v = latestVision(r.app as Any, r.shop);
  assert.equal(v.checks[0].buildId, 7);
  (r.app as Any).member = { id: 'm1' };
  await visionAfterBuild(r.app as Any, r.shop, url, 8);
  assert.equal(latestVision(r.app as Any, r.shop).run, v.run, 'never for a household member');
});

test('t212h image to code: a page from a picture, then "make it look like this" scored before and after', async (t) => {
  const r = buildRig(t);
  const url = withPreview(r);
  const target = scene(320, 200, { seed: 8 });
  // Before: a dark page with one light bar (nothing like the picture yet).
  const plain = (w: number, h: number): Rgba => {
    const px = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) px.set(Math.floor(i / w) < h * 0.15 ? [240, 240, 240, 255] : [25, 28, 40, 255], i * 4);
    return { w, h, px };
  };
  const page = { picture: plain };
  fakeBrowser(t, page);
  const image = `data:image/png;base64,${pngOf(target).toString('base64')}`;
  const made = await pageFromPicture(r.app as Any, r.shop, { image, what: 'page', path: 'about.html', note: 'The button sends an email.' });
  await until(() => r.turns.length > 0);
  assert.match(r.turns[0].content, /Build it as a working web page/);
  assert.match(r.turns[0].content, /about\.html/);
  assert.match(r.turns[0].content, /The button sends an email/);
  assert.deepEqual((r.turns[0].opts as Any).images, [made.match.target]);
  await assert.rejects(() => pageFromPicture(r.app as Any, r.shop, { image, path: '../outside.html' }), /inside the project/);
  await assert.rejects(() => pageFromPicture(r.app as Any, r.shop, {}), /Add a picture/);
  await assert.rejects(() => pageFromPicture(r.app as Any, r.doc, { image }), /no code folder/);
  // Make it look like this: the preview now and the picture, how alike, her turn with both.
  const m = await matchLook(r.app as Any, r.shop, { image, url: `${url}about.html` });
  await until(() => r.turns.length > 1);
  const before = m.match.scores[0].score;
  assert.ok(before >= 0 && before < 70, String(before));
  assert.match(r.turns[1].content, /look like the picture/);
  assert.match(r.turns[1].content, /`h1`/);
  assert.equal((r.turns[1].opts as Any).images.length, 2);
  // She changed it: measured again, closer now.
  page.picture = (w, h) => scene(w, h, { seed: 8 });
  const again = await rescoreMatch(r.app as Any, r.shop, m.match.id);
  assert.equal(again.scores.length, 2);
  assert.ok(again.scores[1].score > before, `${before} → ${again.scores[1].score}`);
  assert.equal(lookMatches(r.app as Any, r.shop).length, 2);
});
