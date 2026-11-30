// T162: reading the screen pictures the Linux tools hand back, without dependencies.
// `import -window root ppm:-` (ImageMagick, X11) and `grim -t ppm -` (wlroots Wayland) give binary PPM (P6);
// the desktop portal's Screenshot writes a PNG file. Both become plain 8-bit RGB for masking and scaling.
import { inflateSync } from 'node:zlib';

export interface Rgb { w: number; h: number; rgb: Buffer }

const MAX_PIXELS = 16384 * 16384;

/** Binary PPM (P6, maxval up to 255 or 65535). */
export function parsePpm(b: Buffer): Rgb {
  let p = 0;
  const token = (): string => {
    for (;;) {
      while (p < b.length && /\s/.test(String.fromCharCode(b[p]))) p++;
      if (b[p] === 0x23) { while (p < b.length && b[p] !== 0x0a) p++; continue; }
      break;
    }
    const start = p;
    while (p < b.length && !/\s/.test(String.fromCharCode(b[p]))) p++;
    return b.subarray(start, p).toString('latin1');
  };
  if (token() !== 'P6') throw new Error('Not a PPM picture');
  const w = Number(token()), h = Number(token()), max = Number(token());
  p++; // the single whitespace after maxval
  if (!(w > 0 && h > 0 && w * h <= MAX_PIXELS && max > 0 && max <= 65535)) throw new Error('Bad PPM picture size');
  const wide = max > 255;
  const need = w * h * 3 * (wide ? 2 : 1);
  if (b.length - p < need) throw new Error('The PPM picture is cut short');
  if (!wide && max === 255) return { w, h, rgb: Buffer.from(b.subarray(p, p + need)) };
  const rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h * 3; i++) rgb[i] = Math.round(((wide ? b.readUInt16BE(p + i * 2) : b[p + i]) * 255) / max);
  return { w, h, rgb };
}

/** PNG, 8-bit grey / RGB / grey+alpha / RGBA, not interlaced (what the portals write). Alpha is dropped. */
export function decodePng(png: Buffer): Rgb {
  if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(12) !== 0x49484452) throw new Error('Not a PNG picture');
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), depth = png[24], type = png[25], interlace = png[28];
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (depth !== 8 || !channels || interlace !== 0) throw new Error('This PNG kind is not supported (8-bit, not interlaced only)');
  if (!(w > 0 && h > 0 && w * h <= MAX_PIXELS)) throw new Error('Bad PNG picture size');
  const parts: Buffer[] = [];
  for (let p = 8; p + 8 <= png.length; ) {
    const len = png.readUInt32BE(p);
    const kind = png.subarray(p + 4, p + 8).toString('latin1');
    if (kind === 'IDAT') parts.push(png.subarray(p + 8, p + 8 + len));
    if (kind === 'IEND') break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = w * channels;
  if (raw.length < (stride + 1) * h) throw new Error('The PNG picture is cut short');
  const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      else if (f !== 0) throw new Error('Bad PNG filter');
      out[y * stride + x] = v & 0xff;
    }
  }
  if (channels === 3) return { w, h, rgb: out };
  const rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const g = out[i * channels];
    if (channels <= 2) rgb.fill(g, i * 3, i * 3 + 3);
    else { rgb[i * 3] = g; rgb[i * 3 + 1] = out[i * channels + 1]; rgb[i * 3 + 2] = out[i * channels + 2]; }
  }
  return { w, h, rgb };
}

/** Paints a rectangle (screen pixels) in one colour; parts outside the picture are skipped. */
export function fillRect(img: Rgb, x: number, y: number, w: number, h: number, c: [number, number, number]): void {
  for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(img.h, Math.ceil(y + h)); yy++) for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(img.w, Math.ceil(x + w)); xx++) {
    const i = (yy * img.w + xx) * 3;
    img.rgb[i] = c[0]; img.rgb[i + 1] = c[1]; img.rgb[i + 2] = c[2];
  }
}

/** Crops [ox, oy, cw, ch] and scales so the long side is at most maxEdge (nearest pixel, like the fixture desktop). */
export function cropScale(img: Rgb, ox: number, oy: number, cw: number, ch: number, maxEdge: number): { w: number; h: number; scale: number; rgb: Uint8Array } {
  const scale = Math.min(1, maxEdge / Math.max(cw, ch));
  const w = Math.max(1, Math.round(cw * scale)), h = Math.max(1, Math.round(ch * scale));
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = ox + Math.min(cw - 1, Math.floor(x / scale)), sy = oy + Math.min(ch - 1, Math.floor(y / scale));
    const i = (sy * img.w + sx) * 3;
    rgb[(y * w + x) * 3] = img.rgb[i]; rgb[(y * w + x) * 3 + 1] = img.rgb[i + 1]; rgb[(y * w + x) * 3 + 2] = img.rgb[i + 2];
  }
  return { w, h, scale, rgb };
}
