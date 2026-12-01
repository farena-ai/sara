// C23 (docs/RESEARCH.md "The PDF and other scripts"): right-to-left text for the PDF writer, as small
// pure functions with no imports. `shapeArabic` turns Arabic (and Persian/Urdu) letters into their
// joined presentation forms (isolated, initial, medial, final; lam-alef as one sign), so a font
// without a shaping engine draws them joined. `bidiLevels` and `reorder` are the Unicode
// bidirectional algorithm (UAX #9) for one paragraph with no explicit embeddings: the weak and
// neutral rules, bracket pairs (N0), levels, then the line order (L1, L2) with marks moving with
// their letter (L3) and brackets mirrored (L4). Explicit embeddings and isolates (LRE, RLI, …) are
// not handled: the PDF writer drops those characters before it gets here.

// ---------- Arabic shaping ----------

type Joining = 'D' | 'R' | 'U' | 'C' | 'T';

/** Letter → its forms: [isolated, final, initial, medial] (dual-joining) or [isolated, final] (right-joining); 0 = no such form. */
const FORMS = new Map<number, { type: Joining; forms: number[] }>();
const dual = (cp: number, iso: number) => FORMS.set(cp, { type: 'D', forms: [iso, iso + 1, iso + 2, iso + 3] });
const right = (cp: number, iso: number) => FORMS.set(cp, { type: 'R', forms: [iso, iso + 1] });
// Arabic (Presentation Forms-B, U+FE80–FEFC).
FORMS.set(0x621, { type: 'U', forms: [0xfe80] });
right(0x622, 0xfe81);
right(0x623, 0xfe83);
right(0x624, 0xfe85);
right(0x625, 0xfe87);
dual(0x626, 0xfe89);
right(0x627, 0xfe8d);
dual(0x628, 0xfe8f);
right(0x629, 0xfe93);
for (let i = 0; i < 6; i++) dual(0x62a + i, 0xfe95 + 4 * i); // teh, theh, jeem, hah, khah … (062A–062E)
right(0x62f, 0xfea9);
right(0x630, 0xfeab);
right(0x631, 0xfead);
right(0x632, 0xfeaf);
for (let i = 0; i < 8; i++) dual(0x633 + i, 0xfeb1 + 4 * i); // seen … ghain (0633–063A)
for (let i = 0; i < 7; i++) dual(0x641 + i, 0xfed1 + 4 * i); // feh … heh (0641–0647)
right(0x648, 0xfeed);
FORMS.set(0x649, { type: 'D', forms: [0xfeef, 0xfef0, 0xfbe8, 0xfbe9] });
dual(0x64a, 0xfef1);
// Persian, Urdu and other letters (Presentation Forms-A, U+FB50–FBFF).
right(0x671, 0xfb50);
dual(0x67b, 0xfb52);
dual(0x67e, 0xfb56);
dual(0x680, 0xfb5a);
dual(0x67a, 0xfb5e);
dual(0x67f, 0xfb62);
dual(0x679, 0xfb66);
dual(0x6a4, 0xfb6a);
dual(0x6a6, 0xfb6e);
dual(0x684, 0xfb72);
dual(0x683, 0xfb76);
dual(0x686, 0xfb7a);
dual(0x687, 0xfb7e);
right(0x68d, 0xfb82);
right(0x68c, 0xfb84);
right(0x68e, 0xfb86);
right(0x688, 0xfb88);
right(0x698, 0xfb8a);
right(0x691, 0xfb8c);
dual(0x6a9, 0xfb8e);
dual(0x6af, 0xfb92);
dual(0x6b3, 0xfb96);
dual(0x6b1, 0xfb9a);
FORMS.set(0x6ba, { type: 'D', forms: [0xfb9e, 0xfb9f, 0, 0] });
dual(0x6bb, 0xfba0);
right(0x6c0, 0xfba4);
dual(0x6c1, 0xfba6);
dual(0x6be, 0xfbaa);
right(0x6d2, 0xfbae);
right(0x6d3, 0xfbb0);
dual(0x6ad, 0xfbd3);
right(0x6c7, 0xfbd7);
right(0x6c6, 0xfbd9);
right(0x6c8, 0xfbdb);
right(0x6cb, 0xfbde);
right(0x6c5, 0xfbe0);
right(0x6c9, 0xfbe2);
dual(0x6d0, 0xfbe4);
dual(0x6cc, 0xfbfc);

/** Lam + this alef → the lam-alef sign (isolated; +1 is the final form). */
const LAM_ALEF: Record<number, number> = { 0x622: 0xfef5, 0x623: 0xfef7, 0x625: 0xfef9, 0x627: 0xfefb };
const LAM = 0x644;

/** Presentation form → the letter(s) it stands for (lam-alef → lam, alef). */
const BASE = new Map<number, string>();
for (const [cp, { forms }] of FORMS) for (const f of forms) if (f) BASE.set(f, String.fromCodePoint(cp));
for (const [alef, lig] of Object.entries(LAM_ALEF)) {
  BASE.set(lig, String.fromCodePoint(LAM, Number(alef)));
  BASE.set(lig + 1, String.fromCodePoint(LAM, Number(alef)));
}

const MARK = /^[\p{Mn}\p{Me}]$/u;
function joiningOf(cp: number): Joining {
  const f = FORMS.get(cp);
  if (f) return f.type;
  if (cp === 0x640 || cp === 0x200d) return 'C'; // tatweel, zero width joiner
  if (MARK.test(String.fromCodePoint(cp))) return 'T';
  return 'U';
}

/**
 * Arabic text with every letter in the form its neighbours ask for (logical order is kept).
 * Marks (harakat) are passed over when finding the neighbours and stay after their letter; a zero
 * width non-joiner (Persian) stops the joining, a zero width joiner or tatweel forces it. Letters
 * without presentation forms are left as they are.
 */
export function shapeArabic(text: string): string {
  const cps = [...text].map((c) => c.codePointAt(0)!);
  if (!cps.some((cp) => FORMS.has(cp))) return text;
  const type = cps.map(joiningOf);
  const prevOf = (i: number) => {
    let p = i - 1;
    while (p >= 0 && type[p] === 'T') p--;
    return p;
  };
  const nextOf = (i: number) => {
    let n = i + 1;
    while (n < cps.length && type[n] === 'T') n++;
    return n;
  };
  let out = '';
  for (let i = 0; i < cps.length; i++) {
    const t = type[i];
    const f = FORMS.get(cps[i]);
    if (!f) {
      out += String.fromCodePoint(cps[i]);
      continue;
    }
    const p = prevOf(i);
    const n = nextOf(i);
    const joinsPrev = (t === 'D' || t === 'R') && p >= 0 && (type[p] === 'D' || type[p] === 'C');
    const joinsNext = t === 'D' && n < cps.length && (type[n] === 'D' || type[n] === 'R' || type[n] === 'C');
    if (cps[i] === LAM && n < cps.length && LAM_ALEF[cps[n]]) {
      out += String.fromCodePoint(LAM_ALEF[cps[n]] + (joinsPrev ? 1 : 0));
      for (let k = i + 1; k < n; k++) out += String.fromCodePoint(cps[k]);
      i = n;
      continue;
    }
    const form = f.forms[joinsPrev && joinsNext ? 3 : joinsPrev ? 1 : joinsNext ? 2 : 0] ?? 0;
    out += String.fromCodePoint(form || cps[i]);
  }
  return out;
}

/** The letter(s) a presentation form stands for, in reading order (for copy and search), or undefined. */
export function baseOf(cp: number): string | undefined {
  return BASE.get(cp);
}

/** An Arabic letter that joins but was left without a presentation form (the shaper does not know it). */
export function isUnshapedArabic(cp: number): boolean {
  if (FORMS.has(cp)) return true;
  if (cp === 0x640) return false;
  return ((cp >= 0x620 && cp <= 0x6ff) || (cp >= 0x750 && cp <= 0x77f) || (cp >= 0x8a0 && cp <= 0x8ff)) && /\p{L}/u.test(String.fromCodePoint(cp));
}

// ---------- The bidirectional algorithm ----------

export type BidiClass = 'L' | 'R' | 'AL' | 'EN' | 'ES' | 'ET' | 'AN' | 'CS' | 'NSM' | 'BN' | 'B' | 'S' | 'WS' | 'ON';

type Ranges = readonly (number | readonly [number, number])[];
const inRanges = (cp: number, rs: Ranges) => rs.some((r) => (typeof r === 'number' ? cp === r : cp >= r[0] && cp <= r[1]));
const EN: Ranges = [[0x30, 0x39], 0xb2, 0xb3, 0xb9, [0x6f0, 0x6f9], 0x2070, [0x2074, 0x2079], [0x2080, 0x2089], [0x2488, 0x249b], [0xff10, 0xff19], [0x1d7ce, 0x1d7ff], [0x1f100, 0x1f10a]];
const AN: Ranges = [[0x600, 0x605], [0x660, 0x669], 0x66b, 0x66c, 0x6dd, 0x890, 0x891, 0x8e2, [0x10e60, 0x10e7e]];
const ES: Ranges = [0x2b, 0x2d, 0x207a, 0x207b, 0x208a, 0x208b, 0x2212, 0xfb29, 0xfe62, 0xfe63, 0xff0b, 0xff0d];
const ET: Ranges = [[0x23, 0x25], [0xa2, 0xa5], 0xb0, 0xb1, 0x609, 0x60a, 0x66a, 0x9f2, 0x9f3, 0xaf1, 0xbf9, 0xe3f, 0x17db, [0x2030, 0x2034], [0x20a0, 0x20cf], 0x212e, 0x2213, 0xfe5f, 0xfe69, 0xfe6a, [0xff03, 0xff05], 0xffe0, 0xffe1, 0xffe5, 0xffe6];
const CS: Ranges = [0x2c, 0x2e, 0x2f, 0x3a, 0xa0, 0x60c, 0x202f, 0x2044, 0xfe50, 0xfe52, 0xfe55, 0xff0c, 0xff0e, 0xff0f, 0xff1a];
const WS: Ranges = [0xc, 0x20, 0x1680, [0x2000, 0x200a], 0x2028, 0x205f, 0x3000];
const S: Ranges = [0x9, 0xb, 0x1f];
const B: Ranges = [0xa, 0xd, [0x1c, 0x1e], 0x85, 0x2029];
/** Hebrew, N'Ko, Samaritan, Mandaic and the old right-to-left scripts. */
const R: Ranges = [[0x590, 0x5ff], [0x7c0, 0x85f], [0xfb1d, 0xfb4f], [0x10800, 0x10fff], [0x1e800, 0x1edff], [0x1ef00, 0x1efff]];
/** Arabic, Syriac, Thaana and their presentation forms. */
const AL: Ranges = [[0x600, 0x7bf], [0x860, 0x8ff], [0xfb50, 0xfd3d], [0xfd40, 0xfdfc], [0xfdfe, 0xfdff], [0xfe70, 0xfefe], [0x1ee00, 0x1eeff]];

/** The bidi class of a character (the classes of UnicodeData.txt for the characters a document meets). */
export function bidiClass(cp: number): BidiClass {
  if (cp < 0x80 && /[A-Za-z]/.test(String.fromCharCode(cp))) return 'L';
  if (inRanges(cp, EN)) return 'EN';
  if (inRanges(cp, AN)) return 'AN';
  if (inRanges(cp, ES)) return 'ES';
  if (inRanges(cp, ET)) return 'ET';
  if (inRanges(cp, CS)) return 'CS';
  if (inRanges(cp, WS)) return 'WS';
  if (inRanges(cp, S)) return 'S';
  if (inRanges(cp, B)) return 'B';
  const ch = String.fromCodePoint(cp);
  if (MARK.test(ch)) return 'NSM';
  if (cp === 0x61c) return 'AL';
  if (cp === 0x200e) return 'L';
  if (cp === 0x200f) return 'R';
  if (/\p{Cf}|\p{Cc}/u.test(ch)) return 'BN';
  if (inRanges(cp, R)) return 'R';
  if (inRanges(cp, AL)) return 'AL';
  if (/[\p{L}\p{Mc}\p{Nd}\p{Nl}]/u.test(ch)) return 'L';
  return 'ON';
}

/** The paragraph's level (P2, P3): 1 when its first strong letter is right to left, else 0 (or `fallback` when it has none). */
export function paragraphLevel(text: string, fallback: 0 | 1 = 0): 0 | 1 {
  for (const ch of text) {
    const c = bidiClass(ch.codePointAt(0)!);
    if (c === 'L') return 0;
    if (c === 'R' || c === 'AL') return 1;
  }
  return fallback;
}

/** Has a right-to-left letter (so it needs the bidi rules at all). */
export function hasRtl(text: string): boolean {
  for (const ch of text) {
    const c = bidiClass(ch.codePointAt(0)!);
    if (c === 'R' || c === 'AL') return true;
  }
  return false;
}

/** Opening bracket → its closing bracket (Bidi_Paired_Bracket, the pairs a document meets). */
const BRACKETS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '⁅': '⁆', '⁽': '⁾', '₍': '₎', '⌈': '⌉', '⌊': '⌋', '〈': '〉', '❨': '❩', '❪': '❫', '❬': '❭', '❮': '❯', '❰': '❱', '❲': '❳', '❴': '❵', '⟦': '⟧', '⟨': '⟩', '⟪': '⟫', '〈': '〉', '《': '》', '「': '」', '『': '』', '【': '】', '〔': '〕', '〖': '〗', '〘': '〙', '〚': '〛', '﹙': '﹚', '﹛': '﹜', '﹝': '﹞', '（': '）', '［': '］', '｛': '｝', '｟': '｠', '｢': '｣' };
const CLOSERS = new Map(Object.entries(BRACKETS).map(([o, c]) => [c, o]));

/** Characters drawn as their mirror image on a right-to-left level (Bidi_Mirroring_Glyph, the common ones). */
const MIRRORS: Record<string, string> = { '<': '>', '«': '»', '‹': '›', '≤': '≥', '≦': '≧', '∈': '∋', '⊂': '⊃', '⊆': '⊇', '﹤': '﹥', '＜': '＞', ...BRACKETS };
for (const [a, b] of Object.entries(MIRRORS)) MIRRORS[b] = a;
/** The mirror image of a character, or the character itself. */
export function mirrorOf(ch: string): string {
  return MIRRORS[ch] ?? ch;
}

const strongOf = (c: BidiClass): 'L' | 'R' | null => (c === 'L' ? 'L' : c === 'R' || c === 'AL' || c === 'EN' || c === 'AN' ? 'R' : null);
const NEUTRAL = new Set<BidiClass>(['B', 'S', 'WS', 'ON', 'BN']);

/**
 * The embedding level of each character (by code point) of one paragraph: rules W1–W7, N0–N2 and
 * I1–I2 of UAX #9 over the paragraph as one isolating run (no explicit embeddings). Format
 * characters (BN) are treated as neutrals.
 */
export function bidiLevels(text: string, paraLevel: 0 | 1 = paragraphLevel(text)): number[] {
  const chars = [...text];
  const orig = chars.map((ch) => bidiClass(ch.codePointAt(0)!));
  const t = [...orig];
  const n = t.length;
  const e: 'L' | 'R' = paraLevel ? 'R' : 'L';
  const sos = e;
  // W1: a mark takes the class of the character before it.
  for (let i = 0; i < n; i++) if (t[i] === 'NSM') t[i] = i === 0 ? sos : t[i - 1] === 'BN' ? 'ON' : t[i - 1];
  // W2: a European number after Arabic letters is an Arabic number. W3: Arabic letters are R.
  let last: BidiClass = sos;
  for (let i = 0; i < n; i++) {
    if (t[i] === 'L' || t[i] === 'R' || t[i] === 'AL') last = t[i];
    else if (t[i] === 'EN' && last === 'AL') t[i] = 'AN';
  }
  for (let i = 0; i < n; i++) if (t[i] === 'AL') t[i] = 'R';
  // W4: one separator between two numbers of the same kind joins them.
  for (let i = 1; i < n - 1; i++) {
    if (t[i] === 'ES' && t[i - 1] === 'EN' && t[i + 1] === 'EN') t[i] = 'EN';
    else if (t[i] === 'CS' && t[i - 1] === 'EN' && t[i + 1] === 'EN') t[i] = 'EN';
    else if (t[i] === 'CS' && t[i - 1] === 'AN' && t[i + 1] === 'AN') t[i] = 'AN';
  }
  // W5: currency and percent signs next to a European number belong to it.
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'ET') continue;
    let j = i;
    while (j < n && t[j] === 'ET') j++;
    if ((i > 0 && t[i - 1] === 'EN') || (j < n && t[j] === 'EN')) for (let k = i; k < j; k++) t[k] = 'EN';
    i = j - 1;
  }
  // W6: the separators left are neutral. W7: a European number after L letters is L.
  for (let i = 0; i < n; i++) if (t[i] === 'ES' || t[i] === 'ET' || t[i] === 'CS') t[i] = 'ON';
  last = sos;
  for (let i = 0; i < n; i++) {
    if (t[i] === 'L' || t[i] === 'R') last = t[i];
    else if (t[i] === 'EN' && last === 'L') t[i] = 'L';
  }
  // N0: bracket pairs take the direction of what is inside them (BD16 finds the pairs).
  const pairs: [number, number][] = [];
  const stack: [string, number][] = [];
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'ON') continue;
    if (BRACKETS[chars[i]]) {
      if (stack.length === 63) break;
      stack.push([BRACKETS[chars[i]], i]);
    } else if (CLOSERS.has(chars[i])) {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s][0] !== chars[i]) continue;
        pairs.push([stack[s][1], i]);
        stack.length = s;
        break;
      }
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [o, c] of pairs) {
    let found: 'L' | 'R' | null = null;
    for (let i = o + 1; i < c; i++) {
      const s = strongOf(t[i]);
      if (s === e) {
        found = e;
        break;
      }
      if (s) found = s;
    }
    if (!found) continue;
    let dir: 'L' | 'R' = e;
    if (found !== e) {
      let before: 'L' | 'R' = sos;
      for (let i = o - 1; i >= 0; i--) {
        const s = strongOf(t[i]);
        if (s) {
          before = s;
          break;
        }
      }
      dir = before === found ? found : e;
    }
    for (const at of [o, c]) {
      t[at] = dir;
      for (let k = at + 1; k < n && orig[k] === 'NSM'; k++) t[k] = dir;
    }
  }
  // N1, N2: a run of neutrals between two of the same direction takes it, else the paragraph's.
  for (let i = 0; i < n; i++) {
    if (!NEUTRAL.has(t[i])) continue;
    let j = i;
    while (j < n && NEUTRAL.has(t[j])) j++;
    const before = i === 0 ? sos : strongOf(t[i - 1]) ?? e;
    const after = j === n ? sos : strongOf(t[j]) ?? e;
    const dir = before === after ? before : e;
    for (let k = i; k < j; k++) t[k] = dir;
    i = j - 1;
  }
  // I1, I2.
  return t.map((c) => (paraLevel === 0 ? (c === 'R' ? 1 : c === 'AN' || c === 'EN' ? 2 : 0) : c === 'L' || c === 'EN' || c === 'AN' ? 2 : 1));
}

/**
 * L2: items of one line in visual order (left to right on the page), given their levels: from the
 * highest level down to the lowest odd one, every stretch at that level or higher is reversed.
 */
export function reorder<T>(items: readonly T[], levels: readonly number[]): T[] {
  const idx = items.map((_, i) => i);
  const lv = [...levels];
  const max = Math.max(0, ...lv);
  const minOdd = lv.reduce((m, l) => (l % 2 ? Math.min(m, l) : m), Infinity);
  for (let level = max; level >= minOdd && level > 0; level--) {
    for (let i = 0; i < idx.length; i++) {
      if (lv[i] < level) continue;
      let j = i;
      while (j < idx.length && lv[j] >= level) j++;
      idx.splice(i, j - i, ...idx.slice(i, j).reverse());
      lv.splice(i, j - i, ...lv.slice(i, j).reverse());
      i = j;
    }
  }
  return idx.map((i) => items[i]);
}

/**
 * One line of text as it is drawn, left to right: Arabic shaped, levels from the bidi rules,
 * trailing spaces at the paragraph's level (L1), the line reordered (L2), brackets mirrored on
 * right-to-left levels (L4). A mark moves with its letter (L3); on a right-to-left level it comes
 * just before the letter in drawn order, where the zero-width marks of Arabic and Hebrew fonts
 * land on it without a positioning table (checked with Segoe UI: after the letter they sit on the
 * next one). Several marks on one letter come in reverse order there, so text taken out of the PDF
 * and reversed by a reader reads as it was typed.
 */
export function visualLine(text: string, paraLevel: 0 | 1 = paragraphLevel(text)): string {
  const shaped = shapeArabic(text);
  const chars = [...shaped];
  const levels = bidiLevels(shaped, paraLevel);
  for (let i = chars.length - 1; i >= 0 && /\s/u.test(chars[i]); i--) levels[i] = paraLevel;
  // Clusters: a letter with the marks after it moves as one.
  const clusters: { text: string; level: number }[] = [];
  chars.forEach((ch, i) => {
    const glyph = levels[i] % 2 ? mirrorOf(ch) : ch;
    const last = clusters.at(-1);
    if (MARK.test(ch) && last) last.text = levels[i] % 2 ? glyph + last.text : last.text + glyph;
    else clusters.push({ text: glyph, level: levels[i] });
  });
  return reorder(clusters, clusters.map((c) => c.level))
    .map((c) => c.text)
    .join('');
}
