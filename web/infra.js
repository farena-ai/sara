// T212 C7, C8, C12: three cards on the project page under Platforms and foundations (src/routes/infra.ts):
// Databases (live Postgres, MySQL or SQLite, read-only; a change waits for the owner's OK), the API
// workbench (requests, collections, contract tests from OpenAPI, a mock from the spec) and
// Infrastructure (Compose, Terraform and Ansible starters; plan, then apply after the card that shows the
// plan). Advanced developer panels: hidden in the Simple view (data-expert). Passwords are typed here and
// never shown again. Everything the server sends is set as text, never as markup.
import { serverText, t } from './naming.js';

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
  const a = el('textarea', o.cls ?? 'ship-cmds');
  a.value = value ?? '';
  a.rows = o.rows ?? 3;
  if (o.placeholder) a.placeholder = o.placeholder;
  a.spellcheck = false;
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
function check(label, on, tipText) {
  const l = el('label', 'row ship-check');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = Boolean(on);
  l.append(c, ' ', label);
  if (tipText) l.append(' ', tip(tipText));
  return { label: l, box: c };
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, { method: opts.method ?? 'GET', headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {}, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function card(host, title, tipText) {
  const d = el('details', 'phm-card plf-card');
  d.setAttribute('data-expert', ''); // advanced developer panel: hidden in the Simple view
  const s = el('summary', 'plf-sum');
  s.append(el('span', 'plf-title', title), ' ', tip(tipText));
  const body = el('div', 'plf-body');
  d.append(s, body);
  host.append(d);
  return body;
}
function note(box) {
  const p = el('p', 'small muted plf-note');
  p.setAttribute('role', 'status');
  box.append(p);
  return {
    el: p,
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
const RUN_STATUS = {
  waiting: () => t('Waiting for your OK'),
  running: () => t('Running'),
  ok: () => t('Done'),
  failed: () => t('Failed'),
  declined: () => t('Not done'),
};
const chip = (s) => el('span', `ship-chip ship-${s}`, RUN_STATUS[s]?.() ?? s);

/** Allow / Deny here; the same card waits in the project's Shipping chat. `follow` runs after Allow. */
function approvalBox(box, r, follow) {
  const wrap = el('div', 'ship-approval');
  wrap.setAttribute('role', 'status');
  const line = el('p', 'small', t('Waiting for your OK. The same card is in the project’s Shipping chat.'));
  const acts = el('div', 'ship-acts');
  const decide = async (yes) => {
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      acts.replaceChildren();
      line.textContent = yes ? t('Running…') : t('Not done.');
      if (yes && follow) line.textContent = (await follow()) ?? t('Done.');
    } catch (err) {
      line.textContent = err.message;
    }
  };
  if (r.approvalId) acts.append(btn(t('Allow'), 'small', () => decide(true)), btn(t('Deny'), 'ghost small', () => decide(false)));
  if (r.conversationId) acts.append(btn(t('Open the chat'), 'ghost small', () => (location.hash = `c=${r.conversationId}`)));
  wrap.append(line, acts);
  box.append(wrap);
}

/** A small table of rows (all text). */
function table(columns, rows) {
  const wrap = el('div', 'inf-table-wrap');
  const tb = el('table', 'inf-table');
  const head = el('tr');
  for (const c of columns) head.append(el('th', '', c));
  tb.append(head);
  for (const r of rows) {
    const tr = el('tr');
    for (const v of r) tr.append(el('td', '', v));
    tb.append(tr);
  }
  wrap.append(tb);
  return wrap;
}

/** The three cards of one project, after the platform cards (web/platform.js calls this). */
export async function renderInfraPanels(host, project) {
  if (!host || !project) return;
  let v;
  try {
    v = await api(`/infra/${project.id}`);
  } catch {
    return; // a household member or the demo: 403, nothing shown
  }
  const pid = project.id;
  renderDatabases(host, v, pid);
  renderWorkbench(host, v, pid);
  if (v.infra) renderInfra(host, v, pid);
}

// ------------------------------------------------------------ C7 databases

const kindLabel = { postgres: 'Postgres', mysql: 'MySQL', sqlite: 'SQLite' };
const LEVEL = { high: () => t('Big'), medium: () => t('Worth a look'), low: () => t('Small') };

function renderDatabases(host, v, pid) {
  const box = card(host, t('Databases'), t('Connect the project’s Postgres, MySQL or SQLite. Read-only by default: read the schema, run queries that only read, explain a query with advice. A change runs only after your OK. Passwords go into the project’s secrets.'));
  const n = note(box);
  const list = el('ul', 'ship-list');
  const work = el('div', 'inf-work');
  let dbs = v.databases;
  let current = dbs[0]?.id ?? null;
  const show = () => {
    list.replaceChildren();
    for (const d of dbs) {
      const li = el('li', 'ship-item');
      const where = d.kind === 'sqlite' ? d.file : `${d.user}@${d.host}:${d.port}/${d.database}`;
      li.append(el('strong', '', d.name), ' ', el('span', 'muted small', `${kindLabel[d.kind]} · ${where}`), ' ', el('span', 'ship-chip', t('Read-only')));
      if (d.kind !== 'sqlite' && !d.passwordSet) li.append(' ', el('span', 'ship-chip ship-failed', t('No password yet')));
      if (d.checked) li.append(el('br'), el('span', `small ${d.checked.ok ? '' : 'error'}`, d.checked.ok ? t('Connected: {what}', { what: d.checked.message }) : t('Could not connect: {why}', { why: d.checked.message })));
      const acts = el('div', 'ship-acts');
      acts.append(
        btn(t('Open'), 'small', () => {
          current = d.id;
          openWork();
        }),
        btn(t('Test'), 'ghost small', (b) =>
          busy(b, async () => {
            try {
              const r = await api(`/infra/${pid}/db/${d.id}/test`, { method: 'POST', body: {} });
              dbs = dbs.map((x) => (x.id === d.id ? r.database : x));
              show();
            } catch (err) {
              n.err(err);
            }
          }),
        ),
        btn(t('Edit'), 'ghost small', () => li.append(form(d))),
        btn(t('Remove'), 'ghost small', async () => {
          if (!confirm(t('Remove the connection {name}? The database itself is not touched.', { name: d.name }))) return;
          try {
            dbs = (await api(`/infra/${pid}/db/${d.id}`, { method: 'DELETE' })).databases;
            if (current === d.id) current = dbs[0]?.id ?? null;
            show();
            openWork();
          } catch (err) {
            n.err(err);
          }
        }),
      );
      li.append(acts);
      list.append(li);
    }
    if (!dbs.length) list.append(el('li', 'muted small', t('No database yet.')));
  };
  const form = (d) => {
    const f = el('div', 'ship-form');
    const name = input(d?.name ?? '', { placeholder: t('main'), max: 60 });
    const kind = select(v.dbKinds.map((k) => [k, kindLabel[k]]), d?.kind ?? 'postgres');
    const file = input(d?.file ?? '', { placeholder: 'data/app.db' });
    const host2 = input(d?.host ?? '', { placeholder: 'db.example.com' });
    const port = input(d?.port ?? '', { placeholder: '5432', type: 'number' });
    const database = input(d?.database ?? '', { placeholder: 'app' });
    const user = input(d?.user ?? '', { placeholder: 'app_reader' });
    const password = input('', { type: 'password', autocomplete: 'new-password', placeholder: d?.passwordSet ? t('Kept. Type to change it.') : '' });
    const ssl = check(t('Encrypted connection'), d?.ssl ?? false, t('Asks the server for TLS (Postgres sslmode=require, MySQL --ssl-mode=REQUIRED). Turn it on for a database on another computer.'));
    const sqliteRow = el('div', 'ship-row');
    sqliteRow.append(field(t('File'), file, t('The SQLite file, inside the project (like data/app.db) or a full path. It is opened read-only.')));
    const netRow = el('div', 'ship-row');
    netRow.append(field(t('Server'), host2), field(t('Port'), port), field(t('Database'), database), field(t('User'), user, t('Best a user that may only read. Changes still need your OK here either way.')), field(t('Password'), password, t('Kept encrypted in the project’s secrets and never shown again. She sees only the secret’s name.')), ssl.label);
    const sync = () => {
      sqliteRow.hidden = kind.value !== 'sqlite';
      netRow.hidden = kind.value === 'sqlite';
    };
    kind.addEventListener('change', sync);
    sync();
    const top = el('div', 'ship-row');
    top.append(field(t('Name'), name), field(t('Kind'), kind));
    const acts = el('div', 'ship-acts');
    acts.append(
      btn(t('Save'), 'small', (b) =>
        busy(b, async () => {
          const body = { name: name.value, kind: kind.value, ...(kind.value === 'sqlite' ? { file: file.value } : { host: host2.value, port: Number(port.value) || undefined, database: database.value, user: user.value, ssl: ssl.box.checked, ...(password.value ? { password: password.value } : {}) }) };
          try {
            const r = await api(d ? `/infra/${pid}/db/${d.id}` : `/infra/${pid}/db`, { method: d ? 'PUT' : 'POST', body });
            password.value = '';
            dbs = r.databases;
            current = r.database.id;
            f.remove();
            show();
            openWork();
          } catch (err) {
            n.err(err);
          }
        }),
      ),
      btn(t('Cancel'), 'ghost small', () => f.remove()),
    );
    f.append(top, sqliteRow, netRow, acts);
    return f;
  };
  const openWork = () => {
    work.replaceChildren();
    const d = dbs.find((x) => x.id === current);
    if (!d) return;
    work.append(el('h4', 'plf-h', t('Work with {name}', { name: d.name })));
    const sql = area('', { rows: 4, placeholder: 'SELECT id, email FROM users WHERE email LIKE \'alex%\' LIMIT 20' });
    const out = el('div', 'inf-out');
    const wn = note(work);
    const run = (path, render) => async (b) =>
      busy(b, async () => {
        wn.ok('');
        out.replaceChildren();
        try {
          render(await api(path, { method: 'POST', body: { sql: sql.value } }));
        } catch (err) {
          wn.err(err);
        }
      });
    const showAdvice = (advice) => {
      if (!advice.length) return out.append(el('p', 'small', t('No advice: the plan looks fine.')));
      const ul = el('ul', 'ship-list');
      for (const a of advice) {
        const li = el('li', 'ship-item small');
        li.append(el('span', `ship-chip ${a.level === 'high' ? 'ship-failed' : ''}`, LEVEL[a.level]?.() ?? a.level), ' ', a.text);
        if (a.sql) {
          li.append(el('pre', 'ship-pre', a.sql));
          if (v.project.hasCode)
            li.append(
              btn(t('Write it as a migration'), 'ghost small', (b) =>
                busy(b, async () => {
                  try {
                    const r = await api(`/infra/${pid}/db/advice`, { method: 'POST', body: { sql: a.sql } });
                    wn.ok(t('Wrote {files}', { files: r.file }));
                  } catch (err) {
                    wn.err(err);
                  }
                }),
              ),
            );
        }
        ul.append(li);
      }
      out.append(ul);
    };
    const acts = el('div', 'ship-acts');
    acts.append(
      btn(t('Run (read-only)'), 'small', run(`/infra/${pid}/db/${d.id}/query`, (r) => {
        const res = r.result;
        out.append(res.columns.length ? table(res.columns, res.rows) : el('p', 'small', t('No rows.')), el('p', 'muted small', (res.rows.length === 1 ? t('1 row in {ms} ms', { ms: res.ms }) : t('{n} rows in {ms} ms', { n: res.rows.length, ms: res.ms })) + (res.truncated ? ` ${t('(the first 200)')}` : '')));
      })),
      btn(t('Explain'), 'ghost small', run(`/infra/${pid}/db/${d.id}/explain`, (r) => {
        out.append(el('pre', 'ship-pre', r.plan));
        showAdvice(r.advice);
      })),
      btn(t('Slow queries'), 'ghost small', (b) =>
        busy(b, async () => {
          out.replaceChildren();
          try {
            const r = await api(`/infra/${pid}/db/${d.id}/slow`);
            if (!r.available) return out.append(el('p', 'small', r.note));
            if (!r.queries.length) return out.append(el('p', 'small', t('No query statistics yet.')));
            const ul = el('ul', 'ship-list');
            for (const q of r.queries) {
              const li = el('li', 'ship-item small');
              li.append(el('strong', '', q.calls === 1 ? t('{ms} ms on average, 1 call', { ms: q.meanMs }) : t('{ms} ms on average, {n} calls', { ms: q.meanMs, n: q.calls })), el('pre', 'ship-pre', q.query));
              for (const a of q.advice) li.append(el('p', 'small muted', a.text));
              ul.append(li);
            }
            out.append(ul);
          } catch (err) {
            wn.err(err);
          }
        }),
      ),
      btn(t('Schema'), 'ghost small', (b) =>
        busy(b, async () => {
          out.replaceChildren();
          try {
            const r = await api(`/infra/${pid}/db/${d.id}/schema`);
            if (!r.tables.length) return out.append(el('p', 'small', t('No tables.')));
            const diagram = el('div', 'plf-diagram');
            out.append(diagram);
            try {
              const { drawDiagram } = await import('./diagrams.js');
              await drawDiagram(diagram, r.mermaid);
            } catch {
              diagram.append(el('pre', 'ship-pre', r.mermaid));
            }
            const ul = el('ul', 'ship-list');
            for (const tb of r.tables) ul.append(el('li', 'small plf-ep', `${tb.name}${tb.rows !== null ? ` (~${tb.rows})` : ''}: ${tb.columns.map((c) => `${c.name} ${c.type}${c.key ? ` ${c.key}` : ''}`).join(', ')}`));
            out.append(ul);
            out.append(
              btn(t('Use as the design'), 'ghost small', (b2) =>
                busy(b2, async () => {
                  try {
                    const x = await api(`/infra/${pid}/db/${d.id}/schema/to-design`, { method: 'POST', body: {} });
                    wn.ok(x.tables === 1 ? t('1 table is now the project’s data design (Data and API).') : t('{n} tables are now the project’s data design (Data and API).', { n: x.tables }));
                  } catch (err) {
                    wn.err(err);
                  }
                }),
              ),
            );
          } catch (err) {
            wn.err(err);
          }
        }),
      ),
      btn(t('Run a change'), 'ghost small', (b) =>
        busy(b, async () => {
          out.replaceChildren();
          try {
            const r = await api(`/infra/${pid}/db/${d.id}/write`, { method: 'POST', body: { sql: sql.value } });
            approvalBox(out, r);
          } catch (err) {
            wn.err(err);
          }
        }),
      ),
    );
    work.append(field(t('SQL statement'), sql, t('Run takes one statement that only reads (at most 200 rows). Explain shows the plan without running it. Run a change asks you first and runs in one transaction.')), acts);
    if (v.project.hasCode) {
      const file = input('', { placeholder: 'db/migrations/0002_design.sql', max: 200 });
      file.classList.add('inf-url');
      const mig = el('div', 'ship-row');
      mig.append(
        field(t('Migration file'), file, t('A .sql file of the project, like the ones Data and API writes. It runs on this database after your OK.')),
        btn(t('Run on this database'), 'ghost small', (b) =>
          busy(b, async () => {
            out.replaceChildren();
            try {
              approvalBox(out, await api(`/infra/${pid}/db/${d.id}/write`, { method: 'POST', body: { file: file.value } }));
            } catch (err) {
              wn.err(err);
            }
          }),
        ),
      );
      work.append(mig);
    }
    work.append(out);
  };
  show();
  box.prepend(list);
  box.append(btn(t('Add a database'), 'ghost small', (b) => b.before(form(null))), work);
  openWork();
}

// ------------------------------------------------------------ C8 the API workbench

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const headersText = (hs) => (hs ?? []).map((h) => `${h.name}: ${h.value}`).join('\n');
const parseHeaders = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(':');
      return i < 0 ? { name: l, value: '' } : { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    });

function renderWorkbench(host, v, pid) {
  const box = card(host, t('API workbench'), t('Send requests and read the answers, keep them in collections, test the API against its OpenAPI file and make a mock from it. Write {{baseUrl}} for a variable and {{API_KEY}} for a project secret: values never sit in a request.'));
  const n = note(box);
  let wb = v.workbench;
  const vars = area(wb.vars.map((x) => `${x.name}=${x.value}`).join('\n'), { rows: 2, placeholder: 'baseUrl=http://127.0.0.1:4010' });
  const saveAll = async () => {
    const parsed = vars.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => ({ name: l.split('=')[0].trim(), value: l.slice(l.indexOf('=') + 1).trim() }));
    wb = (await api(`/infra/${pid}/api`, { method: 'PUT', body: { vars: parsed, collections: wb.collections } })).workbench;
  };
  // The request.
  const method = select(METHODS.map((m) => [m, m]), 'GET');
  const url = input('{{baseUrl}}/', { max: 2000 });
  url.classList.add('inf-url');
  const headers = area('', { rows: 2, placeholder: 'Authorization: Bearer {{API_KEY}}' });
  const body = area('', { rows: 3, placeholder: '{ "name": "Alex" }' });
  const reqName = input('', { placeholder: t('Name (optional)'), max: 80 });
  const coll = input(wb.collections[0]?.name ?? '', { placeholder: t('Collection'), max: 60 });
  const answer = el('div', 'inf-out');
  const load = (r) => {
    method.value = r.method;
    url.value = r.url;
    headers.value = headersText(r.headers);
    body.value = r.body ?? '';
    reqName.value = r.name ?? '';
  };
  const current = () => ({ method: method.value, url: url.value, headers: parseHeaders(headers.value), body: body.value, name: reqName.value });
  const showAnswer = (a) => {
    answer.replaceChildren();
    if (a.status === null) return answer.append(el('p', 'small error', t('No answer: {why}', { why: a.error ?? '' })));
    const line = el('p', 'small');
    line.append(el('span', `ship-chip ${a.status < 400 ? 'ship-ok' : 'ship-failed'}`, `${a.status} ${a.statusText}`), ' ', el('span', 'muted', a.size === 1 ? t('{ms} ms, 1 byte', { ms: a.ms }) : t('{ms} ms, {size} bytes', { ms: a.ms, size: a.size })));
    answer.append(line);
    const hd = el('details', 'ship-out');
    hd.append(el('summary', 'small', t('Headers')), el('pre', 'ship-pre', a.headers.map(([k, x]) => `${k}: ${x}`).join('\n')));
    answer.append(hd, el('pre', 'ship-pre inf-body', a.body || t('No body.')));
  };
  const showCollections = () => {
    colls.replaceChildren();
    for (const c of wb.collections) {
      const li = el('li', 'ship-item');
      li.append(el('strong', '', c.name), ' ', el('span', 'muted small', c.requests.length === 1 ? t('1 request') : t('{n} requests', { n: c.requests.length })));
      const rl = el('ul', 'ship-list');
      for (const r of c.requests) {
        const ri = el('li', 'small plf-ep');
        ri.append(btn(`${r.method} ${r.name}`, 'ghost small', () => load(r)), ' ', btn(t('Remove'), 'ghost small', async () => {
          c.requests = c.requests.filter((x) => x.id !== r.id);
          try {
            await saveAll();
            showCollections();
          } catch (err) {
            n.err(err);
          }
        }));
        rl.append(ri);
      }
      const results = el('div', 'small');
      li.append(rl, btn(t('Run all'), 'ghost small', (b) =>
        busy(b, async () => {
          results.replaceChildren();
          try {
            const r = await api(`/infra/${pid}/api/run`, { method: 'POST', body: { collection: c.id } });
            for (const x of r.results) results.append(el('div', x.ok ? '' : 'error', `${x.ok ? '✓' : '✗'} ${x.name}: ${x.status ?? x.error ?? ''} (${x.ms} ms)`));
          } catch (err) {
            n.err(err);
          }
        }),
      ), results);
      colls.append(li);
    }
    if (!wb.collections.length) colls.append(el('li', 'muted small', t('No collections yet.')));
  };
  const colls = el('ul', 'ship-list');
  const row = el('div', 'ship-row');
  row.append(field(t('Method'), method), field(t('Address'), url, t('A full address. {{name}} is filled from the variables above, or from the project’s secrets for keys and tokens.')));
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Send'), 'small', (b) =>
      busy(b, async () => {
        n.ok('');
        try {
          await saveAll();
          const r = await api(`/infra/${pid}/api/send`, { method: 'POST', body: { request: current() } });
          showAnswer(r.answer);
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    field(t('Name'), reqName),
    field(t('Collection'), coll),
    btn(t('Save to the collection'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const name = coll.value.trim() || t('Saved');
          let c = wb.collections.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (!c) wb.collections.push((c = { name, requests: [] }));
          c.requests.push(current());
          await saveAll();
          showCollections();
          n.ok(t('Saved in {name}.', { name }));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  box.prepend(field(t('Variables'), vars, t('One per line: name=value, like baseUrl=http://127.0.0.1:4010. Keys and tokens go in the project’s Secrets instead; write {{THEIR_NAME}} to use one.')), row, field(t('Headers'), headers), field(t('Body'), body), acts);
  box.append(answer, el('h4', 'plf-h', t('Collections')), colls);
  showCollections();

  // Contract tests and the mock from OpenAPI.
  box.append(el('h4', 'plf-h', t('Contract tests from OpenAPI')));
  const spec = select([...v.specFiles.map((f) => [f, f]), ['design', t('The project’s API design')]], v.specFiles[0] ?? 'design');
  const base = input('', { placeholder: '{{baseUrl}}' });
  const writes = check(t('Also calls that change things'), false, t('POST, PUT, PATCH and DELETE are tested too, but only against this computer (a mock or a dev server), never another one.'));
  const results = el('div', 'inf-out');
  const showContract = (c) => {
    results.replaceChildren();
    if (!c) return;
    results.append(el('p', 'small', t('{passed} passed, {failed} failed, {skipped} not run · {spec} against {base} · {when}', { passed: c.passed, failed: c.failed, skipped: c.skipped, spec: c.spec, base: c.baseUrl, when: when(c.at) })));
    const ul = el('ul', 'ship-list');
    for (const x of c.cases) {
      const li = el('li', `small plf-ep ${x.ok ? '' : 'error'}`, `${x.ok ? '✓' : '✗'} ${x.method} ${x.path} → ${x.status ?? '-'}${x.problems.length ? `: ${x.problems.join('; ')}` : ''}`);
      ul.append(li);
    }
    results.append(ul);
  };
  const crow = el('div', 'ship-row');
  crow.append(field(t('OpenAPI file'), spec, t('The project’s openapi.json or openapi.yaml (the usual places are found), or its API design from Data and API.')), field(t('Test against'), base, t('The address of the running API, like http://127.0.0.1:4010. Empty: the baseUrl variable, else the spec’s first server.')), writes.label);
  const cacts = el('div', 'ship-acts');
  cacts.append(
    btn(t('Run the contract tests'), 'small', (b) =>
      busy(b, async () => {
        try {
          await saveAll();
          showContract((await api(`/infra/${pid}/api/contract`, { method: 'POST', body: { spec: spec.value, baseUrl: base.value, writes: writes.box.checked } })).contract);
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  if (v.project.hasCode)
    cacts.append(
      btn(t('Write the test file'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            const r = await api(`/infra/${pid}/api/contract/write`, { method: 'POST', body: { spec: spec.value, baseUrl: base.value } });
            n.ok(t('Wrote {files}', { files: r.file }));
          } catch (err) {
            n.err(err);
          }
        }),
      ),
      btn(t('Make the mock from this file'), 'ghost small', (b) =>
        busy(b, async () => {
          try {
            const r = await api(`/infra/${pid}/api/mock`, { method: 'POST', body: { spec: spec.value } });
            n.ok(r.endpoints === 1 ? t('The mock API now has 1 call from {file}. Run it from Data and API.', { file: r.name }) : t('The mock API now has {n} calls from {file}. Run it from Data and API.', { n: r.endpoints, file: r.name }));
          } catch (err) {
            n.err(err);
          }
        }),
      ),
    );
  box.append(crow, cacts, results);
  showContract(wb.contract);
}

// ------------------------------------------------------------ C12 infrastructure as code

const stackLabel = { compose: 'Docker Compose', terraform: 'Terraform', ansible: 'Ansible' };
const TEMPLATE = { docker: () => t('A Docker host'), 'cloudflare-pages': () => 'Cloudflare Pages', hetzner: () => t('A Hetzner server (paid)') };

function renderInfra(host, v, pid) {
  const box = card(host, t('Infrastructure'), t('Docker Compose, Terraform and Ansible starters written into the project. A plan shows what would change and changes nothing. Apply runs only after your OK on the card that shows that plan. Runs have a time limit and use at most 2 cores.'));
  const n = note(box);
  let inf = v.infra;
  const stack = select(Object.entries(stackLabel), 'compose');
  const opts = el('div', 'ship-row');
  const cost = el('p', 'small inf-cost');
  const db = select([['none', t('None')], ['postgres', 'Postgres'], ['mysql', 'MySQL']], inf.config.compose?.db ?? (inf.options.db === 'postgres' ? 'postgres' : 'none'));
  const port = input(String(inf.config.compose?.port ?? inf.options.port), { type: 'number' });
  const template = select(inf.templates.map((x) => [x, TEMPLATE[x]?.() ?? x]), inf.config.terraform?.template ?? 'docker');
  const server = select(inf.options.servers.map((s) => [s.id, s.name]), inf.config.ansible?.server ?? inf.options.servers[0]?.id);
  const replace = check(t('Replace files already there'), false, t('Off: files that are already in the project are kept, only missing ones are written.'));
  const sync = () => {
    opts.replaceChildren();
    const s = stack.value;
    if (s === 'compose') opts.append(field(t('Database'), db, t('A database container next to the app. Its password comes from the project secret DB_PASSWORD.')), field(t('Port'), port));
    if (s === 'terraform') opts.append(field(t('Where'), template, t('A Docker host you have, a Cloudflare Pages project (free plan) or a new Hetzner server (paid monthly). Nothing is made until you allow the apply.')), field(t('Port'), port));
    if (s === 'ansible') opts.append(inf.options.servers.length ? field(t('Server'), server, t('One of your servers from Settings → Projects & building → Servers over SSH. She signs in with her own key.')) : el('p', 'muted small', t('Add a server first: Settings → Projects & building → Servers over SSH.')));
    opts.append(replace.label);
    const c = s === 'terraform' ? inf.costs[template.value] : inf.costs[s];
    cost.textContent = c ?? '';
    cost.classList.toggle('callout-warn', s === 'terraform' && template.value === 'hetzner');
    planBox.replaceChildren();
    showRuns();
  };
  const planBox = el('div', 'inf-out');
  const runs = el('ul', 'ship-list');
  const showRuns = () => {
    runs.replaceChildren();
    for (const r of inf.runs.filter((x) => x.stack === stack.value).slice(0, 8)) {
      const li = el('li', 'ship-item');
      li.append(chip(r.status), ' ', el('span', 'small', `#${r.id} ${r.title}`), ' ', el('span', 'muted small', when(r.endedAt ?? r.at)));
      if (r.output) {
        const d = el('details', 'ship-out');
        d.append(el('summary', 'small', t('Show output')), el('pre', 'ship-pre', r.output));
        li.append(d);
      }
      runs.append(li);
    }
    if (!runs.children.length) runs.append(el('li', 'muted small', t('No runs yet.')));
  };
  const reload = async () => {
    try {
      inf = (await api(`/infra/${pid}`)).infra;
      showRuns();
    } catch {
      /* keep what is shown */
    }
  };
  const follow = async (id) => {
    for (let i = 0; i < 450 && box.isConnected; i++) {
      await wait(2000);
      let r;
      try {
        r = (await api(`/infra/${pid}/iac/runs/${id}`)).run;
      } catch {
        continue;
      }
      if (r.status === 'running' || r.status === 'waiting') {
        planBox.replaceChildren(el('p', 'small', t('Running…')), el('pre', 'ship-pre', r.output.slice(-3000)));
        continue;
      }
      planBox.replaceChildren(chip(r.status), ' ', el('span', 'small', r.title), el('pre', 'ship-pre', r.output.slice(-6000)));
      await reload();
      return r.title;
    }
    return null;
  };
  stack.addEventListener('change', sync);
  template.addEventListener('change', sync);
  const acts = el('div', 'ship-acts');
  acts.append(
    btn(t('Write the starter'), 'ghost small', (b) =>
      busy(b, async () => {
        try {
          const r = await api(`/infra/${pid}/iac/starter`, { method: 'POST', body: { stack: stack.value, db: db.value, port: Number(port.value) || undefined, template: template.value, server: server.value, replace: replace.box.checked } });
          inf = r.infra ?? inf;
          n.ok(r.files.length ? t('Wrote {files}', { files: r.files.join(', ') }) + (r.kept.length ? ` ${t('Kept {files} (already there).', { files: r.kept.join(', ') })}` : '') : t('Kept {files} (already there).', { files: r.kept.join(', ') }));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Make a plan'), 'small', (b) =>
      busy(b, async () => {
        n.ok('');
        try {
          const r = await api(`/infra/${pid}/iac/plan`, { method: 'POST', body: { stack: stack.value } });
          planBox.replaceChildren(el('p', 'small', t('Running…')));
          await follow(r.run.id);
        } catch (err) {
          n.err(err);
        }
      }),
    ),
    btn(t('Apply'), 'ghost small', (b) =>
      busy(b, async () => {
        n.ok('');
        try {
          const r = await api(`/infra/${pid}/iac/apply`, { method: 'POST', body: { stack: stack.value } });
          approvalBox(planBox, r, () => follow(r.run.id));
        } catch (err) {
          n.err(err);
        }
      }),
    ),
  );
  const top = el('div', 'ship-row');
  top.append(field(t('Kind'), stack, t('Docker Compose runs containers here or on a Docker host. Terraform makes hosting (a Docker host, Cloudflare Pages, a Hetzner server). Ansible sets up one of your servers.')));
  box.prepend(top, opts, cost, acts, planBox, el('h4', 'plf-h', t('History')), runs);
  sync();
}
