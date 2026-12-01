// C23 (docs/RESEARCH.md "The PDF and other scripts"): right-to-left text for the PDF writer, as small
// pure functions with no imports. `shapeArabic` turns Arabic (and Persian/Urdu) letters into their
// joined presentation forms (isolated, initial, medial, final; lam-alef as one sign), so a font
// without a shaping engine draws them joined. `bidiLevels` and `reorder` are the Unicode
// bidirectional algorithm (UAX #9) for one paragraph: the explicit direction marks (LRM, RLM, ALM,
// LRE, RLE, LRO, RLO, PDF, LRI, RLI, FSI, PDI), the weak and neutral rules, bracket pairs (N0),
// levels, then the line order (L1, L2) with marks moving with their letter (L3) and brackets
// mirrored (L4). The direction marks set the order; they are never drawn.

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
  if (cp === 0x200c) return 'U'; // zero width non-joiner
  // Marks and format characters (the direction marks among them) are passed over (ArabicShaping.txt).
  if (/^[\p{Mn}\p{Me}\p{Cf}]$/u.test(String.fromCodePoint(cp))) return 'T';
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

export type BidiClass = 'L' | 'R' | 'AL' | 'EN' | 'ES' | 'ET' | 'AN' | 'CS' | 'NSM' | 'BN' | 'B' | 'S' | 'WS' | 'ON' | 'LRE' | 'RLE' | 'LRO' | 'RLO' | 'PDF' | 'LRI' | 'RLI' | 'FSI' | 'PDI';

/** The explicit direction characters (LRE … RLO, then LRI … PDI) and their classes. */
const EXPLICIT: Record<number, BidiClass> = { 0x202a: 'LRE', 0x202b: 'RLE', 0x202c: 'PDF', 0x202d: 'LRO', 0x202e: 'RLO', 0x2066: 'LRI', 0x2067: 'RLI', 0x2068: 'FSI', 0x2069: 'PDI' };
/** A character that only sets direction (the explicit ones, LRM, RLM, ALM): it is not drawn. */
export function isDirectionMark(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  return cp in EXPLICIT || cp === 0x200e || cp === 0x200f || cp === 0x61c;
}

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
  if (cp in EXPLICIT) return EXPLICIT[cp];
  if (/\p{Cf}|\p{Cc}/u.test(ch)) return 'BN';
  if (inRanges(cp, R)) return 'R';
  if (inRanges(cp, AL)) return 'AL';
  if (/[\p{L}\p{Mc}\p{Nd}\p{Nl}]/u.test(ch)) return 'L';
  return 'ON';
}

/** The paragraph's level (P2, P3): 1 when its first strong letter outside isolates is right to left, else 0 (or `fallback` when it has none). */
export function paragraphLevel(text: string, fallback: 0 | 1 = 0): 0 | 1 {
  const cls = [...text].map((ch) => bidiClass(ch.codePointAt(0)!));
  return firstStrong(cls, 0, cls.length) ?? fallback;
}

/** Has a right-to-left letter or a mark that may turn text right to left (so it needs the bidi rules at all). */
export function hasRtl(text: string): boolean {
  for (const ch of text) {
    const c = bidiClass(ch.codePointAt(0)!);
    if (c === 'R' || c === 'AL' || c === 'RLE' || c === 'RLO' || c === 'RLI') return true;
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
const NEUTRAL = new Set<BidiClass>(['B', 'S', 'WS', 'ON', 'BN', 'LRI', 'RLI', 'FSI', 'PDI']);
const ISOLATE_START = new Set<BidiClass>(['LRI', 'RLI', 'FSI']);
/** Removed from the levels by rule X9 (they take a level only so a line can be drawn). */
const REMOVED = new Set<BidiClass>(['LRE', 'RLE', 'LRO', 'RLO', 'PDF', 'BN']);
const MAX_DEPTH = 125;

/** BD9: the index of the PDI that closes each isolate initiator (by code point index), or none. */
function matchIsolates(cls: readonly BidiClass[]): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  cls.forEach((c, i) => {
    if (ISOLATE_START.has(c)) open.push(i);
    else if (c === 'PDI' && open.length) out.set(open.pop()!, i);
  });
  return out;
}

/** P2, P3 over cls[from, to): the first strong letter outside isolates, as a level, or null. */
function firstStrong(cls: readonly BidiClass[], from: number, to: number): 0 | 1 | null {
  let depth = 0;
  for (let i = from; i < to; i++) {
    const c = cls[i];
    if (ISOLATE_START.has(c)) depth++;
    else if (c === 'PDI') {
      if (depth) depth--;
    } else if (!depth && c === 'L') return 0;
    else if (!depth && (c === 'R' || c === 'AL')) return 1;
  }
  return null;
}

/**
 * Rules W1–W7, N0–N2 over one isolating run sequence (`idx`: its characters, in order), at
 * embedding level `level`, with `sos` and `eos` the directions at its two ends (X10). Changes `t`.
 */
function resolveSequence(chars: readonly string[], orig: readonly BidiClass[], t: BidiClass[], idx: readonly number[], level: number, sos: 'L' | 'R', eos: 'L' | 'R'): void {
  const n = idx.length;
  const e: 'L' | 'R' = level % 2 ? 'R' : 'L';
  const at = (k: number) => t[idx[k]];
  const set = (k: number, c: BidiClass) => {
    t[idx[k]] = c;
  };
  // W1: a mark takes the class of the character before it (ON after an isolate initiator or PDI).
  for (let k = 0; k < n; k++) if (at(k) === 'NSM') set(k, k === 0 ? sos : ISOLATE_START.has(at(k - 1)) || at(k - 1) === 'PDI' ? 'ON' : at(k - 1));
  // W2: a European number after Arabic letters is an Arabic number. W3: Arabic letters are R.
  let last: BidiClass = sos;
  for (let k = 0; k < n; k++) {
    if (at(k) === 'L' || at(k) === 'R' || at(k) === 'AL') last = at(k);
    else if (at(k) === 'EN' && last === 'AL') set(k, 'AN');
  }
  for (let k = 0; k < n; k++) if (at(k) === 'AL') set(k, 'R');
  // W4: one separator between two numbers of the same kind joins them.
  for (let k = 1; k < n - 1; k++) {
    if (at(k) === 'ES' && at(k - 1) === 'EN' && at(k + 1) === 'EN') set(k, 'EN');
    else if (at(k) === 'CS' && at(k - 1) === 'EN' && at(k + 1) === 'EN') set(k, 'EN');
    else if (at(k) === 'CS' && at(k - 1) === 'AN' && at(k + 1) === 'AN') set(k, 'AN');
  }
  // W5: currency and percent signs next to a European number belong to it.
  for (let k = 0; k < n; k++) {
    if (at(k) !== 'ET') continue;
    let j = k;
    while (j < n && at(j) === 'ET') j++;
    if ((k > 0 && at(k - 1) === 'EN') || (j < n && at(j) === 'EN')) for (let m = k; m < j; m++) set(m, 'EN');
    k = j - 1;
  }
  // W6: the separators left are neutral. W7: a European number after L letters is L.
  for (let k = 0; k < n; k++) if (at(k) === 'ES' || at(k) === 'ET' || at(k) === 'CS') set(k, 'ON');
  last = sos;
  for (let k = 0; k < n; k++) {
    if (at(k) === 'L' || at(k) === 'R') last = at(k);
    else if (at(k) === 'EN' && last === 'L') set(k, 'L');
  }
  // N0: bracket pairs take the direction of what is inside them (BD16 finds the pairs).
  const pairs: [number, number][] = [];
  const stack: [string, number][] = [];
  for (let k = 0; k < n; k++) {
    if (at(k) !== 'ON') continue;
    const ch = chars[idx[k]];
    if (BRACKETS[ch]) {
      if (stack.length === 63) break;
      stack.push([BRACKETS[ch], k]);
    } else if (CLOSERS.has(ch)) {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s][0] !== ch) continue;
        pairs.push([stack[s][1], k]);
        stack.length = s;
        break;
      }
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [o, c] of pairs) {
    let found: 'L' | 'R' | null = null;
    for (let k = o + 1; k < c; k++) {
      const s = strongOf(at(k));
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
      for (let k = o - 1; k >= 0; k--) {
        const s = strongOf(at(k));
        if (s) {
          before = s;
          break;
        }
      }
      dir = before === found ? found : e;
    }
    for (const b of [o, c]) {
      set(b, dir);
      for (let k = b + 1; k < n && orig[idx[k]] === 'NSM'; k++) set(k, dir);
    }
  }
  // N1, N2: a run of neutrals between two of the same direction takes it, else the embedding direction.
  for (let k = 0; k < n; k++) {
    if (!NEUTRAL.has(at(k))) continue;
    let j = k;
    while (j < n && NEUTRAL.has(at(j))) j++;
    const before = k === 0 ? sos : strongOf(at(k - 1)) ?? e;
    const after = j === n ? eos : strongOf(at(j)) ?? e;
    const dir = before === after ? before : e;
    for (let m = k; m < j; m++) set(m, dir);
    k = j - 1;
  }
}

/**
 * The embedding level of each character (by code point) of one paragraph, by UAX #9: the explicit
 * marks first (X1–X8: LRE, RLE, LRO, RLO, PDF, LRI, RLI, FSI, PDI; LRM, RLM and ALM are plain
 * strong letters), then rules W1–W7, N0–N2 over each isolating run sequence (X10) and I1–I2.
 * Characters rule X9 removes (the embedding marks and other format characters) get the level of
 * the character before them; they are not drawn.
 */
export function bidiLevels(text: string, paraLevel: 0 | 1 = paragraphLevel(text)): number[] {
  const chars = [...text];
  const orig = chars.map((ch) => bidiClass(ch.codePointAt(0)!));
  const t = [...orig];
  const n = t.length;
  const levels = new Array<number>(n).fill(paraLevel);
  const removed = orig.map((c) => REMOVED.has(c));
  const closer = matchIsolates(orig);
  // X1–X8: the directional status stack.
  const stack: { level: number; override: 'L' | 'R' | null; isolate: boolean }[] = [{ level: paraLevel, override: null, isolate: false }];
  let overflowIsolate = 0;
  let overflowEmbed = 0;
  let validIsolate = 0;
  const next = (rtl: boolean) => {
    const l = stack.at(-1)!.level;
    return rtl ? (l + 1) | 1 : (l + 2) & ~1;
  };
  for (let i = 0; i < n; i++) {
    const c = orig[i];
    const top = stack.at(-1)!;
    if (c === 'RLE' || c === 'LRE' || c === 'RLO' || c === 'LRO') {
      levels[i] = top.level;
      const level = next(c === 'RLE' || c === 'RLO');
      if (level <= MAX_DEPTH && !overflowIsolate && !overflowEmbed) stack.push({ level, override: c === 'RLO' ? 'R' : c === 'LRO' ? 'L' : null, isolate: false });
      else if (!overflowIsolate) overflowEmbed++;
    } else if (ISOLATE_START.has(c)) {
      levels[i] = top.level;
      if (top.override) t[i] = top.override;
      let rtl = c === 'RLI';
      if (c === 'FSI') rtl = firstStrong(orig, i + 1, closer.get(i) ?? n) === 1;
      const level = next(rtl);
      if (level <= MAX_DEPTH && !overflowIsolate && !overflowEmbed) {
        validIsolate++;
        stack.push({ level, override: null, isolate: true });
      } else overflowIsolate++;
    } else if (c === 'PDI') {
      if (overflowIsolate) overflowIsolate--;
      else if (validIsolate) {
        overflowEmbed = 0;
        while (!stack.at(-1)!.isolate) stack.pop();
        stack.pop();
        validIsolate--;
      }
      const now = stack.at(-1)!;
      levels[i] = now.level;
      if (now.override) t[i] = now.override;
    } else if (c === 'PDF') {
      levels[i] = top.level;
      if (overflowIsolate) {
        // inside an isolate that overflowed: nothing to close
      } else if (overflowEmbed) overflowEmbed--;
      else if (!top.isolate && stack.length > 1) stack.pop();
    } else if (c === 'B') levels[i] = paraLevel;
    else {
      levels[i] = top.level;
      if (top.override && c !== 'BN') t[i] = top.override;
    }
  }
  // X10: level runs (the removed characters left out), joined across isolates into sequences.
  const kept = [...Array(n).keys()].filter((i) => !removed[i]);
  const runs: number[][] = [];
  for (const i of kept) {
    const run = runs.at(-1);
    if (run && levels[run.at(-1)!] === levels[i]) run.push(i);
    else runs.push([i]);
  }
  const runOf = new Map<number, number[]>();
  for (const run of runs) runOf.set(run[0], run);
  const matchedPdi = new Set(closer.values());
  const keptPos = new Map(kept.map((i, k) => [i, k]));
  for (const run of runs) {
    if (orig[run[0]] === 'PDI' && matchedPdi.has(run[0])) continue; // carried on from its initiator
    const seq = [...run];
    for (;;) {
      const end = seq.at(-1)!;
      const pdi = ISOLATE_START.has(orig[end]) ? closer.get(end) : undefined;
      const more = pdi !== undefined ? runOf.get(pdi) : undefined;
      if (!more) break;
      seq.push(...more);
    }
    const level = levels[seq[0]];
    const first = keptPos.get(seq[0])!;
    const lastAt = keptPos.get(seq.at(-1)!)!;
    const before = first > 0 ? levels[kept[first - 1]] : paraLevel;
    const endsOpen = ISOLATE_START.has(orig[seq.at(-1)!]);
    const after = !endsOpen && lastAt < kept.length - 1 ? levels[kept[lastAt + 1]] : paraLevel;
    resolveSequence(chars, orig, t, seq, level, Math.max(before, level) % 2 ? 'R' : 'L', Math.max(after, level) % 2 ? 'R' : 'L');
  }
  // I1, I2; a removed character takes the level of the one before it.
  for (let i = 0; i < n; i++) {
    if (removed[i]) {
      levels[i] = i ? levels[i - 1] : paraLevel;
      continue;
    }
    const l = levels[i];
    const c = t[i];
    levels[i] = l % 2 === 0 ? (c === 'R' ? l + 1 : c === 'AN' || c === 'EN' ? l + 2 : l) : c === 'L' || c === 'EN' || c === 'AN' ? l + 1 : l;
  }
  return levels;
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
 * trailing spaces at the paragraph's level (L1), direction marks left out, the line reordered (L2), brackets mirrored on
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
  for (let i = chars.length - 1; i >= 0 && (/\s/u.test(chars[i]) || isDirectionMark(chars[i])); i--) levels[i] = paraLevel;
  // Clusters: a letter with the marks after it moves as one. Direction marks are not drawn.
  const clusters: { text: string; level: number }[] = [];
  chars.forEach((ch, i) => {
    if (isDirectionMark(ch)) return;
    const glyph = levels[i] % 2 ? mirrorOf(ch) : ch;
    const last = clusters.at(-1);
    if (MARK.test(ch) && last) last.text = levels[i] % 2 ? glyph + last.text : last.text + glyph;
    else clusters.push({ text: glyph, level: levels[i] });
  });
  return reorder(clusters, clusters.map((c) => c.level))
    .map((c) => c.text)
    .join('');
}
