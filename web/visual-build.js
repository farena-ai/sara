// T212 H (docs/VISUAL.md): two cards on the project's Build tab, drawn by web/build-loop.js next to its
// own, from /api/visual (src/routes/visual.ts):
//   Vision check (I10)     after each build she takes screenshots of the preview at desktop and phone
//                          width, compares them with the approved look (changes boxed in red) and the
//                          page's own layout problems; Looks right makes it the new approved look, Fix
//                          it sends it to her with the pictures
//   From a picture (I8)    a sketch or screenshot to a working page or app screen, and "Make it look like
//                          this" on a running preview, with how alike they are before and after
// Everything the server sends is set as text, never as markup; her words and paths are marked raw.
import { serverText, t } from './naming.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function raw(n) {
  n.dataset.raw = '';
  return n;
}
function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    b.disabled = true;
    try {
      await onClick(b, e);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
function tip(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', text);
  return b;
}
function head(text, tipText) {
  const h = el('h3', 'bl-h', text);
  if (tipText) h.append(' ', tip(tipText));
  return h;
}
function row(label, input, tipText) {
  const l = el('label', 'bl-row');
  l.append(label, ' ', input, ' ', tip(tipText));
  return l;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, { method: opts.method ?? 'GET', headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {}, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
function say(box, text, bad = false) {
  let p = box.querySelector(':scope > .bl-say');
  if (!p) {
    p = el('p', 'bl-say muted small');
    p.setAttribute('role', 'status');
    box.append(p);
  }
  p.textContent = text;
  p.classList.toggle('bl-bad', bad);
}
async function act(box, fn) {
  try {
    return await fn();
  } catch (err) {
    say(box, err.message, true);
    return undefined;
  }
}
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const shot = (id, alt, cls = '') => {
  const img = el('img', `bl-img vb-img ${cls}`);
  img.src = `/api/uploads/${id}`;
  img.alt = alt;
  img.loading = 'lazy';
  return img;
};
async function previews(p) {
  const prev = await api(`/build/${p.id}/preview`).catch(() => ({ options: [] }));
  return (prev.options.find((o) => o.kind === 'web')?.previews ?? []).map((x) => x.url);
}
function previewPick(urls) {
  const pick = el('select');
  pick.setAttribute('aria-label', t('Which preview'));
  for (const u of urls) {
    const o = raw(el('option', '', u));
    o.value = u;
    pick.append(o);
  }
  return pick;
}

/** The two cards for web/build-loop.js (each draws itself into its box). */
export const visualBuildCards = () => [visionCard, pictureCard];

// ---------------------------------------------------------------- vision check (I10)

const STATE = () => ({ baseline: t('Approved look saved'), same: t('Same as approved'), changed: t('Changed'), broken: t('Layout problem'), failed: t('Could not open') });
// The same words as ISSUE_TEXT in src/visual/vision-check.ts ({n} is filled in after translating).
const ISSUE = () => ({ sideways: t('The page scrolls sideways ({n} px wider than the screen).', { n: '{n}' }), offscreen: t('Something sticks out past the right edge.'), overlap: t('Words sit on top of each other.'), clipped: t('Text is cut off.'), image: t('A picture did not load.'), blank: t('The page looks empty.') });
const VIEW = () => ({ desktop: t('Desktop'), phone: t('Phone') });

async function visionCard(box, p, live, openChat) {
  const [v, prefs, urls] = await Promise.all([api(`/visual/vision/${p.id}`), api('/visual'), previews(p)]);
  box.replaceChildren(head(t('Vision check'), t('After each build she takes screenshots of the preview at desktop and phone width and compares them with the approved look. Changes are boxed in red. Nothing leaves this computer.')));
  const auto = el('input');
  auto.type = 'checkbox';
  auto.checked = prefs.prefs.checkAfterBuild;
  auto.setAttribute('aria-label', t('Check after each build'));
  auto.addEventListener('change', () => void act(box, () => api('/visual/prefs', { method: 'PUT', body: { checkAfterBuild: auto.checked } })).then((r) => r && say(box, t('Saved.'))));
  const line = el('input');
  line.type = 'number';
  line.min = '0.1';
  line.max = '50';
  line.step = '0.1';
  line.value = String(prefs.prefs.diffPercent);
  line.setAttribute('aria-label', t('Changed above (%)'));
  line.addEventListener('change', () => void act(box, () => api('/visual/prefs', { method: 'PUT', body: { diffPercent: Number(line.value) } })).then((r) => r && say(box, t('Saved.'))));
  const pages = el('input', 'vb-pages');
  pages.value = v.pages.join(', ');
  pages.maxLength = 600;
  pages.setAttribute('aria-label', t('Pages to check'));
  pages.addEventListener('change', () => void act(box, () => api(`/visual/vision/${p.id}/pages`, { method: 'PUT', body: { pages: pages.value } })).then((r) => {
    if (!r) return;
    pages.value = r.pages.join(', ');
    say(box, t('Saved.'));
  }));
  const opts = el('div', 'vb-opts');
  opts.append(
    row(t('Check after each build'), auto, t('On: the check runs by itself when a build passes its checks and has a preview.')),
    row(t('Changed above (%)'), line, t('A page counts as changed when more of it than this moved. Small changes like a clock are ignored below it.')),
    row(t('Pages to check'), pages, t('Up to five paths of the preview, separated by commas, for example /, /about, /shop.')),
  );
  opts.dataset.expert = '';
  box.append(opts);
  if (urls.length) {
    const pick = previewPick(urls);
    const r = el('div', 'bl-acts');
    r.append(pick, btn(t('Check now'), 'small', async () => {
      say(box, t('Taking screenshots…'));
      const x = await act(box, () => api(`/visual/vision/${p.id}/run`, { method: 'POST', body: { url: pick.value } }));
      if (x && live()) await visionCard(box, p, live, openChat);
    }));
    box.append(r);
  } else box.append(el('p', 'muted small', t('Start a preview first (Live preview).')));
  if (!v.checks.length) {
    box.append(el('p', 'muted small', t('No check yet. The first one saves the approved look.')));
    return;
  }
  box.append(el('h4', 'bl-sub', t('Last check {when}', { when: when(v.checks[0].createdAt) })));
  const list = el('ul', 'bl-list vb-list');
  for (const c of v.checks) {
    const li = el('li', `bl-item vb-${c.state}`);
    const top = el('p', 'small');
    top.append(raw(el('code', '', c.page)), ' · ', VIEW()[c.view], ' · ', el('span', `bl-chip ${c.state === 'broken' || c.state === 'failed' ? 'bl-failed' : c.state === 'changed' ? 'bl-warn' : 'bl-ok'}`, STATE()[c.state]));
    if (c.percent !== null && c.state !== 'baseline') top.append(' ', el('span', 'muted', t('{n}% changed', { n: c.percent })));
    li.append(top);
    for (const i of c.layout) {
      const line = el('p', 'small vb-issue', ISSUE()[i.rule]?.replace('{n}', String(Number(i.text) || 0)) ?? i.rule);
      if (i.sel) line.append(' ', raw(el('code', 'bl-sel', i.sel)));
      li.append(line);
    }
    if (c.look) li.append(raw(el('p', 'small vb-look', c.look)));
    const pics = el('div', 'bl-shots vb-shots');
    if (c.baseline && c.state !== 'baseline' && c.state !== 'same') pics.append(shot(c.baseline, t('Approved look')));
    if (c.shot) pics.append(shot(c.shot, t('Now')));
    if (c.diff) pics.append(shot(c.diff, t('What changed'), 'vb-diff'));
    if (pics.childElementCount) li.append(pics);
    if (c.state === 'changed' || c.state === 'broken') {
      const acts = el('div', 'bl-acts');
      acts.append(
        btn(t('Looks right'), 'small', async () => {
          const r = await act(box, () => api(`/visual/vision/${p.id}/accept/${c.id}`, { method: 'POST', body: {} }));
          if (r) await visionCard(box, p, live, openChat);
        }),
        btn(t('Fix it'), 'ghost small', async () => {
          const r = await act(box, () => api(`/visual/vision/${p.id}/fix/${c.id}`, { method: 'POST', body: {} }));
          if (r) {
            say(box, t('Sent to her.'));
            openChat?.(r.conversationId);
          }
        }),
      );
      li.append(acts);
    } else if (c.conversationId) li.append(btn(t('Open the chat'), 'ghost small', () => openChat?.(c.conversationId)));
    list.append(li);
  }
  box.append(list);
}

// ---------------------------------------------------------------- from a picture (I8)

function readPicture(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error(t('Pick a PNG, JPEG or WebP picture.')));
    if (file.size > 10 * 1024 * 1024) return reject(new Error(t('That picture is too big (over 10 MB).')));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(t('Could not read the picture.')));
    r.readAsDataURL(file);
  });
}

async function pictureCard(box, p, live, openChat) {
  const [m, urls] = await Promise.all([api(`/visual/picture/${p.id}`), previews(p)]);
  box.replaceChildren(head(t('From a picture'), t('Give her a sketch, a whiteboard photo or a screenshot. She builds it as a working page or app screen, or changes a preview to look like it.')));
  let image = null;
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/webp';
  file.setAttribute('aria-label', t('The picture'));
  const thumb = el('img', 'vb-target');
  thumb.alt = t('The picture');
  thumb.hidden = true;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    image = await act(box, () => readPicture(f));
    thumb.hidden = !image;
    if (image) thumb.src = image;
  });
  const what = el('select');
  what.setAttribute('aria-label', t('Build it as'));
  for (const [v, label] of [['page', t('A web page')], ['screen', t('An app screen')]]) {
    const o = el('option', '', label);
    o.value = v;
    what.append(o);
  }
  const path = el('input');
  path.maxLength = 200;
  path.placeholder = t('She picks');
  path.setAttribute('aria-label', t('Where it goes'));
  const note = el('textarea');
  note.rows = 2;
  note.maxLength = 1500;
  note.setAttribute('aria-label', t('Anything to add'));
  const phone = el('input');
  phone.type = 'checkbox';
  phone.setAttribute('aria-label', t('Phone width'));
  box.append(
    row(t('The picture'), file, t('A PNG, JPEG or WebP picture up to 10 MB: a sketch, a photo of a whiteboard or a screenshot of an app you like.')),
    thumb,
    row(t('Build it as'), what, t("A web page, or a screen of the app in this project's own framework and language.")),
    row(t('Where it goes'), path, t('A path inside the project, like about.html or src/screens/Settings.tsx. Empty: she picks.')),
    row(t('Anything to add'), note, t('What the picture does not show: what the buttons do, where the data comes from, what to leave out.')),
  );
  const acts = el('div', 'bl-acts');
  acts.append(btn(t('Build it'), 'small', async () => {
    if (!image) return say(box, t('Add a picture first.'), true);
    const r = await act(box, () => api(`/visual/picture/${p.id}/page`, { method: 'POST', body: { image, what: what.value, path: path.value.trim(), note: note.value.trim() } }));
    if (r) {
      say(box, t('She is building it.'));
      openChat?.(r.conversationId);
    }
  }));
  if (urls.length) {
    const pick = previewPick(urls);
    acts.append(pick, row(t('Phone width'), phone, t('Compare at phone width (390 pixels) instead of desktop width.')), btn(t('Make it look like this'), 'ghost small', async () => {
      if (!image) return say(box, t('Add a picture first.'), true);
      say(box, t('Taking a screenshot…'));
      const r = await act(box, () => api(`/visual/picture/${p.id}/match`, { method: 'POST', body: { image, url: pick.value, phone: phone.checked, note: note.value.trim() } }));
      if (r) {
        say(box, t('She is changing it.'));
        openChat?.(r.conversationId);
      }
    }));
  }
  box.append(acts);
  if (!m.matches.length) return;
  box.append(el('h4', 'bl-sub', t('Earlier pictures')));
  const list = el('ul', 'bl-list vb-list');
  for (const x of m.matches) {
    const li = el('li', 'bl-item');
    const top = el('p', 'small');
    top.append(shot(x.target, t('The picture'), 'vb-mini'), ' ', x.kind === 'page' ? t('Built from it') : t('Look like this'));
    if (x.path) top.append(' ', raw(el('code', '', x.path)));
    const s = x.scores;
    if (s.length) top.append(' · ', el('span', 'bl-chip', s.length > 1 ? t('{a}% then {b}% alike', { a: s[0].score, b: s[s.length - 1].score }) : t('{n}% alike', { n: s[0].score })));
    li.append(top);
    const a = el('div', 'bl-acts');
    if (x.url || urls.length) {
      a.append(btn(t('Measure again'), 'small', async () => {
        say(box, t('Taking a screenshot…'));
        const r = await act(box, () => api(`/visual/picture/${p.id}/rescore/${x.id}`, { method: 'POST', body: { url: x.url ?? urls[0] } }));
        if (r && live()) await pictureCard(box, p, live, openChat);
      }));
    }
    if (x.conversationId) a.append(btn(t('Open the chat'), 'ghost small', () => openChat?.(x.conversationId)));
    li.append(a);
    list.append(li);
  }
  box.append(list);
}
