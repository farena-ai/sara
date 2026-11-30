// T94 (web/chat-side.js, look.css, doc-card.css): the chat uses the width it has. The panel beside it
// (the document viewer, Read together) gets room from a padding on #chat, so the message column is
// worked out from what is left (3.56.0 kept the whole chat's padding: a 170 px strip); a divider sets
// the panel's width (kept per device, keyboard too); below the chat's minimum it is the sheet on top.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.ts';

const side = await import(pathToFileURL(join(ROOT, 'web', 'chat-side.js')).href);
const { SIDE, canSit, sideMax, defaultSide, clampSide, sideLayout, keyWidth, dragWidth, keptWidth, keepWidth } = side;
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

/** A small localStorage. */
function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), m };
}

test('T94 side: beside the chat only when the chat keeps its minimum next to the narrowest panel', () => {
  const need = SIDE.chatMin + SIDE.sideMin + SIDE.gap + SIDE.edge;
  assert.equal(canSit(need), true);
  assert.equal(canSit(need - 1), false);
  for (const phone of [390, 430, 768]) assert.equal(sideLayout(phone, null).beside, false, `${phone} px: the sheet`);
  // The owner's window: 2000 px, sidebar 260, her panel 320 → a 1420 px chat.
  const wide = sideLayout(1420, null);
  assert.deepEqual(wide, { beside: true, width: 560 });
  assert.ok(1420 - wide.width - SIDE.gap - SIDE.edge >= 820, 'the chat keeps most of the window');
  assert.equal(sideLayout(1420, null, 'read').width, 440, 'Read together alone opens narrower');
  assert.equal(defaultSide(900), 405);
});

test('T94 side: a kept width is held between the panel minimum and the chat minimum', () => {
  assert.equal(clampSide(100, 1400), SIDE.sideMin);
  assert.equal(clampSide(5000, 1400), 1400 - SIDE.chatMin - SIDE.gap - SIDE.edge);
  assert.equal(sideMax(1400), 916);
  assert.equal(sideLayout(1400, 700).width, 700);
  assert.equal(sideLayout(1000, 900).width, sideMax(1000), 'a width kept on a big screen fits a smaller one');
  assert.equal(sideLayout(1000, 900).beside, true);
  assert.equal(clampSide(Number.NaN, 1400), SIDE.sideMin);
  // At the smallest chat that sits beside, the chat gets exactly its minimum or more.
  const w = SIDE.chatMin + SIDE.sideMin + SIDE.gap + SIDE.edge;
  assert.equal(sideLayout(w, 9999).width, SIDE.sideMin);
});

test('T94 divider: arrow keys (Shift: bigger steps), Home and End; right-to-left mirrors the arrows', () => {
  assert.equal(keyWidth('ArrowLeft', 500, 1400), 500 + SIDE.step, 'towards the panel: wider');
  assert.equal(keyWidth('ArrowRight', 500, 1400), 500 - SIDE.step);
  assert.equal(keyWidth('ArrowLeft', 500, 1400, { shift: true }), 500 + SIDE.bigStep);
  assert.equal(keyWidth('ArrowRight', 500, 1400, { rtl: true }), 500 + SIDE.step);
  assert.equal(keyWidth('Home', 500, 1400), SIDE.sideMin);
  assert.equal(keyWidth('End', 500, 1400), sideMax(1400));
  assert.equal(keyWidth('ArrowRight', SIDE.sideMin, 1400), SIDE.sideMin, 'never below the minimum');
  assert.equal(keyWidth('ArrowLeft', sideMax(1400), 1400), sideMax(1400), 'never past the chat minimum');
  assert.equal(keyWidth('Enter', 500, 1400), null);
  assert.equal(keyWidth('a', 500, 1400), null);
});

test('T94 divider: dragging follows the pointer and stays within the limits', () => {
  assert.equal(dragWidth(500, 900, 850, 1400), 550, 'to the left: wider');
  assert.equal(dragWidth(500, 900, 1000, 1400), 400);
  assert.equal(dragWidth(500, 900, 0, 1400), sideMax(1400));
  assert.equal(dragWidth(500, 900, 2000, 1400), SIDE.sideMin);
  assert.equal(dragWidth(500, 300, 350, 1400, true), 550, 'right to left: to the right is wider');
});

test('T94 divider: the width is kept on this device; nothing kept or storage off falls back', () => {
  const s = store();
  assert.equal(keptWidth(s), null);
  keepWidth(612.4, s);
  assert.equal(s.m.get('sara.sideWidth'), '612');
  assert.equal(keptWidth(s), 612);
  keepWidth(null, s);
  assert.equal(keptWidth(s), null);
  assert.equal(keptWidth(store({ 'sara.sideWidth': 'wide' })), null);
  assert.equal(keptWidth(store({ 'sara.sideWidth': '10' })), null, 'below the minimum is not a kept width');
  const broken = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); }, removeItem() { throw new Error('off'); } };
  assert.equal(keptWidth(broken), null);
  assert.doesNotThrow(() => keepWidth(500, broken));
});

test('T94 layout rules: the chat makes room with its own padding; the column is worked out from what is left', () => {
  const doc = web('doc-card.css');
  const persist = web('persist.css');
  // 3.56.0: a container query gave every child of #chat a margin, but #messages' padding stayed a
  // share of the whole chat, and containment made #chat the box for fixed children.
  for (const [f, css] of [['doc-card.css', doc], ['persist.css', persist]] as const) {
    assert.doesNotMatch(css, /#chat\.(dv|rt)-open\s*\{\s*container-type/, `${f}: no containment on #chat`);
    assert.doesNotMatch(css, /#chat\.(dv|rt)-open > :not\(/, `${f}: no margin on every child of #chat`);
  }
  assert.match(doc, /#chat\.side-beside \{ padding-inline-end: calc\(var\(--side-w, 340px\) \+ 16px\);/);
  assert.match(doc, /#chat\.side-beside > :is\(\.dv-panel, \.rt-panel\) \{ position: absolute;[^}]*width: var\(--side-w, 340px\);/);
  assert.match(doc, /#chat\.dv-open:not\(\.side-beside\) > \.dv-panel \{ position: sticky;/, 'too narrow: the sheet');
  assert.match(doc, /#chat\.side-dragging iframe \{ pointer-events: none; \}/, 'a drag over the frame keeps going');
  const look = web('look.css');
  assert.match(look, /#chat \{ --chat-col: clamp\(824px, 72%, 1080px\); \}/);
  assert.match(look, /#messages \{ gap: var\(--s-25\); padding: 20px max\(16px, calc\(\(100% - var\(--chat-col\)\) \/ 2\)\) 24px; overflow-x: hidden; \}/);
  assert.match(web('v4.css'), /#composer \{ max-width: calc\(var\(--chat-col, 824px\) - 44px\);/);
  const hooks = web('hooks.css');
  assert.match(hooks, /\.msg\.assistant\.her \{ max-width: calc\(100% - 44px\);/);
  assert.match(hooks, /\.msg\.assistant\.her \.md > :is\(p, ul, ol, dl, blockquote, h1, h2, h3, h4, h5, h6\) \{ max-width: 780px; \}/, 'her words keep a reading width');
  // A code block's minimum was a share of the window, wider than a narrow column: a sideways scrollbar.
  const code = /\.msg \.md \.code-block \{ min-width: ([^;]+);/.exec(web('refresh.css'));
  assert.ok(code);
  assert.doesNotMatch(code[1], /vw/);
});

test('T94 divider: in both panels, a focusable vertical separator that names what it controls', () => {
  const html = web('index.html');
  for (const panel of ['dv-panel', 'rt-panel']) {
    const at = html.indexOf(`<section id="${panel}"`);
    assert.ok(at > 0);
    const head = html.slice(at, html.indexOf('\n', html.indexOf('\n', at) + 1));
    assert.match(head, /class="side-divider" role="separator" aria-orientation="vertical" aria-controls="[a-z]+-panel" aria-label="[^"]+"[^>]*tabindex="0"/, panel);
  }
});
