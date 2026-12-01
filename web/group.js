// Phase 66: group chats in the web app: the "+ Group" window (who's in it, title, who answers,
// banter, private), the room's settings (saved as you change them), and who-said-what on the
// bubbles (her face, name and colour). The round itself streams through app.js runStream, which
// calls speakerHeader() for each reply. See docs/GROUP_CHATS.md.
// C24: the strip under the title (who is here, who is writing now, the linked chats), adding and
// removing members in the settings, and linking a Telegram group or Discord channel.
import { t } from './naming.js';
import { choices } from './kit.js';

let banterSeg = null;

const $ = (sel) => document.querySelector(sel);
const ctx = { api: null, openConversation: null, loadConversations: null, switchCompanion: null, companions: () => [], current: () => null };
// C25 (T191): household group chats: other people on this server (each brings their own companion).
const dlg = { editing: null, picked: [], people: [], pickedPeople: [] };
/** A household room, or a new one with people picked: 1 to 4 of your own companions are enough. */
const isHousehold = () => Boolean(dlg.editing?.room.household || dlg.pickedPeople.length);
/** A companion's own id from a household room's seat id ("<space>:<id>"). */
const ownId = (id) => String(id).slice(String(id).indexOf(':') + 1);

export const isGroup = (conv) => conv?.channel === 'group';

/** Her face for a group bubble (her own picture or look, through her companion). */
export const faceUrl = (id) => `/api/companions/${encodeURIComponent(id)}/face`;

/** The name, face and colour on a reply in a group chat. */
export function speakerHeader(div, sp) {
  if (!div || !sp) return;
  div.classList.add('from-companion', `spk-${Number(sp.color) % 4}`);
  if (div.querySelector(':scope > .msg-speaker')) return;
  const head = document.createElement('div');
  head.className = 'msg-speaker';
  const img = document.createElement('img');
  img.className = 'spk-face';
  img.src = faceUrl(sp.id);
  img.alt = '';
  img.loading = 'lazy';
  const name = document.createElement('span');
  name.className = 'spk-name';
  // C25: in a household group chat each companion shows whose she is.
  name.textContent = sp.person ? `${sp.name} · ${sp.person}` : sp.name;
  head.append(img, name);
  div.prepend(head);
}

/** The list row's label: the members' names. */
export function groupTag(c) {
  const names = (c.group?.members ?? []).map((m) => m.name);
  return names.length ? `👥 ${names.join(', ')}` : `👥 ${t('Group')}`;
}

const STYLE_HINT = {
  fits: 'A quick helper step picks who answers (one or two). Name someone with @ to ask them.',
  everyone: 'Each companion answers in turn, every time.',
  turns: 'One answer per message, taking turns.',
  mention: 'Only who you name with @ answers (for example @Mia); without a name, whoever fits.',
};

function renderMembers() {
  const box = $('#gc-members');
  const cur = ctx.current();
  // C24: members can change later too (2 to 4); a round that is running has to end first.
  const locked = Boolean(dlg.editing && ctx.busy?.());
  box.replaceChildren(
    ...ctx.companions().map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pick-card gc-member';
      b.setAttribute('role', 'checkbox');
      const on = dlg.picked.includes(c.id);
      b.setAttribute('aria-checked', String(on));
      b.disabled = locked;
      const img = document.createElement('img');
      img.className = 'spk-face';
      img.src = faceUrl(c.id);
      img.alt = '';
      const name = document.createElement('strong');
      name.textContent = c.name;
      b.append(img, name);
      if (c.id === cur) b.append(Object.assign(document.createElement('small'), { className: 'muted', textContent: t('talking to now') }));
      b.addEventListener('click', () => {
        if (locked) return;
        const before = dlg.picked;
        dlg.picked = on ? dlg.picked.filter((x) => x !== c.id) : dlg.picked.length >= 4 ? dlg.picked : [...dlg.picked, c.id];
        renderMembers();
        syncCreate();
        // In a room's settings the line-up saves as it changes, once it is 2 to 4 again.
        if (dlg.editing && dlg.picked !== before && dlg.picked.length >= (isHousehold() ? 1 : 2)) void autosave({ members: dlg.picked });
      });
      return b;
    }),
  );
}

/** C25: the people of the household to pick for a new group chat (each comes with their own companion). */
function renderPeople() {
  $('#gc-people-box').hidden = Boolean(dlg.editing) || !dlg.people.length;
  $('#gc-people').replaceChildren(
    ...dlg.people.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pick-card gc-member';
      b.setAttribute('role', 'checkbox');
      const on = dlg.pickedPeople.includes(p.space);
      b.setAttribute('aria-checked', String(on));
      b.append(Object.assign(document.createElement('strong'), { textContent: p.name }));
      if (p.child) b.append(Object.assign(document.createElement('small'), { className: 'muted', textContent: t('child') }));
      b.addEventListener('click', () => {
        dlg.pickedPeople = on ? dlg.pickedPeople.filter((x) => x !== p.space) : [...dlg.pickedPeople, p.space];
        renderPeople();
        syncCreate();
      });
      return b;
    }),
  );
}

function syncCreate() {
  const n = dlg.picked.length;
  const one = isHousehold();
  $('#gc-count').textContent = dlg.editing && n < (one ? 1 : 2) ? (one ? t('Pick at least one to save') : t('Pick at least two to save')) : one ? t('{n} of 1 to 4 picked', { n }) : t('{n} of 2 to 4 picked', { n });
  $('#gc-create').disabled = !dlg.editing && (n < (one ? 1 : 2) || n > 4);
  // A household group chat is never private: other people's companions answer with their own models.
  $('#gc-private').disabled = Boolean(dlg.editing) || dlg.pickedPeople.length > 0;
  if (dlg.pickedPeople.length) $('#gc-private').checked = false;
  $('#gc-style-hint').textContent = t(STYLE_HINT[$('#gc-style').value] ?? STYLE_HINT.fits);
  // Phase 114 (§3.4): the value in words (0 calm, 1 some, 2 lively).
  $('#gc-banter-n').textContent = [t('Calm (0)'), t('Some (1)'), t('Lively (2)')][Number($('#gc-banter').value)] ?? $('#gc-banter').value;
}

/** Opens the window: a new group chat, or (with a conversation) that room's settings. */
export function openGroupDialog(conv = null) {
  const room = conv?.group ?? null;
  dlg.editing = room ? { room, convId: conv.id } : null;
  // C25: in a household room you change only your own companions.
  dlg.picked = room ? (room.household ? room.members.filter((m) => m.mine).map((m) => ownId(m.id)) : room.members.map((m) => m.id)) : [ctx.current()].filter(Boolean);
  dlg.pickedPeople = [];
  $('#gc-leave').hidden = !room?.household;
  $('#gc-heading-text').textContent = room ? t('Group chat settings') : t('New group chat');
  $('#gc-title').value = room?.title ?? '';
  $('#gc-style').value = room?.turnStyle ?? 'fits';
  $('#gc-banter').value = String(room?.banter ?? 0);
  banterSeg?.sync();
  $('#gc-private').checked = Boolean(room?.private);
  $('#gc-private').disabled = Boolean(room);
  $('#gc-create').hidden = Boolean(room);
  $('#gc-saved').textContent = '';
  $('#gc-error').textContent = '';
  renderMembers();
  renderPeople();
  syncCreate();
  void renderLinks();
  if (!room) void loadPeople();
  $('#group-dialog').showModal();
  if (!room) $('#gc-title').focus();
}

/** Room settings save as they change (title on leaving the box). */
async function autosave(patch) {
  if (!dlg.editing) return;
  try {
    const r = await ctx.api(`/groups/${dlg.editing.room.id}`, { method: 'PATCH', body: patch });
    dlg.editing.room = r.room;
    ctx.onRoom?.(r.room);
    $('#gc-saved').textContent = t('Saved.');
    $('#gc-error').textContent = '';
    await ctx.loadConversations();
  } catch (err) {
    $('#gc-error').textContent = err.message;
  }
}

const BRIDGE_NAME = { telegram: 'Telegram', discord: 'Discord' };

/** C24: the linked chats of the room being edited, and the list to link one more. */
async function renderLinks() {
  const box = $('#gc-links-box');
  // C25: household group chats aren't linked to chat apps (the owner hasn't opened them to members).
  if (!dlg.editing || dlg.editing.room.household) return void (box.hidden = true);
  box.hidden = false;
  const room = dlg.editing.room;
  const list = $('#gc-links');
  list.replaceChildren(
    ...(room.links ?? []).map((l) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `${BRIDGE_NAME[l.bridge] ?? l.bridge}: ${l.title}`;
      const off = document.createElement('button');
      off.type = 'button';
      off.className = 'ghost small';
      off.textContent = t('Unlink');
      off.addEventListener('click', () => void setLink('DELETE', l.bridge, l.key));
      li.append(name, off);
      // T78: plain notes from the server (how each companion posts there, what her bot needs).
      for (const note of l.notes ?? []) {
        const p = document.createElement('p');
        p.className = 'muted small gc-link-note';
        p.textContent = t(note);
        li.append(p);
      }
      return li;
    }),
  );
  const pick = $('#gc-link-pick');
  let places = [];
  try {
    places = (await ctx.api('/groups/places')).places ?? [];
  } catch {
    places = [];
  }
  const free = places.filter((x) => x.linkedTo !== room.id);
  pick.replaceChildren(
    Object.assign(document.createElement('option'), { value: '', textContent: t('Pick a Telegram group or Discord channel…') }),
    ...free.map((x) => Object.assign(document.createElement('option'), { value: `${x.bridge}|${x.key}`, textContent: `${BRIDGE_NAME[x.bridge] ?? x.bridge}: ${x.title}${x.linkedTo ? ` (${t('linked to another group chat')})` : ''}` })),
  );
  pick.disabled = !free.length;
  $('#gc-links-none').hidden = places.length > 0;
}

async function setLink(method, bridge, key) {
  if (!dlg.editing) return;
  try {
    const r = await ctx.api(`/groups/${dlg.editing.room.id}/links`, { method, body: { bridge, key } });
    dlg.editing.room = r.room;
    ctx.onRoom?.(r.room);
    $('#gc-saved').textContent = method === 'DELETE' ? t('Unlinked.') : t('Linked.');
    $('#gc-error').textContent = '';
  } catch (err) {
    $('#gc-error').textContent = err.message;
  }
  await renderLinks();
}

// ---------- C24: the strip under the title ----------
let stripConv = null;

/** Who is in the open group chat (faces and names), and its linked chats; hidden for other chats. */
export function groupStrip(conv) {
  const strip = $('#group-strip');
  if (!strip) return;
  stripConv = isGroup(conv) ? conv : null;
  strip.hidden = !stripConv;
  if (!stripConv) return;
  const room = stripConv.group ?? { members: [], links: [] };
  $('#group-strip-list').replaceChildren(
    ...room.members.map((m) => {
      const li = document.createElement('li');
      li.className = `group-strip-member spk-${Number(m.color) % 4}${m.gone ? ' gone' : ''}`;
      li.dataset.member = m.id;
      const img = document.createElement('img');
      img.className = 'spk-face';
      img.src = faceUrl(m.id);
      img.alt = '';
      img.loading = 'lazy';
      const name = document.createElement('span');
      name.className = 'spk-name';
      name.textContent = m.person && !m.mine ? `${m.name} · ${m.person}` : m.name;
      const now = document.createElement('span');
      now.className = 'group-strip-now';
      li.append(img, name, now);
      return li;
    }),
  );
  const links = (room.links ?? []).map((l) => `${BRIDGE_NAME[l.bridge] ?? l.bridge}: ${l.title}`);
  $('#group-strip-links').textContent = links.length ? t('Also on {places}', { places: links.join(', ') }) : '';
}

/** Marks who is writing now (null: nobody, the round is over). */
export function speakingNow(sp) {
  for (const li of document.querySelectorAll('#group-strip-list .group-strip-member')) {
    const on = Boolean(sp) && li.dataset.member === sp.id;
    li.classList.toggle('speaking', on);
    li.querySelector('.group-strip-now').textContent = on ? t('writing…') : '';
    if (on) li.setAttribute('aria-current', 'true');
    else li.removeAttribute('aria-current');
  }
}

/** C25: who else is on this server (none: the picker stays hidden). */
async function loadPeople() {
  try {
    dlg.people = (await ctx.api('/groups/household/people')).people ?? [];
  } catch {
    dlg.people = [];
  }
  renderPeople();
}

/** C25: leaves a household group chat (your companions stop answering there; your copy stays to read). */
async function leave() {
  if (!dlg.editing?.room.household) return;
  if (!confirm(t('Leave this group chat? Your companions stop answering there. What was said stays in your list.'))) return;
  try {
    await ctx.api(`/groups/${dlg.editing.room.id}/leave`, { method: 'POST', body: {} });
    $('#group-dialog').close();
    await ctx.loadConversations();
  } catch (err) {
    $('#gc-error').textContent = err.message;
  }
}

async function create() {
  $('#gc-error').textContent = '';
  const house = dlg.pickedPeople.length > 0;
  const title = $('#gc-title').value.trim() || t('Group chat');
  const body = house ? { title, people: dlg.pickedPeople, companions: dlg.picked, turnStyle: $('#gc-style').value, banter: Number($('#gc-banter').value) } : { title, members: dlg.picked, turnStyle: $('#gc-style').value, banter: Number($('#gc-banter').value), private: $('#gc-private').checked };
  $('#gc-create').disabled = true;
  try {
    const r = await ctx.api(house ? '/groups/household' : '/groups', { method: 'POST', body });
    $('#group-dialog').close();
    // Made from a companion who isn't in it: the app switches to the first one who is.
    if (r.companion) return ctx.switchCompanion(r.companion, r.conversationId);
    await ctx.loadConversations();
    await ctx.openConversation(r.conversationId);
  } catch (err) {
    $('#gc-error').textContent = err.message;
  } finally {
    syncCreate();
  }
}

export function initGroups(opts) {
  Object.assign(ctx, opts);
  $('#new-group').addEventListener('click', () => openGroupDialog());
  $('#group-strip-edit')?.addEventListener('click', () => stripConv && openGroupDialog(stripConv));
  $('#gc-link-pick').addEventListener('change', () => {
    const [bridge, key] = $('#gc-link-pick').value.split('|');
    if (bridge && key) void setLink('POST', bridge, key);
  });
  $('#gc-create').addEventListener('click', () => void create());
  $('#gc-leave').addEventListener('click', () => void leave());
  $('#gc-style').addEventListener('change', () => {
    syncCreate();
    void autosave({ turnStyle: $('#gc-style').value });
  });
  // Phase 114 (PL1c, §3.4): Calm · Some · Lively as segments with the meaning under them.
  banterSeg = choices($('#gc-banter'), [
    { value: 0, label: t('Calm'), meaning: t('They answer you, then stop.') },
    { value: 1, label: t('Some'), meaning: t('One extra reply between them now and then.') },
    { value: 2, label: t('Lively'), meaning: t('Up to two extra replies between them.') },
  ], { label: t('Banter between them') });
  $('#gc-banter').addEventListener('input', syncCreate);
  $('#gc-banter').addEventListener('change', () => void autosave({ banter: Number($('#gc-banter').value) }));
  $('#gc-title').addEventListener('change', () => {
    const title = $('#gc-title').value.trim();
    if (title) void autosave({ title });
  });
}

/** "+ Group" shows once there are two companions or more. */
export function showGroupButton(n) {
  $('#new-group').hidden = n < 2;
}
