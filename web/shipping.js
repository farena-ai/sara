// T207 B: shipping a coding project (src/shipping/*.ts, /api/shipping). Five panels, each a small
// render function a project page can show (renderCiPanel, renderPackagesPanel, renderReleasePanel,
// renderDeployPanel, renderUptimePanel), the Settings → Projects & building → Shipping code page that shows
// them for a picked project, and the chat card for a shipping notice (shipNotice). Anything that
// acts outside her own data waits for the owner's OK: the card in the project's Shipping chat, and
// Allow / Deny right here. Everything the server sends is set as text, never as markup.
import { serverText, t } from './naming.js';

/** What app.js lends this module (openSettings). */
let ctx = null;
const $ = (s) => document.querySelector(s);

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
  i.autocomplete = 'off';
  i.spellcheck = false;
  return i;
}
function check(label, on, tipText) {
  const l = el('label', 'row ship-check');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = Boolean(on);
  l.append(c, ' ', label);
  if (tipText) l.append(' ', tip(tipText));
  return { label: l, box: c };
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
const P = (ws) => `/shipping/project/${encodeURIComponent(ws)}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

const STATUS = {
  waiting: () => t('Waiting for your OK'),
  running: () => t('Running'),
  ok: () => t('Done'),
  failed: () => t('Failed'),
  declined: () => t('Not done'),
  open: () => t('Open'),
  fixed: () => t('Fixed'),
};
function statusChip(s) {
  const c = el('span', `ship-chip ship-${s}`, STATUS[s]?.() ?? s);
  return c;
}

function card(title, tipText) {
  const c = el('section', 'ship-card');
  const h = el('h3', 'ship-card-h', title);
  if (tipText) h.append(' ', tip(tipText));
  c.append(h);
  return c;
}
function say(box, text, warn = false) {
  let s = box.querySelector(':scope > .ship-say');
  if (!s) {
    s = el('p', 'small ship-say');
    s.setAttribute('role', 'status');
    box.append(s);
  }
  s.classList.toggle('callout-warn', warn);
  s.textContent = text ?? '';
}
const openChat = (id) => {
  if (id) location.hash = `c=${id}`;
};

/**
 * After an action that needs the owner's OK: Allow / Deny here (the same card waits in the project's
 * Shipping chat), then the run's result when it ends.
 */
function approvalBox(box, r, done) {
  const wrap = el('div', 'ship-approval');
  wrap.setAttribute('role', 'status');
  const line = el('p', 'small', t('Waiting for your OK. The same card is in the project’s Shipping chat.'));
  const acts = el('div', 'ship-acts');
  const decide = async (yes) => {
    if (!r.approvalId) return;
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      line.textContent = yes ? t('Running…') : t('Not done.');
      acts.replaceChildren(btn(t('Open the chat'), 'ghost small', () => openChat(r.conversationId)));
      if (yes) void follow();
      else done?.();
    } catch (err) {
      line.textContent = err.message;
    }
  };
  const follow = async () => {
    for (let i = 0; i < 900 && r.run?.id; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      let run;
      try {
        run = (await api(`/shipping/runs/${r.run.id}`)).run;
      } catch {
        continue;
      }
      if (run.status === 'waiting' || run.status === 'running') continue;
      line.textContent = run.title;
      done?.();
      return;
    }
  };
  if (r.approvalId) acts.append(btn(t('Allow'), 'small', () => decide(true)), btn(t('Deny'), 'ghost small', () => decide(false)));
  acts.append(btn(t('Open the chat'), 'ghost small', () => openChat(r.conversationId)));
  wrap.append(line, acts);
  box.append(wrap);
  return wrap;
}

function outputToggle(run) {
  const d = el('details', 'ship-out');
  d.append(el('summary', 'small', t('Show output')));
  const pre = el('pre', 'ship-pre');
  d.append(pre);
  d.addEventListener('toggle', async () => {
    if (!d.open || pre.dataset.loaded) return;
    pre.dataset.loaded = '1';
    try {
      pre.textContent = (await api(`/shipping/runs/${run.id}`)).run.output || t('No output.');
    } catch (err) {
      pre.textContent = err.message;
    }
  });
  return d;
}

/** Ask her to fix it / Start a fix: a coding chat in the project with what went wrong. */
async function startFix(runId, b) {
  if (b) b.disabled = true;
  try {
    const r = await api(`/shipping/runs/${runId}/fix`, { method: 'POST', body: {} });
    openChat(r.conversationId);
  } catch (err) {
    if (b) {
      b.disabled = false;
      b.title = err.message;
    }
  }
}

// ------------------------------------------------------------------ CI

export async function renderCiPanel(box, ws) {
  const c = card(t('CI (GitHub Actions)'), t('Off until you turn it on. She looks at the newest finished runs of one branch every 15 minutes with your GitHub access. A red run tells you with the end of the failing log and an Ask her to fix it button.'));
  box.replaceChildren(c);
  let v;
  try {
    v = (await api(P(ws))).ci;
  } catch (err) {
    return say(c, err.message, true);
  }
  if (!v.connected) {
    c.append(el('p', 'muted small', t('Connect GitHub first (Settings → Connections → Apps and services → GitHub).')));
    return;
  }
  const on = check(t('Watch CI for this project'), v.on);
  const repo = input(v.repo ?? '', { placeholder: v.detected ?? 'owner/name' });
  const branch = input(v.branch ?? 'main', { placeholder: 'main' });
  const save = async (body) => {
    try {
      await api(`/shipping/project/${encodeURIComponent(ws)}/ci`, { method: 'PUT', body });
      await renderCiPanel(box, ws);
    } catch (err) {
      say(c, err.message, true);
      on.box.checked = v.on;
    }
  };
  on.box.addEventListener('change', () => void save({ on: on.box.checked, repo: repo.value.trim() || undefined, branch: branch.value.trim() || undefined }));
  const row = el('div', 'ship-row');
  row.append(field(t('Repository'), repo), field(t('Branch'), branch), btn(t('Save'), 'ghost small', () => save({ repo: repo.value.trim(), branch: branch.value.trim() })));
  c.append(on.label, row);
  if (v.on) {
    const line = v.last ? t('Newest run: {name}, {result} ({when})', { name: v.last.name, result: v.last.conclusion === 'success' ? t('passed') : v.last.conclusion === 'failure' ? t('failed') : (v.last.conclusion ?? '?'), when: when(v.last.at) }) : t('No finished runs seen yet.');
    const p = el('p', `small ${v.failing ? 'callout-warn' : 'muted'}`, line);
    c.append(p);
    if (v.error) c.append(el('p', 'small callout-warn', v.error));
    c.append(el('div', 'ship-acts'));
    c.lastChild.append(btn(t('Look now'), 'ghost small', async (b) => {
      b.disabled = true;
      try {
        await api(`/shipping/project/${encodeURIComponent(ws)}/ci/check`, { method: 'POST', body: {} });
        await renderCiPanel(box, ws);
      } catch (err) {
        say(c, err.message, true);
        b.disabled = false;
      }
    }));
  }
  if (v.failures.length) {
    const list = el('ul', 'ship-list');
    for (const f of v.failures) {
      const li = el('li', 'ship-item');
      li.append(statusChip(f.status), ' ', el('span', '', f.title), ' ', el('span', 'muted small', when(f.at)));
      const acts = el('div', 'ship-acts');
      if (f.conversationId) acts.append(btn(t('Open the fix'), 'ghost small', () => openChat(f.conversationId)));
      else if (f.status === 'open') acts.append(btn(t('Ask her to fix it'), 'small', (b) => startFix(f.id, b)));
      if (f.url) {
        const a = el('a', 'small', t('On GitHub'));
        a.href = f.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        acts.append(a);
      }
      li.append(acts, outputToggle(f));
      list.append(li);
    }
    c.append(list);
  }
}

// ------------------------------------------------------------------ packages

const SEV = { critical: () => t('Critical'), high: () => t('High'), moderate: () => t('Moderate'), low: () => t('Low') };

function reportList(report) {
  const wrap = el('div', 'ship-report');
  wrap.append(el('p', 'small', t('{outdated} out of date, {vulnerable} with known security problems. Checked {when}.', { outdated: report.outdated, vulnerable: report.vulnerable, when: when(report.at) })));
  if (report.items.length) {
    const list = el('ul', 'ship-list ship-pkgs');
    for (const i of report.items.slice(0, 60)) {
      const li = el('li', 'ship-item');
      if (i.severity) li.append(el('span', `ship-chip ship-sev-${i.severity}`, SEV[i.severity]()), ' ');
      li.append(el('strong', '', i.name), ' ', el('span', 'muted small', [i.manager, i.current, i.latest && i.latest !== i.current ? `→ ${i.latest}` : ''].filter(Boolean).join(' ')));
      if (i.advisory) {
        const adv = i.url ? el('a', 'small', i.advisory) : el('span', 'small', i.advisory);
        if (i.url) {
          adv.href = i.url;
          adv.target = '_blank';
          adv.rel = 'noopener noreferrer';
        }
        li.append(el('br'), adv);
      }
      list.append(li);
    }
    wrap.append(list);
    if (report.items.length > 60) wrap.append(el('p', 'muted small', t('And {n} more.', { n: report.items.length - 60 })));
  }
  for (const n of report.notes ?? []) wrap.append(el('p', 'muted small', n));
  return wrap;
}

export async function renderPackagesPanel(box, ws) {
  const c = card(t('Packages'), t('Out of date packages and known security problems, read with the package managers’ own commands (npm, pip, cargo). A check installs nothing. Updating makes a new branch, runs your tests there and needs your OK.'));
  box.replaceChildren(c);
  let v;
  try {
    v = (await api(P(ws))).packages;
  } catch (err) {
    return say(c, err.message, true);
  }
  const weekly = check(t('Check every week'), v.weekly, t('Once a week she checks this project’s packages and tells you only when something is out of date or has a known problem.'));
  weekly.box.addEventListener('change', async () => {
    try {
      await api(`/shipping/project/${encodeURIComponent(ws)}/packages`, { method: 'PUT', body: { weekly: weekly.box.checked } });
    } catch (err) {
      say(c, err.message, true);
    }
  });
  const acts = el('div', 'ship-acts');
  const out = el('div', 'ship-pkg-out');
  acts.append(
    btn(t('Check now'), 'ghost small', async (b) => {
      b.disabled = true;
      say(c, t('Checking… this can take a minute.'));
      try {
        const r = await api(`/shipping/project/${encodeURIComponent(ws)}/packages/check`, { method: 'POST', body: {} });
        say(c, '');
        out.replaceChildren(reportList(r.report));
      } catch (err) {
        say(c, err.message, true);
      }
      b.disabled = false;
    }),
    btn(t('Update on a branch and run the tests'), 'small', async (b) => {
      b.disabled = true;
      try {
        const r = await api(`/shipping/project/${encodeURIComponent(ws)}/packages/update`, { method: 'POST', body: {} });
        approvalBox(c, r, () => void renderPackagesPanel(box, ws));
      } catch (err) {
        say(c, err.message, true);
        b.disabled = false;
      }
    }),
  );
  c.append(weekly.label, acts, out);
  if (v.latest) out.append(reportList(v.latest.report));
  else out.append(el('p', 'muted small', t('Not checked yet.')));
}

// ------------------------------------------------------------------ release

export async function renderReleasePanel(box, ws) {
  const c = card(t('Release'), t('The same steps every time: the version goes up, notes are drafted from the commits since the last tag, the changelog gets them, then a commit and a tag here. Publishing (push, GitHub release) needs your OK.'));
  box.replaceChildren(c);
  let view;
  let draft;
  try {
    view = await api(P(ws));
    draft = await api(`/shipping/project/${encodeURIComponent(ws)}/release`);
  } catch (err) {
    say(c, err.message, true);
    if (!view) return;
  }
  const r = view.recipe;
  const bump = select([['patch', t('Patch (1.2.3 → 1.2.4)')], ['minor', t('Minor (1.2.3 → 1.3.0)')], ['major', t('Major (1.2.3 → 2.0.0)')]], r.bump);
  const changelog = input(r.changelog, { placeholder: 'CHANGELOG.md' });
  const prefix = input(r.tagPrefix, { placeholder: 'v' });
  const push = check(t('Push the branch and the tag'), r.push);
  const gh = check(t('Make a GitHub release with the notes'), r.githubRelease);
  const recipe = el('details', 'ship-recipe');
  recipe.append(el('summary', 'small', t('Recipe')));
  recipe.append(field(t('Version goes up by'), bump), field(t('Changelog file'), changelog, t('The notes go on top of this file. Leave it empty to keep no changelog.')), field(t('Tag prefix'), prefix), push.label, gh.label);
  recipe.append(btn(t('Save the recipe'), 'ghost small', async () => {
    try {
      await api(`/shipping/project/${encodeURIComponent(ws)}/release`, { method: 'PUT', body: { bump: bump.value, changelog: changelog.value.trim(), tagPrefix: prefix.value.trim(), push: push.box.checked, githubRelease: gh.box.checked } });
      await renderReleasePanel(box, ws);
    } catch (err) {
      say(c, err.message, true);
    }
  }));
  c.append(recipe);
  if (draft) {
    c.append(el('p', 'small', draft.current ? t('Now {current}, next {next} (tag {tag}). {n} commits since {last}.', { current: draft.current, next: draft.next ?? '?', tag: draft.tag ?? '?', n: draft.commits.length, last: draft.lastTag ?? t('the start') }) : t('No version found (package.json, Cargo.toml, pyproject.toml or VERSION). Type the new version below.')));
    if (draft.dirty) c.append(el('p', 'small callout-warn', t('{n} files have changes that aren’t committed. Commit them first.', { n: draft.dirty })));
    const version = input(draft.next ?? '', { placeholder: '1.0.0' });
    const notes = el('textarea', 'ship-notes');
    notes.rows = 8;
    notes.value = draft.notes;
    c.append(field(t('New version'), version), field(t('Release notes'), notes));
    c.append(el('div', 'ship-acts'));
    c.lastChild.append(btn(t('Make the release here'), 'small', async (b) => {
      b.disabled = true;
      try {
        await api(`/shipping/project/${encodeURIComponent(ws)}/release`, { method: 'POST', body: { version: version.value.trim(), notes: notes.value, bump: bump.value } });
        await renderReleasePanel(box, ws);
      } catch (err) {
        say(c, err.message, true);
        b.disabled = false;
      }
    }));
  }
  const made = (view.releases ?? []).filter((x) => x.kind === 'release');
  if (made.length) {
    const list = el('ul', 'ship-list');
    for (const m of made.slice(0, 5)) {
      const li = el('li', 'ship-item');
      li.append(statusChip(m.status), ' ', el('span', '', m.title), ' ', el('span', 'muted small', when(m.startedAt)));
      if (m.status === 'ok' && !m.data?.published) {
        li.append(el('div', 'ship-acts'));
        li.lastChild.append(btn(t('Publish'), 'small', async (b) => {
          b.disabled = true;
          try {
            const r2 = await api(`/shipping/project/${encodeURIComponent(ws)}/release/${m.id}/publish`, { method: 'POST', body: {} });
            approvalBox(li, r2, () => void renderReleasePanel(box, ws));
          } catch (err) {
            say(c, err.message, true);
            b.disabled = false;
          }
        }));
      }
      list.append(li);
    }
    c.append(list);
  }
}

// ------------------------------------------------------------------ deploy targets

function targetForm(box, ws, servers, t0, done) {
  const f = el('div', 'ship-form');
  const name = input(t0?.name ?? '', { placeholder: t('web box') });
  const server = select(servers.map((s) => [s.id, s.name]), t0?.server ?? servers[0]?.id);
  const commands = el('textarea', 'ship-cmds');
  commands.rows = 4;
  commands.value = (t0?.commands ?? []).join('\n');
  commands.placeholder = 'cd /srv/app && git pull\nnpm ci\nsystemctl restart app';
  const health = input(t0?.healthUrl ?? '', { placeholder: 'https://example.com/health' });
  const rollback = input(t0?.rollback ?? '', { placeholder: 'cd /srv/app && git checkout HEAD~1 && systemctl restart app' });
  f.append(
    field(t('Name'), name),
    field(t('Server'), server, t('One of your servers from Settings → Projects & building → Servers over SSH. She signs in there with her own key.')),
    field(t('Commands, one per line'), commands, t('Run in order on the server. She stops at the first one that fails.')),
    field(t('Health check address'), health, t('After the commands she opens this address. If it doesn’t answer, the deploy counts as failed.')),
    field(t('Rollback command'), rollback, t('What undoes a deploy. The Roll back button runs it, after your OK.')),
  );
  f.append(el('div', 'ship-acts'));
  f.lastChild.append(
    btn(t('Save'), 'small', async () => {
      try {
        await api(t0 ? `/shipping/project/${encodeURIComponent(ws)}/targets/${t0.id}` : `/shipping/project/${encodeURIComponent(ws)}/targets`, { method: t0 ? 'PUT' : 'POST', body: { name: name.value, server: server.value, commands: commands.value, healthUrl: health.value, rollback: rollback.value } });
        done();
      } catch (err) {
        say(f, err.message, true);
      }
    }),
    btn(t('Cancel'), 'ghost small', () => f.remove()),
  );
  return f;
}

export async function renderDeployPanel(box, ws) {
  const c = card(t('Deploy'), t('Named places to ship this project to: a server, the commands to run there, a health check and a rollback. Every deploy and every rollback needs your OK and is kept with its output.'));
  box.replaceChildren(c);
  let view;
  let servers = [];
  try {
    view = await api(P(ws));
    servers = (await api('/shipping')).servers;
  } catch (err) {
    return say(c, err.message, true);
  }
  const redraw = () => void renderDeployPanel(box, ws);
  if (!servers.length) c.append(el('p', 'muted small', t('Add a server first: Settings → Projects & building → Servers over SSH.')));
  const list = el('ul', 'ship-list');
  for (const tg of view.targets) {
    const li = el('li', 'ship-item');
    li.append(el('strong', '', tg.name), ' ', el('span', 'muted small', t('on {server}, {n} commands', { server: tg.serverName ?? tg.server, n: tg.commands.length })));
    if (tg.last) li.append(el('br'), statusChip(tg.last.status), ' ', el('span', 'small', tg.last.title), ' ', el('span', 'muted small', when(tg.last.at)));
    const acts = el('div', 'ship-acts');
    const run = (rollback) => async (b) => {
      b.disabled = true;
      try {
        const r = await api(`/shipping/project/${encodeURIComponent(ws)}/targets/${tg.id}/${rollback ? 'rollback' : 'deploy'}`, { method: 'POST', body: {} });
        approvalBox(li, r, redraw);
      } catch (err) {
        say(li, err.message, true);
        b.disabled = false;
      }
    };
    acts.append(btn(t('Deploy'), 'small', run(false)));
    if (tg.rollback) acts.append(btn(t('Roll back'), 'ghost small', run(true)));
    acts.append(
      btn(t('Edit'), 'ghost small', () => li.append(targetForm(box, ws, servers, tg, redraw))),
      btn(t('Remove'), 'ghost small', async () => {
        if (!confirm(t('Remove the target {name}?', { name: tg.name }))) return;
        await api(`/shipping/project/${encodeURIComponent(ws)}/targets/${tg.id}`, { method: 'DELETE' }).catch((err) => say(li, err.message, true));
        redraw();
      }),
    );
    li.append(acts);
    list.append(li);
  }
  if (view.targets.length) c.append(list);
  else c.append(el('p', 'muted small', t('No targets yet.')));
  const history = view.runs.filter((r) => r.kind === 'deploy' || r.kind === 'rollback');
  if (history.length) {
    const h = el('details', 'ship-history');
    h.append(el('summary', 'small', t('History')));
    const hl = el('ul', 'ship-list');
    for (const r of history.slice(0, 15)) {
      const li = el('li', 'ship-item');
      li.append(statusChip(r.status), ' ', el('span', 'small', r.title), ' ', el('span', 'muted small', when(r.startedAt)), outputToggle(r));
      hl.append(li);
    }
    h.append(hl);
    c.append(h);
  }
  if (servers.length) c.append(btn(t('Add a target'), 'ghost small', (b) => b.replaceWith(targetForm(box, ws, servers, null, redraw))));
}

// ------------------------------------------------------------------ uptime

function monitorLine(m) {
  const s = m.state ?? {};
  if (m.paused) return t('Paused');
  if (s.ok === undefined) return t('Not checked yet');
  if (s.ok) return t('Up ({ms} ms, {when})', { ms: s.ms ?? '?', when: when(s.lastAt) });
  return t('Down since {when}: {error}', { when: when(s.downSince ?? s.lastAt), error: s.error ?? '' });
}

/** The uptime checks of one project (ws) or all of them (ws null: the Settings page's list). */
export async function renderUptimePanel(box, ws = null) {
  const c = card(t('Uptime checks'), t('She opens each address every 5 minutes or more and tells you when it stops answering and when it is back. A log on one of your servers can be watched too, after your OK: only the end of that one file is read.'));
  box.replaceChildren(c);
  let list;
  let base;
  try {
    list = (await api(`/shipping/monitors${ws ? `?workspace=${encodeURIComponent(ws)}` : ''}`)).monitors;
    base = await api('/shipping');
  } catch (err) {
    return say(c, err.message, true);
  }
  const redraw = () => void renderUptimePanel(box, ws);
  const ul = el('ul', 'ship-list');
  for (const m of list) {
    const li = el('li', 'ship-item');
    const up = m.state?.ok;
    li.append(el('span', `ship-dot ${m.paused || up === undefined ? '' : up ? 'ship-up' : 'ship-down'}`), ' ', el('strong', '', m.url), ' ', el('span', 'muted small', t('every {n} min', { n: m.everyMin })), el('br'), el('span', 'small', monitorLine(m)));
    if (m.log) {
      li.append(el('br'), el('span', 'small muted', t('Log: {path} on {server}', { path: m.log.path, server: m.serverName ?? m.log.server })));
      if (m.logWaiting) li.append(' ', el('span', 'ship-chip ship-waiting', t('Waiting for your OK')));
      if (m.state?.logError) li.append(el('br'), el('span', 'small callout-warn', m.state.logError));
    }
    const acts = el('div', 'ship-acts');
    acts.append(
      btn(t('Check now'), 'ghost small', async (b) => {
        b.disabled = true;
        await api(`/shipping/monitors/${m.id}/check`, { method: 'POST', body: {} }).catch((err) => say(li, err.message, true));
        redraw();
      }),
      btn(m.paused ? t('Resume') : t('Pause'), 'ghost small', async () => {
        await api(`/shipping/monitors/${m.id}`, { method: 'PUT', body: { paused: !m.paused } }).catch((err) => say(li, err.message, true));
        redraw();
      }),
    );
    if (m.logWaiting)
      acts.append(btn(t('Ask again'), 'ghost small', async () => {
        try {
          const r = await api(`/shipping/monitors/${m.id}/log`, { method: 'POST', body: {} });
          if (r.approval) approvalBox(li, r.approval, redraw);
        } catch (err) {
          say(li, err.message, true);
        }
      }));
    acts.append(btn(t('Remove'), 'ghost small', async () => {
      if (!confirm(t('Stop checking {url}?', { url: m.url }))) return;
      await api(`/shipping/monitors/${m.id}`, { method: 'DELETE' }).catch((err) => say(li, err.message, true));
      redraw();
    }));
    li.append(acts);
    ul.append(li);
  }
  if (list.length) c.append(ul);
  else c.append(el('p', 'muted small', t('No addresses checked yet.')));
  // Add one.
  const f = el('div', 'ship-form');
  const url = input('', { placeholder: 'https://example.com/health' });
  const every = select(base.everyChoices.map((n) => [n, t('Every {n} minutes', { n })]), 5);
  const logOn = check(t('Also watch a log on a server'), false);
  const server = select(base.servers.map((s) => [s.id, s.name]), base.servers[0]?.id);
  const path = input('', { placeholder: '/var/log/app/error.log' });
  const words = input('', { placeholder: 'error, exception, fatal' });
  const logBox = el('div', 'ship-log-box');
  logBox.hidden = true;
  logBox.append(field(t('Server'), server), field(t('Log file'), path), field(t('Words that mean a problem'), words, t('A new line with any of these words counts. Empty: error, exception, fatal, panic, traceback.')));
  logOn.box.addEventListener('change', () => (logBox.hidden = !logOn.box.checked));
  f.append(field(t('Address'), url), field(t('How often'), every));
  if (base.servers.length) f.append(logOn.label, logBox);
  f.append(btn(t('Add the check'), 'small', async () => {
    try {
      const r = await api('/shipping/monitors', { method: 'POST', body: { url: url.value.trim(), everyMin: Number(every.value), ...(ws ? { workspace: ws } : {}), ...(logOn.box.checked ? { log: { server: server.value, path: path.value.trim(), words: words.value } } : {}) } });
      await renderUptimePanel(box, ws);
      if (r.approval) approvalBox(box.firstChild, r.approval, redraw);
    } catch (err) {
      say(f, err.message, true);
    }
  }));
  c.append(f);
}

// ------------------------------------------------------------------ the Settings page

let picked = '';

/** Settings → Projects & building → Shipping code opened: the project list, then the five panels for the picked one. */
export async function loadShippingSettings() {
  const pick = $('#ship-project');
  const panels = $('#ship-panels');
  if (!pick || !panels) return;
  let base;
  try {
    base = await api('/shipping');
  } catch (err) {
    panels.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  if (!picked || !base.projects.includes(picked)) picked = base.projects.find((p) => p !== 'main') ?? base.projects[0] ?? 'main';
  pick.replaceChildren(...base.projects.map((p) => {
    const o = el('option', '', p);
    o.value = p;
    o.selected = p === picked;
    return o;
  }));
  if (!pick.dataset.wired) {
    pick.dataset.wired = '1';
    pick.addEventListener('change', () => {
      picked = pick.value;
      void showProject(picked);
    });
  }
  await showProject(picked);
}

async function showProject(ws) {
  const panels = $('#ship-panels');
  if (!panels) return;
  const boxes = [renderCiPanel, renderPackagesPanel, renderReleasePanel, renderDeployPanel, renderUptimePanel].map((fn) => {
    const b = el('div', 'ship-panel');
    void fn(b, ws);
    return b;
  });
  panels.replaceChildren(...boxes);
  void renderHistory(ws);
}

async function renderHistory(ws) {
  const box = $('#ship-history');
  if (!box) return;
  let view;
  try {
    view = await api(P(ws));
  } catch {
    box.replaceChildren();
    return;
  }
  if (!view.runs.length) {
    box.replaceChildren(el('p', 'muted small', t('Nothing yet.')));
    return;
  }
  const ul = el('ul', 'ship-list');
  for (const r of view.runs) {
    const li = el('li', 'ship-item');
    li.append(statusChip(r.status), ' ', el('span', 'small', r.title), ' ', el('span', 'muted small', when(r.startedAt)), outputToggle(r));
    ul.append(li);
  }
  box.replaceChildren(ul);
}

// ------------------------------------------------------------------ the chat card

/** A shipping notice in the chat (stored as `ship:<text>`, meta.ship): the text, log lines and its buttons. */
export function shipNotice(m) {
  const s = m.meta?.ship ?? {};
  const card0 = el('div', `msg notice ship-notice ship-n-${s.kind ?? 'info'}`);
  card0.append(el('p', 'small', m.content));
  if (Array.isArray(s.lines) && s.lines.length) card0.append(el('pre', 'ship-pre', s.lines.join('\n')));
  const acts = el('div', 'ship-acts');
  if (s.fix && s.runId) acts.append(btn(s.kind === 'ci' ? t('Ask her to fix it') : t('Start a fix'), 'small', (b) => startFix(s.runId, b)));
  if (ctx?.openSettings) acts.append(btn(t('Shipping code'), 'ghost small', () => ctx.openSettings('ab-shipping')));
  if (acts.childElementCount) card0.append(acts);
  return card0;
}

export function initShipping(c) {
  ctx = c;
}
