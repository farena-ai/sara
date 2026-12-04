// T212 H (docs/VISUAL.md): a small baseline JPEG writer (zero dependencies), so fixed photos come back as
// JPEGs of a sensible size instead of huge PNGs. Baseline only: 8-bit YCbCr, 4:2:0 subsampling, the
// standard Huffman tables of the JPEG spec (Annex K), quality 1-100 scaling the standard quantisation
// tables. src/jpeg.ts reads these files back (the tests check the round trip).
import type { Rgba } from '../imaging/assets.ts';

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const LUM_Q = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHR_Q = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];

// Annex K.3 tables: code lengths (counts per length 1..16) and the values.
const DC_LUM_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_CHR_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHR_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUM_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUM_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38,
  0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3,
  0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];
const AC_CHR_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHR_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36,
  0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
  0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];

type Code = { code: number; len: number };
function huffman(bits: number[], vals: number[]): Code[] {
  const out: Code[] = [];
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) out[vals[k++]] = { code: code++, len };
    code <<= 1;
  }
  return out;
}
const DC_LUM = huffman(DC_LUM_BITS, DC_LUM_VALS);
const DC_CHR = huffman(DC_CHR_BITS, DC_CHR_VALS);
const AC_LUM = huffman(AC_LUM_BITS, AC_LUM_VALS);
const AC_CHR = huffman(AC_CHR_BITS, AC_CHR_VALS);

function scaled(table: number[], quality: number): number[] {
  const q = Math.max(1, Math.min(100, Math.round(quality)));
  const s = q < 50 ? 5000 / q : 200 - q * 2;
  return table.map((v) => Math.max(1, Math.min(255, Math.floor((v * s + 50) / 100))));
}

// The DCT as a plain separable matrix product (fast enough for capped photo sizes, and exact).
const COS = (() => {
  const c = new Float64Array(64);
  for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) c[u * 8 + x] = (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16) / 2;
  return c;
})();
function fdct(block: Float64Array, out: Float64Array): void {
  const tmp = new Float64Array(64);
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += COS[u * 8 + x] * block[y * 8 + x];
      tmp[y * 8 + u] = s;
    }
  for (let u = 0; u < 8; u++)
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += COS[v * 8 + y] * tmp[y * 8 + u];
      out[v * 8 + u] = s;
    }
}

class BitWriter {
  readonly bytes: number[] = [];
  #acc = 0;
  #n = 0;
  put(code: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.#acc = (this.#acc << 1) | ((code >> i) & 1);
      if (++this.#n === 8) {
        this.bytes.push(this.#acc);
        if (this.#acc === 0xff) this.bytes.push(0);
        this.#acc = 0;
        this.#n = 0;
      }
    }
  }
  flush(): void {
    if (this.#n) this.put((1 << (8 - this.#n)) - 1, 8 - this.#n);
  }
}

const category = (v: number) => {
  let a = Math.abs(v);
  let n = 0;
  while (a) {
    n++;
    a >>= 1;
  }
  return n;
};
const bitsOf = (v: number, n: number) => (v < 0 ? v + (1 << n) - 1 : v);

/** The picture as a baseline JPEG (transparent pixels on white). Quality 1-100, default 90. */
export function encodeJpeg(img: Rgba, quality = 90, check?: () => void): Buffer {
  const { w, h, px } = img;
  const lq = scaled(LUM_Q, quality);
  const cq = scaled(CHR_Q, quality);
  // Y, Cb, Cr planes.
  const Y = new Float64Array(w * h);
  const Cb = new Float64Array(w * h);
  const Cr = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = px[i * 4 + 3] / 255;
    const r = px[i * 4] * a + 255 * (1 - a);
    const g = px[i * 4 + 1] * a + 255 * (1 - a);
    const b = px[i * 4 + 2] * a + 255 * (1 - a);
    Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    Cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
    Cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
  }
  const bw = new BitWriter();
  const prev = [0, 0, 0];
  const block = new Float64Array(64);
  const coef = new Float64Array(64);
  const encodeBlock = (q: number[], dc: Code[], ac: Code[], comp: number) => {
    fdct(block, coef);
    const z = new Int32Array(64);
    for (let i = 0; i < 64; i++) z[i] = Math.round(coef[ZIGZAG[i]] / q[ZIGZAG[i]]);
    const diff = z[0] - prev[comp];
    prev[comp] = z[0];
    const dn = category(diff);
    bw.put(dc[dn].code, dc[dn].len);
    if (dn) bw.put(bitsOf(diff, dn), dn);
    let run = 0;
    for (let i = 1; i < 64; i++) {
      const v = z[i];
      if (!v) {
        run++;
        continue;
      }
      while (run > 15) {
        bw.put(ac[0xf0].code, ac[0xf0].len);
        run -= 16;
      }
      const n = category(v);
      const sym = (run << 4) | n;
      bw.put(ac[sym].code, ac[sym].len);
      bw.put(bitsOf(v, n), n);
      run = 0;
    }
    if (run) bw.put(ac[0].code, ac[0].len);
  };
  const sample = (plane: Float64Array, x: number, y: number) => plane[Math.min(h - 1, y) * w + Math.min(w - 1, x)];
  for (let my = 0; my < h; my += 16) {
    check?.();
    for (let mx = 0; mx < w; mx += 16) {
      for (const [ox, oy] of [[0, 0], [8, 0], [0, 8], [8, 8]]) {
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) block[y * 8 + x] = sample(Y, mx + ox + x, my + oy + y) - 128;
        encodeBlock(lq, DC_LUM, AC_LUM, 0);
      }
      for (const [plane, comp] of [[Cb, 1], [Cr, 2]] as const) {
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 8; x++) {
            const sx = mx + x * 2;
            const sy = my + y * 2;
            block[y * 8 + x] = (sample(plane, sx, sy) + sample(plane, sx + 1, sy) + sample(plane, sx, sy + 1) + sample(plane, sx + 1, sy + 1)) / 4 - 128;
          }
        encodeBlock(cq, DC_CHR, AC_CHR, comp);
      }
    }
  }
  bw.flush();
  const head: number[] = [0xff, 0xd8];
  // JFIF APP0.
  head.push(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  // Quantisation tables (zigzag order).
  head.push(0xff, 0xdb, 0, 132, 0, ...ZIGZAG.map((z) => lq[z]), 1, ...ZIGZAG.map((z) => cq[z]));
  // Start of frame: 8 bits, h, w, 3 components (Y 2x2, Cb 1x1, Cr 1x1).
  head.push(0xff, 0xc0, 0, 17, 8, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  const dht = (cls: number, id: number, bits: number[], vals: number[]) => {
    const len = 2 + 1 + 16 + vals.length;
    head.push(0xff, 0xc4, len >> 8, len & 0xff, (cls << 4) | id, ...bits, ...vals);
  };
  dht(0, 0, DC_LUM_BITS, DC_LUM_VALS);
  dht(1, 0, AC_LUM_BITS, AC_LUM_VALS);
  dht(0, 1, DC_CHR_BITS, DC_CHR_VALS);
  dht(1, 1, AC_CHR_BITS, AC_CHR_VALS);
  head.push(0xff, 0xda, 0, 12, 3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0);
  return Buffer.concat([Buffer.from(head), Buffer.from(bw.bytes), Buffer.from([0xff, 0xd9])]);
}
