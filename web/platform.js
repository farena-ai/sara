// T208 D: platforms and foundations on the project page (src/platform/*.ts, /api/platform). Seven
// cards under the project's home: the toolchain doctor, builds and installers, the design system,
// data and API, secrets, app stores, and importing another existing project. Installs go through the
// usual program card (web/prereqs.js installProgram); a build on another computer waits for the
// owner's OK (Allow / Deny here, the same card in the project's Shipping chat). Secret values are
// typed here and never shown again. Everything the server sends is set as text, never as markup.
import { serverText, t } from './naming.js';
import { renderInfraPanels } from './infra.js';
// T212 group G (C17): the language packs list and its one-pack install (web/langs.js).
import { renderLangPacks as lgRenderPacks, installLangPack as lgInstallPack } from './langs.js';

const enc = encodeURIComponent;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    void onClick(b, e);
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
function field(label, control, tipText) {
  const l = el('label', 'ship-field');
  l.append(label, ' ', control);
  if (tipText) l.append(' ', tip(tipText));
  return l;
}
function input(value, o = {}) {
  const i = el('input');
  i.value = value ?? '';
  if (o.placeholder) i.placeholder = o.placeholder;
  if (o.type) i.type = o.type;
  if (o.max) i.maxLength = o.max;
  i.autocomplete = o.autocomplete ?? 'off';
  i.spellcheck = false;
  return i;
}
function area(value, o = {}) {
  const a = el('textarea', o.cls ?? 'ship-notes');
  a.value = value ?? '';
  a.rows = o.rows ?? 3;
  if (o.max) a.maxLength = o.max;
  if (o.placeholder) a.placeholder = o.placeholder;
  a.spellcheck = o.spell ?? false;
  return a;
}
function select(options, value) {
  const s = el('select');
  for (const [v, label] of options) {
    const o = el('option', '', label);
    o.value = String(v);
    if (String(v) === String(value)) o.selected = true;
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
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const readPicture = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error(t('Could not read that picture.')));
    r.readAsDataURL(file);
  });

/** A card with a heading and a tip; collapsible (closed by default except the first). */
function card(host, title, tipText, open = false) {
  const d = el('details', 'phm-card plf-card');
  d.open = open;
  const s = el('summary', 'plf-sum');
  s.append(el('span', 'plf-title', title), ' ', tip(tipText));
  const body = el('div', 'plf-body');
  d.append(s, body);
  host.append(d);
  return body;
}
/** A line under a button for its result or error. */
function note(box) {
  const p = el('p', 'small muted plf-note');
  p.setAttribute('role', 'status');
  box.append(p);
  return {
    ok: (text) => {
      p.classList.remove('error');
      p.textContent = text;
    },
    err: (err) => {
      p.classList.add('error');
      p.textContent = err?.message ?? String(err);
    },
  };
}
const busy = async (b, fn) => {
  b.disabled = true;
  try {
    return await fn();
  } finally {
    b.disabled = false;
  }
};

const STATE = {
  ok: () => t('Ready'),
  missing: () => t('Missing'),
  old: () => t('Too old'),
  unchecked: () => t('Not checked'),
  project: () => t('In the project'),
};
const BUILD_STATUS = {
  waiting: () => t('Waiting for your OK'),
  running: () => t('Running'),
  ok: () => t('Done'),
  failed: () => t('Failed'),
  stopped: () => t('Stopped'),
  declined: () => t('Not done'),
};
const TARGET = { windows: () => t('Windows'), mac: () => t('Mac'), linux: () => t('Linux'), android: () => t('Android'), ios: () => 'iOS', web: () => t('Web') };
const COLOR = {
  primary: () => t('Primary'),
  secondary: () => t('Secondary'),
  accent: () => t('Accent'),
  background: () => t('Background'),
  surface: () => t('Surface'),
  text: () => t('Text'),
  muted: () => t('Muted text'),
  success: () => t('Success'),
  warning: () => t('Warning'),
  danger: () => t('Danger'),
};
const CHECK = {
  'listing-play': () => t('Play listing text (title, short and full description)'),
  'listing-apple': () => t('App Store text (name, description, keywords)'),
  'privacy-url': () => t('A privacy policy address (https)'),
  'support-url': () => t('A support address (https)'),
  'privacy-answers': () => t('The privacy answers confirmed in the brief'),
  'shots-play': () => t('At least 2 phone screenshots for Play'),
  'shots-apple': () => t('At least 2 iPhone screenshots'),
  icon: () => t('An app icon'),
  version: () => t('A version number'),
  'signed-build': () => t('A signed release build (your keystore or your Apple certificate)'),
  accounts: () => t('Your Google Play Console and App Store Connect accounts'),
  'content-rating': () => t('The content rating questions (you answer them in each store)'),
  submit: () => t('Submitting for review (you do it in each store)'),
};
const LISTING = [
  ['playTitle', () => t('Play title')],
  ['playShort', () => t('Play short description')],
  ['playFull', () => t('Play full description')],
  ['appleName', () => t('App Store name')],
  ['appleSubtitle', () => t('App Store subtitle')],
  ['applePromo', () => t('App Store promotional text')],
  ['appleKeywords', () => t('App Store keywords')],
  ['appleDescription', () => t('App Store description')],
  ['whatsNew', () => t('What is new in this version')],
];
const SIZE = {
  'play-phone': () => t('Play phone (1080 x 1920)'),
  'play-tablet': () => t('Play tablet (1600 x 2560)'),
  'ios-6.9': () => t('iPhone 6.9 inch (1320 x 2868)'),
  'ios-6.5': () => t('iPhone 6.5 inch (1242 x 2688)'),
  'ipad-13': () => t('iPad 13 inch (2064 x 2752)'),
};

/**
 * The platform cards of one project, in `host`. A household member or the demo gets a 403 from the
 * routes and sees nothing.
 */
export async function renderPlatformPanels(host, project, o = {}) {
  if (!host || !project) return;
  // T209 E: `o.ship` (the Ship tab) takes builds and installers and the app stores; without it all stay in `host`.
  const ship = o.ship ?? host;
  host.replaceChildren();
  if (ship !== host) ship.replaceChildren();
  let v;
  try {
    v = await api(`/platform/${project.id}`);
  } catch {
    return;
  }
  host.append(el('h3', 'phm-ship-h', t('Platforms and foundations')));
  if (ship !== host) ship.append(el('h3', 'phm-ship-h', t('Builds and app stores')));
  const reload = () => void renderPlatformPanels(host, project, o);
  const pid = project.id;
  renderToolchain(host, v, reload);
  renderBuilds(ship, v, pid, reload);
  renderDesign(host, v, pid);
  renderData(host, v, pid);
  renderSecrets(host, v, pid);
  renderStores(ship, v, pid);
  if (v.project.hasCode) {
    renderHealth(host, v, pid); // T212 B (C20)
    renderApiDocs(host, pid); // T212 B (C14)
  }
  renderImport(host);
  // T212 C7, C8, C12: databases, the API workbench and infrastructure (web/infra.js).
  await renderInfraPanels(host, project);
}

// ------------------------------------------------------------ T212 B (C20) health report

const HEALTH = { good: () => t('Good'), fair: () => t('Fair, a few things to look at'), poor: () => t('Poor, problems to fix') };
const HEALTH_MARK = { ok: () => t('OK'), warn: () => t('Worth a look'), bad: () => t('To fix'), skip: () => t('Skipped') };

/** An approval card's Allow / Deny here (the same card waits in the project's chat). */
function allowHere(box, r, n, after) {
  if (!r.approvalId) return;
  const acts = el('div', 'ship-acts');
  const decide = async (yes) => {
    acts.remove();
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      n.ok(yes ? t('Running. It shows in the jobs strip; the report comes when it ends.') : t('Not done.'));
      if (yes) after?.();
    } catch (err) {
      n.err(err);
    }
  };
  acts.append(btn(t('Allow'), 'small', () => decide(true)), btn(t('Deny'), 'ghost small', () => decide(false)));
  box.append(acts);
}

function renderHealth(host, v, pid) {
  const h = v.health;
  const box = card(host, t('Health report'), t('Install what the project needs, run its tests and check its packages, secrets, README, licence and CI, then a short report. Installs and tests run here with a 15-minute limit on 2 cores, after your OK.'), Boolean(h && h.score !== 'good'));
  box.parentElement?.setAttribute('data-expert', '');
  const n = note(box);
  const show = (r) => {
    box.querySelector('.plf-health')?.remove();
    const wrap = el('div', 'plf-health');
    if (!r) {
      wrap.append(el('p', 'muted small', t('No report yet.')));
    } else {
      wrap.append(el('p', 'small', `${HEALTH[r.score]?.() ?? r.score} · ${when(r.at)}`));
      const list = el('ul', 'ship-list plf-checks');
      for (const l of r.lines) {
        const li = el('li', 'ship-item');
        li.append(el('span', `ship-chip ${l.state === 'ok' ? 'ship-ok' : l.state === 'bad' ? 'ship-failed' : ''}`, HEALTH_MARK[l.state]?.() ?? l.state), ' ', el('span', 'small', l.text));
        list.append(li);
      }
      wrap.append(list);
    }
    box.prepend(wrap);
  };
  show(h);
  const follow = async () => {
    for (let i = 0; i < 400; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      try {
        const r = (await api(`/platform/${pid}/health`)).health;
        if (r && r.at !== h?.at) return show(r);
      } catch {
        return;
      }
    }
  };
  const acts = el('div', 'ship-acts');
  acts.append(btn(h ? t('Check again') : t('Check its health'), 'small', (b) =>
    busy(b, async () => {
      try {
        const r = await api(`/platform/${pid}/health`, { method: 'POST', body: {} });
        n.ok(t('Waiting for your OK: {what}.', { what: r.summary }));
        allowHere(box, r, n, () => void follow());
      } catch (err) {
        n.err(err);
      }
    }),
  ));
  box.append(acts);
}

// ------------------------------------------------------------ T212 B (C14) API docs, tour and diagram

const STYLE = { typedoc: () => t('TypeDoc style'), rustdoc: () => t('rustdoc style'), docfx: () => t('DocFX style'), pydoc: () => t('pydoc style') };

async function renderApiDocs(host, pid) {
  const box = card(host, t('API docs and tour'), t('API docs made from the code (each exported function, class and type with its comment, in the style of your stack), with the tour of the project and its architecture diagram. Once made, they are made again after each merge to the main branch.'));
  box.parentElement?.setAttribute('data-expert', '');
  const n = note(box);
  const body = el('div', 'plf-apidocs');
  box.prepend(body);
  const draw = (v) => {
    body.replaceChildren();
    const d = v.docs;
    if (!d) body.append(el('p', 'muted small', t('Not made yet.')));
    else {
      body.append(el('p', 'small', t('{n} in {files} ({style}), made {when}.', { n: d.count === 1 ? t('1 item') : t('{n} items', { n: d.count }), files: d.modules.length === 1 ? t('1 file') : t('{n} files', { n: d.modules.length }), style: d.styles.map((s) => STYLE[s]?.() ?? s).join(', ') || t('no exported code found'), when: when(d.at) })));
      const list = el('details', 'plf-docs');
      list.append(el('summary', 'small', t('Show the API')));
      for (const m of d.modules.slice(0, 60)) {
        list.append(el('h4', 'plf-h', m.file));
        const ul = el('ul', 'ship-list');
        for (const it of m.items.slice(0, 40)) {
          const li = el('li', 'ship-item');
          li.append(el('code', 'small', it.signature));
          if (it.doc) li.append(el('p', 'muted small', it.doc));
          ul.append(li);
        }
        list.append(ul);
      }
      body.append(list);
    }
    if (v.tour?.diagram) {
      const dia = el('details', 'plf-docs');
      dia.append(el('summary', 'small', t('Architecture diagram')));
      const spot = el('div', 'plf-diagram');
      dia.append(spot);
      dia.addEventListener('toggle', async () => {
        if (!dia.open || spot.dataset.drawn) return;
        spot.dataset.drawn = '1';
        try {
          const { drawDiagram } = await import('./diagrams.js');
          await drawDiagram(spot, v.tour.diagram);
        } catch {
          spot.append(el('pre', 'ship-pre', v.tour.diagram));
        }
      });
      body.append(dia);
    }
    const auto = el('label', 'row small');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = Boolean(v.auto?.on);
    auto.append(c, ' ', t('Make them again after each merge'), ' ', tip(t('She looks at the main branch every 15 minutes. When it moved (a merge or a new commit), the API docs, the tour and the diagram are made again. Nothing is committed.')));
    c.addEventListener('change', async () => {
      try {
        draw(await api(`/platform/${pid}/apidocs`, { method: 'PUT', body: { auto: c.checked } }));
      } catch (err) {
        n.err(err);
      }
    });
    body.append(auto);
  };
  try {
    draw(await api(`/platform/${pid}/apidocs`));
  } catch (err) {
    n.err(err);
  }
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Make them now'), 'small', (b) =>
      busy(b, async () => {
        try {
          draw(await api(`/platform/${pid}/apidocs`, { method: 'POST', body: {} }));
          n.ok(t('Made.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Write to docs/API.md'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/apidocs/write`, { method: 'POST', body: {} });
          n.ok(t('Wrote {file}. It is not committed.', { file: r.file }));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  box.append(acts);
}

// ------------------------------------------------------------ 22 toolchain doctor

function renderToolchain(host, v, reload) {
  const box = card(host, t('Toolchain'), t('What this project needs to build (found from its files and brief), what is on this computer and what is missing. Install it for me shows the usual approval card first. Mac and iOS tools are checked on your Mac over SSH.'), !v.toolchain.ready);
  box.parentElement?.classList.add('plf-toolchain'); // the build loop's "Open the toolchain" finds it
  const tc = v.toolchain;
  if (tc.nothing) {
    box.append(el('p', 'muted small', t('This project needs no build tools.')));
    return;
  }
  box.append(el('p', 'small', tc.ready ? t('Everything needed is here.') : t('{n} missing', { n: tc.missing.length })));
  if (tc.stacks.length) box.append(el('p', 'muted small', t('Found: {list}', { list: tc.stacks.join(', ') })));
  const list = el('ul', 'ship-list');
  for (const it of tc.items) {
    const li = el('li', 'ship-item plf-tool');
    const line = el('div', 'ship-row');
    line.append(el('strong', '', it.name), el('span', `ship-chip ${it.state === 'ok' ? 'ship-ok' : it.state === 'unchecked' ? '' : 'ship-failed'}`, STATE[it.state]?.() ?? it.state));
    if (it.version) line.append(el('span', 'muted small', it.version));
    // T212 C2: the debuggers are optional too, for debugging only.
    if (it.optional) line.append(el('span', 'muted small', it.group === 'debug' ? t('only for debugging') : it.group === 'extra' ? t('optional') : t('only for signed releases')));
    li.append(line);
    const spot = el('div', 'prq-host');
    const ins = it.install;
    if (ins?.kind === 'program') {
      line.append(btn(t('Install it for me'), 'small', async () => {
        const { installProgram } = await import('./prereqs.js');
        void installProgram(ins.program, spot, () => reload());
      }));
    } else if (ins?.kind === 'pack') {
      line.append(btn(t('Install it for me'), 'small', () => lgInstallPack(v.project.id, ins.pack, spot, reload)));
    } else if (ins?.kind === 'manual') {
      const a = el('a', 'small', t('How to install'));
      a.href = ins.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      line.append(a);
      if (ins.lines?.length) spot.append(el('pre', 'ship-pre', ins.lines.join('\n')));
    } else if (ins?.kind === 'command') {
      spot.append(el('p', 'muted small', t('Installed with the project (she can run this):')), el('pre', 'ship-pre', ins.command));
    }
    li.append(spot);
    list.append(li);
  }
  box.append(list);
  // The Mac build server: picked once (shared by every project), checked over SSH.
  const macRow = el('div', 'ship-row');
  const servers = [['', t('None')], ...v.sshServers.map((s) => [s.id, s.name])];
  const mac = select(servers, v.servers.macServer ?? '');
  const linux = select(servers, v.servers.linuxServer ?? '');
  const n = note(box);
  macRow.append(
    field(t('Mac build server'), mac, t('The Mac (an SSH server in Settings) that builds iOS and Mac apps and checks Xcode. She never handles its passwords or your signing keys.')),
    field(t('Linux build server'), linux, t('An optional Linux computer (an SSH server) for AppImage and .deb packages when this computer is not Linux.')),
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          await api('/platform/settings', { method: 'PUT', body: { macServer: mac.value || null, linuxServer: linux.value || null } });
          n.ok(t('Saved.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Check the Mac'), 'ghost small', (b) =>
      busy(b, async () => {
        n.ok(t('Checking…'));
        try {
          const r = await api('/platform/mac-check', { method: 'POST', body: {} });
          if (!r.mac.ok) return n.err(new Error(r.mac.error || t('The Mac did not answer.')));
          reload();
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  box.insertBefore(macRow, box.lastChild);
  if (tc.devtools) renderDevtools(box, tc.devtools, v.project.id, reload);
  if (tc.packs) lgRenderPacks(box, tc.packs, v.project.id, reload);
  if (tc.mac.last) box.append(el('p', 'muted small', (tc.mac.last.identities ?? 0) === 1 ? t('Mac checked {when}: macOS {os}, Xcode {xcode}, 1 signing identity', { when: when(tc.mac.last.at), os: tc.mac.last.macos || '?', xcode: tc.mac.last.xcode || '?' }) : t('Mac checked {when}: macOS {os}, Xcode {xcode}, {n} signing identities', { when: when(tc.mac.last.at), os: tc.mac.last.macos || '?', xcode: tc.mac.last.xcode || '?', n: tc.mac.last.identities ?? 0 })));
}

// ------------------------------------------------------------ T209 developer tools of this server

const DT_TOOL = { dotnet: () => '.NET SDK', rust: () => 'Rust', tauri: () => t('Tauri build packages'), node: () => t('npm and npx') };
const DT_STATE = { present: () => t('Ready'), installed: () => t('Installed'), failed: () => t('Failed'), skipped: () => t('Skipped') };

/** The plain line for the last developer tools run (or none). */
function devtoolsLine(d) {
  if (d.pending) return t('Waiting for the server to start the install.');
  const r = d.record;
  if (d.how === 'programs' && !r) return t('The .NET SDK and Rust, installed on this computer with the program installer.');
  if (d.how === 'manual') return t('Installed by hand here (Docker, or a run without the root helper):');
  if (!r) return d.choice === 'off' ? t('Switched off when Noetrel was installed.') : t('Not installed yet. They come with the next update, or install them now.');
  const day = r.at ? new Date(r.at).toLocaleDateString() : '';
  if (r.state === 'running') return t('Installing in the background now.');
  if (r.state === 'ready') return t('Already on this server.');
  if (r.state === 'installed') return r.via === 'update' ? t('Installed with the update on {date}.', { date: day }) : r.via === 'install' ? t('Installed with Noetrel on {date}.', { date: day }) : t('Installed on {date}.', { date: day });
  if (r.state === 'partial') return t('Some did not install: {list}.', { list: Object.entries(r.tools ?? {}).filter(([, x]) => x?.state === 'failed').map(([k]) => DT_TOOL[k]?.() ?? k).join(', ') });
  if (r.state === 'failed') return r.reason === 'stopped' ? t('The last install was stopped before it finished (after 2 hours, a slow download?). Try again.') : t('The last install did not finish. Try again.');
  if (r.reason === 'disk') return t('Skipped: about 3 GB of free disk is needed ({n} GB free).', { n: r.freeGb ?? 0 });
  return t('Switched off when Noetrel was installed.');
}

function renderDevtools(box, d, pid, reload) {
  const wrap = el('div', 'plf-devtools');
  const head = el('div', 'ship-row');
  head.append(el('strong', '', t('Developer tools')), tip(t('The .NET SDK, Rust and the Tauri build packages, so .NET, Rust and Tauri apps build here from the start. They come with Noetrel and with the update (about 2 GB). Installing them shows the usual approval card first.')));
  wrap.append(head, el('p', 'small', devtoolsLine(d)));
  if (d.how === 'manual' && d.lines?.length) wrap.append(el('pre', 'ship-pre', d.lines.join('\n')));
  const tools = d.record?.tools;
  if (tools) {
    const list = el('ul', 'ship-list');
    for (const [k, x] of Object.entries(tools)) {
      if (!x) continue;
      const li = el('li', 'ship-item ship-row');
      li.append(el('span', '', DT_TOOL[k]?.() ?? k), el('span', `ship-chip ${x.state === 'present' || x.state === 'installed' ? 'ship-ok' : x.state === 'failed' ? 'ship-failed' : ''}`, DT_STATE[x.state]?.() ?? x.state));
      if (x.version) li.append(el('span', 'muted small', x.version));
      // 3.80: why, in words the owner can act on (the Tauri codes are translated; a failure shows the server's own line).
      const why = x.code === 'webkit40' ? t('Tauri 1 apps build here. Tauri 2 needs a newer Linux (WebKitGTK 4.1), like AlmaLinux or Rocky 9.') : x.code === 'some-missing' ? t('A few packages are not available on this Linux; most apps still build.') : x.state === 'failed' ? x.note : '';
      if (why) li.append(el('span', 'muted small', why));
      list.append(li);
    }
    wrap.append(list);
  }
  const busyNow = d.pending || d.record?.state === 'running';
  if (d.how !== 'manual' && !busyNow && d.record?.state !== 'ready') {
    let n;
    const go = btn(d.record?.state === 'installed' ? t('Check and repair') : t('Install developer tools'), 'small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/devtools`, { method: 'POST', body: {} });
          if (r.approvalId) approvalBox(wrap, r, () => setTimeout(reload, 1500));
          else n.ok(t('Nothing to start here.'));
        } catch (err) {
          n.err(err);
        }
      }),
    );
    wrap.append(go);
    n = note(wrap);
  }
  box.append(wrap);
}

// ------------------------------------------------------------ 23 and 41 builds and installers

function recipeForm(v, r, onSave) {
  const f = el('div', 'ship-form');
  const name = input(r.name, { max: 80, placeholder: t('e.g. Windows build') });
  const kind = select([['build', t('Build')], ['installer', t('Installer')]], r.kind ?? 'build');
  const target = select(v.targets.map((x) => [x, TARGET[x]?.() ?? x]), r.target ?? 'windows');
  const place = select([['local', t('This computer')], ['ssh', t('Another computer (SSH)')]], r.place ?? 'local');
  const server = select(v.sshServers.map((s) => [s.id, s.name]), r.server ?? v.servers.macServer ?? '');
  const dir = input(r.remoteDir ?? '', { max: 300, placeholder: t('e.g. ~/builds/app') });
  const cmds = area((r.commands ?? []).join('\n'), { cls: 'ship-cmds', rows: 4, placeholder: t('One command per line') });
  const arts = input((r.artifacts ?? []).join(', '), { max: 400, placeholder: t('e.g. dist/*.exe, **/*.apk') });
  const where = el('div', 'ship-row');
  where.append(field(t('Server'), server), field(t('Folder there'), dir, t('Where the last commit is unpacked on that computer before the commands run. Result files are copied back here.')));
  const sync = () => (where.hidden = place.value !== 'ssh');
  place.addEventListener('change', sync);
  sync();
  const row = el('div', 'ship-row');
  row.append(field(t('Name'), name), field(t('Kind'), kind), field(t('For'), target), field(t('Runs on'), place, t('This computer runs at once. Another computer (your Mac, a Linux box) runs only after you allow it on the card.')));
  const n = note(f);
  f.prepend(
    row,
    where,
    field(t('Commands'), cmds, t('Run in order in the project folder; the build stops at the first that fails. Signing passwords come from the project secrets or the Mac keychain, never typed here.')),
    field(t('Result files'), arts, t('Patterns of the files to keep, like dist/*.msi or build/**/*.dmg. Kept with the build for download, never put in git.')),
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          await onSave({ name: name.value, kind: kind.value, target: target.value, place: place.value, server: place.value === 'ssh' ? server.value : null, remoteDir: place.value === 'ssh' ? dir.value : null, commands: cmds.value.split('\n').map((x) => x.trim()).filter(Boolean), artifacts: arts.value.split(',').map((x) => x.trim()).filter(Boolean) });
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  return f;
}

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
  if (r.conversationId) acts.append(btn(t('Open the chat'), 'ghost small', () => (location.hash = `c=${r.conversationId}`)));
  wrap.append(line, acts);
  box.append(wrap);
}

function renderBuilds(host, v, pid, reload) {
  const box = card(host, t('Builds and installers'), t('Recipes that build the app for Windows, Mac, Linux, Android and iOS, or make an installer (MSIX/MSI, DMG, AppImage/deb). Each build runs in the background; its log and result files are kept here.'));
  if (!v.project.hasCode) {
    box.append(el('p', 'muted small', t('This project has no code folder yet.')));
    return;
  }
  const n = note(box);
  const list = el('ul', 'ship-list');
  for (const r of v.recipes) {
    const li = el('li', 'ship-item');
    const line = el('div', 'ship-row');
    line.append(el('strong', '', r.name), el('span', 'ship-chip', `${r.kind === 'installer' ? t('Installer') : t('Build')} · ${TARGET[r.target]?.() ?? r.target}`), el('span', 'muted small', r.place === 'ssh' ? t('on another computer') : t('on this computer')));
    const out = el('div');
    line.append(
      btn(t('Run'), 'small', (b) =>
        busy(b, async () => {
          try {
            const res = await api(`/platform/${pid}/recipes/${r.id}/run`, { method: 'POST', body: {} });
            if (res.approvalId) approvalBox(out, res, () => setTimeout(reload, 1500));
            else {
              n.ok(t('Started. It runs in the background.'));
              setTimeout(reload, 1500);
            }
          } catch (err) {
            n.err(err);
          }
        }),
      ),
      btn(t('Remove'), 'ghost small', (b) =>
        busy(b, async () => {
          if (!confirm(t('Remove the recipe {name}?', { name: r.name }))) return;
          try {
            await api(`/platform/${pid}/recipes/${r.id}`, { method: 'DELETE' });
            reload();
          } catch (err) {
            n.err(err);
          }
        }),
      ),
    );
    li.append(line, el('pre', 'ship-pre', r.commands.join('\n')));
    if (r.signing.length) {
      const s = el('details', 'plf-signing');
      s.append(el('summary', 'small', t('Signing checklist (yours)')));
      const ul = el('ul', 'small');
      for (const step of r.signing) ul.append(el('li', '', step));
      s.append(ul);
      li.append(s);
    }
    const edit = el('details', 'ship-recipe');
    edit.append(el('summary', 'small', t('Change')));
    edit.append(recipeForm(v, r, async (body) => {
      await api(`/platform/${pid}/recipes/${r.id}`, { method: 'PUT', body });
      reload();
    }));
    li.append(edit, out);
    list.append(li);
  }
  if (!v.recipes.length) box.append(el('p', 'muted small', t('No recipes yet. Add one from a template that fits this project, or write your own.')));
  box.append(list);
  // Add: from a template, or your own.
  const add = el('div', 'ship-row');
  if (v.templates.length) {
    const pick = select(v.templates.map((x) => [x.key, `${x.name} (${TARGET[x.target]?.() ?? x.target})`]), v.templates[0].key);
    add.append(
      field(t('Add from a template'), pick),
      btn(t('Add'), 'small', (b) =>
        busy(b, async () => {
          try {
            await api(`/platform/${pid}/recipes`, { method: 'POST', body: { template: pick.value } });
            reload();
          } catch (err) {
            n.err(err);
          }
        }),
      ),
    );
  }
  box.append(add);
  const own = el('details', 'ship-recipe');
  own.append(el('summary', 'small', t('Write your own recipe')));
  own.append(recipeForm(v, {}, async (body) => {
    await api(`/platform/${pid}/recipes`, { method: 'POST', body: { recipe: body } });
    reload();
  }));
  box.append(own);
  // The latest builds.
  if (v.builds.length) {
    box.append(el('h4', 'plf-h', t('Latest builds')));
    const bl = el('ul', 'ship-list');
    for (const b of v.builds) {
      const li = el('li', 'ship-item');
      const line = el('div', 'ship-row');
      line.append(el('span', `ship-chip ${b.status === 'ok' ? 'ship-ok' : b.status === 'failed' ? 'ship-failed' : ''}`, BUILD_STATUS[b.status]?.() ?? b.status), el('span', '', b.title), el('span', 'muted small', when(b.startedAt)));
      if (b.status === 'running')
        line.append(
          btn(t('Stop'), 'ghost small', async () => {
            await api(`/platform/${pid}/builds/${b.id}/stop`, { method: 'POST', body: {} }).catch(() => undefined);
            reload();
          }),
        );
      li.append(line);
      for (const a of b.artifacts) {
        const link = el('a', 'small plf-file', `${a.name} (${Math.max(1, Math.round(a.bytes / 1024))} KB)`);
        link.href = `/api/platform/${pid}/builds/${b.id}/files/${enc(a.name)}`;
        link.download = a.name;
        li.append(link);
      }
      if (b.output) {
        const d = el('details', 'ship-out');
        d.append(el('summary', 'small', t('Show output')), el('pre', 'ship-pre', b.output));
        li.append(d);
      }
      bl.append(li);
    }
    box.append(bl);
  }
}

// ------------------------------------------------------------ 26 design system

function renderDesign(host, v, pid) {
  const box = card(host, t('Design system'), t('Colors, fonts, sizes and corners for this project, saved as CSS and JSON tokens in its design folder and used by her in the web, mobile and desktop code. Start from a screenshot or the brief’s references.'));
  const d = v.design;
  const n = note(box);
  const colors = el('div', 'plf-colors');
  const inputs = {};
  for (const k of Object.keys(COLOR)) {
    const c = input(d.colors[k], { type: 'color' });
    inputs[k] = c;
    colors.append(field(COLOR[k](), c));
  }
  const heading = input(d.fonts.heading, { max: 120 });
  const body = input(d.fonts.body, { max: 120 });
  const mono = input(d.fonts.mono, { max: 120 });
  const base = input(String(d.type.base), { type: 'number' });
  const ratio = input(String(d.type.ratio), { type: 'number' });
  ratio.step = '0.025';
  const space = input(String(d.space), { type: 'number' });
  const rs = input(String(d.radius.small), { type: 'number' });
  const rm = input(String(d.radius.medium), { type: 'number' });
  const rl = input(String(d.radius.large), { type: 'number' });
  const comps = area(d.components.map((c) => `${c.name}: ${c.notes}`).join('\n'), { rows: 3, placeholder: t('One per line, like button: rounded, bold label'), spell: true });
  const fonts = el('div', 'ship-row');
  fonts.append(field(t('Heading font'), heading), field(t('Body font'), body), field(t('Code font'), mono));
  const sizes = el('div', 'ship-row');
  sizes.append(
    field(t('Text size (px)'), base, t('The body text size; headings grow from it by the step.')),
    field(t('Size step'), ratio, t('How much bigger each heading level is (1.125 to 1.5).')),
    field(t('Spacing unit (px)'), space),
    field(t('Small corner'), rs),
    field(t('Medium corner'), rm),
    field(t('Large corner'), rl),
  );
  const frame = el('iframe', 'plf-preview');
  frame.title = t('Design preview');
  frame.setAttribute('sandbox', '');
  frame.src = `/api/platform/${pid}/design/preview`;
  const refresh = () => (frame.src = `/api/platform/${pid}/design/preview?${Date.now()}`);
  const fill = (x) => {
    for (const k of Object.keys(COLOR)) inputs[k].value = x.colors[k];
    heading.value = x.fonts.heading;
    body.value = x.fonts.body;
    mono.value = x.fonts.mono;
    base.value = String(x.type.base);
    ratio.value = String(x.type.ratio);
    space.value = String(x.space);
    rs.value = String(x.radius.small);
    rm.value = String(x.radius.medium);
    rl.value = String(x.radius.large);
    refresh();
  };
  const file = input('', { type: 'file' });
  file.accept = 'image/png,image/jpeg';
  file.hidden = true;
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    n.ok(t('Reading the picture…'));
    try {
      const r = await api(`/platform/${pid}/design/from-image`, { method: 'POST', body: { picture: await readPicture(f) } });
      fill(r.design);
      n.ok(t('Colors taken from the picture. Adjust them and Save.'));
    } catch (err) {
      n.err(err);
    }
    file.value = '';
  });
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          const colorsOut = Object.fromEntries(Object.keys(COLOR).map((k) => [k, inputs[k].value]));
          const components = comps.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
            const i = l.indexOf(':');
            return i > 0 ? { name: l.slice(0, i).trim(), notes: l.slice(i + 1).trim() } : { name: l, notes: '' };
          });
          await api(`/platform/${pid}/design`, { method: 'PUT', body: { colors: colorsOut, fonts: { heading: heading.value, body: body.value, mono: mono.value }, type: { base: Number(base.value), ratio: Number(ratio.value) }, space: Number(space.value), radius: { small: Number(rs.value), medium: Number(rm.value), large: Number(rl.value) }, components } });
          n.ok(t('Saved.'));
          refresh();
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('From a screenshot'), 'ghost small', () => file.click()),
    btn(t('From the references'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/design/from-references`, { method: 'POST', body: {} });
          fill(r.design);
          n.ok(t('Made from the brief’s references. Adjust and Save.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  if (v.project.hasCode)
    acts.append(
      btn(t('Write the token files'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            const r = await api(`/platform/${pid}/design/write`, { method: 'POST', body: {} });
            n.ok(t('Wrote {files}', { files: r.files.join(', ') }));
          } catch (err) {
            n.err(err);
          }
        }),
      ),
    );
  box.prepend(colors, fonts, sizes, field(t('Components'), comps, t('Short notes on how buttons, cards, inputs and the like look. She follows them when she builds screens.')), acts, file);
  box.append(frame);
  if (!d.saved) box.append(el('p', 'muted small', t('Not saved yet: these are the defaults.')));
}

// ------------------------------------------------------------ 27 data and API

/** Tables as text: one per line, `users: email text required unique, team_id int -> teams.id`. */
function tablesText(tables) {
  return tables.map((tb) => `${tb.name}: ${tb.columns.map((c) => [c.name, c.type, c.required ? 'required' : '', c.unique ? 'unique' : '', c.ref ? `-> ${c.ref}` : ''].filter(Boolean).join(' ')).join(', ')}`).join('\n');
}
function parseTables(text, old) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(':');
      const name = (i > 0 ? l.slice(0, i) : l).trim();
      const cols = i > 0 ? l.slice(i + 1).split(',').map((c) => c.trim()).filter(Boolean) : [];
      const columns = cols.map((c) => {
        const [main, ref] = c.split('->').map((x) => x.trim());
        const w = main.split(/\s+/);
        return { name: w[0], type: w[1] ?? 'text', ...(w.includes('required') ? { required: true } : {}), ...(w.includes('unique') ? { unique: true } : {}), ...(ref ? { ref } : {}) };
      });
      const before = old.find((x) => x.name === name);
      return { name, ...(before?.note ? { note: before.note } : {}), columns };
    });
}

function renderData(host, v, pid) {
  const box = card(host, t('Data and API'), t('The tables of this project as a diagram, the next database migration (SQL, Prisma or Drizzle) written from what changed, and a mock API you can run in the live preview before the real one exists.'));
  box.parentElement?.setAttribute('data-expert', ''); // T209 E: hidden in the Simple view
  const n = note(box);
  let m = v.data;
  const db = select([['sqlite', 'SQLite'], ['postgres', 'Postgres']], m.db);
  const orm = select([['none', t('None')], ['prisma', 'Prisma'], ['drizzle', 'Drizzle']], m.orm);
  const tables = area(tablesText(m.tables), { cls: 'ship-cmds', rows: 6, placeholder: t('users: email text required unique, team_id int -> teams.id') });
  const diagram = el('div', 'plf-diagram');
  const draw = async () => {
    diagram.replaceChildren();
    if (!m.tables.length) return;
    try {
      const { drawDiagram } = await import('./diagrams.js');
      await drawDiagram(diagram, m.mermaid);
    } catch {
      diagram.append(el('pre', 'ship-pre', m.mermaid));
    }
  };
  const save = async () => {
    const r = await api(`/platform/${pid}/data`, { method: 'PUT', body: { db: db.value, orm: orm.value, tables: parseTables(tables.value, m.tables) } });
    m = r.data;
    void draw();
  };
  const row = el('div', 'ship-row');
  row.append(field(t('Database'), db), field(t('Schema library'), orm, t('Prisma or Drizzle files are written next to the SQL migration when one is picked. Found from the project when it uses one.')));
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          await save();
          n.ok(t('Saved.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('From the brief'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/data/from-brief`, { method: 'POST', body: {} });
          m = r.data;
          tables.value = tablesText(m.tables);
          void draw();
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  if (v.project.hasCode)
    acts.append(
      btn(t('Write the next migration'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            await save();
            const r = await api(`/platform/${pid}/data/migration`, { method: 'POST', body: { name: 'design' } });
            n.ok(r.files.length ? t('Wrote {files}', { files: r.files.join(', ') }) : t('Nothing changed since the last migration.'));
          } catch (err) {
            n.err(err);
          }
        }),
      ),
    );
  box.prepend(row, field(t('Tables'), tables, t('One table per line: its name, a colon, then columns separated by commas. A column is a name and a type, then required or unique, and -> table.column for a link.')), el('p', 'muted small', t('Types: {list}', { list: m.columnTypes.join(', ') })), acts);
  box.append(diagram);
  void draw();
  // The API and its mock.
  box.append(el('h4', 'plf-h', t('API')));
  let spec = v.api;
  const eps = el('ul', 'ship-list');
  const showEps = () => {
    eps.replaceChildren();
    for (const e of spec.endpoints) eps.append(el('li', 'small plf-ep', `${e.method} ${e.path}${e.summary ? `  ${e.summary}` : ''}`));
    if (!spec.endpoints.length) eps.append(el('li', 'muted small', t('No endpoints yet.')));
  };
  showEps();
  const out = note(box);
  const apiActs = el('div', 'ship-acts');
  apiActs.append(
    btn(t('Make from the tables'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          spec = (await api(`/platform/${pid}/api-spec/from-model`, { method: 'POST', body: {} })).api;
          showEps();
        } catch (err) {
          out.err(err);
        }
      }),
    ),
  );
  if (v.project.hasCode)
    apiActs.append(
      btn(t('Write the mock files'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            const r = await api(`/platform/${pid}/api-spec/write`, { method: 'POST', body: {} });
            out.ok(t('Wrote {files}', { files: r.files.join(', ') }));
          } catch (err) {
            out.err(err);
          }
        }),
      ),
      btn(t('Run in the preview'), 'small', (b) =>
        busy(b, async () => {
          out.ok(t('Starting…'));
          try {
            const r = await api(`/platform/${pid}/api-spec/run`, { method: 'POST', body: {} });
            out.ok(r.url ? t('Running at {url}', { url: r.url }) : t('Running on port {port}', { port: r.port }));
          } catch (err) {
            out.err(err);
          }
        }),
      ),
    );
  box.insertBefore(eps, box.lastChild);
  box.insertBefore(apiActs, box.lastChild);
}

// ------------------------------------------------------------ 28 secrets

function renderSecrets(host, v, pid) {
  const box = card(host, t('Secrets'), t('Keys and passwords this project’s code needs, kept encrypted in the vault and put in the environment of her commands and builds here. She sees only the names. A commit that contains a value is stopped.'));
  const n = note(box);
  const list = el('ul', 'ship-list');
  const show = (secrets) => {
    list.replaceChildren();
    for (const s of secrets) {
      const li = el('li', 'ship-item ship-row');
      li.append(el('code', '', s.name), el('span', `ship-chip ${s.set ? 'ship-ok' : 'ship-failed'}`, s.set ? t('Set') : t('No value')));
      if (s.note) li.append(el('span', 'muted small', s.note));
      li.append(
        btn(t('Remove'), 'ghost small', async () => {
          if (!confirm(t('Remove the secret {name}? Its value is deleted.', { name: s.name }))) return;
          try {
            show((await api(`/platform/${pid}/secrets/${enc(s.name)}`, { method: 'DELETE' })).secrets);
          } catch (err) {
            n.err(err);
          }
        }),
      );
      list.append(li);
    }
    if (!secrets.length) list.append(el('li', 'muted small', t('No secrets yet.')));
  };
  show(v.secrets);
  const name = input('', { max: 64, placeholder: t('e.g. STRIPE_KEY') });
  const value = input('', { type: 'password', autocomplete: 'new-password' });
  const what = input('', { max: 200, placeholder: t('What it is for') });
  const row = el('div', 'ship-row');
  row.append(
    field(t('Name'), name, t('Capital letters, digits and _ (how the code reads it from its environment). Names like PATH or HOME are refused.')),
    field(t('Value'), value, t('Kept encrypted and never shown again. Type a new one to replace it.')),
    field(t('Note'), what),
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          show((await api(`/platform/${pid}/secrets/${enc(name.value.trim())}`, { method: 'PUT', body: { value: value.value, note: what.value } })).secrets);
          value.value = '';
          name.value = '';
          what.value = '';
          n.ok(t('Saved.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  box.prepend(list, row);
  if (v.project.hasCode)
    box.insertBefore(
      btn(t('Write .env.example'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            const r = await api(`/platform/${pid}/secrets/env-example`, { method: 'POST', body: {} });
            n.ok(r.names.length === 1 ? t('Wrote .env.example with 1 name') : t('Wrote .env.example with {n} names', { n: r.names.length }));
          } catch (err) {
            n.err(err);
          }
        }),
      ),
      box.lastChild,
    );
}

// ------------------------------------------------------------ 40 app stores

function renderStores(host, v, pid) {
  const box = card(host, t('App stores'), t('Listing text for Google Play and the App Store drafted from the brief, screenshots in the store sizes, a privacy scan whose findings go in the brief to confirm, and a checklist before review. Submitting is always yours.'));
  const n = note(box);
  const s = v.store;
  const fields = {};
  const form = el('div', 'ship-form');
  for (const [k, label] of LISTING) {
    const max = s.limits[k];
    const c = max > 200 ? area(s.listing[k], { rows: 4, max, spell: true }) : input(s.listing[k], { max });
    const count = el('span', 'muted small', `${c.value.length}/${max}`);
    c.addEventListener('input', () => (count.textContent = `${c.value.length}/${max}`));
    fields[k] = c;
    const f = field(label(), c);
    f.append(count);
    form.append(f);
  }
  const privacyUrl = input(s.listing.privacyUrl, { max: 300, placeholder: 'https://' });
  const supportUrl = input(s.listing.supportUrl, { max: 300, placeholder: 'https://' });
  form.append(field(t('Privacy policy address'), privacyUrl), field(t('Support address'), supportUrl));
  const fill = (l) => {
    for (const [k] of LISTING) fields[k].value = l[k];
    privacyUrl.value = l.privacyUrl;
    supportUrl.value = l.supportUrl;
  };
  const checks = el('ul', 'ship-list plf-checks');
  const showChecks = (list) => {
    checks.replaceChildren();
    for (const c of list) {
      const li = el('li', 'small ship-row');
      li.append(el('span', `ship-chip ${c.ok === true ? 'ship-ok' : c.ok === false ? 'ship-failed' : ''}`, c.ok === true ? t('Ready') : c.owner ? t('Yours') : c.ok === false ? t('Missing') : t('Not checked')), el('span', '', CHECK[c.id]?.() ?? c.id));
      checks.append(li);
    }
  };
  showChecks(s.checklist);
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Save'), 'small', (b) =>
      busy(b, async () => {
        try {
          const body = Object.fromEntries(LISTING.map(([k]) => [k, fields[k].value]));
          const r = await api(`/platform/${pid}/store`, { method: 'PUT', body: { ...body, privacyUrl: privacyUrl.value, supportUrl: supportUrl.value } });
          showChecks(r.checklist);
          n.ok(t('Saved.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Draft from the brief'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/store/draft`, { method: 'POST', body: {} });
          fill(r.listing);
          showChecks(r.checklist);
          n.ok(t('Drafted. Read it through and Save.'));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Privacy scan'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/platform/${pid}/store/privacy`, { method: 'POST', body: {} });
          showChecks(r.checklist);
          n.ok(r.added === 1 ? t('1 finding added to the brief as an assumption to confirm.') : t('{n} findings added to the brief as assumptions to confirm.', { n: r.added }));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  // Screenshots in store sizes.
  const shots = el('div', 'ship-form');
  const sizeBoxes = {};
  const sizeRow = el('div', 'ship-row');
  for (const k of Object.keys(s.sizes)) {
    const l = el('label', 'row ship-check');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = k === 'play-phone' || k === 'ios-6.9';
    sizeBoxes[k] = c;
    l.append(c, ' ', SIZE[k]?.() ?? k);
    sizeRow.append(l);
  }
  const pics = input('', { type: 'file' });
  pics.accept = 'image/png,image/jpeg';
  pics.multiple = true;
  pics.hidden = true;
  const sizesPicked = () => Object.keys(sizeBoxes).filter((k) => sizeBoxes[k].checked);
  const make = async (body) => {
    n.ok(t('Making the screenshots…'));
    try {
      const r = await api(`/platform/${pid}/store/screenshots`, { method: 'POST', body: { ...body, sizes: sizesPicked() } });
      showChecks(r.checklist);
      n.ok(r.files.length === 1 ? t('Made 1 screenshot in store/screenshots') : t('Made {n} screenshots in store/screenshots', { n: r.files.length }));
    } catch (err) {
      n.err(err);
    }
  };
  pics.addEventListener('change', async () => {
    const files = [...(pics.files ?? [])].slice(0, 10);
    if (files.length) await make({ from: 'pictures', pictures: await Promise.all(files.map(readPicture)) });
    pics.value = '';
  });
  const shotActs = el('div', 'ship-acts');
  shotActs.append(btn(t('From pictures'), 'ghost small', () => pics.click()), btn(t('From the live preview'), 'ghost small', (b) => busy(b, () => make({ from: 'preview' }))), btn(t('From the Android emulator'), 'ghost small', (b) => busy(b, () => make({ from: 'emulator' }))));
  shots.append(el('h4', 'plf-h', t('Screenshots')), sizeRow, shotActs, pics);
  box.prepend(form, acts, shots, el('h4', 'plf-h', t('Before review')), checks);
}

// ------------------------------------------------------------ 25 import an existing project

function renderImport(host) {
  const box = card(host, t('Import an existing project'), t('Bring in a project you already have: a folder on this computer (copied, or linked to work in place) or a git address. She maps the code, gives you a short tour and drafts a brief whose guesses you confirm.'));
  box.parentElement?.setAttribute('data-expert', ''); // T209 E: hidden in the Simple view
  const src = input('', { max: 500, placeholder: t('A folder like C:\\code\\app, or a git address') });
  const mode = select([['copy', t('Copy it')], ['link', t('Work in place (link)')]], 'copy');
  const name = input('', { max: 80, placeholder: t('Name (optional)') });
  // T212 B (C20): one step: also install, test and report health (one card for all of it).
  const checkRow = el('label', 'row small');
  const checkBox = el('input');
  checkBox.type = 'checkbox';
  checkBox.checked = true;
  checkRow.append(checkBox, ' ', t('Then install what it needs, run its tests and report its health'), ' ', tip(t('After the import, one card asks for your OK to install its packages and run its tests (15 minutes each at most, on 2 cores). Then a health report: tests, packages, secrets, README, licence and CI.')));
  const n = note(box);
  const row = el('div', 'ship-row');
  row.append(
    field(t('From'), src),
    field(t('How'), mode, t('Copy leaves the original untouched. Work in place links the folder, so her changes are made in your files (keep it in git). A git address is always cloned.')),
    field(t('Name'), name),
    btn(t('Import'), 'small', (b) =>
      busy(b, async () => {
        n.ok(t('Importing…'));
        try {
          const r = await api('/platform/import', { method: 'POST', body: { source: src.value, mode: mode.value, name: name.value, check: checkBox.checked } });
          n.ok(r.assumptions.length === 1 ? t('Imported. 1 guess is in its brief to confirm.') : t('Imported. {n} guesses are in its brief to confirm.', { n: r.assumptions.length }));
          // The install, tests and health report wait for the OK on the card in its chat.
          const chat = r.health?.conversationId ?? r.conversationId;
          if (chat) location.hash = `c=${chat}`;
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  box.prepend(row, checkRow);
}
