// T184 (C36): sharing one chat or document with a teammate outside the workspace (view / comment /
// edit), the comments on it, and the "Shared with me" panel. Sharing is off until an organization
// administrator turns it on for the workspace; the server checks every request again.
import { t, attachTips } from './business-i18n.js';

const element = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
const button = (text, onclick, className) => { const b = element('button', text, className); b.type = 'button'; b.onclick = onclick; return b; };
const when = value => new Date(value).toLocaleString();
const PERMISSIONS = { view: () => t('Can view'), comment: () => t('Can view and comment'), edit: () => t('Can view, comment and edit') };
const permissionName = value => PERMISSIONS[value]?.() || value;

function commentList(comments) {
  const box = element('div', undefined, 'sh-comments');
  for (const c of comments) { const row = element('article', undefined, 'tp-comment'); row.append(element('strong', c.author || t('Former member')), element('span', ' · ' + when(c.createdAt), 'muted'), element('p', c.body)); box.append(row); }
  if (!comments.length) box.append(element('p', t('No comments yet.'), 'muted'));
  return box;
}
function commentForm(id, send) {
  const form = element('form'); const label = element('label', t('Add a comment')); const input = element('textarea'); input.id = id; input.rows = 3; input.maxLength = 4000;
  input.dataset.tip = t('Workspace members and the people this is shared with can read comments.');
  label.append(input); const submit = element('button', t('Comment'), 'primary'); submit.type = 'submit'; form.append(label, submit);
  form.onsubmit = event => { event.preventDefault(); if (input.value.trim()) send(input.value, submit); };
  return form;
}

/**
 * The share box under an open chat or document: who it is shared with, the share form (when this
 * member may share) and the comments. `kind` is 'conversation' or 'document'.
 */
export async function renderShareBox({ api, run, host, workspace, kind, id, role, current = () => true }) {
  const data = await api(`/workspaces/${workspace}/shares?kind=${kind}&id=${id}`); if (!current()) return;
  host.replaceChildren();
  if (!data.canShare && !data.shares.length && !data.comments.length) return;
  const section = element('section', undefined, 'sh-box');
  const again = () => renderShareBox({ api, run, host, workspace, kind, id, role, current });
  section.append(element('h3', t('Shared outside this workspace')));
  for (const share of data.shares) {
    const row = element('div', undefined, 'sh-row');
    row.append(element('span', t('{name} · {permission} · shared by {by}', { name: share.recipient || t('Former member'), permission: permissionName(share.permission), by: share.sharedBy || t('Former member') })));
    if (data.canShare || role === 'manager') {
      const stop = button(t('Stop sharing'), () => run(async () => { await api(`/shares/${share.id}/revoke`, {}); await again(); }));
      // T198: one "Stop sharing" per person: each says whose share it ends.
      stop.setAttribute('aria-label', `${t('Stop sharing')}: ${share.recipient || t('Former member')}`);
      row.append(stop);
    }
    section.append(row);
  }
  if (!data.shares.length) section.append(element('p', t('Not shared with anyone outside this workspace.'), 'muted'));
  if (data.canShare) {
    const people = await api(`/workspaces/${workspace}/share-candidates`); if (!current()) return;
    const form = element('form', undefined, 'sh-form');
    const who = element('label', t('Share with')); const person = element('select'); person.id = `sh-person-${kind}`; person.dataset.tip = t('Colleagues in your organization who are not in this workspace. They see only this item.');
    for (const p of people) { const option = element('option', p.guest ? t('{name} (guest: view only)', { name: p.name }) : p.name); option.value = p.id; option.dataset.guest = p.guest ? '1' : ''; person.append(option); }
    who.append(person);
    const what = element('label', t('Access')); const permission = element('select'); permission.id = `sh-permission-${kind}`; permission.dataset.tip = t('Edit lets them save a new version of the document; every version is kept.');
    for (const value of kind === 'document' ? ['view', 'comment', 'edit'] : ['view', 'comment']) { const option = element('option', permissionName(value)); option.value = value; permission.append(option); }
    what.append(permission);
    const submit = element('button', t('Share'), 'primary'); submit.type = 'submit'; submit.disabled = !people.length;
    form.append(who, what, submit);
    if (!people.length) form.append(element('p', t('Everyone in your organization is already in this workspace.'), 'muted'));
    form.onsubmit = event => { event.preventDefault(); void run(async () => { await api(`/workspaces/${workspace}/shares`, { kind, resourceId: id, recipientId: person.value, permission: permission.value }); await again(); }, submit); };
    section.append(form);
  }
  section.append(element('h4', t('Comments')), commentList(data.comments), commentForm(`sh-comment-${kind}`, (body, submit) => run(async () => { await api(`/workspaces/${workspace}/share-comments`, { kind, resourceId: id, body }); await again(); }, submit)));
  host.append(section); attachTips(section);
}

/** The "Shared with me" panel: chats and documents colleagues shared from workspaces you are not in. */
export function createSharedWithMe({ api, run, host }) {
  let version = 0;
  async function show() {
    const v = ++version; const rows = await api('/shared'); if (v !== version) return;
    host.replaceChildren(element('h2', t('Shared with me')));
    host.append(element('p', t('Chats and documents colleagues shared with you from workspaces you are not in. You see only these items.'), 'muted'));
    const list = element('div', undefined, 'sh-list'); const main = element('div', undefined, 'sh-main'); main.id = 'sh-main';
    for (const row of rows) {
      const b = button('', () => run(() => open(row.id, main, b)), 'tp-item');
      b.append(element('strong', row.title), element('span', t('{workspace} · {permission} · shared by {by}', { workspace: row.workspace, permission: permissionName(row.permission), by: row.sharedBy || t('Former member') })));
      list.append(b);
    }
    if (!rows.length) list.append(element('p', t('Nothing is shared with you right now.'), 'muted'));
    host.append(list, main);
  }
  async function open(id, main, picked) {
    const v = version; const item = await api(`/shared/${id}`); if (v !== version) return;
    // T198: the open item is marked in the list, and the keyboard goes to it (its title).
    if (picked) for (const b of picked.parentElement?.querySelectorAll('.tp-item') ?? []) { if (b === picked) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    const head = element('h3', item.title); head.tabIndex = -1;
    const parts = [head, element('p', `${item.workspace} · ${permissionName(item.share.permission)}`, 'muted')];
    if (item.messages) {
      const box = element('div', undefined, 'messages');
      for (const m of item.messages) { const a = element('article', undefined, 'message'); a.append(element('strong', m.role === 'assistant' ? t('{brand} · AI assistant') : m.author || t('Colleague')), element('p', m.body)); box.append(a); }
      parts.push(box);
    } else if (item.canEdit) {
      const form = element('form', undefined, 'tp-editor');
      const titleLabel = element('label', t('Document title')); const title = element('input'); title.id = 'sh-title'; title.maxLength = 200; title.value = item.title; titleLabel.append(title);
      const bodyLabel = element('label', t('Document text')); const body = element('textarea'); body.id = 'sh-text'; body.rows = 14; body.value = item.body; bodyLabel.append(body);
      const save = element('button', t('Save a new version'), 'primary'); save.type = 'submit';
      form.append(titleLabel, bodyLabel, save);
      form.onsubmit = event => { event.preventDefault(); void run(async () => { await api(`/shared/${id}`, { title: title.value, body: body.value, revision: item.revision }); await open(id, main); }, save); };
      parts.push(form);
    } else parts.push(element('pre', item.body, 'tp-body'));
    if (item.canComment) parts.push(element('h4', t('Comments')), commentList(item.comments), commentForm('sh-comment-shared', (body, submit) => run(async () => { await api(`/shared/${id}/comments`, { body }); await open(id, main); }, submit)));
    main.replaceChildren(...parts); attachTips(main);
    if (picked) head.focus();
  }
  return { show, clear() { version++; host.replaceChildren(); } };
}
