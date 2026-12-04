// T212 group G (docs/PLATFORMS_AND_LANGUAGES.md): platforms and languages in the web app, from
// /api/langs (src/routes/langs.ts):
//   Phone emulator (C10)   on the Build tab of phone projects: start a virtual phone (opt-in, capped,
//                          time-limited), stop it, install the newest APK; whether Tauri mobile is offered
//   Game checks (C18)      WoW addons: lint and tests; Godot: export a preset headless
//   Notebooks (C19)        kernels, run a notebook (capped), its charts, "Turn into an app"
//   Language packs (C17)   in the Toolchain card (web/platform.js calls renderLangPacks)
//   Settings → Projects & building → Debugging and profiling: the emulator switch and the limits.
// Everything the server sends is set as text, never as markup; names, files and code are marked raw.
import { serverText, t } from './naming.js';
import { showProjectCard } from './project-tabs.js';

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
function pick(label, options, value) {
  const s = el('select');
  s.setAttribute('aria-label', label);
  for (const [v, text] of options) {
    const o = el('option', '', text);
    o.value = v;
    o.selected = v === value;
    s.append(o);
  }
  return s;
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
async function act(box, fn, ok) {
  try {
    const r = await fn();
    if (ok) say(box, ok);
    return r;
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
/** The usual approval card's two buttons (the same card waits in the project's Shipping chat). */
function approvalBox(box, r, done) {
  const wrap = el('div', 'ship-approval');
  wrap.setAttribute('role', 'status');
  const line = el('p', 'small', t('Waiting for your OK. The same card is in the project’s Shipping chat.'));
  const acts = el('div', 'ship-acts');
  const decide = async (yes) => {
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      acts.replaceChildren();
      line.textContent = yes ? t('Running…') : t('Not done.');
      done();
    } catch (err) {
      line.textContent = err.message;
    }
  };
  if (r.approvalId) acts.append(btn(t('Allow'), 'small', () => decide(true)), btn(t('Deny'), 'ghost small', () => decide(false)));
  wrap.append(line, acts);
  box.append(wrap);
}
function lastLine(box, run) {
  if (!run) return;
  box.append(raw(el('p', `small ${run.ok ? '' : 'bl-bad'}`, `${t('Last run')} ${timeOf(run.at)}: ${run.line}`)));
}

// One read of /api/langs/<id> for the three cards of one Build tab.
let memo = null;
function langsOf(p) {
  if (!memo || memo.id !== p.id || Date.now() - memo.at > 3000) memo = { id: p.id, at: Date.now(), data: api(`/langs/${p.id}`) };
  return memo.data;
}
const fresh = () => {
  memo = null;
};

/** The three cards for web/build-loop.js (a card that does not fit the project removes itself). */
export const langCards = () => [phoneCard, gameCard, notebookCard];

// ---------------------------------------------------------------- phone emulator (C10)

const PHONE = ['expo', 'react-native', 'android', 'flutter', 'tauri'];
const EMU_WHY = () => ({
  off: t('The phone emulator is off. Turn it on in Settings → Projects & building → Debugging and profiling.'),
  sdk: t('The Android SDK is not on this server yet.'),
  emulator: t('The Android emulator is not in the SDK yet. Run this once on the server:'),
  avd: t('There is no virtual phone yet. Make one on the server:'),
  kvm: t('This server has no hardware acceleration (/dev/kvm), so an emulator would be far too slow. Use a real phone with USB debugging, or Expo Go.'),
  running: t('A virtual phone is running already.'),
});
function tauriLine(tm) {
  if (tm.ok) return t('Tauri mobile is offered here (WebKitGTK 4.1 is installed): the Android recipe is in Builds and installers.');
  if (tm.code === 'webkit40') return t('Tauri mobile is not offered here: this Linux has WebKitGTK 4.0 only. It needs WebKitGTK 4.1 (a newer Linux).');
  if (tm.code === 'missing') return t('Tauri mobile is not offered yet: WebKitGTK 4.1 is not installed. Install developer tools on the Toolchain card.');
  return t('Tauri mobile is only offered on a Linux server with WebKitGTK 4.1, not on this computer.');
}

async function phoneCard(box, p, live) {
  const data = await langsOf(p);
  if (!data.stacks.some((s) => PHONE.includes(s))) return box.remove();
  box.setAttribute('data-expert', '');
  const e = data.emulator;
  box.replaceChildren(head(t('Phone emulator'), t('A virtual Android phone on this server for this app. It is off until you turn it on in Settings, runs without a window, stops by itself at the time limit and uses at most the cores and memory set there. The Preview card shows its screen.')));
  box.append(el('p', 'small', t('Limit {m}, {c}, {mb} MB.', { m: e.minutes === 1 ? t('1 minute') : t('{n} minutes', { n: e.minutes }), c: e.cores === 1 ? t('1 core') : t('{n} cores', { n: e.cores }), mb: e.memoryMb })));
  if (e.running) {
    box.append(raw(el('p', 'small', t('Running: {avd}, stops by {time}.', { avd: e.running.avd, time: timeOf(e.running.endsAt) }))));
    const acts = el('div', 'bl-acts');
    acts.append(
      btn(t('Install the app on it'), 'small', async () => {
        const r = await act(box, () => api(`/langs/${p.id}/emulator/apk`, { method: 'POST', body: {} }));
        if (r) say(box, t('Installed {file}.', { file: r.installed }));
      }),
      btn(t('Stop'), 'ghost small', async () => {
        await act(box, () => api(`/langs/${p.id}/emulator/stop`, { method: 'POST', body: {} }));
        fresh();
        setTimeout(() => live() && void phoneCard(box, p, live), 800);
      }),
    );
    box.append(acts);
  } else if (e.code) {
    box.append(el('p', 'small', EMU_WHY()[e.code] ?? ''));
    if (e.code === 'emulator') box.append(el('pre', 'ship-pre', data.emulatorLines.sdk));
    if (e.code === 'avd') box.append(el('pre', 'ship-pre', data.emulatorLines.avd));
    if (e.code === 'sdk') box.append(doctorLine(t('The Toolchain card installs the Android SDK (Android Studio).')));
  } else {
    const avd = pick(t('Virtual phone'), e.avds.map((a) => [a, a]), e.avds[0]);
    const row = el('div', 'bl-acts');
    row.append(
      avd,
      btn(t('Start the virtual phone'), 'small', async () => {
        const r = await act(box, () => api(`/langs/${p.id}/emulator`, { method: 'POST', body: { avd: avd.value } }));
        if (!r) return;
        fresh();
        await phoneCard(box, p, live);
        say(box, t('Starting. It takes a minute or two to boot; the jobs strip shows it.'));
      }),
    );
    box.append(row);
  }
  if (data.stacks.includes('tauri')) box.append(el('p', 'muted small', tauriLine(data.tauriMobile)));
}

// ---------------------------------------------------------------- game checks (C18)

function findingList(findings) {
  const ul = el('ul', 'lg-findings');
  for (const f of findings.slice(0, 40)) {
    const li = el('li', f.level === 'error' ? 'lg-err' : 'lg-warn');
    li.append(el('span', `bl-chip ${f.level === 'error' ? 'bl-failed' : 'bl-warn'}`, f.level === 'error' ? t('error') : t('warning')), ' ', raw(el('code', '', `${f.file}:${f.line}`)), ' ', raw(el('span', '', f.message)));
    ul.append(li);
  }
  return ul;
}

async function gameCard(box, p, live) {
  const data = await langsOf(p);
  const g = data.game;
  if (!g.wow.length && !g.godot) return box.remove();
  box.replaceChildren(head(t('Game checks'), t('For WoW addons: the .toc checked, a Lua lint with the WoW API and the addon’s tests. For Godot: export a preset without a window. Each run has a time limit and a CPU cap.')));
  const out = el('div', 'lg-out');
  if (g.wow.length) {
    box.append(el('h4', 'lg-sub', t('WoW addon')));
    for (const a of g.wow) box.append(raw(el('p', 'small', `${a.title || a.name} · ${a.toc}${a.interface ? ` · Interface ${a.interface}` : ''}`)));
    const chips = el('p', 'small dl-adapters');
    for (const [k, name] of [['luacheck', 'luacheck'], ['lua', 'Lua'], ['busted', 'busted']]) chips.append(el('span', `bl-chip ${g.lua[k] ? 'bl-ok' : 'bl-warn'}`, `${name}: ${g.lua[k] ? t('ready') : t('not installed')}`), ' ');
    box.append(chips);
    if (!g.lua.luacheck || !g.lua.lua) box.append(doctorLine(t('Lua and luacheck are on the Toolchain card with their install lines.')));
    const acts = el('div', 'bl-acts');
    acts.append(
      btn(t('Lint the addon'), 'small', async () => {
        const r = await act(box, () => api(`/langs/${p.id}/wow/lint`, { method: 'POST', body: {} }));
        if (!r) return;
        out.replaceChildren(el('p', 'small', `${[r.lint.errors === 1 ? t('1 error') : t('{n} errors', { n: r.lint.errors }), r.lint.warnings === 1 ? t('1 warning') : t('{n} warnings', { n: r.lint.warnings })].join(', ')} (${r.lint.tool}).`), findingList(r.lint.findings));
        if (r.lint.tool !== 'luacheck') out.append(el('p', 'muted small', t('Install luacheck for the full lint. Without it, only the syntax and leaked globals are checked.')));
      }),
      btn(t('Run the tests'), 'small', async () => {
        const r = await act(box, () => api(`/langs/${p.id}/wow/test`, { method: 'POST', body: {} }));
        if (!r) return;
        const ul = el('ul', 'lg-findings');
        for (const f of r.test.failures) ul.append(raw(el('li', 'lg-err', `${f.name}${f.detail ? `: ${f.detail}` : ''}`)));
        out.replaceChildren(el('p', `small ${r.test.failed ? 'bl-bad' : ''}`, t('{p} passed, {f} failed.', { p: r.test.passed, f: r.test.failed })), ul);
      }),
    );
    box.append(acts);
    lastLine(box, data.last['wow-lint']);
    lastLine(box, data.last['wow-test']);
  }
  if (g.godot) {
    box.append(el('h4', 'lg-sub', t('Godot game')));
    box.append(raw(el('p', 'small', `${g.godot.name} · Godot ${g.godot.major}`)));
    if (!g.godot.installed) box.append(doctorLine(t('Godot is not installed on this server. The Toolchain card has the steps.')));
    if (!g.godot.presets.length) box.append(el('p', 'muted small', t('No export presets yet. Add one in the Godot editor (Project → Export).')));
    else {
      const preset = pick(t('Export preset'), g.godot.presets.map((x) => [x.name, `${x.name} (${x.platform})`]), g.godot.presets[0].name);
      const dbg = el('input');
      dbg.type = 'checkbox';
      const dl = el('label', 'bl-check');
      dl.append(dbg, ' ', t('Debug build'));
      const row = el('div', 'bl-acts');
      row.append(
        preset,
        dl,
        btn(t('Export'), 'small', async () => {
          const r = await act(box, () => api(`/langs/${p.id}/godot/export`, { method: 'POST', body: { preset: preset.value, debug: dbg.checked } }));
          if (r) say(box, t('Exporting to {file} in the background. The jobs strip shows it.', { file: r.out }));
        }),
      );
      box.append(row);
    }
    lastLine(box, data.last['godot-export']);
  }
  box.append(out);
}

// ---------------------------------------------------------------- notebooks (C19)

async function notebookCard(box, p, live) {
  const data = await langsOf(p);
  const nb = data.notebooks;
  if (!nb.files.length && !data.stacks.includes('notebook')) return box.remove();
  box.replaceChildren(head(t('Notebooks and charts'), t('Run the project’s Jupyter notebooks on this server. A run has a time limit and uses at most the cores set in Settings (2 by default). The charts the notebook draws show here, and "Turn into an app" makes a small web app from it.')));
  const k = nb.kernels;
  if (!k.jupyter) {
    box.append(el('p', 'small', k.python ? t('Jupyter is not installed here yet. A private copy can go in the data folder (with pandas and matplotlib), after your OK.') : t('Python is not installed here. Install the Python language pack on the Toolchain card first.')));
    if (k.python)
      box.append(
        btn(t('Install Jupyter'), 'small', async () => {
          const r = await act(box, () => api(`/langs/${p.id}/jupyter`, { method: 'POST', body: {} }));
          if (r) approvalBox(box, r, () => setTimeout(() => (fresh(), live() && void notebookCard(box, p, live)), 4000));
        }),
      );
  } else box.append(el('p', 'small', t('Jupyter ({where}). Kernels: {list}. Limit {m}, {c}.', { where: k.where === 'own' ? t('private copy') : t('system copy'), list: k.kernels.map((x) => x.display).join(', ') || t('none'), m: k.minutes === 1 ? t('1 minute') : t('{n} minutes', { n: k.minutes }), c: k.cores === 1 ? t('1 core') : t('{n} cores', { n: k.cores }) })));
  if (!nb.files.length) {
    box.append(el('p', 'muted small', t('No notebooks in this project yet. The data analysis starter has one with charts.')));
    return;
  }
  const file = pick(t('Notebook to run'), nb.files.map((f) => [f, f]), nb.files[0]);
  raw(file);
  const kernel = pick(t('Kernel to use'), [['', t('Its own kernel')], ...k.kernels.map((x) => [x.name, x.display])], '');
  const out = el('div', 'lg-out');
  const show = async () => {
    const r = await act(box, () => api(`/langs/${p.id}/notebooks/view?file=${encodeURIComponent(file.value)}`));
    if (!r) return;
    const v = r.notebook;
    out.replaceChildren(el('p', 'small', `${[v.cells === 1 ? t('1 cell') : t('{n} cells', { n: v.cells }), v.charts.length === 1 ? t('1 chart') : t('{n} charts', { n: v.charts.length })].join(', ')}.`));
    for (const e of v.errors) out.append(raw(el('p', 'small bl-bad', `${t('Cell {n}', { n: e.cell })}: ${e.text}`)));
    const grid = el('div', 'lg-charts');
    for (const c of v.charts) {
      const img = el('img', 'lg-chart');
      img.src = c.url;
      img.alt = t('Chart from cell {n}', { n: c.cell });
      grid.append(img);
    }
    out.append(grid);
  };
  const row = el('div', 'bl-acts');
  row.append(
    file,
    kernel,
    btn(t('Run it'), 'small', async () => {
      const r = await act(box, () => api(`/langs/${p.id}/notebooks/run`, { method: 'POST', body: { file: file.value, ...(kernel.value ? { kernel: kernel.value } : {}) } }));
      if (r) say(box, t('Running in the background. The jobs strip shows it; press Show the charts when it ends.'));
    }),
    btn(t('Show the charts'), 'ghost small', show),
    btn(t('Turn into an app'), 'ghost small', async () => {
      const r = await act(box, () => api(`/langs/${p.id}/notebooks/app`, { method: 'POST', body: { file: file.value } }));
      if (r) {
        out.replaceChildren(el('p', 'small', t('Made a Streamlit app:')), raw(el('pre', 'ship-pre', `${r.app.files.join('\n')}\n\nstreamlit run ${r.app.folder}/app.py`)));
      }
    }),
  );
  if (!k.jupyter) row.querySelectorAll('button')[0].disabled = true;
  box.append(row);
  lastLine(box, data.last.notebook);
  box.append(out);
}

// ---------------------------------------------------------------- language packs (C17), in the Toolchain card

const PSTATE = () => ({ ok: t('Ready'), missing: t('Missing'), old: t('Too old'), installing: t('Installing') });

/** "Install it for me" on a toolchain line a language pack brings (a Linux server with the root helper). */
export async function installLangPack(pid, pack, spot, reload) {
  try {
    const r = await api(`/langs/${pid}/packs`, { method: 'POST', body: { packs: [pack] } });
    spot.replaceChildren();
    approvalBox(spot, r, () => setTimeout(reload, 1500));
  } catch (err) {
    spot.replaceChildren(el('p', 'small bl-bad', err.message));
  }
}

/** The Language packs list under the developer tools (web/platform.js renderToolchain). */
export function renderLangPacks(box, v, pid, reload) {
  const wrap = el('div', 'plf-devtools lg-packs');
  const top = el('div', 'ship-row');
  top.append(el('strong', '', t('Language packs')), tip(t('Go, Java, Kotlin, PHP and Python for code projects, installed the way the .NET and Rust tools are: on a Linux server in the background, here with the program installer. Each install shows the usual approval card first. Swift is not offered (it needs a Mac).')));
  wrap.append(top);
  const list = el('ul', 'ship-list');
  const want = [];
  for (const x of v.packs) {
    const li = el('li', 'ship-item ship-row');
    const box = el('input');
    box.type = 'checkbox';
    box.disabled = x.state === 'ok' || x.state === 'installing';
    box.setAttribute('aria-label', x.name);
    box.addEventListener('change', () => {
      if (box.checked) want.push(x.id);
      else want.splice(want.indexOf(x.id), 1);
    });
    li.append(box, el('span', '', x.name), el('span', `ship-chip ${x.state === 'ok' ? 'ship-ok' : x.state === 'installing' ? '' : 'ship-failed'}`, PSTATE()[x.state] ?? x.state));
    if (x.version) li.append(el('span', 'muted small', x.version));
    if (x.lsp) li.append(el('span', 'muted small', x.lsp.found ? t('language server ready') : t('no language server')));
    if (x.note) li.append(raw(el('span', 'muted small', x.note)));
    list.append(li);
  }
  wrap.append(list);
  if (v.how === 'manual') {
    if (v.lines?.length) wrap.append(el('p', 'small', t('Installed by hand here (Docker, or a run without the root helper):')), el('pre', 'ship-pre', v.lines.join('\n')));
  } else if (v.packs.some((x) => x.state !== 'ok' && x.state !== 'installing')) {
    const n = el('p', 'muted small');
    n.setAttribute('role', 'status');
    wrap.append(
      btn(t('Install the ticked packs'), 'small', async () => {
        if (!want.length) {
          n.textContent = t('Tick the packs to install first.');
          return;
        }
        try {
          const r = await api(`/langs/${pid}/packs`, { method: 'POST', body: { packs: want } });
          approvalBox(wrap, r, () => setTimeout(reload, 1500));
        } catch (err) {
          n.textContent = err.message;
        }
      }),
      n,
    );
  }
  box.append(wrap);
}

// ---------------------------------------------------------------- Settings → Debugging and profiling

/** The emulator switch and the limits (the section under the debugging limits). */
export async function loadLangSettings() {
  const box = document.querySelector('#lg-limits');
  if (!box) return;
  let cur;
  try {
    cur = await api('/langs/limits');
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  const note = document.querySelector('#lg-limits-say');
  const save = async (k, value, i, back) => {
    try {
      const next = await api('/langs/limits', { method: 'PUT', body: { [k]: value } });
      cur = next;
      if (note) note.textContent = t('Saved.');
      return next;
    } catch (err) {
      if (note) note.textContent = err.message;
      back(i);
      return undefined;
    }
  };
  const on = document.querySelector('#lg-emulator');
  if (on) {
    on.checked = cur.emulator === true;
    on.onchange = () => void save('emulator', on.checked, on, (i) => (i.checked = cur.emulator === true));
  }
  for (const k of ['emulatorMinutes', 'emulatorMemoryMb', 'kernelMinutes', 'buildMinutes', 'cores']) {
    const i = document.querySelector(`#lg-${k}`);
    if (!i) continue;
    i.value = String(cur[k]);
    i.onchange = async () => {
      const next = await save(k, Number(i.value), i, (x) => (x.value = String(cur[k])));
      if (next) i.value = String(next[k]);
    };
  }
}
