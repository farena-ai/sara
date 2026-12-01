// C23 (T197): the explicit direction marks of UAX #9 in src/rtl-text.ts (LRM, RLM, ALM, LRE, RLE,
// LRO, RLO, PDF, LRI, RLI, FSI, PDI): they set the order of a line and are never drawn. The expected
// lines are worked out by hand from the rules (X1–X10, W1–W7, N1–N2, L2), not taken from the code.
import assert from 'node:assert/strict';
import test from 'node:test';
import { bidiClass, bidiLevels, hasRtl, isDirectionMark, paragraphLevel, shapeArabic, visualLine } from '../src/rtl-text.ts';

const LRM = '\u200e';
const RLM = '\u200f';
const LRE = '\u202a';
const RLE = '\u202b';
const PDF = '\u202c';
const LRO = '\u202d';
const RLO = '\u202e';
const LRI = '\u2066';
const RLI = '\u2067';
const FSI = '\u2068';
const PDI = '\u2069';
const hex = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')).join(' ');

test('t197 bidi: the direction characters have their classes and are told apart from letters', () => {
  assert.deepEqual([LRE, RLE, PDF, LRO, RLO, LRI, RLI, FSI, PDI].map((c) => bidiClass(c.codePointAt(0)!)), ['LRE', 'RLE', 'PDF', 'LRO', 'RLO', 'LRI', 'RLI', 'FSI', 'PDI']);
  assert.equal(bidiClass(0x200e), 'L');
  assert.equal(bidiClass(0x200f), 'R');
  for (const c of [LRM, RLM, '\u061c', LRE, RLE, PDF, LRO, RLO, LRI, RLI, FSI, PDI]) assert.equal(isDirectionMark(c), true, hex(c));
  for (const c of ['a', 'א', '\u200b', '\u200c', '\u200d', ' ']) assert.equal(isDirectionMark(c), false, hex(c));
  assert.equal(hasRtl(`a${RLO}b${PDF}`), true, 'an override to right to left needs the bidi rules');
  assert.equal(hasRtl(`a${LRO}b${PDF}`), false);
});

test('t197 bidi: an override turns letters around; an embedding keeps a number group in its own order', () => {
  // RLO: b and c are forced right to left (level 1), so they are drawn c b.
  assert.equal(visualLine(`a${RLO}bc${PDF}d`, 0), 'acbd');
  assert.deepEqual(bidiLevels(`a${RLO}bc${PDF}d`, 0), [0, 0, 1, 1, 1, 0]);
  // LRO in a Hebrew paragraph: the Hebrew inside is kept in typed order.
  assert.equal(visualLine(`שלום ${LRO}אב${PDF}`, 1), 'אב םולש');
  // RLE: "1 2" in a right-to-left embedding: the space takes R, each number keeps its digits: 2 1.
  assert.equal(visualLine(`x ${RLE}1 2${PDF} y`, 0), 'x 2 1 y');
  // LRE in a Hebrew paragraph: Latin with a number inside stays left to right as one piece.
  assert.equal(visualLine(`שלום ${LRE}A 1${PDF}`, 1), 'A 1 םולש');
  // Not closed, or closed twice: no harm.
  assert.equal(visualLine(`a${RLO}bc`, 0), 'acb');
  assert.equal(visualLine(`ab${PDF}${PDF}c`, 0), 'abc');
});

test('t197 bidi: LRM and RLM steer the neutrals next to them', () => {
  // "C++" at the end of a Hebrew line: the plus signs sit between C and the line's end, so they go
  // with the paragraph and are drawn on the far side; an LRM after them keeps "C++" together.
  assert.equal(visualLine('שלום C++', 1), '++C םולש');
  assert.equal(visualLine(`שלום C++${LRM}`, 1), 'C++ םולש');
  // RLM after Hebrew at the end of an English sentence takes the full stop into the Hebrew run.
  assert.equal(visualLine('Say שלום!', 0), 'Say םולש!');
  assert.equal(visualLine(`Say שלום!${RLM}`, 0), 'Say !םולש');
  // RLM alone at the start makes the paragraph right to left.
  assert.equal(paragraphLevel(`${RLM}abc`), 1);
});

test('t197 bidi: isolates (LRI, RLI, FSI, PDI) keep their text apart from what is around it', () => {
  // A Hebrew name before " - 3 reviews": without an isolate the number joins the Hebrew run; with
  // one, the outside reads as plain English.
  assert.equal(visualLine('שלום - 3 reviews', 0), '3 - םולש reviews');
  assert.equal(visualLine(`${RLI}שלום${PDI} - 3 reviews`, 0), 'םולש - 3 reviews');
  assert.equal(visualLine(`${FSI}שלום${PDI} - 3 reviews`, 0), 'םולש - 3 reviews', 'FSI takes the direction of its first letter');
  assert.equal(visualLine(`${FSI}abc${PDI} - 3`, 0), 'abc - 3');
  // The paragraph's direction is taken from the first letter outside isolates.
  assert.equal(paragraphLevel(`${RLI}שלום${PDI} abc`), 0);
  assert.equal(paragraphLevel(`${LRI}abc${PDI} שלום`), 1);
  // LRI in a Hebrew paragraph: "x 1" stays one left-to-right piece.
  assert.equal(visualLine(`שלום ${LRI}x 1${PDI}`, 1), 'x 1 םולש');
  // An isolate not closed runs to the end; a PDI with nothing open does nothing.
  assert.equal(visualLine(`ab ${RLI}שלום`, 0), 'ab םולש');
  assert.equal(visualLine(`ab${PDI}c`, 0), 'abc');
});

test('t197 bidi: deep nesting past 125 levels does not break the line', () => {
  const deep = RLE.repeat(200) + 'ab' + PDF.repeat(200) + 'c';
  const levels = bidiLevels(deep, 0);
  assert.equal(levels.length, [...deep].length);
  assert.ok(Math.max(...levels) <= 126, `max level ${Math.max(...levels)}`);
  assert.equal(visualLine(deep, 0).length, 3);
});

test('t197 shape: direction marks inside an Arabic word do not break its joining', () => {
  // beh + RLM + beh: the mark is passed over, so the letters are still initial + final.
  assert.equal(hex(shapeArabic(`ب${RLM}ب`)), hex(`\ufe91${RLM}\ufe90`));
  // The zero width non-joiner still breaks it.
  assert.equal(hex(shapeArabic('ب\u200cب')), hex('\ufe8f\u200c\ufe8f'));
});
