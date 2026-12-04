// T207 item 23 (docs/CREATING.md "Thinking board"): Create → Thinking, a mind map. Ideas are boxes on a
// board, links are lines between them. Drag a box with the mouse or a finger; with the keyboard: Tab to
// an idea, arrow keys move it (Shift: further), Enter edits it, L links it to the next idea you pick,
// N adds an idea linked to it, Delete removes it. She adds and links ideas from the chat (her
// thinking_board tool); "Turn into" makes Planner to-dos, a goal or a board of cards from it.
import { t } from './naming.js';
import { emptyState } from './tidy.js';

const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
let ctx = null;
let current = null;
let view = null;
let selected = null;
let linking = null;
const STEP = 20;

const COLOR = () => ({ none: t('No colour'), red: t('Red'), orange: t('Orange'), yellow: t('Yellow'), green: t('Green'), teal: t('Teal'), blue: t('Blue'), purple: t('Purple'), pink: t('Pink'), gray: t('Gray') });

export function initThinking(c) {
  ctx = c;
  $('#cr-t-new')?.addEventListener('click', () => void newBoard());
  $('#cr-t-title')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void newBoard();
    }
  });
}

const api = (path, opts) => ctx.api(path, opts);

export async function openThinking() {
  if (current) return showBoard(current);
  return listBoards();
}

async function newBoard() {
  const title = $('#cr-t-title').value.trim();
  if (!title) return ctx.say(t('Give the board a name.'), true);
  try {
    const r = await api('/thinking', { method: 'POST', body: { title } });
    $('#cr-t-title').value = '';
    await showBoard(r.board.id);
  } catch (err) {
    ctx.say(err.message, true);
  }
}

async function listBoards() {
  current = null;
  $('#cr-t-new-row').hidden = false;
  const box = $('#cr-t-body');
  let r;
  try {
    r = await api('/thinking');
  } catch (err) {
    return ctx.say(err.message, true);
  }
  box.replaceChildren();
  if (!r.boards.length) return box.append(emptyState({ icon: 'board', text: t('No thinking boards yet. Start one above, or ask her: “make a mind map of my garden ideas”.') }));
  const list = ctx.el('div', 'cr-cards');
  for (const b of r.boards) {
    const card = ctx.el('button', 'cr-card');
    card.type = 'button';
    card.append(ctx.el('strong', '', b.title), ctx.el('span', 'muted small', b.nodes === 1 ? t('1 idea') : t('{n} ideas', { n: b.nodes })));
    card.addEventListener('click', () => void showBoard(b.id));
    list.append(card);
  }
  box.append(list);
}

/** Width of an idea's box from its words (one line, clipped). */
const boxW = (text) => Math.min(260, Math.max(90, 18 + Math.min(text.length, 30) * 8));
const BOX_H = 44;
const short = (s) => (s.length > 30 ? `${s.slice(0, 29)}…` : s);

async function showBoard(id) {
  current = id;
  $('#cr-t-new-row').hidden = true;
  try {
    view = await api(`/thinking/${id}`);
  } catch (err) {
    current = null;
    ctx.say(err.message, true);
    return listBoards();
  }
  if (selected && !view.nodes.some((n) => n.id === selected)) selected = null;
  render();
}

function svgEl(tag, attrs = {}) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function render() {
  const box = $('#cr-t-body');
  const focusId = document.activeElement?.closest?.('.tn')?.dataset.node;
  box.replaceChildren();
  const { board, nodes, links } = view;
  // The bar: back, the board's name, add an idea, link, edit, colour, remove, turn into.
  const head = ctx.el('div', 'cr-head');
  const name = ctx.el('input', 'cr-t-name');
  name.value = board.title;
  name.maxLength = 80;
  name.setAttribute('aria-label', t('Board name'));
  name.addEventListener('change', async () => {
    try {
      await api(`/thinking/${board.id}`, { method: 'PATCH', body: { title: name.value } });
    } catch (err) {
      ctx.say(err.message, true);
    }
  });
  head.append(
    ctx.button(`← ${t('All boards')}`, 'ghost small', () => listBoards()),
    name,
    ctx.button(t('Delete board'), 'ghost small danger', async () => {
      if (!confirm(t('Delete this thinking board?'))) return;
      await api(`/thinking/${board.id}`, { method: 'DELETE' });
      await listBoards();
    }),
  );
  const bar = ctx.el('div', 'add-row cr-t-bar');
  const idea = ctx.el('input');
  idea.id = 'cr-t-idea';
  idea.maxLength = 200;
  idea.placeholder = selected ? t('A new idea, linked to the one picked') : t('A new idea');
  idea.setAttribute('aria-label', t('A new idea'));
  const add = async () => {
    if (!idea.value.trim()) return;
    const r = await api(`/thinking/${board.id}/nodes`, { method: 'POST', body: { text: idea.value, ...(selected ? { near: selected } : {}) } });
    idea.value = '';
    selected = r.node.id;
    await showBoard(board.id);
    $('#cr-t-idea')?.focus();
  };
  idea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void add().catch((err) => ctx.say(err.message, true));
    }
  });
  bar.append(idea, ctx.button(t('Add'), 'small', add));
  const sel = nodes.find((n) => n.id === selected);
  if (sel) {
    bar.append(
      ctx.button(linking ? t('Pick the idea to link to…') : t('Link'), `ghost small${linking ? ' on' : ''}`, async () => {
        linking = linking ? null : sel.id;
        render();
      }),
      ctx.button(t('Edit'), 'ghost small', () => editNode(sel)),
    );
    const color = ctx.el('select');
    color.setAttribute('aria-label', t('Colour'));
    for (const [k, v] of Object.entries(COLOR())) color.append(new Option(v, k));
    color.value = sel.color;
    color.addEventListener('change', async () => {
      await api(`/thinking/nodes/${sel.id}`, { method: 'PATCH', body: { color: color.value } }).catch((err) => ctx.say(err.message, true));
      await showBoard(board.id);
    });
    bar.append(color, ctx.button(t('Remove'), 'ghost small', () => removeNode(sel)));
  }
  const turn = ctx.el('div', 'add-row cr-t-turn');
  const into = ctx.el('select');
  into.setAttribute('aria-label', t('Turn into'));
  into.append(new Option(t('To-dos in the Planner'), 'plan'), new Option(t('A goal with milestones'), 'goal'), new Option(t('A board of cards'), 'board'));
  turn.append(ctx.el('span', 'small', t('Turn into')), into, ctx.button(t('Make it'), 'small', async () => {
    const r = await api(`/thinking/${board.id}/turn`, { method: 'POST', body: { into: into.value } });
    ctx.say(r.into === 'plan' ? (r.made === 1 ? t('1 to-do added to the Planner.') : t('{n} to-dos added to the Planner.', { n: r.made })) : r.into === 'goal' ? (r.made === 1 ? t('A goal with 1 milestone is set up in Goals.') : t('A goal with {n} milestones is set up in Goals.', { n: r.made })) : r.made === 1 ? t('A board with 1 card is on the Board.') : t('A board with {n} cards is on the Board.', { n: r.made }));
  }));
  // The map.
  const pad = 160;
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const minX = Math.min(...xs, 2000) - pad;
  const minY = Math.min(...ys, 2000) - pad;
  const w = Math.max(...xs, 2000) - minX + pad;
  const h = Math.max(...ys, 2000) - minY + pad;
  const svg = svgEl('svg', { class: 'cr-map', viewBox: `${minX} ${minY} ${Math.max(w, 600)} ${Math.max(h, 400)}`, role: 'group', 'aria-label': t('Thinking board: {title}', { title: board.title }) });
  const lines = svgEl('g', { class: 'tl-lines' });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const l of links) {
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    if (!a || !b) continue;
    const line = svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'tl', 'data-a': a.id, 'data-b': b.id });
    lines.append(line);
    if (l.label) {
      const lt = svgEl('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 6, class: 'tl-label', 'text-anchor': 'middle' });
      lt.textContent = l.label;
      lines.append(lt);
    }
  }
  svg.append(lines);
  for (const n of nodes) svg.append(nodeEl(n, links));
  wireDrag(svg);
  const help = ctx.el('p', 'muted small', t('Drag ideas to arrange them. Keyboard: Tab to an idea, arrow keys move it, Enter edits, L links, N adds one linked to it, Delete removes.'));
  // The same ideas as a list (screen readers, small screens): main idea first, then outwards.
  const outline = ctx.el('details', 'cr-t-outline');
  outline.append(ctx.el('summary', 'small', t('Ideas as a list ({n})', { n: nodes.length })));
  const ol = ctx.el('ul');
  for (const n of nodes) {
    const linked = links.filter((l) => l.from === n.id || l.to === n.id).map((l) => byId.get(l.from === n.id ? l.to : l.from)?.text).filter(Boolean);
    ol.append(ctx.el('li', 'small', `${n.text}${n.note ? ` (${n.note})` : ''}${linked.length ? ` → ${linked.join(', ')}` : ''}`));
  }
  outline.append(ol);
  box.append(head, bar, svg, help, turn, outline);
  if (focusId) svg.querySelector(`.tn[data-node="${focusId}"]`)?.focus();
}

function nodeEl(n, links) {
  const wdt = boxW(n.text);
  const g = svgEl('g', { class: `tn tn-c-${n.color}${n.id === selected ? ' on' : ''}${n.id === linking ? ' linking' : ''}${n.by === 'sara' ? ' by-her' : ''}`, transform: `translate(${n.x} ${n.y})`, tabindex: 0, role: 'button', 'data-node': n.id });
  const count = links.filter((l) => l.from === n.id || l.to === n.id).length;
  g.setAttribute('aria-label', `${n.text}. ${count === 1 ? t('1 link') : t('{n} links', { n: count })}${n.note ? `. ${n.note}` : ''}`);
  g.setAttribute('aria-pressed', String(n.id === selected));
  const title = svgEl('title');
  title.textContent = n.note ? `${n.text}\n${n.note}` : n.text;
  const rect = svgEl('rect', { x: -wdt / 2, y: -BOX_H / 2, width: wdt, height: BOX_H, rx: 10 });
  const text = svgEl('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' });
  text.textContent = short(n.text);
  g.append(title, rect, text);
  g.addEventListener('keydown', (e) => void nodeKey(e, n));
  g.addEventListener('focus', () => {
    if (selected !== n.id && !linking) {
      selected = n.id;
      for (const x of document.querySelectorAll('.cr-map .tn')) {
        x.classList.toggle('on', x === g);
        x.setAttribute('aria-pressed', String(x === g));
      }
    }
  });
  return g;
}

async function pickNode(id) {
  if (linking && linking !== id) {
    const from = linking;
    linking = null;
    try {
      await api(`/thinking/${current}/links`, { method: 'POST', body: { from, to: id } });
    } catch (err) {
      ctx.say(err.message, true);
    }
    selected = id;
    return showBoard(current);
  }
  selected = id;
  render();
}

async function nodeKey(e, n) {
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key]) {
    e.preventDefault();
    const [dx, dy] = arrows[e.key];
    const by = e.shiftKey ? STEP * 4 : STEP;
    n.x += dx * by;
    n.y += dy * by;
    moveOnPage(n.id, n.x, n.y);
    clearTimeout(n._save);
    n._save = setTimeout(() => void api(`/thinking/nodes/${n.id}`, { method: 'PATCH', body: { x: n.x, y: n.y } }).catch((err) => ctx.say(err.message, true)), 400);
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (linking && linking !== n.id) return pickNode(n.id);
    if (e.key === ' ') return pickNode(n.id);
    return editNode(n);
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    return removeNode(n);
  }
  if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    selected = n.id;
    linking = linking === n.id ? null : n.id;
    ctx.say(linking ? t('Now pick the idea to link it to (Tab to it and press Enter).') : '');
    return render();
  }
  if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    selected = n.id;
    render();
    $('#cr-t-idea')?.focus();
    return;
  }
  if (e.key === 'Escape' && linking) {
    e.preventDefault();
    e.stopPropagation();
    linking = null;
    ctx.say('');
    render();
  }
}

/** Moves a box and its lines on the page (before the new place is saved). */
function moveOnPage(id, x, y) {
  const g = document.querySelector(`.cr-map .tn[data-node="${id}"]`);
  g?.setAttribute('transform', `translate(${x} ${y})`);
  for (const l of document.querySelectorAll(`.cr-map line[data-a="${id}"]`)) {
    l.setAttribute('x1', String(x));
    l.setAttribute('y1', String(y));
  }
  for (const l of document.querySelectorAll(`.cr-map line[data-b="${id}"]`)) {
    l.setAttribute('x2', String(x));
    l.setAttribute('y2', String(y));
  }
}

function wireDrag(svg) {
  let drag = null;
  const point = (e) => {
    const m = svg.getScreenCTM?.();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  svg.addEventListener('pointerdown', (e) => {
    const g = e.target.closest?.('.tn');
    if (!g) return;
    const n = view.nodes.find((x) => x.id === Number(g.dataset.node));
    if (!n) return;
    const p = point(e);
    drag = { n, dx: n.x - p.x, dy: n.y - p.y, moved: false, id: e.pointerId };
    g.setPointerCapture?.(e.pointerId);
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = point(e);
    const x = Math.round(p.x + drag.dx);
    const y = Math.round(p.y + drag.dy);
    if (Math.abs(x - drag.n.x) + Math.abs(y - drag.n.y) > 3) drag.moved = true;
    if (!drag.moved) return;
    drag.n.x = x;
    drag.n.y = y;
    moveOnPage(drag.n.id, x, y);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (d.moved) void api(`/thinking/nodes/${d.n.id}`, { method: 'PATCH', body: { x: d.n.x, y: d.n.y } }).catch((err) => ctx.say(err.message, true));
    else void pickNode(d.n.id);
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
}

async function editNode(n) {
  const text = prompt(t('The idea'), n.text);
  if (text === null) return;
  const note = prompt(t('A note on it (optional)'), n.note);
  try {
    await api(`/thinking/nodes/${n.id}`, { method: 'PATCH', body: { text, ...(note !== null ? { note } : {}) } });
  } catch (err) {
    return ctx.say(err.message, true);
  }
  await showBoard(current);
}

async function removeNode(n) {
  if (!confirm(t('Remove “{text}” and its links?', { text: n.text }))) return;
  await api(`/thinking/nodes/${n.id}`, { method: 'DELETE' });
  if (selected === n.id) selected = null;
  await showBoard(current);
}
