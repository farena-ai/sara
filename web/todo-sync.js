// T207 item 25: Settings → Connections → Todoist / Notion / Obsidian / Linear (src/routes/todo-sync.ts).
// The page's fields (key, place, Planner project, interval) are in web/index.html with their tips; this
// fills them, saves them ("Check and save" checks a new key with the service first), and draws the
// status, the preview (nothing written until OK), Sync now, Stop syncing and Forget.
import { serverText, t } from './naming.js';

export const SYNC_PAGES = { 'co-todoist': 'todoist', 'co-notion': 'notion', 'co-obsidian': 'obsidian', 'co-linear': 'linear' };
const serviceNames = { todoist: 'Todoist', notion: 'Notion', obsidian: 'Obsidian', linear: 'Linear' };
const $ = (sel) => document.querySelector(sel);

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(text, cls, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', () => void onClick(b));
  return b;
}
const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');

/** The status line of one service (also the tile's words). */
export function syncStatus(v) {
  if (!v?.connected) return t('Not set up.');
  if (!v.on || !v.approved) return v.account ? t('Connected: {account}. Not syncing yet.', { account: v.account }) : t('Connected. Not syncing yet.');
  return v.everyMin === 1 ? t('Syncing every minute with the Planner project {project}.', { project: v.project }) : t('Syncing every {n} minutes with the Planner project {project}.', { n: v.everyMin, project: v.project });
}

/** Apps and services tiles: on while syncing, a warning when the last sync had a problem. */
export function todoSyncFacts(data) {
  const out = {};
  for (const v of data?.services ?? []) {
    const page = Object.keys(SYNC_PAGES).find((k) => SYNC_PAGES[k] === v.service);
    if (!v.connected) out[page] = null;
    else if (v.on && v.approved) out[page] = v.lastError ? { state: 'warn', line: t('Sync problem') } : { state: 'on', line: t('Syncing') };
    else out[page] = { state: 'warn', line: t('Not syncing') };
  }
  return out;
}

function lastLine(v) {
  if (!v.last) return '';
  const l = v.last;
  const changes = l.updatedHere + l.updatedThere + l.linked;
  return changes === 1 ? t('Last sync {when}: {in} in, {out} out, 1 change, {conflicts} on both sides.', { when: when(l.at), in: l.broughtIn, out: l.sentOut, conflicts: l.conflicts }) : t('Last sync {when}: {in} in, {out} out, {changes} changes, {conflicts} on both sides.', { when: when(l.at), in: l.broughtIn, out: l.sentOut, changes, conflicts: l.conflicts });
}

/** The preview (or a run's result) as short lists. */
function planBox(service, plan, dry) {
  const name = serviceNames[service];
  const box = el('div', 'tsync-plan');
  const parts = [
    [plan.bringIn, t('Comes in from {name}', { name })],
    [plan.sendOut, t('Goes to {name}', { name })],
    [plan.link, t('Pairs up (same title)')],
    [plan.updateHere, t('Changes from {name}', { name })],
    [plan.updateThere, t('Changes to {name}', { name })],
    [plan.conflicts, t('Changed on both sides (the newest wins, the other is kept in its history)')],
    [plan.unlink, t('Deleted on one side (no longer linked, the other side stays)')],
    [plan.failed, t('Could not be synced')],
  ];
  let any = false;
  for (const [items, head] of parts) {
    if (!items?.length) continue;
    any = true;
    const d = el('details', 'tsync-part');
    d.append(el('summary', '', `${head}: ${items.length}`));
    const ul = el('ul', 'small');
    for (const x of items.slice(0, 50)) ul.append(el('li', '', x));
    if (items.length > 50) ul.append(el('li', 'muted', t('and {n} more', { n: items.length - 50 })));
    d.append(ul);
    box.append(d);
  }
  if (!any) box.append(el('p', 'small muted', dry ? t('Nothing would change.') : t('Nothing to change.')));
  return box;
}

const busy = new Set();

/** Draws the page of one service (`page`: co-todoist, co-notion, co-obsidian or co-linear). */
export async function renderTodoSync(page) {
  const service = SYNC_PAGES[page];
  const host = $(`#tsync-${service}`);
  if (!service || !host) return;
  let data;
  try {
    data = await api('/todo-sync');
  } catch (err) {
    host.replaceChildren(el('p', 'small warn', err.message));
    return;
  }
  const v = data.services.find((x) => x.service === service);
  const list = $('#tsync-projects');
  if (list) list.replaceChildren(...data.projects.map((p) => Object.assign(document.createElement('option'), { value: p })));
  const field = (k) => $(`#tsync-${service}-${k}`);
  if (field('project')) field('project').value = v.project;
  if (field('every')) field('every').value = String(v.everyMin);
  if (field('file')) field('file').value = v.file;
  if (field('key')) field('key').value = '';
  if (service === 'linear') await fillTeams(v);
  else if (field('target')) field('target').value = v.target;
  const setup = host.closest('.settings-page')?.querySelector('.tsync-setup');
  if (setup && v.connected) setup.toggleAttribute('open', false);

  const status = el('p', 'small', syncStatus(v));
  status.setAttribute('role', 'status');
  const say = (text, warn = false) => {
    status.textContent = text;
    status.classList.toggle('warn', warn);
  };
  const result = el('div', 'tsync-result');
  const act = async (b, text, fn) => {
    if (busy.has(service)) return;
    busy.add(service);
    b.disabled = true;
    say(text);
    try {
      await fn();
    } catch (err) {
      say(err.message, true);
      b.disabled = false;
      busy.delete(service);
      return;
    }
    busy.delete(service);
    await renderTodoSync(page);
  };
  const save = async () => {
    const body = { project: field('project')?.value.trim() || v.project, everyMin: Number(field('every')?.value ?? v.everyMin) };
    const key = field('key')?.value.trim();
    if (key) body.key = key;
    if (field('target')) body.target = field('target').value.trim();
    if (field('file')) body.file = field('file').value.trim();
    if (service === 'notion' && !body.target) delete body.target;
    if (service === 'obsidian' && !body.target) delete body.target;
    await api(`/todo-sync/${service}`, { method: 'PUT', body });
  };
  const row = el('div', 'add-row tsync-actions');
  row.append(button(t('Check and save'), '', (b) => act(b, t('Checking…'), save)));
  if (v.connected && !(v.on && v.approved)) {
    row.append(
      button(t('Show what would change'), 'ghost', async (b) => {
        if (busy.has(service)) return;
        busy.add(service);
        b.disabled = true;
        say(t('Looking…'));
        try {
          const r = await api(`/todo-sync/${service}/preview`, { method: 'POST' });
          say(t('Nothing is written until you press OK.'));
          const ok = button(t('OK, start syncing'), '', (b2) =>
            act(b2, t('Syncing…'), async () => {
              const done = await api(`/todo-sync/${service}/start`, { method: 'POST' });
              result.replaceChildren(planBox(service, done.plan, false));
            }),
          );
          const okRow = el('div', 'add-row');
          okRow.append(ok);
          result.replaceChildren(planBox(service, r.plan, true), okRow);
        } catch (err) {
          say(err.message, true);
        }
        b.disabled = false;
        busy.delete(service);
      }),
    );
  }
  if (v.on && v.approved) {
    row.append(
      button(t('Sync now'), 'ghost', (b) =>
        act(b, t('Syncing…'), async () => {
          const r = await api(`/todo-sync/${service}/sync`, { method: 'POST' });
          result.replaceChildren(planBox(service, r.plan, false));
        }),
      ),
      button(t('Stop syncing'), 'ghost', (b) => act(b, t('Stopping…'), () => api(`/todo-sync/${service}/stop`, { method: 'POST' }))),
    );
  }
  if (v.connected)
    row.append(
      button(t('Forget this connection'), 'ghost small', (b) => {
        if (!confirm(t('Forget the key and which to-dos are paired? Both sides stay as they are.'))) return;
        return act(b, t('Forgetting…'), () => api(`/todo-sync/${service}`, { method: 'DELETE' }));
      }),
    );
  const lines = [status];
  if (v.connected && v.links) lines.push(el('p', 'small muted', v.links === 1 ? t('1 to-do paired.') : t('{n} to-dos paired.', { n: v.links })));
  const last = lastLine(v);
  if (last) lines.push(el('p', 'small muted', last));
  if (v.lastError) lines.push(el('p', 'small warn', t('Last problem: {text}', { text: v.lastError })));
  lines.push(el('p', 'small muted', t('Stop syncing leaves both sides as they are. A to-do deleted on one side stays on the other. When both sides changed, the newest change wins and the other version is kept in the to-do’s history.')));
  host.replaceChildren(...lines.slice(0, -1), row, result, lines.at(-1));
}

async function fillTeams(v) {
  const sel = $('#tsync-linear-target');
  if (!sel) return;
  const first = el('option', '', t('The first team'));
  first.value = '';
  const opts = [first];
  if (v.connected) {
    try {
      const { teams } = await api('/todo-sync/linear/teams');
      for (const tm of teams) {
        const o = el('option', '', tm.name);
        o.value = tm.id;
        opts.push(o);
      }
    } catch {
      /* the key may be wrong: the status says so */
    }
  }
  sel.replaceChildren(...opts);
  sel.value = v.target ?? '';
}
