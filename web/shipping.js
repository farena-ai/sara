// T207 B: shipping a coding project (src/shipping/*.ts, /api/shipping). Five panels, each a small
// render function a project page can show (renderCiPanel, renderPackagesPanel, renderReleasePanel,
// renderDeployPanel, renderUptimePanel), the Settings → Projects & building → Shipping code page that shows
// them for a picked project, and the chat card for a shipping notice (shipNotice). Anything that
// acts outside her own data waits for the owner's OK: the card in the project's Shipping chat, and
// Allow / Deny right here. Everything the server sends is set as text, never as markup.
// T212 B: Re-run failed jobs (after OK) and Watch a pull request until green on the CI card (C5), the
// Before you release card (C13: secret scan, semgrep, packages, SBOM), and the GitLab connection on
// Settings → Connections → GitHub (C4).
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
      if (f.status === 'open') acts.append(btn(t('Re-run failed jobs'), 'ghost small', (b) => askRerun(f.id, li, b)));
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
  void renderPrWatches(c, ws);
}

/** T212 B (C5): Re-run failed jobs: the approval card, here and in the project's Shipping chat. */
async function askRerun(runId, host, b) {
  if (b) b.disabled = true;
  try {
    const r = await api(`/shipping/runs/${runId}/rerun`, { method: 'POST', body: {} });
    approvalBox(host, r);
  } catch (err) {
    if (b) {
      b.disabled = false;
      b.title = err.message;
    }
  }
}

const PR_STATE = { pending: () => t('Checks running'), red: () => t('A check failed'), green: () => t('Green'), ended: () => t('Not watched') };

/** T212 B (C5): watch a pull request until all its checks are green. */
async function renderPrWatches(c, ws) {
  const wrap = el('div', 'ship-prwatch');
  wrap.append(el('h4', 'ship-card-h', t('Watch a pull request until green')), tip(t('She looks at the pull request’s checks every 5 minutes and tells you once all are green, or when one fails (with its log, Ask her to fix it and Re-run failed jobs). It stops when it is merged or closed, or after a week.')));
  const pr = input('', { placeholder: t('Link, owner/name#7 or 7') });
  const row = el('div', 'ship-row');
  row.append(field(t('Pull request'), pr), btn(t('Watch'), 'ghost small', async (b) => {
    b.disabled = true;
    try {
      await api(`/shipping/project/${encodeURIComponent(ws)}/prwatch`, { method: 'POST', body: { pr: pr.value.trim() } });
      wrap.remove();
      void renderPrWatches(c, ws);
    } catch (err) {
      say(c, err.message, true);
      b.disabled = false;
    }
  }));
  wrap.append(row);
  let v;
  try {
    v = await api(P(ws));
  } catch {
    v = { prWatches: [] };
  }
  if (v.prWatches?.length) {
    const list = el('ul', 'ship-list');
    for (const w of v.prWatches.slice(0, 6)) {
      const li = el('li', 'ship-item');
      li.append(el('span', `ship-chip ${w.state === 'green' ? 'ship-ok' : w.state === 'red' ? 'ship-failed' : ''}`, PR_STATE[w.state]?.() ?? w.state), ' ', el('span', 'small', w.title));
      if (w.checks.length) li.append(' ', el('span', 'muted small', w.checks.length === 1 ? t('{ok} of 1 check green', { ok: w.checks.filter((x) => x.conclusion === 'success').length }) : t('{ok} of {n} checks green', { ok: w.checks.filter((x) => x.conclusion === 'success').length, n: w.checks.length })));
      if (w.status === 'running') {
        const acts = el('div', 'ship-acts');
        acts.append(btn(t('Stop watching'), 'ghost small', async () => {
          try {
            await api(`/shipping/project/${encodeURIComponent(ws)}/prwatch/${w.id}`, { method: 'DELETE' });
            wrap.remove();
            void renderPrWatches(c, ws);
          } catch (err) {
            say(c, err.message, true);
          }
        }));
        li.append(acts);
      }
      list.append(li);
    }
    wrap.append(list);
  }
  c.append(wrap);
}

// ------------------------------------------------------------------ T212 B (C13): before you release

const SECRET_TITLE = {
  'private-key': () => t('A private key'),
  'aws-key': () => t('An AWS access key'),
  'github-token': () => t('A GitHub token'),
  'gitlab-token': () => t('A GitLab token'),
  'slack-token': () => t('A Slack token'),
  'stripe-key': () => t('A live Stripe key'),
  'google-key': () => t('A Google API key'),
  'ai-key': () => t('An AI service key'),
  'password-in-code': () => t('A password or key written into the code'),
  'secret-in-code': () => t('A secret written into the code'),
};
const VERDICT = { clear: () => t('Clear'), look: () => t('Worth a look'), stop: () => t('Fix before releasing') };
const SAST_SEV = { high: () => t('High'), medium: () => t('Moderate'), low: () => t('Low') };

export async function renderSecurityPanel(box, ws) {
  const c = card(t('Before you release'), t('A secret scan of every file in git, semgrep’s code scan when it is installed, the packages with known problems, and an SBOM (CycloneDX) of everything the project uses. It runs here, at most 10 minutes, on 2 cores. Nothing is sent anywhere.'));
  box.replaceChildren(c);
  let v;
  try {
    v = await api(`/shipping/project/${encodeURIComponent(ws)}/scan`);
  } catch (err) {
    return say(c, err.message, true);
  }
  const acts = el('div', 'ship-acts');
  acts.append(btn(v.running ? t('Checking…') : t('Check now'), 'small', async (b) => {
    b.disabled = true;
    say(c, t('Checking… this can take a few minutes. It shows in the jobs strip.'));
    try {
      const r = await api(`/shipping/project/${encodeURIComponent(ws)}/scan`, { method: 'POST', body: {} });
      for (let i = 0; i < 300; i++) {
        await new Promise((res) => setTimeout(res, 2000));
        const run = (await api(`/shipping/runs/${r.run.id}`)).run;
        if (run.status !== 'running') break;
      }
    } catch (err) {
      say(c, err.message, true);
    }
    await renderSecurityPanel(box, ws);
  }));
  if (v.running) acts.firstChild.disabled = true;
  c.append(acts);
  if (!v.semgrep) {
    const spot = el('div', 'prq-host');
    const line = el('p', 'muted small', t('semgrep (the code scan) isn’t installed. The rest of the check works without it.'));
    line.append(' ', btn(t('Install it for me'), 'ghost small', async () => {
      const { installProgram } = await import('./prereqs.js');
      void installProgram('semgrep', spot, () => void renderSecurityPanel(box, ws));
    }));
    c.append(line, spot);
  }
  const r = v.latest;
  if (!r) {
    c.append(el('p', 'muted small', t('Not checked yet. Check before each release.')));
    return;
  }
  c.append(el('p', `small ${r.verdict === 'stop' ? 'callout-warn' : ''}`, `${VERDICT[r.verdict]?.() ?? r.verdict} · ${t('Checked {when}.', { when: when(r.at) })}`));
  if (v.stale) c.append(el('p', 'small callout-warn', t('There are newer commits than this check. Check again before releasing.')));
  const list = el('ul', 'ship-list');
  const line = (chip, cls, text) => {
    const li = el('li', 'ship-item');
    li.append(el('span', `ship-chip ${cls}`, chip), ' ', el('span', 'small', text));
    list.append(li);
    return li;
  };
  line(t('Secrets'), r.secrets.length ? 'ship-failed' : 'ship-ok', r.secrets.length ? (r.files === 1 ? t('{n} found in 1 file', { n: r.secrets.length }) : t('{n} found in {files} files', { n: r.secrets.length, files: r.files })) : r.files === 1 ? t('None in 1 file') : t('None in {files} files', { files: r.files }));
  for (const x of r.secrets.slice(0, 8)) line('', '', `${x.file}:${x.line} ${SECRET_TITLE[x.rule]?.() ?? x.title}${x.preview ? ` (${x.preview})` : ''}`).firstChild.remove();
  line(t('Code scan'), r.sastState !== 'ran' ? '' : r.sast.some((x) => x.severity === 'high') ? 'ship-failed' : 'ship-ok', r.sastState === 'ran' ? (r.sast.length === 1 ? t('1 finding from semgrep') : t('{n} findings from semgrep', { n: r.sast.length })) : r.sastState === 'missing' ? t('Not run: semgrep isn’t installed') : t('Stopped before the end'));
  for (const x of r.sast.slice(0, 8)) {
    const li = line(SAST_SEV[x.severity]?.() ?? x.severity, x.severity === 'high' ? 'ship-sev-high' : '', `${x.file}:${x.line} ${x.message}`);
    li.classList.add('ship-sast');
  }
  line(t('Packages'), r.deps.high ? 'ship-failed' : r.deps.vulnerable ? '' : 'ship-ok', t('{vulnerable} with known security problems ({high} high or critical), {outdated} out of date', { vulnerable: r.deps.vulnerable, high: r.deps.high, outdated: r.deps.outdated }));
  const sbom = line(t('Bill of materials'), 'ship-ok', r.sbom.components === 1 ? t('1 component (CycloneDX 1.5)') : t('{n} components (CycloneDX 1.5)', { n: r.sbom.components }));
  const a = el('a', 'small', t('Download'));
  a.href = `/api/shipping/project/${encodeURIComponent(ws)}/sbom`;
  a.download = `${ws}.cdx.json`;
  sbom.append(' ', a);
  c.append(list);
}

// ------------------------------------------------------------------ T212 B (C4): GitLab on Settings → GitHub

function wireGitlab() {
  const save = $('#glab-save');
  if (!save || save.dataset.wired) return;
  save.dataset.wired = '1';
  const status = $('#glab-status');
  const show = async () => {
    try {
      const v = await api('/gitlab');
      $('#glab-url').value = v.url;
      $('#glab-token').placeholder = v.hasToken ? t('saved') : t('not set');
      $('#glab-clear').hidden = !v.hasToken;
      status.textContent = v.hasToken ? t('GitLab is connected. Merge request links work like pull request links.') : '';
    } catch {
      /* the owner's only */
    }
  };
  save.addEventListener('click', async () => {
    try {
      const token = $('#glab-token').value.trim();
      await api('/gitlab', { method: 'PUT', body: { url: $('#glab-url').value.trim(), ...(token ? { token } : {}) } });
      $('#glab-token').value = '';
      await show();
    } catch (err) {
      status.textContent = err.message;
    }
  });
  $('#glab-clear')?.addEventListener('click', async () => {
    try {
      await api('/gitlab', { method: 'PUT', body: { token: '', url: $('#glab-url').value.trim() } });
      await show();
    } catch (err) {
      status.textContent = err.message;
    }
  });
  // Read when the GitHub page opens (not on every start of the app).
  const page = save.closest('section');
  if (!page || typeof MutationObserver !== 'function') return void show();
  new MutationObserver(() => {
    if (!page.hidden) void show();
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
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
    c.append(el('p', 'small', draft.current ? (draft.commits.length === 1 ? t('Now {current}, next {next} (tag {tag}). 1 commit since {last}.', { current: draft.current, next: draft.next ?? '?', tag: draft.tag ?? '?', last: draft.lastTag ?? t('the start') }) : t('Now {current}, next {next} (tag {tag}). {n} commits since {last}.', { current: draft.current, next: draft.next ?? '?', tag: draft.tag ?? '?', n: draft.commits.length, last: draft.lastTag ?? t('the start') })) : t('No version found (package.json, Cargo.toml, pyproject.toml or VERSION). Type the new version below.')));
    if (draft.dirty) c.append(el('p', 'small callout-warn', draft.dirty === 1 ? t('1 file has changes that aren’t committed. Commit it first.') : t('{n} files have changes that aren’t committed. Commit them first.', { n: draft.dirty })));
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

// T212 C11: the kinds of target (src/shipping/deploy-kinds.ts). Own server: plain commands, a systemd
// service or containers (commands made from a short form). Cloud: Cloudflare Pages, Fly or Vercel from
// this computer with the project's tokens. Each has a plain cost note.
const DEPLOY_KIND = {
  ssh: () => t('Own server: my commands'),
  systemd: () => t('Own server: a systemd service'),
  container: () => t('Own server: containers (Compose)'),
  'cloudflare-pages': () => 'Cloudflare Pages',
  fly: () => 'Fly.io',
  vercel: () => 'Vercel',
};
const CLOUD = ['cloudflare-pages', 'fly', 'vercel'];

function targetForm(box, ws, servers, t0, done) {
  const f = el('div', 'ship-form');
  const x0 = t0?.extras ?? { kind: 'ssh', branch: 'main' };
  const kind = select(Object.keys(DEPLOY_KIND).filter((k) => servers.length || CLOUD.includes(k)).map((k) => [k, DEPLOY_KIND[k]()]), x0.kind);
  const name = input(t0?.name ?? '', { placeholder: t('web box') });
  const server = select(servers.map((s) => [s.id, s.name]), t0?.server || servers[0]?.id);
  const commands = el('textarea', 'ship-cmds');
  commands.rows = 4;
  commands.value = (t0?.commands ?? []).join('\n');
  commands.placeholder = 'cd /srv/app && git pull\nnpm ci\nsystemctl restart app';
  const health = input(t0?.healthUrl ?? '', { placeholder: 'https://example.com/health' });
  const rollback = input(t0?.rollback ?? '', { placeholder: 'cd /srv/app && git checkout HEAD~1 && systemctl restart app' });
  const site = input(x0.site ?? '', { placeholder: 'shop' });
  const dir = input(x0.dir ?? '', { placeholder: '/srv/{site}' });
  const service = input(x0.service ?? '', { placeholder: '{site}' });
  const build = input(x0.build ?? '', { placeholder: 'npm run build' });
  const branch = input(x0.branch ?? 'main', { placeholder: 'main' });
  const preview = input(x0.previewUrl ?? '', { placeholder: 'https://{branch}.preview.example.com' });
  const cost = el('p', 'small');
  const fields = {
    server: field(t('Server'), server, t('One of your servers from Settings → Projects & building → Servers over SSH. She signs in there with her own key.')),
    commands: field(t('Commands, one per line'), commands, t('Run in order on the server. She stops at the first one that fails.')),
    site: field(t('App or project name'), site, t('Cloudflare Pages: the Pages project. Fly: your app, made by you (she never makes one). Vercel: optional. Own server: fills {site}.')),
    dir: field(t('Folder'), dir, t('Own server: the app’s folder there, like /srv/shop. Pages and Vercel: the folder in the project that is published, like dist.')),
    service: field(t('Service'), service, t('The systemd service she restarts, like shop for shop.service.')),
    build: field(t('Build first'), build, t('A command run here before the upload, like npm run build. Optional.')),
    branch: field(t('Production branch'), branch, t('Deploying this branch updates the live site. Any other branch deploys as a preview with its own address.')),
    preview: field(t('Preview address'), preview, t('Own server: the address of a branch preview, like https://{branch}.preview.example.com. {branch} and {site} in the commands are filled in at each deploy.')),
    health: field(t('Health check address'), health, t('After the commands she opens this address. If it doesn’t answer, the deploy counts as failed.')),
    rollback: field(t('Rollback command'), rollback, t('What undoes a deploy. The Roll back button runs it, after your OK.')),
  };
  const COSTS = {
    ssh: () => t('Free: your own server.'),
    systemd: () => t('Free: your own server.'),
    container: () => t('Free: your own server.'),
    'cloudflare-pages': () => t('Free on the Cloudflare Pages free plan. Needs the project secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.'),
    fly: () => t('Fly bills by use (the smallest machine is about 2 dollars a month). She deploys only to an app you made. Needs the project secret FLY_API_TOKEN.'),
    vercel: () => t('Free on the Vercel Hobby plan (personal, non-commercial use); she never changes your plan. Needs the project secret VERCEL_TOKEN.'),
  };
  const sync = () => {
    const k = kind.value;
    const cloud = CLOUD.includes(k);
    const own = k === 'systemd' || k === 'container';
    fields.server.hidden = cloud;
    fields.commands.hidden = cloud;
    fields.rollback.hidden = cloud;
    fields.site.hidden = k === 'ssh';
    fields.dir.hidden = k === 'ssh' || k === 'fly';
    fields.service.hidden = k !== 'systemd';
    fields.build.hidden = !cloud || k === 'fly';
    fields.preview.hidden = cloud;
    commands.placeholder = own ? t('Empty: made from the folder and the service') : 'cd /srv/app && git pull\nnpm ci\nsystemctl restart app';
    cost.textContent = COSTS[k]?.() ?? '';
    cost.classList.toggle('callout-warn', k === 'fly');
  };
  kind.addEventListener('change', () => {
    if (!t0 && (kind.value === 'systemd' || kind.value === 'container')) commands.value = '';
    sync();
  });
  f.append(field(t('Kind'), kind, t('Where it goes: your own server (your commands, a systemd service or containers), or Cloudflare Pages, Fly or Vercel. Every deploy waits for your OK.')), field(t('Name'), name), ...Object.values(fields), cost);
  sync();
  f.append(el('div', 'ship-acts'));
  f.lastChild.append(
    btn(t('Save'), 'small', async () => {
      try {
        const body = { kind: kind.value, name: name.value, healthUrl: health.value, branch: branch.value, site: site.value, dir: dir.value, service: service.value, build: build.value, previewUrl: preview.value };
        if (!CLOUD.includes(kind.value)) Object.assign(body, { server: server.value, commands: commands.value, rollback: rollback.value });
        await api(t0 ? `/shipping/project/${encodeURIComponent(ws)}/targets/${t0.id}` : `/shipping/project/${encodeURIComponent(ws)}/targets`, { method: t0 ? 'PUT' : 'POST', body });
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
  const c = card(t('Deploy'), t('Named places to ship this project to: your own server, Cloudflare Pages, Fly or Vercel, each with a cost note. A branch can go out as a preview. Every deploy and every rollback needs your OK and is kept with its output.'));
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
  if (!servers.length) c.append(el('p', 'muted small', t('For your own server, add it first: Settings → Projects & building → Servers over SSH. Cloudflare Pages, Fly and Vercel need no server.')));
  const list = el('ul', 'ship-list');
  for (const tg of view.targets) {
    const li = el('li', 'ship-item');
    const kindName = DEPLOY_KIND[tg.extras?.kind ?? 'ssh']?.() ?? '';
    li.append(el('strong', '', tg.name), ' ', el('span', 'muted small', CLOUD.includes(tg.extras?.kind) ? `${kindName}${tg.extras.site ? ` · ${tg.extras.site}` : ''}` : tg.commands.length === 1 ? t('on {server}, 1 command', { server: tg.serverName ?? tg.server }) : t('on {server}, {n} commands', { server: tg.serverName ?? tg.server, n: tg.commands.length })));
    if (tg.cost) li.append(el('br'), el('span', `small ${tg.extras?.kind === 'fly' ? 'callout-warn' : 'muted'}`, tg.cost));
    for (const pv of tg.previews ?? []) {
      const a = el('a', 'small', pv.url);
      a.href = pv.url;
      a.target = '_blank';
      a.rel = 'noopener';
      li.append(el('br'), el('span', 'muted small', t('Preview of {branch}: ', { branch: pv.branch })), a);
    }
    if (tg.last) li.append(el('br'), statusChip(tg.last.status), ' ', el('span', 'small', tg.last.title), ' ', el('span', 'muted small', when(tg.last.at)));
    const acts = el('div', 'ship-acts');
    const run = (rollback) => async (b) => {
      b.disabled = true;
      try {
        const r = await api(`/shipping/project/${encodeURIComponent(ws)}/targets/${tg.id}/${rollback ? 'rollback' : 'deploy'}`, { method: 'POST', body: rollback || !previewBranch.value.trim() ? {} : { branch: previewBranch.value.trim() } });
        approvalBox(li, r, redraw);
      } catch (err) {
        say(li, err.message, true);
        b.disabled = false;
      }
    };
    // T212 C11: a branch other than the production one deploys as a preview with its own address.
    const previewBranch = input('', { placeholder: t('Branch for a preview') });
    previewBranch.setAttribute('aria-label', t('Branch for a preview'));
    acts.append(btn(t('Deploy'), 'small', run(false)), previewBranch);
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
  c.append(btn(t('Add a target'), 'ghost small', (b) => b.replaceWith(targetForm(box, ws, servers, null, redraw))));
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
  const every = select(base.everyChoices.map((n) => [n, n === 1 ? t('Every minute') : t('Every {n} minutes', { n })]), 5);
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
  const boxes = [renderCiPanel, renderPackagesPanel, renderSecurityPanel, renderReleasePanel, renderDeployPanel, renderUptimePanel].map((fn) => {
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
  if (s.rerun && s.runId) acts.append(btn(t('Re-run failed jobs'), 'ghost small', (b) => askRerun(s.runId, card0, b)));
  if (ctx?.openSettings) acts.append(btn(t('Shipping code'), 'ghost small', () => ctx.openSettings('ab-shipping')));
  if (acts.childElementCount) card0.append(acts);
  return card0;
}

export function initShipping(c) {
  ctx = c;
  wireGitlab();
}
