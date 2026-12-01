// C23 (T187): right-to-left text for the PDF writer (src/rtl-text.ts): Arabic letters shaped to their
// joined presentation forms, and the Unicode bidi algorithm for the order of a line. The expected
// sequences are written out by code point from the Unicode tables (Arabic Presentation Forms-A/B)
// and the worked rules of UAX #9, not taken from the code under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseOf, bidiClass, bidiLevels, hasRtl, isUnshapedArabic, mirrorOf, paragraphLevel, reorder, shapeArabic, visualLine } from '../src/rtl-text.ts';

const cps = (...xs: number[]) => String.fromCodePoint(...xs);
const hex = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')).join(' ');
const same = (got: string, want: string, msg?: string) => assert.equal(hex(got), hex(want), msg);

test('t187 shape: Arabic letters take their isolated, initial, medial and final forms', () => {
  // مرحبا: meem initial, reh final, hah initial (reh does not join to the left), beh medial, alef final.
  same(shapeArabic('مرحبا'), cps(0xfee3, 0xfeae, 0xfea3, 0xfe92, 0xfe8e));
  // كتاب: kaf initial, teh medial, alef final, beh isolated (alef does not join to the left).
  same(shapeArabic('كتاب'), cps(0xfedb, 0xfe98, 0xfe8e, 0xfe8f));
  // One letter alone is isolated; two that join are initial + final.
  same(shapeArabic('ب'), cps(0xfe8f));
  same(shapeArabic('بب'), cps(0xfe91, 0xfe90));
  same(shapeArabic('ببب'), cps(0xfe91, 0xfe92, 0xfe90));
  // Hamza never joins; teh marbuta and alef maksura only to the right.
  same(shapeArabic('ماء'), cps(0xfee3, 0xfe8e, 0xfe80));
  same(shapeArabic('مدرسة'), cps(0xfee3, 0xfeaa, 0xfead, 0xfeb3, 0xfe94));
  same(shapeArabic('على'), cps(0xfecb, 0xfee0, 0xfef0));
});

test('t187 shape: lam-alef is one sign, the non-joining letters break the word, harakat stay on their letter', () => {
  // السلام: alef isolated, lam initial, seen medial, lam-alef final, meem isolated.
  same(shapeArabic('السلام'), cps(0xfe8d, 0xfedf, 0xfeb4, 0xfefc, 0xfee1));
  same(shapeArabic('لا'), cps(0xfefb));
  same(shapeArabic('لأن'), cps(0xfef7, 0xfee5), 'lam with alef hamza above, then noon isolated');
  same(shapeArabic('إلى'), cps(0xfe87, 0xfedf, 0xfef0));
  same(shapeArabic('سلإ'), cps(0xfeb3, 0xfefa), 'lam-alef hamza below, final');
  same(shapeArabic('لآ'), cps(0xfef5));
  // دار: dal, alef and reh join only to the right, so all three stand alone.
  same(shapeArabic('دار'), cps(0xfea9, 0xfe8d, 0xfead));
  // بَيت with a fatha: the mark is passed over for the joining and kept after its letter.
  same(shapeArabic('بَيت'), cps(0xfe91, 0x64e, 0xfef4, 0xfe96));
  same(shapeArabic('مُحَمَّد'), cps(0xfee3, 0x64f, 0xfea4, 0x64e, 0xfee4, 0x64e, 0x651, 0xfeaa));
  // A mark between lam and alef does not stop the ligature; it follows the sign.
  same(shapeArabic('لَا'), cps(0xfefb, 0x64e));
  // Tatweel joins on both sides.
  same(shapeArabic('بـ'), cps(0xfe91, 0x640));
  same(shapeArabic('ـب'), cps(0x640, 0xfe90));
});

test('t187 shape: Persian and Urdu letters (Presentation Forms-A) and the zero width non-joiner', () => {
  // پیک: peh initial, farsi yeh medial, keheh final.
  same(shapeArabic('پیک'), cps(0xfb58, 0xfbff, 0xfb8f));
  // گچ: gaf initial, tcheh final; ژ alone.
  same(shapeArabic('گچ'), cps(0xfb94, 0xfb7b));
  same(shapeArabic('ژ'), cps(0xfb8a));
  // می‌خواهم: the non-joiner ends "می" with yeh final; خواهم starts again.
  same(shapeArabic('می‌خواهم'), cps(0xfee3, 0xfbfd, 0x200c, 0xfea7, 0xfeee, 0xfe8d, 0xfeeb, 0xfee2));
  // پاکستان (Urdu/Persian): peh initial, alef final, keheh initial, seen medial, teh medial, alef final, noon isolated.
  same(shapeArabic('پاکستان'), cps(0xfb58, 0xfe8e, 0xfb90, 0xfeb4, 0xfe98, 0xfe8e, 0xfee5));
  // Urdu: ٹ ڈ ڑ ہ ھ ے.
  same(shapeArabic('ٹوٹ'), cps(0xfb68, 0xfeee, 0xfb66));
  same(shapeArabic('ڈر'), cps(0xfb88, 0xfead));
  same(shapeArabic('بڑا'), cps(0xfe91, 0xfb8d, 0xfe8d));
  same(shapeArabic('ہم'), cps(0xfba8, 0xfee2));
  same(shapeArabic('بھی'), cps(0xfe91, 0xfbad, 0xfbfd));
  same(shapeArabic('ہے'), cps(0xfba8, 0xfbaf));
  same(shapeArabic('میں'), cps(0xfee3, 0xfbff, 0xfb9f), 'noon ghunna final');
  // The zero width joiner forces a join.
  same(shapeArabic('ب‍'), cps(0xfe91, 0x200d));
});

test('t187 shape: other text is left alone; the forms map back to their letters; unknown letters are told apart', () => {
  assert.equal(shapeArabic('Hello, world 123'), 'Hello, world 123');
  assert.equal(shapeArabic('שלום'), 'שלום');
  same(shapeArabic('٢٠٢٤، ؟'), '٢٠٢٤، ؟');
  assert.equal(baseOf(0xfee3), 'م');
  assert.equal(baseOf(0xfefc), 'لا');
  assert.equal(baseOf(0xfb8f), 'ک');
  assert.equal(baseOf(0x41), undefined);
  assert.equal(isUnshapedArabic(0x645), true, 'a base letter that should have been shaped');
  assert.equal(isUnshapedArabic(0xfee3), false);
  assert.equal(isUnshapedArabic(0x6fb), true, 'a letter the shaper has no forms for');
  assert.equal(isUnshapedArabic(0x64e), false, 'a mark');
  assert.equal(isUnshapedArabic(0x663), false, 'a digit');
  assert.equal(isUnshapedArabic(0x640), false, 'tatweel');
  // Noon ghunna has no initial form: left as the letter (the PDF draws it unjoined when the font has it, T197).
  same(shapeArabic('ںب'), cps(0x6ba, 0xfe90));
});

test('t187 bidi: classes, paragraph direction and mirroring', () => {
  const c = (s: string) => bidiClass(s.codePointAt(0)!);
  assert.deepEqual(['a', 'א', 'ب', 'ﻣ', '1', '٣', '۳', '+', '%', ',', ' ', '!', 'َ', 'ָ', '​'].map(c), ['L', 'R', 'AL', 'AL', 'EN', 'AN', 'EN', 'ES', 'ET', 'CS', 'WS', 'ON', 'NSM', 'NSM', 'BN']);
  assert.equal(paragraphLevel('123 שלום abc'), 1, 'the first strong letter decides');
  assert.equal(paragraphLevel('(abc) שלום'), 0);
  assert.equal(paragraphLevel('مرحبا'), 1);
  assert.equal(paragraphLevel('123 !'), 0);
  assert.equal(paragraphLevel('123', 1), 1);
  assert.equal(hasRtl('abc 123'), false);
  assert.equal(hasRtl('abc ש'), true);
  assert.equal(mirrorOf('('), ')');
  assert.equal(mirrorOf(']'), '[');
  assert.equal(mirrorOf('«'), '»');
  assert.equal(mirrorOf('≤'), '≥');
  assert.equal(mirrorOf('a'), 'a');
});

test('t187 bidi: the levels of the worked cases (weak types, neutrals, brackets)', () => {
  // Hebrew letters 1, the European number inside an RTL paragraph 2, the space between them 1.
  assert.deepEqual(bidiLevels('אב 12'), [1, 1, 1, 2, 2]);
  // In a left-to-right paragraph: Hebrew 1, the space between Hebrew and Latin takes the paragraph's 0.
  assert.deepEqual(bidiLevels('ab אב cd', 0), [0, 0, 0, 1, 1, 0, 0, 0]);
  // W4: one comma between European numbers keeps 1,000 one number.
  assert.deepEqual(bidiLevels('א 1,000'), [1, 1, 2, 2, 2, 2, 2]);
  // W2: a European number after Arabic letters is an Arabic number (level 2 in RTL either way).
  assert.deepEqual(bidiLevels('ب 1'), [1, 1, 2]);
  // W5: a percent sign next to a number belongs to it.
  assert.deepEqual(bidiLevels('א 50%'), [1, 1, 2, 2, 2]);
  // W7: a number after Latin letters is Latin.
  assert.deepEqual(bidiLevels('אב abc 1'), [1, 1, 1, 2, 2, 2, 2, 2]);
  // N0: brackets around Latin in a Hebrew paragraph are on the paragraph's level.
  assert.deepEqual(bidiLevels('א (b) ג'), [1, 1, 1, 2, 1, 1, 1]);
  // NSM after a letter takes its class (W1).
  assert.deepEqual(bidiLevels('abשָ', 0), [0, 0, 1, 1]);
});

test('t187 bidi: reorder (rule L2) reverses each level from the highest down', () => {
  assert.deepEqual(reorder(['a', 'b', 'c', 'd'], [0, 0, 0, 0]), ['a', 'b', 'c', 'd']);
  assert.deepEqual(reorder(['a', 'b', 'c', 'd'], [0, 1, 1, 0]), ['a', 'c', 'b', 'd']);
  assert.deepEqual(reorder(['a', 'b', 'c', 'd', 'e'], [1, 1, 2, 2, 1]), ['e', 'c', 'd', 'b', 'a']);
  assert.deepEqual(reorder(['x', 'y', 'z'], [2, 2, 2]), ['x', 'y', 'z'], 'an even level only is reversed twice');
  assert.deepEqual(reorder([], []), []);
});

test('t187 bidi: whole lines as they are drawn (Hebrew, Arabic, numbers, brackets, English inside)', () => {
  assert.equal(visualLine('שלום'), 'םולש');
  assert.equal(visualLine('ב-2024'), '2024-ב', 'a number keeps its order');
  assert.equal(visualLine('(שלום)'), '(םולש)', 'brackets are mirrored on a right-to-left level');
  assert.equal(visualLine('נתון 50%'), '50% ןותנ');
  // Marks move with their letter and are drawn just before it on a right-to-left level (zero-width
  // marks land on it), in reverse order, so text taken out of the PDF and reversed reads as typed.
  assert.equal(hex(visualLine('שָׁלוֹם')), hex(cps(0x5dd, 0x5b9, 0x5d5, 0x5dc, 0x5c1, 0x5b8, 0x5e9)));
  assert.equal(visualLine('שלום '), ' םולש', 'a space at the end of a right-to-left line is at its left end (L1)');
  // Latin in a Hebrew paragraph keeps its order; the brackets around it take the paragraph's direction.
  assert.equal(visualLine('שלום (abc) עולם'), 'םלוע (abc) םולש');
  assert.equal(visualLine('שלום עולם, זה מבחן (2024) של PDF.'), '.PDF לש (2024) ןחבמ הז ,םלוע םולש');
  // Hebrew in an English paragraph: only the Hebrew turns, punctuation after it stays.
  assert.equal(visualLine('abc (שלום) def'), 'abc (םולש) def');
  assert.equal(visualLine('The words שלום עולם mean hello world, and שלום. is peace.'), 'The words םלוע םולש mean hello world, and םולש. is peace.');
  // Brackets in an LTR paragraph around RTL text that follows RTL text take the RTL direction (N0 c.1).
  assert.equal(visualLine('שלום (עולם) abc', 0), '(םלוע) םולש abc');
  // Arabic: shaped, then reversed; English inside keeps its order; "!" after it goes to the left end.
  same(visualLine('مرحبا Hello World!'), `!Hello World ${cps(0xfe8e, 0xfe92, 0xfea3, 0xfeae, 0xfee3)}`);
  // Arabic digits stay in their order; the Arabic comma is a separator.
  same(visualLine('سنة ٢٠٢٤'), `٢٠٢٤ ${cps(0xfe94, 0xfee8, 0xfeb3)}`);
  // W2: after Arabic letters 1-2 is two Arabic numbers with a neutral between: drawn 2-1.
  same(visualLine('رقم 1-2'), `2-1 ${cps(0xfee2, 0xfed7, 0xfead)}`);
  // An Arabic word and the number after it in an English sentence run right to left together.
  same(visualLine('The book كتاب 3 is'), `The book 3 ${cps(0xfe8f, 0xfe8e, 0xfe98, 0xfedb)} is`);
  // Mixed Arabic, Hebrew and English in one Arabic paragraph.
  same(visualLine('السلام (PDF) 2024 שלום.'), `.םולש 2024 (PDF) ${cps(0xfee1, 0xfefc, 0xfeb4, 0xfedf, 0xfe8d)}`);
  // Harakat move with their letter when the word is reversed, drawn just before it.
  same(visualLine('بَيت'), cps(0xfe96, 0xfef4, 0x64e, 0xfe91));
  same(visualLine('abc بَ', 0), `abc ${cps(0x64e, 0xfe8f)}`);
  assert.equal(visualLine('éa'), 'éa', 'on a left-to-right level a mark stays after its letter');
  assert.equal(hex(visualLine('éa')), hex('éa'));
});
