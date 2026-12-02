// T205/T206: the per-place setup lists in Settings → Discord → Servers and Settings → Telegram →
// Groups. Her bot can be in many servers or groups; each may get its own setup (answer people there or
// not, her name and @everyone/@all, her role and a knowledge note, web lookups for people's questions;
// on Discord also which channels, channels she skips, and a check of where she can post). A place
// without its own setup follows the main switches. Saved with the page (the page's save sends
// collect()); the server checks every value again.
import { serverText, t } from './naming.js';
import { openRoom, roomRow } from './rooms.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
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

const ROLE_MAX = 1500;
const NOTES_MAX = 4000;
const PERM_WORDS = () => ({ view: t('View Channels'), send: t('Send Messages'), history: t('Read Message History'), embed: t('Embed Links'), attach: t('Attach Files') });

function triSelect(value) {
  const s = el('select');
  for (const [v, label] of [['', t('Like the main switch')], ['on', t('Yes')], ['off', t('No')]]) s.append(new Option(label, v));
  s.value = value === true || value === 'on' ? 'on' : value === false || value === 'off' ? 'off' : '';
  return s;
}

function tipButton(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  return b;
}

function labelled(text, control, tip) {
  const l = el('label', 'dcs-field');
  l.append(el('span', '', text));
  if (tip) l.append(' ', tipButton(tip));
  l.append(control);
  return l;
}

function checkRow(value, label, checked) {
  const l = el('label', 'row');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.value = value;
  cb.checked = checked;
  l.append(cb, ` ${label}`);
  return l;
}

const ownSetup = (s) => Boolean(s && (s.answer || s.answerName !== undefined || s.answerEveryone !== undefined || s.channelIds?.length || s.skipChannelIds?.length || s.role || s.notes || s.webLookups));

/**
 * One list editor. o: { kind: 'discord' | 'telegram', list, empty, invite, inviteNone } (CSS selectors),
 * words: { everyone, fallbackName(id), emptyRunning, emptyOff }.
 */
export function placeEditor(o) {
  const $ = (sel) => document.querySelector(sel);
  const discord = o.kind === 'discord';
  /** id → { id, name, present, channels, setup } */
  let rows = new Map();
  let rooms = [];

  function chipText(r, s) {
    if (!r.present) return discord ? t("She's no longer in this server") : t('Not seen in this group lately');
    return ownSetup(s) ? t('Own setup') : t('Follows the main switches');
  }

  function readRow(box) {
    const id = box.dataset.id;
    const r = rows.get(id);
    const v = (k) => box.querySelector(`[data-k="${k}"]`);
    const tri = (k) => (v(k)?.value === 'on' ? true : v(k)?.value === 'off' ? false : undefined);
    const ticked = [...box.querySelectorAll('.dcs-chan-list input[type=checkbox]:checked')].map((c) => c.value);
    const typed = v('channelIds') ? v('channelIds').value.split(/[\s,]+/).filter(Boolean) : [];
    const skipped = [...box.querySelectorAll('.dcs-skip-list input[type=checkbox]:checked')].map((c) => c.value);
    return {
      id,
      ...(r?.name ? { name: r.name } : {}),
      ...(v('answer').value ? { answer: v('answer').value } : {}),
      ...(tri('answerName') !== undefined ? { answerName: tri('answerName') } : {}),
      ...(tri('answerEveryone') !== undefined ? { answerEveryone: tri('answerEveryone') } : {}),
      ...(ticked.length || typed.length ? { channelIds: [...ticked, ...typed] } : {}),
      ...(skipped.length ? { skipChannelIds: skipped } : {}),
      ...(v('role').value.trim() ? { role: v('role').value.trim() } : {}),
      ...(v('notes').value.trim() ? { notes: v('notes').value.trim() } : {}),
      ...(v('webLookups').checked ? { webLookups: true } : {}),
    };
  }

  /** Discord: where she can post (her permissions, read from Discord now), with a test message per channel. */
  function checkBox(r) {
    const box = el('div', 'dcs-check');
    const head = el('div', 'room-actions');
    const go = el('button', 'ghost', t('Check where she can post'));
    go.type = 'button';
    head.append(go, ' ', tipButton(t('Reads her permissions in each channel from Discord now. Send a test message to be sure: some channels (for example one linked to a game’s chat) refuse bots whatever the permissions say.')));
    const out = el('ul', 'dcs-check-list');
    box.append(head, out);
    go.addEventListener('click', async () => {
      go.disabled = true;
      out.replaceChildren(el('li', 'muted small', t('Checking…')));
      try {
        const d = await api(`/bridges/discord/servers/${encodeURIComponent(r.id)}/check`, { method: 'POST', body: {} });
        out.replaceChildren(...d.channels.map((c) => checkLine(r, c)));
        if (!d.channels.length) out.replaceChildren(el('li', 'muted small', t('No text channels found.')));
      } catch (err) {
        out.replaceChildren(el('li', 'small dcs-bad', err.message));
      } finally {
        go.disabled = false;
      }
    });
    return box;
  }

  function checkLine(r, c) {
    const li = el('li', 'dcs-check-row');
    const words = PERM_WORDS();
    const need = c.missing.filter((m) => m === 'view' || m === 'send' || m === 'history');
    const nice = c.missing.filter((m) => m === 'embed' || m === 'attach');
    const state = !c.canPost ? t("Can't post: needs {perms}", { perms: need.map((m) => words[m]).join(', ') }) : need.length ? t('Can post; also needs {perms}', { perms: need.map((m) => words[m]).join(', ') }) : t('Can post');
    li.append(el('span', 'room-name', `#${c.name}`), el('span', `small ${c.canPost ? 'dcs-ok' : 'dcs-bad'}`, state));
    if (nice.length && c.canPost) li.append(el('span', 'muted small', t('Pictures and files need {perms}', { perms: nice.map((m) => words[m]).join(', ') })));
    if (c.refused) li.append(el('span', 'small dcs-bad', t('Discord refused her last message here: “{said}” (error {code})', { said: c.refused.text ?? '', code: c.refused.code ?? c.refused.status })));
    const test = el('button', 'ghost', t('Send a test message'));
    test.type = 'button';
    const said = el('span', 'small', '');
    said.setAttribute('role', 'status');
    test.addEventListener('click', async () => {
      test.disabled = true;
      said.textContent = t('Sending…');
      try {
        const d = await api(`/bridges/discord/servers/${encodeURIComponent(r.id)}/test`, { method: 'POST', body: { channelId: c.id } });
        said.className = `small ${d.ok ? 'dcs-ok' : 'dcs-bad'}`;
        said.textContent = d.ok ? t('Posted. She can answer here.') : d.why ?? t('Discord refused it.');
      } catch (err) {
        said.className = 'small dcs-bad';
        said.textContent = err.message;
      } finally {
        test.disabled = false;
      }
    });
    li.append(test, said);
    return li;
  }

  /** The rooms she has talked in at this place: open one to let her keep up with it (and remember the regulars). */
  function regularsBox(r) {
    const mine = rooms.filter((x) => (discord ? r.channels.some((c) => c.id === x.key) || (r.name && x.parentTitle === r.name) : x.key === r.id));
    const box = el('div', 'dcs-regulars');
    const h = el('p', 'small');
    h.append(el('strong', '', t('Remember the regulars')), ' ', tipButton(t('Open a channel to let her keep up with it: she reads every message there, keeps a short summary and builds notes about the people she sees, so she knows the regulars. It uses a small model; the window shows the cost first.')));
    box.append(h);
    if (!mine.length) box.append(el('p', 'muted small', discord ? t('Once she has talked in a channel here, it shows up here.') : t('Once she has talked in this group, it shows up here.')));
    else {
      const list = el('div', 'room-list');
      list.dataset.nodirty = '';
      for (const x of mine) list.append(roomRow(x));
      box.append(list);
    }
    return box;
  }

  function renderRow(r) {
    const s = r.setup ?? {};
    const box = el('details', 'dcs-server');
    box.dataset.id = r.id;
    const sum = el('summary', 'room-row');
    const mid = el('span', 'room-row-mid');
    mid.append(el('span', 'room-name', r.name || o.words.fallbackName(r.id)));
    sum.append(mid);
    const chip = el('span', `room-chip${ownSetup(s) ? ' on' : ''}${r.present ? '' : ' left'}`, chipText(r, s));
    sum.append(chip);
    box.append(sum);

    const body = el('div', 'dcs-body room-settings');
    const answer = triSelect(s.answer);
    answer.dataset.k = 'answer';
    body.append(labelled(t('Answer people here'), answer, discord ? t('Yes: she answers people in this server even with the main switch off. No: she stays quiet here (you can still work with her if owners may use her tools in servers).') : t('Yes: she answers people in this group even with the main switch off. No: she stays quiet here (you can still work with her if owners may use her tools in groups).')));
    const name = triSelect(s.answerName);
    name.dataset.k = 'answerName';
    body.append(labelled(t('Her name works without the @'), name));
    const every = triSelect(s.answerEveryone);
    every.dataset.k = 'answerEveryone';
    body.append(labelled(o.words.everyone, every));

    const role = el('textarea');
    role.dataset.k = 'role';
    role.rows = 4;
    role.maxLength = ROLE_MAX;
    role.placeholder = t('e.g. You are the guild helper here. Answer questions about the game, raids and guild events, keep it friendly and short, and point people to the officers for anything about ranks.');
    role.value = s.role ?? '';
    body.append(labelled(t('Her role here'), role, discord ? t('What she is in this server and how to act. It adds to her own rules and never replaces them: she still keeps your private things out and says she is an AI if asked.') : t('What she is in this group and how to act. It adds to her own rules and never replaces them: she still keeps your private things out and says she is an AI if asked.')));

    const notes = el('textarea');
    notes.dataset.k = 'notes';
    notes.rows = 5;
    notes.maxLength = NOTES_MAX;
    notes.placeholder = t('e.g. Raids: Tuesday and Thursday 8 pm server time. Officers: Kara and Dorn. Loot: council. New members: read #rules first.');
    notes.value = s.notes ?? '';
    body.append(labelled(t('What she should know here'), notes, t('Facts she can use to answer people here: schedules, rules, who to ask, links. Anyone here may hear them, so keep private things out.')));

    if (discord) {
      const chans = el('fieldset', 'dcs-channels');
      chans.append(el('legend', '', t('Channels')));
      const picked = new Set(s.channelIds ?? []);
      if (r.channels.length) {
        chans.append(el('p', 'muted small', t('None ticked: every channel she can see. Threads follow their channel.')));
        const list = el('div', 'dcs-chan-list');
        for (const c of r.channels) {
          list.append(checkRow(c.id, `#${c.name || c.id}`, picked.has(c.id)));
          picked.delete(c.id);
        }
        // Saved channels that are gone (or not seen yet) stay picked, so saving doesn't drop them.
        for (const id of picked) list.append(checkRow(id, t('channel {id}', { id: id.slice(-4) }), true));
        chans.append(list);
      } else {
        const ids = el('input');
        ids.dataset.k = 'channelIds';
        ids.spellcheck = false;
        ids.placeholder = t('e.g. 123456789012345678');
        ids.value = (s.channelIds ?? []).join(', ');
        chans.append(labelled(t('Only these channels (IDs, leave empty for all)'), ids));
      }
      if (s.skipChannelIds?.length) {
        chans.append(el('p', 'muted small', t('She skips these (you pressed Stop answering there). Untick one to let her answer there again.')));
        const skip = el('div', 'dcs-chan-list dcs-skip-list');
        for (const id of s.skipChannelIds) skip.append(checkRow(id, `#${r.channels.find((c) => c.id === id)?.name ?? t('channel {id}', { id: id.slice(-4) })}`, true));
        chans.append(skip);
      }
      body.append(chans);
      if (r.present) body.append(checkBox(r));
    }

    const look = el('label', 'row');
    const lookCb = el('input');
    lookCb.type = 'checkbox';
    lookCb.dataset.k = 'webLookups';
    lookCb.checked = Boolean(s.webLookups);
    look.append(lookCb, ` ${t('Look things up on the web for people’s questions')} `, tipButton(t('Off by default. When someone here asks a question, {brand} runs one web search with your search setup first and gives her the results to read. People still get no tools. Each search counts against your search plan.')));
    body.append(look);

    body.append(regularsBox(r));

    const acts = el('div', 'room-actions');
    const reset = el('button', 'ghost', t('Use the main switches'));
    reset.type = 'button';
    reset.addEventListener('click', () => {
      rows.set(r.id, { ...r, setup: null });
      box.replaceWith(renderRow(rows.get(r.id)));
      $(o.list)?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    acts.append(reset);
    body.append(acts);
    box.append(body);
    // The chip follows what is on the form.
    body.addEventListener('input', () => {
      const now = readRow(box);
      chip.textContent = chipText(r, now);
      chip.classList.toggle('on', ownSetup(now));
    });
    body.addEventListener('change', () => body.dispatchEvent(new Event('input')));
    return box;
  }

  return {
    /** The list to save: places with their own setup only (the server drops the rest too). */
    collect() {
      const list = $(o.list);
      if (!list) return undefined;
      return [...list.querySelectorAll('details.dcs-server')].map(readRow).filter(ownSetup);
    },
    /** Fills the list from the bridge's GET: places she is in (or was seen in), saved setups, the invite link. */
    async render(view, places, saved) {
      const list = $(o.list);
      if (!list) return;
      const open = new Set([...list.querySelectorAll('details.dcs-server[open]')].map((d) => d.dataset.id));
      rows = new Map();
      for (const g of places ?? []) rows.set(String(g.id), { id: String(g.id), name: g.name ?? '', present: true, channels: g.channels ?? [], setup: null });
      for (const s of saved ?? []) {
        const r = rows.get(s.id);
        if (r) r.setup = s;
        else rows.set(s.id, { id: s.id, name: s.name ?? '', present: false, channels: [], setup: s });
      }
      try {
        rooms = (await api(`/rooms?bridge=${o.kind}`)).rooms ?? [];
      } catch {
        rooms = [];
      }
      list.replaceChildren();
      for (const r of rows.values()) {
        const row = renderRow(r);
        if (open.has(r.id)) row.open = true;
        list.append(row);
      }
      const empty = $(o.empty);
      if (empty) {
        empty.hidden = rows.size > 0;
        empty.textContent = view.running ? o.words.emptyRunning : o.words.emptyOff;
      }
      const invite = $(o.invite);
      if (invite) {
        invite.hidden = !view.invite;
        if (view.invite) invite.href = view.invite;
      }
      const none = $(o.inviteNone);
      if (none) none.hidden = Boolean(view.invite);
    },
  };
}

export { openRoom };
