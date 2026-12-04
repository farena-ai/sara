// T212 group A (owner, 2026-12-04; docs/DEV_LOOP.md): the dev loop on the project's Build tab, drawn by
// web/build-loop.js next to its own cards, from /api/devloop/<project id> (src/routes/devloop.ts):
//   Debugger (C2)        start a program with breakpoints, step, read variables, evaluate, stop
//   What breaks (C3)     where a name is used and what may break if it changes, and the tests to run
//   Profiles (C9)        CPU and memory profiles, a flame graph, "Make this faster" with before and after
// and the Settings page Projects & building → Debugging and profiling (the limits). Everything the
// server sends is set as text, never as markup; her words, names and code are marked raw. The
// debugger and the profiles are developer panels: they carry data-expert (hidden in the Simple view).
import { serverText, t } from './naming.js';
import { showProjectCard } from './project-tabs.js';

const SVG = 'http://www.w3.org/2000/svg';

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
function field(label, input, tipText) {
  const l = el('label', 'dl-field');
  l.append(el('span', 'small', label));
  if (tipText) l.append(' ', tip(tipText));
  l.append(input);
  return l;
}
function input(placeholder, o = {}) {
  const i = el('input', o.cls ?? '');
  i.type = o.type ?? 'text';
  if (placeholder) i.placeholder = placeholder;
  i.setAttribute('aria-label', o.label ?? placeholder);
  i.spellcheck = false;
  i.autocomplete = 'off';
  if (o.value !== undefined) i.value = String(o.value);
  return i;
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
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
function doctorLine(text) {
  const p = el('p', 'small bl-doctor', text);
  const go = el('button', 'ghost small', t('Open the toolchain'));
  go.type = 'button';
  go.addEventListener('click', () => void showProjectCard('#phm-platform .plf-toolchain', 'build'));
  p.append(' ', go);
  return p;
}

/** The three cards for web/build-loop.js (each draws itself into its box). */
export const devLoopCards = () => [debugCard, impactCard, profileCard];

// ---------------------------------------------------------------- debugger (C2)

const DSTATE = () => ({ starting: t('Starting'), running: t('Running'), paused: t('Paused'), ended: t('Ended') });

function varList(vars) {
  const ul = el('ul', 'dl-vars');
  for (const v of vars) {
    const li = el('li', '');
    if (v.children?.length) {
      const d = el('details', '');
      const s = el('summary', '');
      s.append(raw(el('code', 'dl-var', `${v.name} = ${v.value}`)));
      d.append(s, varList(v.children));
      li.append(d);
    } else li.append(raw(el('code', 'dl-var', `${v.name} = ${v.value}`)), v.type ? el('span', 'muted small', ` ${v.type}`) : '');
    ul.append(li);
  }
  return ul;
}

async function debugCard(box, p, live) {
  box.setAttribute('data-expert', '');
  const data = await api(`/devloop/${p.id}`);
  draw(box, p, live, data.debug);
}

function draw(box, p, live, d) {
  box.replaceChildren(head(t('Debugger'), t('Run a program of this project with breakpoints, step through it and read its variables. It stops by itself at the time limit and uses at most the cores set in Settings → Projects & building → Debugging and profiling.')));
  if (!d) {
    box.append(el('p', 'muted small', t('This project has no workspace yet, so there is no code to debug.')));
    return;
  }
  const chips = el('p', 'small dl-adapters');
  for (const a of d.adapters) chips.append(el('span', `bl-chip ${a.found ? 'bl-ok' : 'bl-warn'}`, `${a.name}: ${a.found ? t('ready') : t('not installed')}`), ' ');
  box.append(chips);
  if (d.adapters.some((a) => !a.found)) box.append(doctorLine(t('A debugger that is not installed can be added from the Toolchain card.')));
  const s = d.session;
  const on = s && s.state !== 'ended';
  if (!on) {
    const program = input(t('Program, e.g. src/index.js'), { value: s?.program ?? '', label: t('Program') });
    const args = input(t('Arguments (optional)'), { value: s?.args?.join(' ') ?? '', label: t('Arguments') });
    const bps = el('textarea', 'dl-bps');
    bps.rows = 3;
    bps.placeholder = t('One breakpoint per line, file:line, e.g. src/cart.js:42');
    bps.setAttribute('aria-label', t('Breakpoints'));
    bps.value = (s?.breakpoints ?? []).map((b) => `${b.file}:${b.line}`).join('\n');
    const form = el('div', 'bl-form');
    form.append(
      field(t('Program'), program, t('A file in the workspace: a .js or .ts file for node, a .py file for Python, the built .dll for .NET or the built program in target/debug for Rust.')),
      field(t('Arguments'), args),
      field(t('Breakpoints'), bps, t('Where it stops: a file of the workspace and a line number, one per line. It runs to the first one and shows the variables there.')),
      btn(t('Start debugging'), 'small', async () => {
        const breakpoints = bps.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
          const m = /^(.+):(\d+)$/.exec(l);
          return m ? { file: m[1], line: Number(m[2]) } : null;
        }).filter(Boolean);
        say(box, t('Starting…'));
        const r = await act(box, () => api(`/devloop/${p.id}/debug`, { method: 'POST', body: { program: program.value, args: args.value, breakpoints } }));
        if (r) draw(box, p, live, { ...d, session: r.session });
      }),
    );
    box.append(form);
    if (s?.state === 'ended') box.append(el('p', 'muted small', t('Last session: {why}', { why: s.ended })));
    if (s?.output?.trim()) box.append(raw(el('pre', 'bl-pre', s.output.trim().split('\n').slice(-20).join('\n'))));
    return;
  }
  const top = el('p', 'bl-run-top');
  top.append(raw(el('strong', '', s.program)), ' ', el('span', `bl-chip ${s.state === 'paused' ? 'bl-review' : ''}`, DSTATE()[s.state] ?? s.state));
  if (s.state === 'paused' && s.reason) top.append(' ', el('span', 'muted small', s.reason));
  top.append(' ', el('span', 'muted small', t('Stops by itself at {time}', { time: timeOf(s.endsAt) })));
  box.append(top);
  const step = (action, body = {}) => async () => {
    say(box, t('Working…'));
    const r = await act(box, () => api(`/devloop/${p.id}/debug/${action}`, { method: 'POST', body }));
    if (r) draw(box, p, live, { ...d, session: r.session });
  };
  const acts = el('div', 'bl-acts');
  if (s.state === 'paused') acts.append(btn(t('Continue'), 'small', step('continue')), btn(t('Step over'), 'ghost small', step('next')), btn(t('Step in'), 'ghost small', step('stepIn')), btn(t('Step out'), 'ghost small', step('stepOut')));
  if (s.state === 'running') acts.append(btn(t('Pause'), 'ghost small', step('pause')), btn(t('Refresh'), 'ghost small', async () => draw(box, p, live, (await api(`/devloop/${p.id}`)).debug)));
  acts.append(btn(t('Stop'), 'ghost small', step('stop')));
  box.append(acts);
  if (s.frames.length) {
    box.append(el('h4', 'bl-sub', t('Stack')));
    const ol = el('ol', 'dl-frames');
    for (const f of s.frames.slice(0, 12)) {
      const li = el('li', f.index === s.frame ? 'dl-frame-on' : '');
      const b = el('button', 'linkish small', `${f.name} ${f.file ? `${f.file}:${f.line}` : ''}`);
      b.type = 'button';
      raw(b);
      b.addEventListener('click', step('variables', { frame: f.index }));
      li.append(b);
      ol.append(li);
    }
    box.append(ol);
  }
  if (s.variables.length) box.append(el('h4', 'bl-sub', t('Variables')), varList(s.variables));
  if (s.state === 'paused') {
    const expr = input(t('Expression, e.g. cart.items.length'), { label: t('Expression') });
    const row = el('div', 'bl-acts');
    row.append(expr, btn(t('Evaluate'), 'ghost small', step('evaluate', { get expression() { return expr.value; } })));
    box.append(row);
    if (s.evaluated) box.append(raw(el('pre', 'bl-pre', `${s.evaluated.expression} = ${s.evaluated.value}`)));
  }
  if (s.output?.trim()) {
    const det = el('details', '');
    det.append(el('summary', '', t('Program output')), raw(el('pre', 'bl-pre', s.output.trim().split('\n').slice(-30).join('\n'))));
    box.append(det);
  }
}

// ---------------------------------------------------------------- what breaks (C3)

const RISK = () => ({ none: t('nothing found'), low: t('low'), medium: t('medium'), high: t('high') });

async function impactCard(box, p) {
  box.replaceChildren(head(t('What breaks if I change it'), t('Type a function, class or variable name. You see where it is defined, every place that uses it, the files that may break because they import those, and the tests to run after the change.')));
  if (!p.workspace) {
    box.append(el('p', 'muted small', t('This project has no workspace yet, so there is no code to search.')));
    return;
  }
  // What it is found with depends on the file (a language server runs only for some), so each answer says.
  const engineOf = (e) => (e === 'lsp' ? t('language server') : e === 'tree-sitter' ? 'tree-sitter' : t('code map'));
  const name = input(t('Name, e.g. addToCart'), { label: t('Name') });
  const out = el('div', 'dl-impact');
  const go = btn(t('Look'), 'small', async () => {
    const q = name.value.trim();
    if (!q) return;
    out.replaceChildren(el('p', 'muted small', t('Looking…')));
    const r = await act(box, () => api(`/devloop/${p.id}/impact?symbol=${encodeURIComponent(q)}`));
    if (!r) return out.replaceChildren();
    out.replaceChildren(el('p', 'small', t('Risk of a change: {risk}', { risk: RISK()[r.risk] ?? r.risk })), raw(el('p', 'small', r.why)), el('p', 'muted small', t('Found with: {engine}', { engine: engineOf(r.engine) })));
    if (r.partial) out.append(el('p', 'muted small', t('The code map is still being built, so this may be incomplete.')));
    const list = (title, items) => {
      if (!items.length) return;
      const ul = el('ul', 'bl-list dl-hits');
      for (const x of items.slice(0, 40)) ul.append(raw(el('li', 'small', x)));
      out.append(el('h4', 'bl-sub', title), ul);
    };
    list(t('Defined'), r.defs.map((d) => `${d.path}:${d.line} (${d.kind})`));
    list(t('Used'), r.uses.map((u) => `${u.path}:${u.line}  ${u.text}`));
    list(t('May break too'), r.indirect);
    list(t('Tests to run'), r.tests);
  });
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go.click();
  });
  const row = el('div', 'bl-acts');
  row.append(name, go);
  box.append(row, out);
}

// ---------------------------------------------------------------- profiles (C9)

const PKIND = () => [['node-cpu', t('node: CPU')], ['node-heap', t('node: memory')], ['dotnet-trace', t('.NET: CPU (dotnet-trace)')], ['dotnet-counters', t('.NET: counters (dotnet-counters)')], ['perf', t('Rust or native: CPU (perf)')]];
const PSTATE = () => ({ waiting: t('Waiting'), running: t('Running'), done: t('Done'), failed: t('Failed') });
const samplesWord = (n) => (n === 1 ? t('1 sample') : t('{n} samples', { n }));
const fmt = (v, unit) => (v === null || v === undefined ? '?' : unit === 'bytes' ? (v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${(v / 1024).toFixed(1)} KB`) : unit === 'samples' ? samplesWord(Math.round(v)) : `${Number(v).toFixed(1)} ms`);

/** An icicle flame graph (the whole at the top, what it calls below), as SVG rectangles. */
export function flameSvg(root, unit) {
  const W = 1000;
  const H = 18;
  let depth = 0;
  const rects = [];
  const walk = (n, x, w, d) => {
    depth = Math.max(depth, d);
    rects.push({ n, x, w, d });
    let at = x;
    for (const c of n.c ?? []) {
      const cw = n.v ? (c.v / n.v) * w : 0;
      if (cw >= 0.5) walk(c, at, cw, d + 1);
      at += cw;
    }
  };
  walk(root, 0, W, 0);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${(depth + 1) * H}`);
  svg.setAttribute('class', 'dl-flame');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Flame graph'));
  for (const r of rects) {
    const g = document.createElementNS(SVG, 'g');
    const rect = document.createElementNS(SVG, 'rect');
    rect.setAttribute('x', String(r.x));
    rect.setAttribute('y', String(r.d * H));
    rect.setAttribute('width', String(Math.max(0.5, r.w - 0.5)));
    rect.setAttribute('height', String(H - 1));
    rect.setAttribute('class', `dl-fl dl-fl-${r.d % 4}`);
    const title = document.createElementNS(SVG, 'title');
    title.textContent = `${r.n.n}: ${fmt(r.n.v, unit)} (${t('own')}: ${fmt(r.n.s, unit)})`;
    g.append(title, rect);
    if (r.w > 60) {
      const text = document.createElementNS(SVG, 'text');
      text.setAttribute('x', String(r.x + 4));
      text.setAttribute('y', String(r.d * H + 13));
      text.setAttribute('class', 'dl-fl-t');
      const max = Math.floor(r.w / 7);
      text.textContent = r.n.n.length > max ? `${r.n.n.slice(0, Math.max(1, max - 1))}…` : r.n.n;
      g.append(text);
    }
    svg.append(g);
  }
  return raw(svg);
}

async function profileCard(box, p, live) {
  box.setAttribute('data-expert', '');
  const data = await api(`/devloop/${p.id}`);
  box.replaceChildren(head(t('Profiles'), t('See where the time or memory goes: a CPU or memory profile of a program, drawn as a flame graph. "Make this faster" lets her change the code and runs the same profile again, so you see before and after.')));
  if (!p.workspace) {
    box.append(el('p', 'muted small', t('This project has no workspace yet, so there is no code to profile.')));
    return;
  }
  const kind = el('select');
  kind.setAttribute('aria-label', t('Kind of profile'));
  for (const [v, label] of PKIND()) {
    const o = el('option', '', label);
    o.value = v;
    kind.append(o);
  }
  const target = input(t('What to run, e.g. bench/sort.js'), { label: t('What to run') });
  const form = el('div', 'bl-form');
  form.append(
    field(t('Kind of profile'), kind),
    field(t('What to run'), target, t('For node, a file of the workspace and its arguments. For .NET and perf, the command, for example "dotnet run -c Release" or target/release/app.')),
    btn(t('Profile it'), 'small', async () => {
      const r = await act(box, () => api(`/devloop/${p.id}/profiles`, { method: 'POST', body: { kind: kind.value, target: target.value } }));
      if (r) await profileCard(box, p, live);
    }),
  );
  box.append(form);
  const list = el('ul', 'bl-list');
  for (const x of data.profiles) {
    const li = el('li', 'bl-item');
    const top = el('div', 'bl-run-top');
    top.append(raw(el('strong', 'bl-title', x.label)), ' ', el('span', `bl-chip ${x.state === 'done' ? 'bl-ok' : x.state === 'failed' ? 'bl-failed' : ''}`, PSTATE()[x.state] ?? x.state), ' ', el('span', 'muted small', x.kind));
    if (x.state === 'done' && x.total !== null) top.append(' ', el('span', 'small', fmt(x.total, x.unit)));
    li.append(top);
    if (x.error) li.append(raw(el('p', 'small bl-notes', x.error)));
    const spot = el('div', '');
    const acts = el('div', 'bl-acts');
    if (x.state === 'done') {
      acts.append(
        btn(t('Show'), 'ghost small', async () => {
          const r = await act(box, () => api(`/devloop/${p.id}/profiles/${x.id}`));
          if (r) showProfile(spot, r);
        }),
        btn(t('Make this faster'), 'small', async () => {
          if (!confirm(t('She changes the code to make it faster, runs the tests, then profiles it again. Go ahead?'))) return;
          const r = await act(box, () => api(`/devloop/${p.id}/profiles/${x.id}/faster`, { method: 'POST', body: {} }));
          if (r) say(box, t('She is on it in the project’s profiles chat. The after profile shows here when it is done.'));
        }),
      );
    }
    li.append(acts, spot);
    list.append(li);
  }
  box.append(el('h4', 'bl-sub', t('Runs')), data.profiles.length ? list : el('p', 'muted small', t('No profiles yet.')));
  if (data.profiles.some((x) => x.state === 'running' || x.state === 'waiting')) setTimeout(() => live() && void profileCard(box, p, live).catch(() => undefined), 4000);
}

function showProfile(spot, r) {
  const x = r.profile;
  spot.replaceChildren();
  if (r.compare) {
    const c = r.compare;
    const better = c.total.change < 0;
    spot.append(el('p', `small dl-cmp ${better ? 'bl-ok' : 'bl-warn'}`, t('Before {before}, after {after} ({change}%)', { before: fmt(c.total.before, x.unit), after: fmt(c.total.after, x.unit), change: `${c.total.change > 0 ? '+' : ''}${c.total.change}` })));
    const tbl = el('table', 'dl-table');
    const hr = el('tr', '');
    for (const h of [t('Function'), t('Before'), t('After')]) hr.append(el('th', '', h));
    tbl.append(hr);
    for (const s of c.spots.slice(0, 8)) {
      const tr = el('tr', '');
      tr.append(raw(el('td', '', s.name)), el('td', '', fmt(s.before, x.unit)), el('td', '', fmt(s.after, x.unit)));
      tbl.append(tr);
    }
    spot.append(tbl);
  }
  if (x.flame) spot.append(flameSvg(x.flame, x.unit));
  if (x.top.length) {
    const ol = el('ol', 'small dl-top');
    for (const h of x.top.slice(0, 10)) ol.append(raw(el('li', '', `${h.name}: ${fmt(h.self, x.unit)}`)));
    spot.append(el('h4', 'bl-sub', t('Hottest functions')), ol);
  }
  if (x.counters.length) {
    const ul = el('ul', 'small dl-top');
    for (const c of x.counters.slice(0, 12)) ul.append(raw(el('li', '', `${c.name}: ${c.avg} / ${c.max}`)));
    spot.append(el('h4', 'bl-sub', t('Counters (average / highest)')), ul);
  }
}

// ---------------------------------------------------------------- Settings: Debugging and profiling

/** Settings → Projects & building → Debugging and profiling: the four limits. */
export async function loadDevLoopSettings() {
  const box = document.querySelector('#dl-limits');
  if (!box) return;
  let cur;
  try {
    cur = await api('/devloop/limits');
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  const note = document.querySelector('#dl-limits-say');
  for (const k of ['debugMinutes', 'profileMinutes', 'cores', 'testFirstRounds']) {
    const i = document.querySelector(`#dl-${k}`);
    if (!i) continue;
    i.value = String(cur[k]);
    i.onchange = async () => {
      try {
        const next = await api('/devloop/limits', { method: 'PUT', body: { [k]: Number(i.value) } });
        i.value = String(next[k]);
        if (note) note.textContent = t('Saved.');
      } catch (err) {
        if (note) note.textContent = err.message;
        i.value = String(cur[k]);
      }
    };
  }
}
