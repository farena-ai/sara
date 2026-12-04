// T212 H (docs/VISUAL.md): picture maths on the server's CPU, with no package and no GPU. Used by photo
// cleanup (I7: fingerprints for duplicates, a blur score, light, crop, straighten, denoise), the vision
// check after a build (I10: a pixel diff against the approved baseline) and "make it look like this"
// (I8: how close the preview is to the picture). Every loop checks a deadline, so nothing runs away; the
// callers also cap picture sizes. Pictures are RGBA (src/imaging/assets.ts `Rgba`).
import { encodePngRgba } from '../app-icon.ts';
import { scaleRect, toRgba, type Rgba } from '../imaging/assets.ts';

export type { Rgba };
export { encodePngRgba, toRgba };

/** A time limit checked inside every long loop. */
export class Deadline {
  readonly #end: number;
  readonly #what: string;
  constructor(ms: number, what = 'This picture work') {
    this.#end = Date.now() + Math.max(1, ms);
    this.#what = what;
  }
  check(): void {
    if (Date.now() > this.#end) throw new PixelTimeout(`${this.#what} took too long and was stopped.`);
  }
}
export class PixelTimeout extends Error {}

const NONE = { check() {} } as Deadline;

/** The picture made smaller so its longest side is at most `max` (never larger). */
export function shrink(img: Rgba, max: number, dl: Deadline = NONE): Rgba {
  const k = Math.min(1, max / Math.max(img.w, img.h));
  if (k >= 1) return img;
  return scaleRect(img, 0, 0, img.w, img.h, Math.max(1, Math.round(img.w * k)), Math.max(1, Math.round(img.h * k)), dl as never);
}

/** Resized to exactly w × h. */
export function resize(img: Rgba, w: number, h: number, dl: Deadline = NONE): Rgba {
  if (img.w === w && img.h === h) return img;
  return scaleRect(img, 0, 0, img.w, img.h, Math.max(1, w), Math.max(1, h), dl as never);
}

/** Brightness (0-255) of every pixel, transparent pixels as white. */
export function luma(img: Rgba): Float32Array {
  const out = new Float32Array(img.w * img.h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = img.px[p + 3] / 255;
    const y = 0.299 * img.px[p] + 0.587 * img.px[p + 1] + 0.114 * img.px[p + 2];
    out[i] = y * a + 255 * (1 - a);
  }
  return out;
}

// ------------------------------------------------------------------------------------- fingerprints

/**
 * A 64-bit difference hash (hex): the picture as 9 × 8 grey, each bit "is this cell brighter than the
 * next one". Near-identical photos (another size, a little compression, small edits) differ in few bits.
 */
export function dHash(img: Rgba, dl: Deadline = NONE): string {
  // Every pixel counts (an area average per cell), so fine grain and the photo's size don't move bits.
  const all = luma(img);
  const g = new Float64Array(72);
  const n = new Float64Array(72);
  for (let y = 0; y < img.h; y++) {
    if ((y & 127) === 0) dl.check();
    const cy = Math.min(7, Math.floor((y * 8) / img.h));
    for (let x = 0; x < img.w; x++) {
      const c = cy * 9 + Math.min(8, Math.floor((x * 9) / img.w));
      g[c] += all[y * img.w + x];
      n[c]++;
    }
  }
  for (let i = 0; i < 72; i++) g[i] = n[i] ? g[i] / n[i] : 0;
  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    // A near tie (flat sky, a wall) counts as "not brighter", so it can't flip between copies.
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (g[y * 9 + x] > g[y * 9 + x + 1] + 2 ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/** How many bits two hashes differ in (64 when either is missing). */
export function hamming(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let n = 0;
  for (let i = 0; i < a.length; i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16);
    while (x) {
      n += x & 1;
      x >>= 1;
    }
  }
  return n;
}

/**
 * How sharp a picture is: the variance of the Laplacian of its grey at a fixed size (512 px long side),
 * so photos of any size compare. Sharp photos score in the hundreds; blurry ones under about 60.
 */
export function blurScore(img: Rgba, dl: Deadline = NONE): number {
  const s = shrink(img, 512, dl);
  const g = luma(s);
  const { w, h } = s;
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    if ((y & 63) === 0) dl.check();
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * g[i];
      sum += v;
      sq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return Math.round((sq / n - mean * mean) * 10) / 10;
}

// ------------------------------------------------------------------------------------- fixes

/**
 * Light: each colour stretched between its darkest and brightest 0.5% (so a dull or dim photo uses the
 * whole range), with the gain capped so a photo that is meant to be dark stays dark, then a gentle grey
 * balance (a colour cast pulled half way back) and a mid-tone lift when it is still dark.
 */
export function autoLight(img: Rgba, dl: Deadline = NONE): Rgba {
  const px = new Uint8Array(img.px);
  const n = img.w * img.h;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < n; i++) {
    if ((i & 0xffff) === 0) dl.check();
    if (px[i * 4 + 3] < 8) continue;
    for (let c = 0; c < 3; c++) hist[c][px[i * 4 + c]]++;
  }
  const total = hist[0].reduce((a, b) => a + b, 0) || 1;
  const at = (h: Uint32Array, q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v];
      if (acc >= q * total) return v;
    }
    return 255;
  };
  const lo = hist.map((h) => at(h, 0.005));
  const hi = hist.map((h) => at(h, 0.995));
  const mean = hist.map((h) => h.reduce((a, b, v) => a + b * v, 0) / total);
  const grey = (mean[0] + mean[1] + mean[2]) / 3;
  const lut = [0, 1, 2].map((c) => {
    const span = Math.max(1, hi[c] - lo[c]);
    const gain = Math.min(2.2, 255 / span);
    // Half of the cast taken out: the channel's mean moved half way to the grey mean.
    const shift = (grey - mean[c]) * 0.5;
    const t = new Uint8Array(256);
    for (let v = 0; v < 256; v++) t[v] = clamp((v - lo[c]) * gain + shift);
    return t;
  });
  let after = 0;
  for (let i = 0; i < n; i++) after += 0.299 * lut[0][px[i * 4]] + 0.587 * lut[1][px[i * 4 + 1]] + 0.114 * lut[2][px[i * 4 + 2]];
  after /= n || 1;
  // Still dark on average: lift the mid-tones (gamma), not the highlights.
  const gamma = after < 100 ? Math.max(0.6, Math.log(118 / 255) / Math.log(Math.max(1, after) / 255)) : 1;
  const g = new Uint8Array(256);
  for (let v = 0; v < 256; v++) g[v] = clamp(255 * Math.pow(v / 255, gamma));
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) px[i * 4 + c] = g[lut[c][px[i * 4 + c]]];
  return { w: img.w, h: img.h, px };
}

/** Noise taken down: each pixel mixed with the median of its 3 × 3 neighbours where the area is flat (edges stay). */
export function denoise(img: Rgba, dl: Deadline = NONE): Rgba {
  const { w, h } = img;
  const src = img.px;
  const out = new Uint8Array(src);
  const win = new Uint8Array(9);
  for (let y = 1; y < h - 1; y++) {
    if ((y & 31) === 0) dl.check();
    for (let x = 1; x < w - 1; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let k = 0;
        let mn = 255;
        let mx = 0;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const v = src[((y + j) * w + x + i) * 4 + c];
            win[k++] = v;
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
        win.sort();
        const med = win[4];
        // Flat area (small spread): mostly the median. An edge (big spread): mostly the pixel itself.
        const keep = Math.min(1, (mx - mn) / 96);
        out[o + c] = clamp(src[o + c] * keep + med * (1 - keep));
      }
    }
  }
  return { w, h, px: out };
}

/**
 * How many degrees the picture is tilted (positive: turn it this much clockwise to level it), from the
 * strong edges that are almost level or almost upright; 0 when it is level or there is no clear answer.
 * Looks between -10 and 10 degrees.
 */
export function tiltAngle(img: Rgba, dl: Deadline = NONE): number {
  const s = shrink(img, 640, dl);
  const g = luma(s);
  const { w, h } = s;
  const bins = new Float64Array(81); // -10..10 in quarter degrees
  let strong = 0;
  for (let y = 1; y < h - 1; y++) {
    if ((y & 63) === 0) dl.check();
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
      const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 120) continue;
      strong++;
      // The edge's own direction is at right angles to the gradient.
      let a = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
      a = ((a % 90) + 90) % 90; // folded: level and upright lines both land near 0 (or 90)
      if (a > 45) a -= 90;
      if (a < -10 || a > 10) continue;
      bins[Math.round((a + 10) * 4)] += mag;
    }
  }
  if (strong < 200) return 0;
  // Smooth over two degrees, find the peak, and ask that it stands out.
  let best = 40;
  let bestV = 0;
  let all = 0;
  for (let i = 0; i < bins.length; i++) {
    let v = 0;
    for (let k = -4; k <= 4; k++) v += bins[Math.min(80, Math.max(0, i + k))];
    all += bins[i];
    if (v > bestV) {
      bestV = v;
      best = i;
    }
  }
  if (!all || bestV / all < 0.25) return 0;
  // The weighted middle of the peak (finer than one bin).
  let wsum = 0;
  let asum = 0;
  for (let k = Math.max(0, best - 4); k <= Math.min(80, best + 4); k++) {
    wsum += bins[k];
    asum += bins[k] * (k / 4 - 10);
  }
  const angle = wsum ? asum / wsum : best / 4 - 10;
  // In picture rows y grows downward, so a line tilted down to the right reads as a positive angle.
  return Math.abs(angle) < 0.5 ? 0 : -Math.round(angle * 4) / 4;
}

/** Turned by `deg` (clockwise) and cut to the biggest level rectangle inside, so no corners are empty. */
export function rotate(img: Rgba, deg: number, dl: Deadline = NONE): Rgba {
  if (!deg) return img;
  const t = (deg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const { w, h } = img;
  // The largest axis-aligned rectangle inside the turned picture (same proportions trick for small angles).
  const a = Math.abs(sin);
  const b = Math.abs(cos);
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  let cw: number;
  let ch: number;
  if (short <= 2 * a * b * long || Math.abs(a - b) < 1e-10) {
    const x = 0.5 * short;
    [cw, ch] = w >= h ? [x / a, x / b] : [x / b, x / a];
  } else {
    const c2 = b * b - a * a;
    cw = (w * b - h * a) / c2;
    ch = (h * b - w * a) / c2;
  }
  const ow = Math.max(1, Math.floor(cw));
  const oh = Math.max(1, Math.floor(ch));
  const out = new Uint8Array(ow * oh * 4);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < oh; y++) {
    if ((y & 31) === 0) dl.check();
    for (let x = 0; x < ow; x++) {
      const dx = x - ow / 2 + 0.5;
      const dy = y - oh / 2 + 0.5;
      // Back from the output to the source (turned the other way).
      const sx = cos * dx + sin * dy + cx - 0.5;
      const sy = -sin * dx + cos * dy + cy - 0.5;
      const x0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0));
      const fy = Math.min(1, Math.max(0, sy - y0));
      const o = (y * ow + x) * 4;
      for (let c = 0; c < 4; c++) {
        const p00 = img.px[(y0 * w + x0) * 4 + c];
        const p10 = img.px[(y0 * w + x1) * 4 + c];
        const p01 = img.px[(y1 * w + x0) * 4 + c];
        const p11 = img.px[(y1 * w + x1) * 4 + c];
        out[o + c] = clamp(p00 * (1 - fx) * (1 - fy) + p10 * fx * (1 - fy) + p01 * (1 - fx) * fy + p11 * fx * fy);
      }
    }
  }
  return { w: ow, h: oh, px: out };
}

/** A part of the picture. */
export function cropRect(img: Rgba, x: number, y: number, w: number, h: number): Rgba {
  const cx = Math.max(0, Math.min(img.w - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(img.h - 1, Math.round(y)));
  const cw = Math.max(1, Math.min(img.w - cx, Math.round(w)));
  const chh = Math.max(1, Math.min(img.h - cy, Math.round(h)));
  const out = new Uint8Array(cw * chh * 4);
  for (let j = 0; j < chh; j++) out.set(img.px.subarray(((cy + j) * img.w + cx) * 4, ((cy + j) * img.w + cx + cw) * 4), j * cw * 4);
  return { w: cw, h: chh, px: out };
}

/**
 * Crop: plain borders (a scan's white or black frame) are cut off, then, when `aspect` is given
 * ("1:1", "4:3", "3:2", "16:9", "4:5"), the middle part of that shape is kept.
 */
export function autoCrop(img: Rgba, aspect?: string, dl: Deadline = NONE): Rgba {
  const g = luma(img);
  const { w, h } = img;
  const rowFlat = (y: number, ref: number) => {
    let off = 0;
    for (let x = 0; x < w; x += Math.max(1, w >> 8)) if (Math.abs(g[y * w + x] - ref) > 18) off++;
    return off <= Math.max(1, (w / Math.max(1, w >> 8)) * 0.02);
  };
  const colFlat = (x: number, ref: number) => {
    let off = 0;
    for (let y = 0; y < h; y += Math.max(1, h >> 8)) if (Math.abs(g[y * w + x] - ref) > 18) off++;
    return off <= Math.max(1, (h / Math.max(1, h >> 8)) * 0.02);
  };
  const ref = g[0];
  let top = 0;
  let bottom = h - 1;
  let left = 0;
  let right = w - 1;
  const limitY = Math.floor(h * 0.3);
  const limitX = Math.floor(w * 0.3);
  while (top < limitY && rowFlat(top, ref)) top++;
  while (bottom > h - 1 - limitY && rowFlat(bottom, ref)) bottom--;
  while (left < limitX && colFlat(left, ref)) left++;
  while (right > w - 1 - limitX && colFlat(right, ref)) right--;
  dl.check();
  let out = top > 0 || left > 0 || bottom < h - 1 || right < w - 1 ? cropRect(img, left, top, right - left + 1, bottom - top + 1) : img;
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(aspect ?? '').trim());
  if (m && Number(m[1]) > 0 && Number(m[2]) > 0) {
    // The shape keeps the photo's own orientation (4:3 on a tall photo is 3:4).
    let r = Number(m[1]) / Number(m[2]);
    if ((out.h > out.w && r > 1) || (out.w > out.h && r < 1)) r = 1 / r;
    let cw = out.w;
    let ch = Math.round(cw / r);
    if (ch > out.h) {
      ch = out.h;
      cw = Math.round(ch * r);
    }
    out = cropRect(out, (out.w - cw) / 2, (out.h - ch) / 2, cw, ch);
  }
  return out;
}

export type FixName = 'light' | 'crop' | 'straighten' | 'denoise';
export const FIX_NAMES: readonly FixName[] = ['light', 'crop', 'straighten', 'denoise'];

/** The fixes asked for, in a fixed order (straighten, crop, denoise, light), and what each did. */
export function applyFixes(img: Rgba, fixes: readonly FixName[], o: { aspect?: string; angle?: number } = {}, dl: Deadline = NONE): { img: Rgba; did: string[] } {
  const did: string[] = [];
  let cur = img;
  if (fixes.includes('straighten')) {
    let a = Number.isFinite(o.angle) && o.angle !== undefined ? Math.max(-15, Math.min(15, o.angle)) : tiltAngle(cur, dl);
    // A second look after the first turn takes up what the edge directions under-read.
    if (a && o.angle === undefined) a = Math.round((a + tiltAngle(rotate(shrink(cur, 640, dl), a, dl), dl)) * 4) / 4;
    if (a) {
      cur = rotate(cur, a, dl);
      did.push(`straightened ${a > 0 ? '+' : ''}${a}°`);
    } else did.push('already level');
  }
  if (fixes.includes('crop')) {
    const before = cur;
    cur = autoCrop(cur, o.aspect, dl);
    did.push(cur === before ? 'nothing to crop' : `cropped to ${cur.w}×${cur.h}`);
  }
  if (fixes.includes('denoise')) {
    cur = denoise(cur, dl);
    did.push('noise reduced');
  }
  if (fixes.includes('light')) {
    cur = autoLight(cur, dl);
    did.push('light and colour balanced');
  }
  return { img: cur, did };
}

// ------------------------------------------------------------------------------------- comparing

export interface DiffBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface DiffResult {
  /** Share of pixels that changed, in percent (two decimals). */
  percent: number;
  /** Where (the base picture's pixels), biggest first, at most 8. */
  boxes: DiffBox[];
  /** The base picture faded, the changed pixels in red, the boxes outlined. */
  image: Rgba;
  width: number;
  height: number;
  /** The two pictures were not the same size (the second was fitted to the first). */
  resized: boolean;
}

/**
 * Pixel diff of two screenshots: a pixel counts as changed when any colour differs by more than
 * `tolerance` (anti-aliasing and tiny colour drift stay quiet). Changed pixels are grouped into boxes on
 * a 16-pixel grid. Both pictures are capped at 1600 px wide first.
 */
export function pixelDiff(baseIn: Rgba, nextIn: Rgba, o: { tolerance?: number; dl?: Deadline } = {}): DiffResult {
  const dl = o.dl ?? NONE;
  const tol = o.tolerance ?? 32;
  const base = shrink(baseIn, 1600, dl);
  const resized = nextIn.w !== baseIn.w || nextIn.h !== baseIn.h;
  const next = resize(nextIn, base.w, base.h, dl);
  const { w, h } = base;
  const out = new Uint8Array(w * h * 4);
  const cell = 16;
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const grid = new Uint16Array(gw * gh);
  let changed = 0;
  for (let y = 0; y < h; y++) {
    if ((y & 63) === 0) dl.check();
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const d = Math.max(Math.abs(base.px[p] - next.px[p]), Math.abs(base.px[p + 1] - next.px[p + 1]), Math.abs(base.px[p + 2] - next.px[p + 2]), Math.abs(base.px[p + 3] - next.px[p + 3]));
      if (d > tol) {
        changed++;
        grid[Math.floor(y / cell) * gw + Math.floor(x / cell)]++;
        out[p] = 230;
        out[p + 1] = 30;
        out[p + 2] = 40;
      } else {
        const v = Math.round(0.299 * next.px[p] + 0.587 * next.px[p + 1] + 0.114 * next.px[p + 2]);
        const f = Math.round(255 - (255 - v) * 0.35);
        out[p] = out[p + 1] = out[p + 2] = f;
      }
      out[p + 3] = 255;
    }
  }
  // Cells with a few changed pixels, joined with their neighbours into boxes.
  const seen = new Uint8Array(gw * gh);
  const boxes: (DiffBox & { n: number })[] = [];
  const min = Math.max(2, Math.round(cell * cell * 0.02));
  for (let i = 0; i < grid.length; i++) {
    if (seen[i] || grid[i] < min) continue;
    const stack = [i];
    seen[i] = 1;
    let x0 = gw;
    let y0 = gh;
    let x1 = 0;
    let y1 = 0;
    let n = 0;
    while (stack.length) {
      const k = stack.pop()!;
      const cx = k % gw;
      const cy = Math.floor(k / gw);
      n += grid[k];
      x0 = Math.min(x0, cx);
      y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx);
      y1 = Math.max(y1, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const nk = ny * gw + nx;
        if (!seen[nk] && grid[nk] >= min) {
          seen[nk] = 1;
          stack.push(nk);
        }
      }
    }
    boxes.push({ x: x0 * cell, y: y0 * cell, w: Math.min(w, (x1 + 1) * cell) - x0 * cell, h: Math.min(h, (y1 + 1) * cell) - y0 * cell, n });
  }
  boxes.sort((a, b) => b.n - a.n);
  const top = boxes.slice(0, 8).map(({ n: _n, ...b }) => b);
  const img = { w, h, px: out };
  for (const b of top) outline(img, b, [230, 30, 40]);
  return { percent: Math.round((changed / (w * h)) * 10000) / 100, boxes: top, image: img, width: w, height: h, resized };
}

/**
 * How alike two pictures look (0-100), at a small size: for "how close is the page to the picture".
 * Half colour (the mean difference of each colour, 80 or more apart counts as nothing alike), half layout
 * (how much of the edges of one lie where the edges of the other are).
 */
export function likeness(a: Rgba, b: Rgba, dl: Deadline = NONE): number {
  const W = 64;
  const H = Math.max(1, Math.round((a.h / a.w) * W));
  const A = resize(a, W, H, dl);
  const B = resize(b, W, H, dl);
  let diff = 0;
  for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) diff += Math.abs(A.px[i * 4 + c] - B.px[i * 4 + c]);
  const tone = 1 - Math.min(1, diff / (W * H * 3) / 80);
  const la = luma(A);
  const lb = luma(B);
  let both = 0;
  let either = 0;
  for (let y = 0; y + 1 < H; y++)
    for (let x = 0; x + 1 < W; x++) {
      const i = y * W + x;
      const ea = Math.abs(la[i] - la[i + 1]) + Math.abs(la[i] - la[i + W]);
      const eb = Math.abs(lb[i] - lb[i + 1]) + Math.abs(lb[i] - lb[i + W]);
      both += Math.min(ea, eb);
      either += Math.max(ea, eb);
    }
  const layout = either > 0 ? both / either : 1;
  return Math.round((tone * 0.5 + layout * 0.5) * 1000) / 10;
}

function outline(img: Rgba, b: DiffBox, rgb: [number, number, number]): void {
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
    const p = (y * img.w + x) * 4;
    img.px[p] = rgb[0];
    img.px[p + 1] = rgb[1];
    img.px[p + 2] = rgb[2];
    img.px[p + 3] = 255;
  };
  for (let t = 0; t < 2; t++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      set(x, b.y + t);
      set(x, b.y + b.h - 1 - t);
    }
    for (let y = b.y; y < b.y + b.h; y++) {
      set(b.x + t, y);
      set(b.x + b.w - 1 - t, y);
    }
  }
}

function clamp(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** PNG or JPEG bytes to a picture, or undefined (progressive JPEG, WebP and GIF are not read here). */
export function readPicture(bytes: Buffer): Rgba | undefined {
  try {
    return toRgba(bytes);
  } catch {
    return undefined;
  }
}

/** PNG bytes. */
export function pngOf(img: Rgba): Buffer {
  return encodePngRgba(img);
}
