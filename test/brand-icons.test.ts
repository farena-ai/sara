// T129: the product icons are the Noetrel mark (assets/brand/, made by scripts/brand-icons.py).
// Every icon a manifest or page points at exists and has the size it claims; the signed-out icon
// the server makes is the mark (navy and lavender), while a signed-in owner's icon stays hers.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { appIconIco, appIconPng, decodePng, MANIFEST_ICONS } from '../src/app-icon.ts';
import { ROOT } from './helpers.ts';

const WEB = join(ROOT, 'web');
const NAVY = [21, 19, 41];
const LAVENDER = [196, 180, 255];

/** A PNG's width and height from its header. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', `${file} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

const near = (px: ArrayLike<number>, c: number[], tol = 6) => c.every((v, i) => Math.abs(px[i] - v) <= tol);

test('the brand sources are in the repo: round, square and the mark, 1024 px', () => {
  for (const f of ['noetrel-round.png', 'noetrel-square.png', 'noetrel-mark.png']) assert.deepEqual(pngSize(join(ROOT, 'assets', 'brand', f)), [1024, 1024], f);
  assert.match(readFileSync(join(ROOT, 'assets', 'brand', 'noetrel-mark.svg'), 'utf8'), /^<svg [^>]*viewBox="0 0 \d+ \d+"[^>]*><path d="M[\d ,.LMZ]+"\/><\/svg>\n$/);
});

test('every icon the web manifest and the pages point at exists, at the size it says', () => {
  const manifest = JSON.parse(readFileSync(join(WEB, 'manifest.webmanifest'), 'utf8')) as { icons: { src: string; sizes: string; purpose?: string }[] };
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'), 'a maskable icon');
  for (const i of manifest.icons) {
    const [w, h] = i.sizes.split('x').map(Number);
    assert.deepEqual(pngSize(join(WEB, i.src)), [w, h], i.src);
  }
  // Static icon links in every page (index.html's dynamic /app-icon.png is checked below).
  const pages = readdirSync(WEB).filter((f) => f.endsWith('.html'));
  let seen = 0;
  for (const page of pages) {
    const html = readFileSync(join(WEB, page), 'utf8');
    for (const m of html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"?]+)[^"]*"/g)) {
      seen++;
      if (m[1] === '/app-icon.png') continue;
      assert.ok(existsSync(join(WEB, m[1])), `${page}: ${m[1]}`);
    }
    for (const m of html.matchAll(/<img[^>]* src="\/((?:icon|brand|apple)[^"]*\.png)"/g)) assert.ok(existsSync(join(WEB, m[1])), `${page}: ${m[1]}`);
  }
  assert.ok(seen >= pages.length - 1, 'the pages have their tab icons');
  assert.deepEqual(pngSize(join(WEB, 'apple-touch-icon.png')), [180, 180]);
  // The service worker's notification icon and badge, and its cached offline icon.
  const sw = readFileSync(join(WEB, 'sw.js'), 'utf8');
  const badge = sw.match(/badge: '([^']+)'/)![1];
  assert.ok(existsSync(join(WEB, badge)), badge);
  assert.ok(existsSync(join(WEB, 'icon-192.png')));
  // The help page's mark beside the product name.
  assert.match(readFileSync(join(WEB, 'help.html'), 'utf8'), /<img class="brand-mark" src="\/brand-mark\.png" alt="">\{brand\} help/);
});

test('the server-made icons: the manifest sizes, and the signed-out icon is the mark', () => {
  for (const i of MANIFEST_ICONS) {
    const size = Number(i.sizes.split('x')[0]);
    const shape = i.purpose === 'maskable' ? 'maskable' : 'rounded';
    const png = decodePng(appIconPng(undefined, WEB, size, shape).body)!;
    assert.equal(png.w, size, i.src);
  }
  const made = appIconPng(undefined, WEB, 512, 'square');
  assert.equal(made.kind, 'builtin');
  const png = decodePng(made.body)!;
  const at = (x: number, y: number) => png.px.subarray((y * png.w + x) * 4, (y * png.w + x) * 4 + 4);
  assert.ok(near(at(40, 256), NAVY), `navy around the mark: ${[...at(40, 256)]}`);
  assert.ok(near(at(150, 300), LAVENDER), `the left stroke: ${[...at(150, 300)]}`);
  assert.ok(near(at(256, 256), NAVY), 'the break between the strokes');
  const ico = appIconIco(undefined, WEB).body;
  assert.equal(ico.readUInt16LE(2), 1, 'a .ico');
});

test('the apps and the extension: every icon file they name exists at its size', () => {
  const ext = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8')) as { icons: Record<string, string>; action: { default_icon: Record<string, string> } };
  for (const set of [ext.icons, ext.action.default_icon]) for (const [s, f] of Object.entries(set)) assert.deepEqual(pngSize(join(ROOT, 'extension', f)), [Number(s), Number(s)], f);
  const ios = join(ROOT, 'ios', 'Sara', 'Assets.xcassets');
  for (const set of ['AppIcon.appiconset', 'CallIcon.imageset']) {
    const c = JSON.parse(readFileSync(join(ios, set, 'Contents.json'), 'utf8')) as { images: { filename: string }[] };
    for (const i of c.images) assert.ok(existsSync(join(ios, set, i.filename)), `${set}/${i.filename}`);
  }
  assert.deepEqual(pngSize(join(ios, 'AppIcon.appiconset', 'icon-1024.png')), [1024, 1024]);
  // iOS rejects an app icon with an alpha channel: colour type 2 (RGB).
  assert.equal(readFileSync(join(ios, 'AppIcon.appiconset', 'icon-1024.png'))[25], 2, 'iOS icon without alpha');
  const res = join(ROOT, 'android', 'app', 'src', 'main', 'res');
  const adaptive = readFileSync(join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'), 'utf8');
  assert.match(adaptive, /@color\/brand_bg/);
  assert.match(readFileSync(join(res, 'values', 'colors.xml'), 'utf8'), /<color name="brand_bg">#151329<\/color>/);
  assert.deepEqual(pngSize(join(res, 'drawable-nodpi', 'icon_foreground.png')), [432, 432]);
  assert.deepEqual(pngSize(join(res, 'drawable', 'icon.png')), [192, 192]);
  for (const v of [join(res, 'drawable', 'ic_notify.xml'), join(ROOT, 'android', 'wear', 'src', 'main', 'res', 'drawable', 'ic_sara.xml')]) assert.match(readFileSync(v, 'utf8'), /android:pathData="M[\d.]+,[\d.]+ L/, v);
  assert.deepEqual(pngSize(join(ROOT, 'desktop', 'mac', 'AppIcon.png')), [1024, 1024]);
  assert.deepEqual(pngSize(join(ROOT, 'desktop', 'mac', 'TrayTemplate.png')), [18, 18]);
  assert.deepEqual(pngSize(join(ROOT, 'desktop', 'mac', 'TrayTemplate@2x.png')), [36, 36]);
  assert.match(readFileSync(join(ROOT, 'desktop', 'mac', 'build.sh'), 'utf8'), /cp TrayTemplate\.png TrayTemplate@2x\.png "\$APP\/Resources\/"/);
  for (const base of ['integrations/home-assistant/brand', 'integrations/home-assistant/custom_components/sara/brand']) {
    assert.deepEqual(pngSize(join(ROOT, base, 'icon.png')), [256, 256]);
    assert.deepEqual(pngSize(join(ROOT, base, 'icon@2x.png')), [512, 512]);
  }
});

test('the screens before any companion is yours show the mark; the hero and previews are the lockup', () => {
  // Sign-in / setup: the round mark, and no code swaps her face back in while signed out.
  assert.match(readFileSync(join(WEB, 'index.html'), 'utf8'), /<img class="login-portrait" src="\/brand-round\.png" alt="">/);
  assert.deepEqual(pngSize(join(WEB, 'brand-round.png')), [192, 192]);
  for (const f of ['app.js', 'her-face.js']) assert.doesNotMatch(readFileSync(join(WEB, f), 'utf8'), /img\.login-portrait/, f);
  // The phones' launch screen (and the iPhone setup badge, which uses the same image).
  const launch = join(ROOT, 'ios', 'Sara', 'Assets.xcassets', 'LaunchFace.imageset');
  for (const [f, s] of [['launch-face.png', 120], ['launch-face@2x.png', 240], ['launch-face@3x.png', 360]] as const) assert.deepEqual(pngSize(join(launch, f)), [s, s], f);
  assert.match(readFileSync(join(ROOT, 'ios', 'Sara', 'SaraApp.swift'), 'utf8'), /struct FaceBadge[\s\S]*?Image\("LaunchFace"\)/);
  // The desktop apps' own pages: a PNG data URL of the mark, the same in both apps.
  // Windows: adjacent L"…" pieces under MSVC's limit on one literal (C2026), joined by the compiler.
  const winSrc = readFileSync(join(ROOT, 'desktop', 'windows', 'src', 'page-logo.h'), 'utf8');
  const pieces = [...winSrc.matchAll(/L"([^"]*)"/g)].map((m) => m[1]);
  assert.ok(pieces.every((p) => p.length <= 4000), 'each piece stays under the MSVC literal limit');
  const win = pieces.join('');
  assert.match(win, /^data:image\/png;base64,/);
  const mac = readFileSync(join(ROOT, 'desktop', 'mac', 'Sources', 'PageLogo.swift'), 'utf8').match(/"(data:image\/png;base64,[^"]+)"/)![1];
  assert.equal(win, mac);
  const logo = decodePng(Buffer.from(win.split(',')[1], 'base64'))!;
  assert.equal(logo.w, 128);
  assert.ok(near(logo.px.subarray((64 * 128 + 12) * 4), NAVY), 'the navy circle');
  // README hero 1600x640 (WebP), social previews 1280x640.
  const hero = readFileSync(join(ROOT, 'docs', 'images', 'brand', 'sara-hero.webp'));
  assert.equal(hero.subarray(8, 12).toString('latin1'), 'WEBP');
  assert.deepEqual(pngSize(join(ROOT, 'docs', 'social-preview.png')), [1280, 640]);
  assert.match(readFileSync(join(ROOT, 'README.md'), 'utf8'), /sara-hero\.webp" alt="Noetrel: /);
});
