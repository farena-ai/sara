// T207 group E (docs/CREATING.md): the Create place, one window with five tabs.
//   Projects   creative projects (music, art, writing, video): pieces from idea to draft to finished,
//              versions of each piece (src/creating/creative.ts, built on the board)
//   Made       everything she made, searchable, with "Make another like this" (src/creating/creations.ts)
//   Overnight  batches made in the quiet hours, and the morning pick (src/creating/batches.ts)
//   Thinking   mind maps (web/create-think.js)
//   Writing    chapters, outline, word goals, her margin notes, export (web/create-write.js)
// Loaded the first time the place opens (web/app.js). Anything that spends money or GPU time asks for
// the owner's OK in the Creating chat (the Allow card); this page says so and links there.
import { t } from './naming.js';
import { emptyState } from './tidy.js';
import { uploadDoc } from './library.js';
import { initThinking, openThinking } from './create-think.js';
import { initWriting, openWriting, writingClosing } from './create-write.js';

const $ = (s) => document.querySelector(s);
let ctx = null;
let tab = 'projects';
const TABS = ['projects', 'made', 'overnight', 'thinking', 'writing'];
const made = { offset: 0, items: [], total: 0 };
let openProject = null;

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
export function button(label, cls, onClick, aria) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (aria) b.setAttribute('aria-label', aria);
  b.addEventListener('click', async (e) => {
    const me = e.currentTarget;
    me.disabled = true;
    try {
      await onClick(e);
    } catch (err) {
      say(err.message, true);
    } finally {
      me.disabled = false;
    }
  });
  return b;
}
/** The window's status line (role=status). */
export function say(text, bad = false) {
  const s = $('#cr-status');
  if (!s) return;
  s.textContent = text ?? '';
  s.classList.toggle('error', Boolean(bad));
}
export const call = (path, opts) => ctx.api(path, opts);
const KIND = () => ({ music: t('Music'), art: t('Art'), writing: t('Writing'), video: t('Video') });
const STAGE = () => ({ idea: t('Idea'), draft: t('Draft'), finished: t('Finished') });
const STAGES = ['idea', 'draft', 'finished'];
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** "Asked in the Creating chat" with a link that opens it. */
function askedLine(conversationId, text) {
  say(text);
  const s = $('#cr-status');
  if (!s || !conversationId) return;
  s.append(' ', button(t('Open the chat'), 'linkish small', () => {
    $('#create').close();
    location.hash = `#c=${conversationId}`;
  }));
}

export function initCreate(c) {
  ctx = c;
  for (const b of document.querySelectorAll('[data-cr-tab]')) b.addEventListener('click', () => void showTab(b.dataset.crTab));
  // Arrow keys move between the tabs (the usual tab list keys).
  $('#cr-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.indexOf(tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    e.preventDefault();
    void showTab(next).then(() => document.querySelector(`[data-cr-tab="${next}"]`)?.focus());
  });
  $('#cr-p-add')?.addEventListener('click', () => void addProject());
  $('#cr-p-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void addProject();
    }
  });
  let typing = 0;
  $('#cr-m-q')?.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => void loadMade(), 300);
  });
  for (const id of ['#cr-m-kind', '#cr-m-engine', '#cr-m-state']) $(id)?.addEventListener('change', () => void loadMade());
  $('#cr-m-more')?.addEventListener('click', () => void loadMade(true));
  for (const id of ['#cr-o-what', '#cr-o-count', '#cr-o-usd', '#cr-o-min', '#cr-o-now']) $(id)?.addEventListener('change', () => void planBatch());
  $('#cr-o-prompt')?.addEventListener('change', () => void planBatch());
  $('#cr-o-go')?.addEventListener('click', () => void startBatch());
  initThinking({ api: ctx.api, say, el, button });
  initWriting({ api: ctx.api, say, el, button });
  // The chapter being written is saved when the window closes.
  $('#create')?.addEventListener('close', writingClosing);
}

/** Opens the place, on a tab (`create:made`, `create:overnight`… from a link). */
export async function openCreate(which) {
  if (!$('#create').open) $('#create').showModal();
  await showTab(TABS.includes(which) ? which : tab);
}

async function showTab(which) {
  tab = which;
  for (const b of document.querySelectorAll('[data-cr-tab]')) {
    const on = b.dataset.crTab === which;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const id of TABS) $(`#cr-${id}`).hidden = id !== which;
  say('');
  if (which === 'projects') return openProject ? showProject(openProject) : loadProjects();
  if (which === 'made') return loadMade();
  if (which === 'overnight') return loadOvernight();
  if (which === 'thinking') return openThinking();
  return openWriting();
}

// ------------------------------------------------------------------ Projects

async function addProject() {
  const name = $('#cr-p-name').value.trim();
  if (!name) return say(t('Give the project a name.'), true);
  try {
    const r = await call('/creative', { method: 'POST', body: { name, kind: $('#cr-p-kind').value } });
    $('#cr-p-name').value = '';
    openProject = r.project.boardId;
    await showProject(openProject);
  } catch (err) {
    say(err.message, true);
  }
}

async function loadProjects() {
  openProject = null;
  $('#cr-p-new').hidden = false;
  const box = $('#cr-p-list');
  let r;
  try {
    r = await call('/creative');
  } catch (err) {
    return say(err.message, true);
  }
  box.replaceChildren();
  if (!r.projects.length) return box.append(emptyState({ icon: 'sparkle', text: t('No creative projects yet. Start one above, or ask her in chat: “start a music project called Morning light”.') }));
  for (const p of r.projects) {
    const card = el('button', 'cr-card');
    card.type = 'button';
    card.append(el('strong', '', p.name), el('span', 'cr-kind small', KIND()[p.kind] ?? p.kind), el('span', 'muted small', t('{idea} · {draft} · {finished} finished', { idea: p.counts.idea === 1 ? t('1 idea') : t('{n} ideas', { n: p.counts.idea }), draft: p.counts.draft === 1 ? t('1 draft') : t('{n} drafts', { n: p.counts.draft }), finished: p.counts.finished })));
    card.addEventListener('click', () => void showProject(p.boardId));
    box.append(card);
  }
}

async function showProject(boardId) {
  openProject = boardId;
  $('#cr-p-new').hidden = true;
  const box = $('#cr-p-list');
  let r;
  try {
    r = await call(`/creative/${boardId}`);
  } catch (err) {
    openProject = null;
    say(err.message, true);
    return loadProjects();
  }
  const latest = await call('/creations?limit=30').catch(() => ({ items: [] }));
  box.replaceChildren();
  const head = el('div', 'cr-head');
  head.append(
    button(`← ${t('All projects')}`, 'ghost small', () => loadProjects()),
    el('h3', '', r.project.name),
    el('span', 'cr-kind small', KIND()[r.project.kind] ?? r.project.kind),
    button(t('Open on the Board'), 'ghost small', () => {
      $('#create').close();
      ctx.openBoard?.(boardId);
    }),
    button(t('Delete project'), 'ghost small danger', async () => {
      if (!confirm(t('Delete this project and its board? Its pieces go back to your to-do list.'))) return;
      await call(`/creative/${boardId}?board=1`, { method: 'DELETE' });
      await loadProjects();
    }),
  );
  const add = el('div', 'add-row');
  const title = el('input');
  title.maxLength = 300;
  title.placeholder = t('A new piece (a song, a sketch, a scene…)');
  title.setAttribute('aria-label', t('A new piece'));
  const stage = el('select');
  stage.setAttribute('aria-label', t('Stage'));
  for (const s of STAGES) stage.append(new Option(STAGE()[s], s));
  const addPiece = async () => {
    if (!title.value.trim()) return;
    await call(`/creative/${boardId}/pieces`, { method: 'POST', body: { title: title.value, stage: stage.value } });
    await showProject(boardId);
  };
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void addPiece().catch((err) => say(err.message, true));
    }
  });
  add.append(title, stage, button(t('Add'), 'small', addPiece));
  const cols = el('div', 'cr-stages');
  for (const s of STAGES) {
    const col = el('section', 'cr-stage');
    col.setAttribute('aria-label', STAGE()[s]);
    const here = r.pieces.filter((p) => p.stage === s);
    col.append(el('h4', '', `${STAGE()[s]} (${here.length})`));
    for (const p of here) col.append(pieceCard(boardId, p, latest.items));
    if (!here.length) col.append(el('p', 'muted small', t('Nothing here yet.')));
    cols.append(col);
  }
  box.append(head, add, cols);
}

function pieceCard(boardId, p, latest) {
  const card = el('article', 'cr-piece');
  card.append(el('strong', '', p.title));
  const moves = el('div', 'cr-moves');
  const i = STAGES.indexOf(p.stage);
  if (i > 0) moves.append(button(`← ${STAGE()[STAGES[i - 1]]}`, 'ghost small', async () => {
    await call(`/creative/pieces/${p.id}`, { method: 'PATCH', body: { stage: STAGES[i - 1] } });
    await showProject(boardId);
  }, t('Move {title} to {stage}', { title: p.title, stage: STAGE()[STAGES[i - 1]] })));
  if (i < STAGES.length - 1) moves.append(button(`${STAGE()[STAGES[i + 1]]} →`, 'ghost small', async () => {
    await call(`/creative/pieces/${p.id}`, { method: 'PATCH', body: { stage: STAGES[i + 1] } });
    await showProject(boardId);
  }, t('Move {title} to {stage}', { title: p.title, stage: STAGE()[STAGES[i + 1]] })));
  card.append(moves);
  const vers = el('details', 'cr-versions');
  vers.append(el('summary', 'small', t('Versions ({n})', { n: p.versions.length })));
  const list = el('ol', 'cr-vlist');
  for (const v of p.versions) {
    const li = el('li');
    if (v.preview) {
      const img = el('img', 'cr-thumb');
      img.src = v.preview;
      img.alt = v.name ?? t('Version {n}', { n: v.version });
      img.loading = 'lazy';
      li.append(img);
    }
    const what = el('span', 'small', `${t('Version {n}', { n: v.version })}${v.name ? `: ${v.name}` : ''}${v.note ? ` · ${v.note}` : ''} · ${day(v.createdAt)}`);
    li.append(what);
    if (v.open) {
      const a = el('a', 'small', t('Open'));
      a.href = v.open;
      a.target = '_blank';
      a.rel = 'noopener';
      li.append(' ', a);
    }
    li.append(' ', button(t('Remove'), 'ghost small', async () => {
      await call(`/creative/versions/${v.id}`, { method: 'DELETE' });
      await showProject(boardId);
    }, t('Remove version {n}', { n: v.version })));
    list.append(li);
  }
  vers.append(list);
  // A new version: something she made, or a file from this computer (it goes to the Library).
  const row = el('div', 'add-row cr-vadd');
  const pick = el('select');
  pick.setAttribute('aria-label', t('Something she made'));
  pick.append(new Option(t('Pick something she made…'), ''));
  for (const c of latest) pick.append(new Option(`${c.kind === 'document' ? '📄' : c.kind === 'video' ? '🎬' : '🖼'} ${(c.prompt || c.title || '').slice(0, 60)} · ${day(c.createdAt)}`, String(c.id)));
  const note = el('input');
  note.maxLength = 300;
  note.placeholder = t('Note (what changed)');
  note.setAttribute('aria-label', t('Note (what changed)'));
  const file = el('input');
  file.type = 'file';
  file.className = 'cr-file';
  file.setAttribute('aria-label', t('Add a file as a version'));
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      say(t('Adding {name}…', { name: f.name }));
      const doc = await uploadDoc(f, { keep: true, learn: false });
      await call(`/creative/pieces/${p.id}/versions`, { method: 'POST', body: { libraryId: doc.id, note: note.value } });
      say('');
      await showProject(boardId);
    } catch (err) {
      say(err.message, true);
    }
  });
  row.append(pick, note, button(t('Add version'), 'small', async () => {
    if (!pick.value) return say(t('Pick something she made or add a file.'), true);
    await call(`/creative/pieces/${p.id}/versions`, { method: 'POST', body: { creationId: Number(pick.value), note: note.value } });
    await showProject(boardId);
  }), file);
  vers.append(row);
  card.append(vers);
  return card;
}

// ------------------------------------------------------------------ Everything she made

async function loadMade(more = false) {
  if (!more) made.offset = 0;
  const q = new URLSearchParams({ q: $('#cr-m-q').value, kind: $('#cr-m-kind').value, engine: $('#cr-m-engine').value, state: $('#cr-m-state').value, offset: String(made.offset) });
  let r;
  try {
    r = await call(`/creations?${q}`);
  } catch (err) {
    return say(err.message, true);
  }
  const eng = $('#cr-m-engine');
  const was = eng.value;
  eng.replaceChildren(new Option(t('Any engine'), ''), ...r.engines.map((e) => new Option(e, e)));
  eng.value = r.engines.includes(was) ? was : '';
  made.items = more ? [...made.items, ...r.items] : r.items;
  made.total = r.total;
  made.offset = made.items.length;
  const box = $('#cr-m-list');
  box.replaceChildren();
  $('#cr-m-count').textContent = t('{n} found', { n: r.total });
  if (!made.items.length) box.append(emptyState({ icon: 'image', text: t('Nothing here yet. Pictures she takes, edits and clips from the picture studio and documents she writes show up here.') }));
  for (const c of made.items) box.append(madeCard(c));
  $('#cr-m-more').hidden = made.items.length >= made.total;
}

function madeCard(c) {
  const card = el('article', 'cr-made');
  if (c.preview) {
    const img = el('img', 'cr-thumb');
    img.src = c.preview;
    img.alt = c.prompt.slice(0, 120) || t('Picture');
    img.loading = 'lazy';
    card.append(img);
  } else card.append(el('div', 'cr-thumb cr-thumb-kind', c.kind === 'document' ? t('Document') : c.kind === 'video' ? t('Video') : t('Picture')));
  card.append(el('p', 'cr-prompt small', (c.prompt || c.title || '').slice(0, 220)));
  const facts = [c.engine || t('unknown engine'), c.model, day(c.createdAt), c.seed ? t('seed {seed}', { seed: c.seed }) : ''].filter(Boolean).join(' · ');
  card.append(el('p', 'muted small', facts));
  const acts = el('div', 'cr-acts');
  const fav = c.state === 'favourite';
  acts.append(button(fav ? `★ ${t('Favourite')}` : `☆ ${t('Favourite')}`, `ghost small${fav ? ' on' : ''}`, async () => {
    await call(`/creations/${c.id}`, { method: 'PATCH', body: { state: fav ? 'kept' : 'favourite' } });
    await loadMade();
  }));
  acts.append(button(t('Make another like this'), 'small', () => makeAgain(c)));
  if (c.kind === 'picture' || c.kind === 'video') acts.append(button(t('More overnight'), 'ghost small', async () => {
    await showTab('overnight');
    $('#cr-o-what').value = String(c.id);
    await planBatch();
    $('#cr-o-count').focus();
  }));
  if (c.open) {
    const a = el('a', 'small', t('Open'));
    a.href = c.open;
    a.target = '_blank';
    a.rel = 'noopener';
    acts.append(a);
  }
  acts.append(button(c.state === 'discarded' ? t('Keep') : t('Discard'), 'ghost small', async () => {
    await call(`/creations/${c.id}`, { method: 'PATCH', body: { state: c.state === 'discarded' ? 'kept' : 'discarded' } });
    await loadMade();
  }));
  card.append(acts);
  return card;
}

async function makeAgain(c) {
  const r = await call(`/creations/${c.id}`);
  if (!r.again.ok) return say(r.again.why, true);
  const cost = r.again.usd > 0 ? t('About ${usd}.', { usd: r.again.usd.toFixed(2) }) : r.again.gpu ? t('It uses your GPU.') : '';
  const go = await call(`/creations/${c.id}/again`, { method: 'POST', body: {} });
  if (go.started) return askedLine(go.conversationId, t('She is writing another one in the Creating chat.'));
  askedLine(go.conversationId, `${t('Asked for your OK in the Creating chat: Allow it there.')} ${cost}`.trim());
}

// ------------------------------------------------------------------ Overnight

async function loadOvernight() {
  let r;
  let latest;
  try {
    [r, latest] = await Promise.all([call('/batches'), call('/creations?kind=picture&limit=40')]);
  } catch (err) {
    return say(err.message, true);
  }
  const e = r.engine;
  $('#cr-o-engine').textContent = !e ? t('New pictures aren’t available here.') : !e.ready ? t('New pictures are off or not set up: turn them on in Settings → Pictures from her.') : e.usd > 0 ? t('New pictures are made with {engine}, about ${usd} each.', { engine: e.label, usd: e.usd.toFixed(2) }) : e.gpu ? t('New pictures are made with {engine} on your own GPU.', { engine: e.label }) : t('New pictures are made with {engine}.', { engine: e.label });
  const what = $('#cr-o-what');
  const was = what.value;
  what.replaceChildren(new Option(t('New words (below)'), ''), ...latest.items.map((c) => new Option(`${(c.prompt || c.title).slice(0, 70)} · ${day(c.createdAt)}`, String(c.id))));
  if ([...what.options].some((o) => o.value === was)) what.value = was;
  // What waits to be picked.
  const pick = $('#cr-o-pick');
  pick.replaceChildren();
  if (!r.pick.length) pick.append(el('p', 'muted small', t('Nothing to pick right now. In the morning, the night’s pictures wait here.')));
  for (const { batch, items } of r.pick) {
    const sec = el('section', 'cr-pickset');
    sec.append(el('h4', '', t('{n} to pick from “{what}”', { n: items.length, what: (batch.prompt || '').slice(0, 60) })));
    const grid = el('div', 'cr-grid');
    for (const c of items) {
      const card = el('article', 'cr-made');
      if (c.preview) {
        const img = el('img', 'cr-thumb');
        img.src = c.preview;
        img.alt = c.prompt.slice(0, 120) || t('Picture');
        card.append(img);
      }
      const acts = el('div', 'cr-acts');
      const set = (state) => async () => {
        await call(`/creations/${c.id}`, { method: 'PATCH', body: { state } });
        await loadOvernight();
      };
      acts.append(button(`★ ${t('Favourite')}`, 'small', set('favourite')), button(t('Keep'), 'ghost small', set('kept')), button(t('Discard'), 'ghost small', set('discarded')));
      card.append(acts);
      grid.append(card);
    }
    const rest = el('div', 'cr-acts');
    rest.append(
      button(t('Keep the rest'), 'ghost small', async () => {
        await call(`/batches/${batch.id}/rest`, { method: 'POST', body: { state: 'kept' } });
        await loadOvernight();
      }),
      button(t('Discard the rest'), 'ghost small', async () => {
        await call(`/batches/${batch.id}/rest`, { method: 'POST', body: { state: 'discarded' } });
        await loadOvernight();
      }),
    );
    sec.append(grid, rest);
    pick.append(sec);
  }
  // The batches.
  const list = $('#cr-o-list');
  list.replaceChildren();
  const STATUS = { asking: t('Waiting for your OK'), waiting: t('Waiting for the quiet hours'), running: t('Making one now'), done: t('Done'), stopped: t('Stopped'), declined: t('Declined') };
  for (const b of r.batches) {
    const row = el('li', 'cr-batch');
    const spent = b.maxUsd > 0 ? t('${spent} of ${max}', { spent: b.spentUsd.toFixed(2), max: b.maxUsd.toFixed(2) }) : t('{used} of {max} min', { used: Math.round(b.spentMs / 60000), max: b.maxMinutes });
    row.append(el('span', '', `${(b.prompt || '').slice(0, 60)}`), el('span', 'muted small', ` ${t('{made} of {count} made', { made: b.made, count: b.count })} · ${spent} · ${STATUS[b.status] ?? b.status}${b.now && b.status === 'waiting' ? ` (${t('starting now')})` : ''}`));
    if (['asking', 'waiting', 'running'].includes(b.status)) row.append(' ', button(t('Stop'), 'ghost small', async () => {
      await call(`/batches/${b.id}/stop`, { method: 'POST', body: {} });
      await loadOvernight();
    }));
    else row.append(' ', button(t('Remove'), 'ghost small', async () => {
      await call(`/batches/${b.id}`, { method: 'DELETE' });
      await loadOvernight();
    }));
    list.append(row);
  }
  if (!r.batches.length) list.append(el('li', 'muted small', t('No batches yet.')));
  await planBatch();
}

function batchDraft() {
  const usd = $('#cr-o-usd').value;
  const min = $('#cr-o-min').value;
  return { creationId: $('#cr-o-what').value ? Number($('#cr-o-what').value) : null, prompt: $('#cr-o-prompt').value, count: Number($('#cr-o-count').value), ...(usd !== '' ? { maxUsd: Number(usd) } : {}), ...(min !== '' ? { maxMinutes: Number(min) } : {}), now: $('#cr-o-now').checked };
}

async function planBatch() {
  $('#cr-o-prompt-row').hidden = Boolean($('#cr-o-what').value);
  const line = $('#cr-o-plan');
  const d = batchDraft();
  if (!d.creationId && !d.prompt.trim()) return void (line.textContent = '');
  try {
    const p = await call('/batches/plan', { method: 'POST', body: d });
    line.textContent = p.usd > 0 ? (d.count === 1 ? t('1 picture, at most ${max} (about ${usd} each).', { max: p.maxUsd.toFixed(2), usd: p.usd.toFixed(2) }) : t('{count} pictures, at most ${max} (about ${usd} each).', { count: d.count, max: p.maxUsd.toFixed(2), usd: p.usd.toFixed(2) })) : d.count === 1 ? t('1 picture, at most {min} minutes of GPU time.', { min: p.maxMinutes }) : t('{count} pictures, at most {min} minutes of GPU time.', { count: d.count, min: p.maxMinutes });
    line.classList.remove('error');
  } catch (err) {
    line.textContent = err.message;
    line.classList.add('error');
  }
}

async function startBatch() {
  try {
    const r = await call('/batches', { method: 'POST', body: batchDraft() });
    askedLine(r.conversationId, t('Asked for your OK in the Creating chat: Allow it there, and it runs in your quiet hours.'));
    await loadOvernight();
  } catch (err) {
    say(err.message, true);
  }
}
