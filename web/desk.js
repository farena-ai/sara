// T212 F (Noetrel 4.0.0, W1–W6): the Work desk (#desk). Six tabs: Inbox (unsubscribe suggestions and
// reply drafts in his voice), Compare (tables with scores and price watches), Sheets (cleaning, numbers,
// charts, live sheets), Meetings (agenda prep), Social (posts with pictures) and Support (desks that
// answer from a project's docs, and the questions handed over to him). Everything that goes out shows
// an approval box (Allow / Deny, the same card is in the Work desk chat). Server values are set as text.
// src/routes/work-desk.ts.
import { t } from './naming.js';
import { $, api, btn, el } from './track-kit.js';
import { renderGpuConnect as renderDeskGpu } from './gpu-connect.js';

const TABS = ['inbox', 'compare', 'sheets', 'meetings', 'social', 'support'];
let tab = 'inbox';
let current = { compare: null, sheet: null };

// ---------------------------------------------------------------- small parts

function tip(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  return b;
}
function inp(type = 'text', value = '', label = '') {
  const i = type === 'textarea' ? el('textarea') : el('input');
  if (type !== 'textarea') i.type = type;
  if (value !== undefined && value !== null) i.value = String(value);
  if (label) i.setAttribute('aria-label', label);
  return i;
}
function pick(options, value, label) {
  const s = el('select');
  for (const [v, text] of options) {
    const o = el('option', '', text);
    o.value = String(v);
    if (String(v) === String(value ?? '')) o.selected = true;
    s.append(o);
  }
  if (label) s.setAttribute('aria-label', label);
  return s;
}
function field(label, control, help) {
  const l = el('label', 'desk-field');
  l.append(el('span', 'small desk-label', label), control);
  if (help) l.append(tip(help));
  return l;
}
function check(label, on, help) {
  const l = el('label', 'row desk-check');
  const c = inp('checkbox');
  c.checked = Boolean(on);
  l.append(c, el('span', 'small', label));
  if (help) l.append(tip(help));
  return { label: l, box: c };
}
function card(title, lead, cls = '') {
  const c = el('section', `desk-card ${cls}`.trim());
  c.append(el('h3', '', title));
  if (lead) c.append(el('p', 'muted small', lead));
  return c;
}
function acts(...buttons) {
  const d = el('div', 'desk-acts');
  d.append(...buttons.filter(Boolean));
  return d;
}
function status(box) {
  const p = el('p', 'muted small desk-status');
  p.setAttribute('role', 'status');
  box.append(p);
  return p;
}
const when = (iso) => {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return iso;
  }
};
const localInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const toIso = (v) => (v ? new Date(v).toISOString() : null);

/** Runs `fn`, shows its error in `line`, then reloads the tab. */
async function act(line, fn, reload = true) {
  try {
    const r = await fn();
    if (reload) await show();
    return r;
  } catch (err) {
    if (line) line.textContent = err.message;
    return undefined;
  }
}

/** The approval box (Allow / Deny here; the same card waits in the Work desk chat). */
function approval(host, r) {
  const wrap = el('div', 'desk-approval');
  wrap.setAttribute('role', 'status');
  const line = el('p', 'small', t('Waiting for your OK. The same card is in the Work desk chat.'));
  const row = acts();
  const decide = async (yes) => {
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      row.replaceChildren();
      line.textContent = yes ? t('Allowed. It is on its way.') : t('Not done.');
      setTimeout(() => void show(), 1500);
    } catch (err) {
      line.textContent = err.message;
    }
  };
  if (r.approvalId) row.append(btn(t('Allow'), 'small', () => void decide(true)), btn(t('Deny'), 'ghost small', () => void decide(false)));
  if (r.conversationId) row.append(btn(t('Open the chat'), 'ghost small', () => { $('#desk')?.close(); location.hash = `c=${r.conversationId}`; }));
  wrap.append(line, row);
  host.append(wrap);
}
/** No mailbox can send: a plain line with the way to connect one (Send is not offered; the draft stays). */
function noMailbox() {
  const p = el('p', 'small desk-nomail');
  p.setAttribute('role', 'status');
  const a = el('a', '', t('Settings → Email and calendar'));
  a.href = '#view=settings:ab-mail';
  a.addEventListener('click', () => $('#desk')?.close());
  p.append(t('Connect a mailbox to send this:'), ' ', a);
  return p;
}
async function askOk(host, line, path, body = {}) {
  try {
    const r = await api(path, { method: 'POST', body });
    if (r.noMailbox) return void host.append(noMailbox());
    approval(host, r);
  } catch (err) {
    line.textContent = err.message;
  }
}

// ---------------------------------------------------------------- W1 inbox

async function inboxTab(host) {
  const r = await api('/desk/inbox');
  const drafts = card(t('Reply drafts in your voice'), t('She drafts replies to the mail waiting for you. You edit them, keep them in your mailbox drafts, or send one. Nothing is sent without your OK.'));
  if (!r.mailboxes) drafts.append(el('p', 'small', t('Connect a mailbox first: Settings, Connections, Email and calendar.')));
  const flow = check(t('Draft replies for me as mail comes in'), r.settings.flow, t('About every 30 minutes she drafts replies to new mail from people that waits for your answer. Up to 20 drafts wait here. Newsletters and machines are left out.'));
  const voice = inp('textarea', r.settings.voice, t('How you write'));
  voice.rows = 3;
  voice.maxLength = 1500;
  voice.placeholder = t('Short and friendly. I sign off with "Cheers, Alex".');
  const line = status(drafts);
  drafts.append(
    flow.label,
    field(t('How you write'), voice, t('A few words on your style: short or long, formal or relaxed, how you greet and sign off. She also learns from the replies you send from here (the last five).')),
    acts(
      btn(t('Save'), 'small', () => void act(line, () => api('/desk/inbox', { method: 'PUT', body: { flow: flow.box.checked, voice: voice.value } }))),
      btn(t('Draft replies now'), 'ghost small', async () => {
        line.textContent = t('Drafting…');
        const x = await act(line, () => api('/desk/inbox/run', { method: 'POST', body: {} }), false);
        if (x) {
          line.textContent = x.made ? (x.made === 1 ? t('1 new draft.') : t('{n} new drafts.', { n: x.made })) : t('Nothing new to draft.');
          setTimeout(() => void show(), 800);
        }
      }),
    ),
  );
  drafts.append(line);
  for (const d of r.drafts) drafts.append(draftCard(d, r.canSend !== false));
  if (!r.drafts.length) drafts.append(el('p', 'muted small', t('No drafts waiting.')));

  const unsub = card(t('Unsubscribe suggestions'), t('Newsletters and lists that write often and stay unread. Unsubscribing by email waits for your OK; a web link is only shown for you to open.'));
  const uline = status(unsub);
  unsub.append(acts(btn(t('Look for newsletters'), 'small', async () => {
    uline.textContent = t('Looking…');
    await act(uline, () => api('/desk/inbox/scan', { method: 'POST', body: {} }));
  })));
  unsub.append(uline);
  for (const s of r.unsubscribes) {
    const row = el('div', 'desk-item');
    row.append(el('strong', '', s.name), el('span', 'muted small', ` <${s.sender}>`), el('p', 'small', s.count === 1 ? t('1 email, {u} unread', { u: s.unread }) : t('{n} emails, {u} unread', { n: s.count, u: s.unread })));
    const l = status(row);
    const enc = encodeURIComponent(s.sender);
    row.append(acts(
      s.status === 'asked' ? null : btn(t('Unsubscribe'), 'small', async () => {
        try {
          const x = await api(`/desk/inbox/unsub/${enc}/go`, { method: 'POST', body: {} });
          if (x.noMailbox) return void row.append(noMailbox());
          if (x.link) {
            const a = el('a', 'button small', t('Open the unsubscribe page'));
            a.href = x.link;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            row.append(el('p', 'small', t('This list only has a web link. Open it yourself, then press Done.')), acts(a, btn(t('Done'), 'ghost small', () => void act(l, () => api(`/desk/inbox/unsub/${enc}/done`, { method: 'POST', body: {} })))));
          } else approval(row, x);
        } catch (err) {
          l.textContent = err.message;
        }
      }),
      btn(t('Keep'), 'ghost small', () => void act(l, () => api(`/desk/inbox/unsub/${enc}/keep`, { method: 'POST', body: {} }))),
    ));
    if (s.status === 'asked') row.append(el('p', 'small', t('Waiting for your OK. The same card is in the Work desk chat.')));
    unsub.append(row);
  }
  if (!r.unsubscribes.length) unsub.append(el('p', 'muted small', t('No suggestions right now.')));
  host.append(drafts, unsub);
}

function draftCard(d, canSend = true) {
  const box = el('div', 'desk-item');
  box.append(el('strong', '', d.subject), el('p', 'muted small', `${t('To')}: ${d.to}`));
  const orig = el('details', 'desk-orig');
  orig.append(el('summary', 'small', t('Their email')), el('p', 'small desk-pre', d.original));
  const subject = inp('text', d.subject, t('Subject'));
  const body = inp('textarea', d.body, t('Message'));
  body.rows = 7;
  const line = status(box);
  box.append(orig, field(t('Subject'), subject), field(t('Message'), body));
  if (d.status === 'asked') {
    box.append(el('p', 'small', t('Waiting for your OK. The same card is in the Work desk chat.')));
    return box;
  }
  const save = () => api(`/desk/inbox/drafts/${d.id}`, { method: 'PATCH', body: { subject: subject.value, body: body.value } });
  if (!canSend) box.append(noMailbox());
  box.append(acts(
    canSend ? btn(t('Send'), 'small', async () => {
      try {
        await save();
        await askOk(box, line, `/desk/inbox/drafts/${d.id}/send`);
      } catch (err) {
        line.textContent = err.message;
      }
    }) : btn(t('Save'), 'ghost small', () => void act(line, save)),
    canSend ? btn(t('Save to my mail drafts'), 'ghost small', () => void act(line, async () => {
      await save();
      return api(`/desk/inbox/drafts/${d.id}/save`, { method: 'POST', body: {} });
    })) : null,
    btn(t('Dismiss'), 'ghost small', () => void act(line, () => api(`/desk/inbox/drafts/${d.id}/dismiss`, { method: 'POST', body: {} }))),
  ));
  box.append(line);
  return box;
}

// ---------------------------------------------------------------- W2 compare

async function compareTab(host) {
  const r = await api('/desk/compare');
  const top = card(t('Compare products or vendors'), t('A table of options with the things that matter to you. She reads each page for the price and the details, works out a score, and can watch a price for you. Buying always stays your step.'));
  const line = status(top);
  const name = inp('text', '', t('Name'));
  name.placeholder = t('Laptops for the studio');
  const kind = pick([['product', t('Products')], ['vendor', t('Vendors')]], 'product', t('What you compare'));
  const cols = inp('textarea', '', t('Columns'));
  cols.rows = 3;
  cols.placeholder = [t('Battery hours, 4'), t('Weight kg, 3, lower'), t('Warranty years, 2')].join('\n');
  top.append(
    field(t('Name'), name),
    field(t('What you compare'), kind),
    field(t('Columns'), cols, t('One per line: the name, how much it matters (0 to 5) and "lower" when less is better. The price is always a column.')),
    acts(btn(t('Make the table'), 'small', () => void act(line, async () => {
      const columns = cols.value.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((p) => p[0]).map(([n, w, b]) => ({ name: n, weight: Number(w || 3), better: /lower|less|weniger|menos|moins|meno/i.test(b ?? '') ? 'lower' : 'higher' }));
      const x = await api('/desk/compare', { method: 'POST', body: { title: name.value, kind: kind.value, columns } });
      current.compare = x.table.id;
    }))),
    line,
  );
  if (r.tables.length) {
    const sel = pick(r.tables.map((x) => [x.id, `${x.title} (${x.rows})`]), current.compare ?? r.tables[0].id, t('Table'));
    sel.addEventListener('change', () => {
      current.compare = Number(sel.value);
      void show();
    });
    top.append(field(t('Table'), sel));
  }
  host.append(top);
  const id = current.compare ?? r.tables[0]?.id;
  if (!id) return;
  current.compare = id;
  const { table } = await api(`/desk/compare/${id}`);
  const box = card(table.title, table.kind === 'vendor' ? t('Vendors') : t('Products'));
  const tl = status(box);
  const tbl = el('table', 'desk-table');
  const head = el('tr');
  for (const h of [t('Name'), t('Price'), ...table.columns.map((c) => c.name), t('Score'), '']) head.append(el('th', '', h));
  tbl.append(head);
  for (const row of table.rows) {
    const tr = el('tr', row.id === table.best ? 'desk-best' : '');
    const nm = el('td');
    if (row.url) {
      const a = el('a', '', row.name);
      a.href = row.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      nm.append(a);
    } else nm.textContent = row.name;
    if (row.id === table.best) nm.append(el('span', 'desk-chip', t('Best fit')));
    if (row.error) nm.append(el('p', 'muted small', row.error));
    tr.append(nm, el('td', '', row.price === null ? '?' : `${row.price}${row.currency ? ` ${row.currency}` : ''}`));
    for (const c of table.columns) tr.append(el('td', '', row.values[c.name] ?? '?'));
    tr.append(el('td', '', row.score === null ? '' : String(row.score)));
    const a = el('td', 'desk-row-acts');
    if (row.url) a.append(btn(t('Read the page'), 'ghost small', async () => {
      tl.textContent = t('Reading…');
      await act(tl, () => api(`/desk/compare/rows/${row.id}/fill`, { method: 'POST', body: {} }));
    }));
    if (row.url && !row.watchId) a.append(btn(t('Watch the price'), 'ghost small', () => {
      const v = prompt(t('Tell me when the price drops below:'), row.price ? String(Math.round(row.price * 95) / 100) : '');
      if (v) void act(tl, () => api(`/desk/compare/rows/${row.id}/watch`, { method: 'POST', body: { below: Number(v) } }));
    }));
    if (row.watchId) a.append(el('span', 'desk-chip', t('Price watched')), btn(t('Stop watching'), 'ghost small', () => void act(tl, () => api(`/desk/compare/rows/${row.id}/watch`, { method: 'DELETE' }))));
    a.append(btn(t('Remove'), 'ghost small danger', () => void act(tl, () => api(`/desk/compare/rows/${row.id}`, { method: 'DELETE' }))));
    tr.append(a);
    tbl.append(tr);
  }
  const wrap = el('div', 'desk-scroll');
  wrap.append(tbl);
  box.append(wrap);
  const rn = inp('text', '', t('Name'));
  const ru = inp('url', '', t('Web address'));
  ru.placeholder = 'https://';
  const rp = inp('number', '', t('Price'));
  rp.step = '0.01';
  box.append(el('h4', '', t('Add a row')), field(t('Name'), rn), field(t('Web address'), ru, t('The product or vendor page. She reads it with the safe web reader (public pages only) for the price and your columns.')), field(t('Price'), rp));
  const csv = el('a', 'button ghost small', t('Download as CSV'));
  csv.href = `/api/desk/compare/${id}/csv`;
  csv.download = '';
  box.append(acts(
    btn(t('Add'), 'small', () => void act(tl, () => api(`/desk/compare/${id}/rows`, { method: 'POST', body: { name: rn.value, url: ru.value, price: rp.value } }))),
    csv,
    btn(t('Delete this table'), 'ghost small danger', () => {
      if (!confirm(t('Delete this table?'))) return;
      current.compare = null;
      void act(tl, () => api(`/desk/compare/${id}`, { method: 'DELETE' }));
    }),
  ), tl);
  host.append(box);
}

// ---------------------------------------------------------------- W3 sheets

const STEP_WORDS = () => ({ trim: t('Trim spaces'), empty: t('Drop empty rows and columns'), dupes: t('Drop duplicate rows'), numbers: t('Clean up numbers'), dates: t('Dates as YYYY-MM-DD'), headers: t('Tidy column names') });

function stepBoxes(on) {
  const wrap = el('div', 'desk-steps');
  const boxes = {};
  for (const [k, label] of Object.entries(STEP_WORDS())) {
    const c = check(label, on.includes(k));
    boxes[k] = c.box;
    wrap.append(c.label);
  }
  return { wrap, value: () => Object.keys(boxes).filter((k) => boxes[k].checked) };
}

async function sheetsTab(host) {
  const r = await api('/desk/sheets');
  const add = card(t('Spreadsheets'), t('Clean, sum up and chart a CSV or Excel file, or keep a live sheet that updates from a web address. Every number is worked out exactly, not guessed.'));
  const line = status(add);
  const steps = stepBoxes(['trim', 'empty', 'dupes', 'numbers', 'dates', 'headers']);
  const doc = pick([['', t('Pick a file')], ...r.docs.map((d) => [d.id, d.name])], '', t('From the Library'));
  const up = inp('file', '', t('Upload a file'));
  up.accept = '.csv,.tsv,.xlsx';
  const url = inp('url', '', t('Live from a web address'));
  url.placeholder = 'https://…/data.csv';
  const hours = pick([[1, t('Every hour')], [6, t('Every 6 hours')], [24, t('Every day')], [168, t('Every week')]], 24, t('How often'));
  const alertBox = check(t('Tell me when it changes'), false, t('A line in the Work desk chat and your phone when a refresh brings new or removed rows.'));
  add.append(
    field(t('Cleaning'), steps.wrap, t('What she fixes when the sheet comes in and after every refresh. Your file itself is never changed.')),
    field(t('From the Library'), doc),
    field(t('Upload a file'), up, t('A CSV or Excel file up to 10 MB.')),
    field(t('Live from a web address'), url, t('A public CSV or JSON address (an export link, an open data feed). She reads it with the safe web reader, then again on the schedule below.')),
    field(t('How often'), hours),
    alertBox.label,
    acts(btn(t('Add the sheet'), 'small', () => void act(line, async () => {
      let x;
      if (url.value.trim()) x = await api('/desk/sheets', { method: 'POST', body: { url: url.value.trim(), everyHours: Number(hours.value), alert: alertBox.box.checked, steps: steps.value() } });
      else if (up.files?.[0]) {
        const f = up.files[0];
        const data = await new Promise((ok, no) => {
          const rd = new FileReader();
          rd.onload = () => ok(String(rd.result).split(',')[1] ?? '');
          rd.onerror = () => no(new Error(t('Could not read that file.')));
          rd.readAsDataURL(f);
        });
        x = await api('/desk/sheets', { method: 'POST', body: { name: f.name, data, steps: steps.value() } });
      } else if (doc.value) x = await api('/desk/sheets', { method: 'POST', body: { docId: Number(doc.value), steps: steps.value() } });
      else throw new Error(t('Pick a file, upload one or give a web address.'));
      current.sheet = x.sheet.id;
    }))),
    line,
  );
  host.append(add);
  if (!r.sheets.length) return;
  const sel = pick(r.sheets.map((s) => [s.id, `${s.title}${s.source === 'url' ? ` · ${t('live')}` : ''}`]), current.sheet ?? r.sheets[0].id, t('Sheet'));
  sel.addEventListener('change', () => {
    current.sheet = Number(sel.value);
    void show();
  });
  add.append(field(t('Sheet'), sel));
  const id = current.sheet ?? r.sheets[0].id;
  current.sheet = id;
  const [{ sheet }, { stats }] = await Promise.all([api(`/desk/sheets/${id}?rows=50`), api(`/desk/sheets/${id}/stats`)]);
  const box = card(sheet.title, sheet.source === 'url' ? t('Live from {from}, {when}', { from: sheet.from, when: sheet.everyHours ? (sheet.everyHours === 1 ? t('every hour') : t('every {n} hours', { n: sheet.everyHours })) : t('by hand') }) : sheet.from);
  const sl = status(box);
  box.append(el('p', 'small', `${[sheet.rowCount === 1 ? t('1 row') : t('{n} rows', { n: sheet.rowCount }), sheet.columns.length === 1 ? t('1 column') : t('{n} columns', { n: sheet.columns.length })].join(', ')}.`));
  const rep = Object.entries(sheet.report);
  if (rep.length) box.append(el('p', 'small', `${t('Cleaned')}: ${rep.map(([k, n]) => `${n} ${k}`).join(', ')}`));
  if (sheet.error) box.append(el('p', 'small error', sheet.error));
  const st2 = stepBoxes(sheet.steps);
  box.append(field(t('Cleaning'), st2.wrap), acts(btn(t('Clean again'), 'ghost small', () => void act(sl, () => api(`/desk/sheets/${id}`, { method: 'PATCH', body: { steps: st2.value() } })))));
  // Column numbers.
  const stt = el('table', 'desk-table');
  const hr = el('tr');
  for (const h of [t('Column'), t('Kind'), t('Filled'), t('Sum'), t('Average'), t('From'), t('To'), t('Most common')]) hr.append(el('th', '', h));
  stt.append(hr);
  const KIND = { number: t('Number'), date: t('Date'), text: t('Text') };
  for (const c of stats) {
    const tr = el('tr');
    for (const v of [c.name, KIND[c.kind], `${c.filled} (${c.distinct})`, c.sum ?? '', c.avg ?? '', c.min ?? '', c.max ?? '', (c.top ?? []).map((x) => `${x.value} (${x.count})`).join(', ')]) tr.append(el('td', '', String(v)));
    stt.append(tr);
  }
  const sw = el('div', 'desk-scroll');
  sw.append(stt);
  box.append(el('h4', '', t('Numbers per column')), sw);
  // Chart.
  const nums = stats.filter((c) => c.kind === 'number').map((c) => c.name);
  const cx = pick(sheet.columns.map((c) => [c, c]), stats.find((c) => c.kind !== 'number')?.name ?? sheet.columns[0], t('Along the bottom'));
  const cy = pick([['', t('Count of rows')], ...nums.map((c) => [c, c])], nums[0] ?? '', t('Height'));
  const fn = pick([['sum', t('Sum')], ['avg', t('Average')], ['max', t('Largest')], ['min', t('Smallest')]], 'sum', t('How'));
  const chartBox = el('div', 'desk-chart');
  const draw = async () => {
    try {
      const { chart } = await api(`/desk/sheets/${id}/chart?${new URLSearchParams({ x: cx.value, ...(cy.value ? { y: cy.value, fn: fn.value } : {}) })}`);
      chartBox.replaceChildren(barChart(chart));
    } catch (err) {
      chartBox.replaceChildren(el('p', 'small error', err.message));
    }
  };
  for (const s of [cx, cy, fn]) s.addEventListener('change', () => void draw());
  box.append(el('h4', '', t('Chart')), field(t('Along the bottom'), cx), field(t('Height'), cy), field(t('How'), fn), chartBox);
  void draw();
  // Rows.
  const dt = el('table', 'desk-table');
  const dh = el('tr');
  for (const c of sheet.columns) dh.append(el('th', '', c));
  dt.append(dh);
  for (const row of sheet.rows) {
    const tr = el('tr');
    for (const c of row) tr.append(el('td', '', c));
    dt.append(tr);
  }
  const dw = el('div', 'desk-scroll');
  dw.append(dt);
  box.append(el('h4', '', t('First rows')), dw);
  if (sheet.source === 'url') {
    const hrs = pick([[0, t('Only by hand')], [1, t('Every hour')], [6, t('Every 6 hours')], [24, t('Every day')], [168, t('Every week')]], sheet.everyHours, t('How often'));
    const al = check(t('Tell me when it changes'), sheet.alert);
    box.append(field(t('How often'), hrs), al.label, acts(
      btn(t('Save'), 'ghost small', () => void act(sl, () => api(`/desk/sheets/${id}`, { method: 'PATCH', body: { everyHours: Number(hrs.value), alert: al.box.checked } }))),
      btn(t('Refresh now'), 'small', () => void act(sl, () => api(`/desk/sheets/${id}/refresh`, { method: 'POST', body: {} }))),
    ));
    if (sheet.history.length) {
      const ul = el('ul', 'small desk-history');
      for (const h of sheet.history.slice(0, 8)) ul.append(el('li', h.error ? 'error' : '', h.error ? `${when(h.at)}: ${h.error}` : `${when(h.at)}: ${h.rows === 1 ? t('1 row, {added} new, {removed} gone', h) : t('{rows} rows, {added} new, {removed} gone', h)}`));
      box.append(el('h4', '', t('Refreshes')), ul);
    }
  }
  const csv = el('a', 'button ghost small', t('Download as CSV'));
  csv.href = `/api/desk/sheets/${id}/export?format=csv`;
  csv.download = '';
  const xl = el('a', 'button ghost small', t('Download as Excel'));
  xl.href = `/api/desk/sheets/${id}/export?format=xlsx`;
  xl.download = '';
  box.append(acts(csv, xl, btn(t('Delete this sheet'), 'ghost small danger', () => {
    if (!confirm(t('Delete this sheet? Your own file stays.'))) return;
    current.sheet = null;
    void act(sl, () => api(`/desk/sheets/${id}`, { method: 'DELETE' }));
  })), sl);
  host.append(box);
}

/** A bar chart as SVG (theme colours from CSS). */
function barChart(c) {
  const ns = 'http://www.w3.org/2000/svg';
  const W = 640;
  const H = 240;
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H + 40}`);
  svg.setAttribute('class', 'desk-bars');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Chart'));
  const max = Math.max(1, ...c.values.map((v) => Math.abs(v)));
  const n = Math.max(1, c.values.length);
  const w = W / n;
  c.values.forEach((v, i) => {
    const h = (Math.abs(v) / max) * (H - 20);
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', String(i * w + 2));
    r.setAttribute('y', String(H - h));
    r.setAttribute('width', String(Math.max(1, w - 4)));
    r.setAttribute('height', String(h));
    const title = document.createElementNS(ns, 'title');
    title.textContent = `${c.labels[i]}: ${v}`;
    r.append(title);
    svg.append(r);
    if (n <= 16) {
      const tx = document.createElementNS(ns, 'text');
      tx.setAttribute('x', String(i * w + w / 2));
      tx.setAttribute('y', String(H + 16));
      tx.setAttribute('text-anchor', 'middle');
      tx.textContent = String(c.labels[i]).slice(0, 10);
      svg.append(tx);
    }
  });
  return svg;
}

// ---------------------------------------------------------------- W4 meetings

async function meetingsTab(host) {
  const r = await api('/desk/agenda');
  const up = card(t('Coming meetings'), t('Meetings with other people in your calendar in the next 7 days. She prepares an agenda from what is open with them: earlier action items and questions, and recent email.'));
  if (r.problem) up.append(el('p', 'small error', r.problem));
  for (const m of r.upcoming) {
    const row = el('div', 'desk-item');
    row.append(el('strong', '', m.title), el('p', 'muted small', `${when(m.start)} · ${m.attendees.join(', ')}`));
    const notes = inp('text', '', t('What you want from it'));
    notes.placeholder = t('Agree the launch date');
    const l = status(row);
    row.append(field(t('What you want from it'), notes, t('Optional, in your words. She builds the agenda around it.')), acts(btn(m.agendaId ? t('Prepare it again') : t('Prepare an agenda'), 'small', async () => {
      l.textContent = t('Preparing…');
      await act(l, () => api('/desk/agenda', { method: 'POST', body: { eventId: m.id, notes: notes.value } }));
    })), l);
    up.append(row);
  }
  if (!r.upcoming.length) up.append(el('p', 'muted small', t('No meetings with other people in the next 7 days, or no calendar is connected.')));
  up.append(acts(btn(t('Open meeting notes'), 'ghost small', () => { $('#desk')?.close(); location.hash = 'view=meetings'; })));
  host.append(up);
  for (const a of r.agendas.slice(0, 6)) {
    const box = card(t('Agenda: {title}', { title: a.title }), `${when(a.start)} · ${a.attendees.join(', ')}`);
    const l = status(box);
    const goal = inp('text', a.goal, t('Goal'));
    const items = inp('textarea', a.items.map((i) => `${i.topic} | ${i.minutes}${i.owner ? ` | ${i.owner}` : ''}`).join('\n'), t('Topics'));
    items.rows = Math.max(3, a.items.length + 1);
    const qs = inp('textarea', a.questions.join('\n'), t('Questions to settle'));
    qs.rows = 2;
    const prep = inp('textarea', a.prep.join('\n'), t('To prepare'));
    prep.rows = 2;
    box.append(field(t('Goal'), goal), field(t('Topics'), items, t('One per line: the topic | minutes | who leads it.')), field(t('Questions to settle'), qs), field(t('To prepare'), prep));
    if (a.sources.length) box.append(el('p', 'muted small', `${t('Made from')}: ${a.sources.join(', ')}`));
    const save = () => api(`/desk/agenda/${a.id}`, { method: 'PATCH', body: { goal: goal.value, items: items.value.split('\n').map((x) => x.split('|').map((y) => y.trim())).filter((p) => p[0]).map(([topic, minutes, owner]) => ({ topic, minutes: Number(minutes) || 0, owner: owner ?? '' })), questions: qs.value.split('\n'), prep: prep.value.split('\n') } });
    box.append(acts(
      btn(t('Save'), 'ghost small', () => void act(l, save)),
      a.docId ? el('span', 'desk-chip', t('In the Library')) : btn(t('Keep in the Library'), 'ghost small', () => void act(l, async () => {
        await save();
        return api(`/desk/agenda/${a.id}/keep`, { method: 'POST', body: {} });
      })),
      a.emailed ? el('span', 'desk-chip', t('Emailed')) : r.canSend === false ? null : btn(t('Email it to the attendees'), 'small', async () => {
        try {
          await save();
          await askOk(box, l, `/desk/agenda/${a.id}/email`);
        } catch (err) {
          l.textContent = err.message;
        }
      }),
    ), l);
    if (!a.emailed && r.canSend === false) box.append(noMailbox());
    host.append(box);
  }
}

// ---------------------------------------------------------------- W5 social

const KINDS = () => [['discord', 'Discord'], ['mastodon', 'Mastodon'], ['bluesky', 'Bluesky'], ['manual', t('I post it myself')]];
const POST_STATUS = () => ({ draft: t('Draft'), asked: t('Waiting for your OK'), approved: t('Approved'), posted: t('Posted'), failed: t('Could not post') });

async function socialTab(host) {
  const r = await api('/desk/social');
  const places = card(t('Where to post'), t('A Discord channel (through her bot), Mastodon or Bluesky. Tokens are kept in the secret store. Every post waits for your OK.'));
  const pl = status(places);
  for (const c of r.channels) {
    const row = el('div', 'desk-item desk-inline');
    row.append(el('strong', '', c.label), el('span', 'muted small', ` ${c.kind}${c.target ? ` · ${c.target}` : ''}`), btn(t('Remove'), 'ghost small danger', () => {
      if (confirm(t('Remove this place? Its drafts go too.'))) void act(pl, () => api(`/desk/social/channels/${c.id}`, { method: 'DELETE' }));
    }));
    places.append(row);
  }
  const kind = pick(KINDS(), 'discord', t('Service'));
  const label = inp('text', '', t('Name'));
  label.placeholder = t('Guild news');
  const target = inp('text', '', t('Channel, server or handle'));
  const secret = inp('password', '', t('Token or app password'));
  secret.autocomplete = 'off';
  places.append(
    el('h4', '', t('Add a place')),
    field(t('Service'), kind),
    field(t('Name'), label),
    field(t('Channel, server or handle'), target, t('Discord: the channel id (Developer Mode, right-click the channel, Copy Channel ID). Mastodon: your server address, like https://mastodon.social. Bluesky: your handle, like alex.bsky.social.')),
    field(t('Token or app password'), secret, t('Mastodon: an access token from Preferences, Development, with write:statuses and write:media. Bluesky: an app password from Settings, App passwords. Not needed for Discord.')),
    acts(btn(t('Add'), 'small', () => void act(pl, () => api('/desk/social/channels', { method: 'POST', body: { kind: kind.value, label: label.value, target: target.value, secret: secret.value } })))),
    pl,
  );
  host.append(places);
  if (!r.channels.length) return;
  const chOpts = r.channels.map((c) => [c.id, `${c.label} (${c.kind})`]);
  const plan = card(t('Plan a run of posts'), t('She drafts the posts and spreads them over the days. You change, add pictures to and approve each one.'));
  const pll = status(plan);
  const pch = pick(chOpts, chOpts[0][0], t('Where'));
  const topic = inp('text', '', t('About what'));
  topic.placeholder = t('Our raid night is back on Thursdays');
  const about = inp('text', '', t('For'));
  about.placeholder = t('the guild, or a project');
  const count = pick([[1, '1'], [3, '3'], [5, '5'], [7, '7']], 3, t('How many'));
  const every = pick([[1, t('Every day')], [2, t('Every 2 days')], [7, t('Every week')]], 2, t('How often'));
  const start = inp('datetime-local', '', t('First post'));
  plan.append(field(t('Where'), pch), field(t('About what'), topic), field(t('For'), about, t('The project or guild the posts speak for.')), field(t('How many'), count), field(t('How often'), every), field(t('First post'), start, t('Empty: tomorrow at 9.')), acts(btn(t('Draft the posts'), 'small', async () => {
    pll.textContent = t('Drafting…');
    await act(pll, () => api('/desk/social/plan', { method: 'POST', body: { channelId: Number(pch.value), topic: topic.value, about: about.value, count: Number(count.value), everyDays: Number(every.value), start: toIso(start.value) } }));
  })), pll);
  const one = el('details', 'desk-one');
  one.append(el('summary', 'small', t('Write one post yourself')));
  const och = pick(chOpts, chOpts[0][0], t('Where'));
  const otext = inp('textarea', '', t('Post'));
  otext.rows = 3;
  const ol = status(one);
  one.append(field(t('Where'), och), field(t('Post'), otext), acts(btn(t('Add the draft'), 'small', () => void act(ol, () => api('/desk/social/posts', { method: 'POST', body: { channelId: Number(och.value), text: otext.value } })))), ol);
  plan.append(one);
  host.append(plan);
  const list = card(t('Posts'), '');
  if (!r.image.ok) {
    const g = el('div', 'desk-gpu');
    if (r.image.gpu) void renderDeskGpu(g, 'image', { onReady: () => void show() });
    else if (r.image.why) g.append(el('p', 'muted small', r.image.why));
    list.append(g);
  }
  for (const p of r.posts) list.append(postCard(p, chOpts, r.image.ok));
  if (!r.posts.length) list.append(el('p', 'muted small', t('No posts yet.')));
  host.append(list);
}

function postCard(p, chOpts, canImage) {
  const box = el('div', `desk-item desk-post is-${p.status}`);
  box.append(el('span', 'desk-chip', POST_STATUS()[p.status] ?? p.status), el('strong', '', ` ${p.channel}`));
  if (p.url) {
    const a = el('a', 'small', t('See the post'));
    a.href = p.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    box.append(a);
  }
  const l = status(box);
  if (p.error) box.append(el('p', 'small error', p.error));
  const locked = p.status === 'posted' || p.status === 'asked';
  const text = inp('textarea', p.text, t('Post'));
  text.rows = 4;
  text.disabled = locked;
  const count = el('span', 'muted small', String(p.text.length));
  text.addEventListener('input', () => (count.textContent = String(text.value.length)));
  const at = inp('datetime-local', localInput(p.scheduledAt), t('When'));
  at.disabled = locked;
  const ch = pick(chOpts, p.channelId, t('Where'));
  ch.disabled = locked;
  box.append(field(t('Where'), ch), field(t('When'), at, t('Empty: as soon as you allow it.')), field(t('Post'), text), count);
  if (p.hasImage) {
    const img = el('img', 'desk-img');
    img.src = `/api/desk/social/posts/${p.id}/image?v=${Date.now()}`;
    img.alt = p.imagePrompt || t('Picture');
    box.append(img);
  }
  if (!locked) {
    const idea = inp('text', p.imagePrompt, t('Picture idea'));
    const file = inp('file', '', t('Upload a picture'));
    file.accept = 'image/png,image/jpeg';
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      if (!f) return;
      void act(l, async () => {
        const res = await fetch(`/api/desk/social/posts/${p.id}/image`, { method: 'PUT', body: f, credentials: 'same-origin' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? t('Something went wrong.'));
      });
    });
    box.append(field(t('Picture idea'), idea, t('Words for the picture. ComfyUI pictures are made only on your connected GPU host; OpenAI images and image tools work too.')), field(t('Upload a picture'), file));
    box.append(acts(
      canImage ? btn(t('Make the picture'), 'ghost small', async () => {
        l.textContent = t('Making the picture…');
        await act(l, () => api(`/desk/social/posts/${p.id}/image`, { method: 'POST', body: { prompt: idea.value } }));
      }) : null,
      p.hasImage ? btn(t('Remove the picture'), 'ghost small', () => void act(l, () => api(`/desk/social/posts/${p.id}/image`, { method: 'DELETE' }))) : null,
    ));
    const save = () => api(`/desk/social/posts/${p.id}`, { method: 'PATCH', body: { text: text.value, scheduledAt: toIso(at.value), channelId: Number(ch.value), imagePrompt: idea.value } });
    box.append(acts(
      btn(t('Save'), 'ghost small', () => void act(l, save)),
      btn(t('Ask to post'), 'small', async () => {
        try {
          await save();
          await askOk(box, l, `/desk/social/posts/${p.id}/ask`);
        } catch (err) {
          l.textContent = err.message;
        }
      }),
      btn(t('Remove'), 'ghost small danger', () => void act(l, () => api(`/desk/social/posts/${p.id}`, { method: 'DELETE' }))),
    ));
  } else if (p.status === 'asked') box.append(el('p', 'small', t('Waiting for your OK. The same card is in the Work desk chat.')));
  if (p.status === 'approved' && p.kind === 'manual') box.append(el('p', 'small', t('Ready to copy and post yourself.')));
  box.append(l);
  return box;
}

// ---------------------------------------------------------------- W6 support

const TICKET_STATUS = () => ({ handover: t('Needs you'), draft: t('Answer drafted'), asked: t('Waiting for your OK'), answered: t('Answered'), sent: t('Sent'), closed: t('Closed') });

async function supportTab(host) {
  const r = await api('/desk/support');
  const tickets = card(t('Questions for you'), t('Questions she handed over (not in the docs, or someone asked for a person) and email answers she drafted. Your answer goes out only after your OK.'));
  const tl = status(tickets);
  tickets.append(acts(btn(t('Check support mail now'), 'ghost small', () => void act(tl, () => api('/desk/support/mail', { method: 'POST', body: {} })))), tl);
  for (const k of r.tickets) {
    const box = el('div', 'desk-item');
    box.append(el('span', 'desk-chip', TICKET_STATUS()[k.status] ?? k.status), el('strong', '', ` ${k.desk} · ${k.channel}`), el('p', 'muted small', `${k.who} · ${when(k.createdAt)}`), el('p', 'small desk-pre', k.question));
    const l = status(box);
    if (k.status === 'asked') box.append(el('p', 'small', t('Waiting for your OK. The same card is in the Work desk chat.')));
    else {
      const ans = inp('textarea', k.answer, t('Your answer'));
      ans.rows = 4;
      box.append(field(t('Your answer'), ans), acts(
        k.channel === 'widget' || (k.channel === 'email' && r.canSend === false) ? null : btn(t('Send'), 'small', () => void askOk(box, l, `/desk/support/tickets/${k.id}/reply`, { text: ans.value })),
        btn(t('Close'), 'ghost small', () => void act(l, () => api(`/desk/support/tickets/${k.id}/close`, { method: 'POST', body: {} }))),
      ));
      if (k.channel === 'email' && r.canSend === false) box.append(noMailbox());
    }
    box.append(l);
    tickets.append(box);
  }
  if (!r.tickets.length) tickets.append(el('p', 'muted small', t('Nothing waiting for you.')));
  host.append(tickets);
  for (const d of [...r.desks, null]) host.append(deskForm(d, r));
}

function deskForm(d, r) {
  const box = card(d ? d.name : t('New support desk'), d ? '' : t('Answers come only from the docs you pick. When the answer is not there, or someone asks for a person, a refund or complains, she hands it over to you.'));
  const l = status(box);
  const name = inp('text', d?.name ?? '', t('Name'));
  const project = pick([['', t('No project')], ...r.projects.map((p) => [p.id, p.name])], d?.projectId ?? '', t('Project'));
  const docs = el('select');
  docs.multiple = true;
  docs.size = Math.min(6, Math.max(2, r.docs.length));
  docs.setAttribute('aria-label', t('Library documents'));
  for (const x of r.docs) {
    const o = el('option', '', x.name);
    o.value = String(x.id);
    o.selected = Boolean(d?.docs.includes(x.id));
    docs.append(o);
  }
  const discord = inp('text', (d?.discord ?? []).join(', '), t('Discord channels'));
  const auto = check(t('Answer on Discord on her own'), d ? d.discordAuto : true, t('On: she answers from the docs right away, as a labelled AI. Off: each answer waits for your OK on this page.'));
  const email = inp('email', d?.email ?? '', t('Support email address'));
  email.placeholder = 'support@example.com';
  const widget = check(t('Also in the website widget'), d?.widget, t('The receptionist chat on your website (Settings, Website receptionist) also answers from these docs.'));
  const on = check(t('On'), d ? d.on : true);
  box.append(
    field(t('Name'), name),
    field(t('Project'), project, t('She reads the project\'s README and its docs folder (Markdown and text files).')),
    field(t('Library documents'), docs, t('Kept, ready Library documents she may also answer from. Hold Ctrl to pick several.')),
    field(t('Discord channels'), discord, t('Channel ids, separated by commas. Every question there gets an answer from the docs or a handover. Her bot must be in that server.')),
    auto.label,
    field(t('Support email address'), email, t('Mail sent to this address in your connected mailboxes becomes a question here with a drafted answer. Every email answer waits for your OK.')),
    widget.label,
    on.label,
  );
  const body = () => ({ name: name.value, projectId: project.value ? Number(project.value) : null, docs: [...docs.selectedOptions].map((o) => Number(o.value)), discord: discord.value, discordAuto: auto.box.checked, email: email.value, widget: widget.box.checked, on: on.box.checked });
  box.append(acts(
    btn(d ? t('Save') : t('Add the desk'), 'small', () => void act(l, () => api(d ? `/desk/support/desks/${d.id}` : '/desk/support/desks', { method: d ? 'PATCH' : 'POST', body: body() }))),
    d ? btn(t('Remove'), 'ghost small danger', () => {
      if (confirm(t('Remove this support desk and its questions?'))) void act(l, () => api(`/desk/support/desks/${d.id}`, { method: 'DELETE' }));
    }) : null,
  ));
  if (d) {
    const q = inp('text', '', t('Try a question'));
    q.placeholder = t('How do I reset my password?');
    const out = el('p', 'small desk-pre');
    box.append(field(t('Try a question'), q, t('What the desk would answer. Nothing is posted or sent.')), acts(btn(t('Try it'), 'ghost small', async () => {
      out.textContent = t('Thinking…');
      try {
        const { answer } = await api(`/desk/support/desks/${d.id}/try`, { method: 'POST', body: { question: q.value } });
        out.textContent = answer.handover ? t('She would hand this over to you.') : `${answer.text}\n(${answer.sources.join(', ')})`;
      } catch (err) {
        out.textContent = err.message;
      }
    })), out);
  }
  box.append(l);
  return box;
}

// ---------------------------------------------------------------- the place

const RENDER = { inbox: inboxTab, compare: compareTab, sheets: sheetsTab, meetings: meetingsTab, social: socialTab, support: supportTab };

async function show() {
  const host = $('#desk-body');
  if (!host) return;
  for (const b of document.querySelectorAll('#desk .desk-tab')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
  const next = el('div', 'desk-tabbody');
  try {
    await RENDER[tab](next);
  } catch (err) {
    next.replaceChildren(el('p', 'small error', err.message));
  }
  host.replaceChildren(next);
}

export async function openDesk(which) {
  if (TABS.includes(which)) tab = which;
  const d = $('#desk');
  if (d && !d.open) d.showModal();
  await show();
}

export function initDesk(o = {}) {
  for (const b of document.querySelectorAll('#desk .desk-tab')) b.addEventListener('click', () => {
    tab = b.dataset.tab;
    void show();
  });
  $('#open-desk')?.addEventListener('click', () => {
    o.closeSidebar?.();
    void openDesk();
  });
}
