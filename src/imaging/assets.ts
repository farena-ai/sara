// T212 D item I6 (docs/IMAGE_STUDIO.md "Game and app assets"): the files a game or app needs, made on the
// server's CPU from pictures in the Library (a logo, frames she drew in the studio) and written straight
// into the project's workspace, where its Ship tab shows them:
//   icons        every size for Android (mipmaps, Play 512), iOS (AppIcon.appiconset + Contents.json),
//                the web (favicon.ico, PNGs, maskable, manifest lines), Windows (.ico) and macOS
//   splash       the logo on the brand background in the usual phone and tablet sizes
//   screenshots  the store sizes, through the app store helper (src/platform/store-helper.ts)
//   sprites      a sprite sheet (PNG) plus its atlas (JSON, the TexturePacker hash form Phaser and Pixi read)
// Plain CPU work with no outside tools: small (caps on sizes and counts) and time-limited (a deadline in
// every loop), so it never runs away. Nothing here needs a GPU.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { decodePng, encodeIco, encodePngRgba } from '../app-icon.ts';
import { decodeJpeg } from '../jpeg.ts';
import type { Project } from '../planner.ts';
import { artifactDir, getConfig, PlatformError, setConfig, workspaceOf } from '../platform/common.ts';
import { designOrDefault } from '../platform/design.ts';
import { storeScreenshots, type ShotSize } from '../platform/store-helper.ts';

export interface Rgba {
  w: number;
  h: number;
  px: Uint8Array;
}

/** How long one asset job may take on the CPU before it stops (ms). */
export const ASSET_TIME_LIMIT_MS = 60_000;
export const ASSET_LIMITS = { sourceSide: 4096, frames: 64, cell: 512, sheet: 4096 } as const;

class Deadline {
  readonly #end: number;
  constructor(ms: number) {
    this.#end = Date.now() + ms;
  }
  check(): void {
    if (Date.now() > this.#end) throw new PlatformError(`Stopped: making these files took longer than ${Math.round(ASSET_TIME_LIMIT_MS / 1000)} seconds. Use a smaller picture or fewer frames.`, 408);
  }
}

/** PNG or JPEG bytes to RGBA (undefined for anything else). */
export function toRgba(buf: Buffer): Rgba | undefined {
  const png = decodePng(buf);
  if (png) return png;
  const j = decodeJpeg(buf);
  if (!j) return undefined;
  const px = new Uint8Array(j.width * j.height * 4);
  for (let i = 0, o = 0; i < j.data.length; i += 3, o += 4) {
    px[o] = j.data[i];
    px[o + 1] = j.data[i + 1];
    px[o + 2] = j.data[i + 2];
    px[o + 3] = 255;
  }
  return { w: j.width, h: j.height, px };
}

/**
 * The part (sx, sy, sw, sh) of `src` scaled to dw × dh: an average of bilinear samples (area average when
 * shrinking, smooth when growing), with alpha weighted so transparent edges stay clean.
 */
export function scaleRect(src: Rgba, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number, dl?: Deadline): Rgba {
  const out = new Uint8Array(dw * dh * 4);
  const kx = sw / dw;
  const ky = sh / dh;
  const nx = Math.max(1, Math.min(8, Math.ceil(kx)));
  const ny = Math.max(1, Math.min(8, Math.ceil(ky)));
  const acc = [0, 0, 0, 0];
  const sample = (x: number, y: number) => {
    const fx = Math.min(Math.max(x - 0.5, 0), src.w - 1);
    const fy = Math.min(Math.max(y - 0.5, 0), src.h - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(x0 + 1, src.w - 1), y1 = Math.min(y0 + 1, src.h - 1);
    const ax = fx - x0, ay = fy - y0;
    const w = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
    const idx = [(y0 * src.w + x0) * 4, (y0 * src.w + x1) * 4, (y1 * src.w + x0) * 4, (y1 * src.w + x1) * 4];
    for (let k = 0; k < 4; k++) {
      const a = (src.px[idx[k] + 3] / 255) * w[k];
      acc[0] += src.px[idx[k]] * a;
      acc[1] += src.px[idx[k] + 1] * a;
      acc[2] += src.px[idx[k] + 2] * a;
      acc[3] += a;
    }
  };
  for (let y = 0; y < dh; y++) {
    if (dl && (y & 63) === 0) dl.check();
    for (let x = 0; x < dw; x++) {
      acc[0] = acc[1] = acc[2] = acc[3] = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sample(sx + (x + (i + 0.5) / nx) * kx, sy + (y + (j + 0.5) / ny) * ky);
      const o = (y * dw + x) * 4;
      const n = nx * ny;
      if (acc[3] > 0) {
        out[o] = Math.round(acc[0] / acc[3]);
        out[o + 1] = Math.round(acc[1] / acc[3]);
        out[o + 2] = Math.round(acc[2] / acc[3]);
      }
      out[o + 3] = Math.round((acc[3] / n) * 255);
    }
  }
  return { w: dw, h: dh, px: out };
}

/** A blank canvas (transparent, or filled with a #rrggbb colour). */
export function canvas(w: number, h: number, bg?: string): Rgba {
  const px = new Uint8Array(w * h * 4);
  if (bg) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
    for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4);
  }
  return { w, h, px };
}

/** Draws `img` onto `dst` at (x, y), blending by alpha. */
export function paste(dst: Rgba, img: Rgba, x: number, y: number): void {
  for (let j = 0; j < img.h; j++) {
    const dy = y + j;
    if (dy < 0 || dy >= dst.h) continue;
    for (let i = 0; i < img.w; i++) {
      const dx = x + i;
      if (dx < 0 || dx >= dst.w) continue;
      const s = (j * img.w + i) * 4;
      const d = (dy * dst.w + dx) * 4;
      const a = img.px[s + 3] / 255;
      if (a <= 0) continue;
      const da = dst.px[d + 3] / 255;
      const oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) dst.px[d + c] = Math.round((img.px[s + c] * a + dst.px[d + c] * da * (1 - a)) / oa);
      dst.px[d + 3] = Math.round(oa * 255);
    }
  }
}

/** The picture fitted inside box × box (kept whole, centred) on a canvas of size × size. */
export function fitSquare(src: Rgba, size: number, o: { bg?: string; pad?: number } = {}, dl?: Deadline): Rgba {
  const inner = Math.max(1, Math.round(size * (1 - 2 * (o.pad ?? 0))));
  const k = Math.min(inner / src.w, inner / src.h);
  const w = Math.max(1, Math.round(src.w * k));
  const h = Math.max(1, Math.round(src.h * k));
  const out = canvas(size, size, o.bg);
  paste(out, scaleRect(src, 0, 0, src.w, src.h, w, h, dl), Math.floor((size - w) / 2), Math.floor((size - h) / 2));
  return out;
}

function readSource(app: AppContext, libraryId: number): Rgba {
  const doc = app.library?.get(Number(libraryId));
  const bytes = doc ? app.library!.file(doc) : undefined;
  const img = bytes ? toRgba(bytes) : undefined;
  if (!img) throw new PlatformError(`Library item #${libraryId} is not a PNG or JPEG picture.`);
  if (img.w > ASSET_LIMITS.sourceSide || img.h > ASSET_LIMITS.sourceSide) throw new PlatformError(`The picture is bigger than ${ASSET_LIMITS.sourceSide} pixels on a side; use a smaller one.`);
  return img;
}

/** Where the asset files go: the workspace, or (no workspace) a folder kept with the project's builds. */
function baseDir(app: AppContext, p: Project): { dir: string; rel: (f: string) => string } {
  const ws = workspaceOf(app, p);
  if (ws) return { dir: ws, rel: (f) => f };
  const d = artifactDir(app, p.id, 0);
  return { dir: d, rel: (f) => f };
}

function write(app: AppContext, p: Project, files: [string, Buffer | string][]): string[] {
  const { dir, rel } = baseDir(app, p);
  for (const [f, data] of files) {
    const full = join(dir, ...f.split('/'));
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, data);
  }
  return files.map(([f]) => rel(f));
}

export type AssetKind = 'icons' | 'splash' | 'screenshots' | 'sprites';
export interface AssetRun {
  kind: AssetKind;
  files: string[];
  from: number[];
  at: string;
  note?: string;
}

/** What was made for the project (newest first; the Ship tab's card). */
export function assetRuns(app: AppContext, projectId: number): AssetRun[] {
  return getConfig<AssetRun[]>(app, projectId, 'assets') ?? [];
}
function remember(app: AppContext, p: Project, run: Omit<AssetRun, 'at'>): AssetRun {
  const r: AssetRun = { ...run, at: app.now().toISOString() };
  const runs = [r, ...assetRuns(app, p.id).filter((x) => x.kind !== run.kind)].slice(0, 8);
  setConfig(app, p.id, 'assets', runs);
  return r;
}

// ---------------------------------------------------------------- icons

export const ICON_SETS = ['android', 'ios', 'web', 'windows', 'macos'] as const;
export type IconSet = (typeof ICON_SETS)[number];

const ANDROID = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 } as const;
/** iOS (iPhone and iPad), each [points, scale, idiom]. */
const IOS: [number, number, 'iphone' | 'ipad' | 'ios-marketing'][] = [
  [20, 2, 'iphone'], [20, 3, 'iphone'], [29, 2, 'iphone'], [29, 3, 'iphone'], [40, 2, 'iphone'], [40, 3, 'iphone'], [60, 2, 'iphone'], [60, 3, 'iphone'],
  [20, 1, 'ipad'], [20, 2, 'ipad'], [29, 1, 'ipad'], [29, 2, 'ipad'], [40, 1, 'ipad'], [40, 2, 'ipad'], [76, 1, 'ipad'], [76, 2, 'ipad'], [83.5, 2, 'ipad'],
  [1024, 1, 'ios-marketing'],
];
const MAC = [16, 32, 64, 128, 256, 512, 1024];

/** Every icon of the sets asked for, from one picture (best: a square logo, 1024 px, with room around it). */
export function makeIcons(app: AppContext, p: Project, libraryId: number, sets: IconSet[] = [...ICON_SETS]): AssetRun {
  const dl = new Deadline(ASSET_TIME_LIMIT_MS);
  const src = readSource(app, libraryId);
  const bg = designOrDefault(app, p.id).colors.background;
  const want = sets.filter((s) => (ICON_SETS as readonly string[]).includes(s));
  if (!want.length) throw new PlatformError('Pick at least one platform.');
  const cache = new Map<string, Buffer>();
  const png = (size: number, o: { bg?: string; pad?: number } = {}) => {
    const k = `${size}|${o.bg ?? ''}|${o.pad ?? 0}`;
    let b = cache.get(k);
    if (!b) cache.set(k, (b = encodePngRgba(fitSquare(src, size, o, dl))));
    return b;
  };
  const files: [string, Buffer | string][] = [['assets/icon.png', png(1024)]];
  if (want.includes('android')) {
    for (const [d, s] of Object.entries(ANDROID)) files.push([`assets/icons/android/mipmap-${d}/ic_launcher.png`, png(s)]);
    for (const [d, s] of Object.entries(ANDROID)) files.push([`assets/icons/android/mipmap-${d}/ic_launcher_round.png`, png(s, { pad: 0.08 })]);
    files.push(['assets/icons/android/play-store-512.png', png(512, { bg })]);
  }
  if (want.includes('ios')) {
    const images: Record<string, string>[] = [];
    for (const [pt, scale, idiom] of IOS) {
      const px = Math.round(pt * scale);
      const name = `icon-${pt}@${scale}x${idiom === 'ipad' ? '-ipad' : ''}.png`;
      // iOS icons have no transparency: on the brand background.
      if (!files.some(([f]) => f.endsWith(`/${name}`))) files.push([`assets/icons/ios/AppIcon.appiconset/${name}`, png(px, { bg })]);
      images.push({ size: `${pt}x${pt}`, idiom, filename: name, scale: `${scale}x` });
    }
    files.push(['assets/icons/ios/AppIcon.appiconset/Contents.json', `${JSON.stringify({ images, info: { version: 1, author: 'noetrel' } }, null, 2)}\n`]);
  }
  if (want.includes('web')) {
    files.push(['assets/icons/web/favicon.ico', encodeIco([16, 32, 48].map((s) => ({ size: s, png: png(s) })))]);
    for (const s of [16, 32, 192, 512]) files.push([`assets/icons/web/icon-${s}.png`, png(s)]);
    files.push(['assets/icons/web/apple-touch-icon.png', png(180, { bg })]);
    // Maskable: the picture inside the safe zone (the middle 80%) on the background.
    files.push(['assets/icons/web/maskable-512.png', png(512, { bg, pad: 0.1 })]);
    const manifest = { icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] };
    files.push(['assets/icons/web/manifest-icons.json', `${JSON.stringify(manifest, null, 2)}\n`]);
  }
  if (want.includes('windows')) files.push(['assets/icons/windows/app.ico', encodeIco([16, 24, 32, 48, 64, 128, 256].map((s) => ({ size: s, png: png(s) })))]);
  if (want.includes('macos')) for (const s of MAC) files.push([`assets/icons/macos/icon_${s}x${s}.png`, png(s)]);
  dl.check();
  return remember(app, p, { kind: 'icons', files: write(app, p, files), from: [libraryId], note: want.join(', ') });
}

// ---------------------------------------------------------------- splash screens

export const SPLASH_SIZES = {
  'android-portrait': { w: 1080, h: 1920 },
  'android-landscape': { w: 1920, h: 1080 },
  'iphone-6.9': { w: 1320, h: 2868 },
  'iphone-6.1': { w: 1179, h: 2556 },
  'ipad-13': { w: 2064, h: 2752 },
} as const;
export type SplashSize = keyof typeof SPLASH_SIZES;

/** The logo (at most 40% of the short side) in the middle of the brand background, in each size. */
export function makeSplash(app: AppContext, p: Project, libraryId: number, sizes: SplashSize[] = Object.keys(SPLASH_SIZES) as SplashSize[]): AssetRun {
  const dl = new Deadline(ASSET_TIME_LIMIT_MS);
  const src = readSource(app, libraryId);
  const bg = designOrDefault(app, p.id).colors.background;
  const want = sizes.filter((s) => s in SPLASH_SIZES);
  if (!want.length) throw new PlatformError('Pick at least one size.');
  const files: [string, Buffer][] = [];
  for (const s of want) {
    const { w, h } = SPLASH_SIZES[s];
    const box = Math.round(Math.min(w, h) * 0.4);
    const k = Math.min(box / src.w, box / src.h);
    const lw = Math.max(1, Math.round(src.w * k));
    const lh = Math.max(1, Math.round(src.h * k));
    const out = canvas(w, h, bg);
    paste(out, scaleRect(src, 0, 0, src.w, src.h, lw, lh, dl), Math.floor((w - lw) / 2), Math.floor((h - lh) / 2));
    dl.check();
    files.push([`assets/splash/splash-${s}.png`, encodePngRgba(out)]);
  }
  return remember(app, p, { kind: 'splash', files: write(app, p, files), from: [libraryId], note: want.join(', ') });
}

// ---------------------------------------------------------------- store screenshots

/** Store screenshots from Library pictures, through the app store helper (one place for those). */
export function makeScreenshots(app: AppContext, p: Project, libraryIds: number[], sizes: ShotSize[]): AssetRun {
  const pics = libraryIds.slice(0, 10).map((id) => {
    const doc = app.library?.get(Number(id));
    const b = doc ? app.library!.file(doc) : undefined;
    if (!b || !toRgba(b)) throw new PlatformError(`Library item #${id} is not a PNG or JPEG picture.`);
    return b;
  });
  const r = storeScreenshots(app, p, pics, sizes);
  return remember(app, p, { kind: 'screenshots', files: r.files, from: libraryIds.slice(0, 10), note: sizes.join(', ') });
}

// ---------------------------------------------------------------- sprite sheets

export interface SpriteFrame {
  name: string;
  frame: { x: number; y: number; w: number; h: number };
}

/**
 * A sprite sheet: each frame fitted into one cell (kept whole, transparent around it), in rows of
 * `columns`, 2 px apart; plus the atlas JSON naming each frame (name_00, name_01 …).
 */
export function makeSpriteSheet(app: AppContext, p: Project, libraryIds: number[], o: { name?: string; cell?: number; columns?: number } = {}): AssetRun & { atlas: { frames: Record<string, SpriteFrame['frame'] & object> } } {
  const dl = new Deadline(ASSET_TIME_LIMIT_MS);
  const ids = libraryIds.map(Number).filter((x) => Number.isInteger(x) && x > 0);
  if (ids.length < 1) throw new PlatformError('Pick the frames (pictures from the Library), in order.');
  if (ids.length > ASSET_LIMITS.frames) throw new PlatformError(`At most ${ASSET_LIMITS.frames} frames in one sheet.`);
  const cell = Math.min(ASSET_LIMITS.cell, Math.max(16, Math.round(Number(o.cell) || 128)));
  const cols = Math.min(ids.length, Math.max(1, Math.round(Number(o.columns) || Math.ceil(Math.sqrt(ids.length)))));
  const rows = Math.ceil(ids.length / cols);
  const gap = 2;
  const W = cols * cell + (cols - 1) * gap;
  const H = rows * cell + (rows - 1) * gap;
  if (W > ASSET_LIMITS.sheet || H > ASSET_LIMITS.sheet) throw new PlatformError(`The sheet would be ${W} × ${H} pixels; ${ASSET_LIMITS.sheet} is the most. Use smaller cells or more columns.`);
  const name = String(o.name ?? 'sprites').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sprites';
  const sheet = canvas(W, H);
  const frames: Record<string, object> = {};
  ids.forEach((id, i) => {
    dl.check();
    const img = fitSquare(readSource(app, id), cell, {}, dl);
    const x = (i % cols) * (cell + gap);
    const y = Math.floor(i / cols) * (cell + gap);
    paste(sheet, img, x, y);
    frames[`${name}_${String(i).padStart(2, '0')}`] = { frame: { x, y, w: cell, h: cell }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: cell, h: cell }, sourceSize: { w: cell, h: cell } };
  });
  const atlas = { frames, meta: { app: 'noetrel', version: '1.0', image: `${name}.png`, format: 'RGBA8888', size: { w: W, h: H }, scale: '1' } };
  const files = write(app, p, [[`assets/sprites/${name}.png`, encodePngRgba(sheet)], [`assets/sprites/${name}.json`, `${JSON.stringify(atlas, null, 2)}\n`]]);
  const run = remember(app, p, { kind: 'sprites', files, from: ids, note: `${ids.length} frames, ${cell} px` });
  return { ...run, atlas: atlas as never };
}

/** Her words for what is made (the tool and the card). */
export function assetsText(runs: AssetRun[]): string {
  if (!runs.length) return 'No game or app assets made for this project yet.';
  return runs.map((r) => `${r.kind} (${r.note ?? ''}, ${r.at.slice(0, 10)}): ${r.files.length} files, e.g. ${r.files.slice(0, 3).join(', ')}`).join('\n');
}
