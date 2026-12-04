// T184 (C36): organization administration for retention and sharing. Per workspace: how long chats,
// files and the activity log are kept (keep until deleted by default), a preview of what the next
// run deletes, who may share outside the workspace; and one download of everything a departing
// member wrote. Nothing is deleted without a saved rule; a legal hold pauses deletion.
import { t, attachTips } from './business-i18n.js';

const element = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
const button = (text, onclick, className) => { const b = element('button', text, className); b.type = 'button'; b.onclick = onclick; return b; };
const day = value => new Date(value).toLocaleDateString();
const yearsName = years => (years === 1 ? t('1 year') : t('{count} years', { count: years }));
const daysName = days => days === 365 ? t('1 year') : days > 365 ? yearsName(Math.round(days / 365)) : days === 1 ? t('1 day') : t('{count} days', { count: days });
const KINDS = [
  ['chats', () => t('Chats'), () => t('A chat goes when its last message is older than this.')],
  ['files', () => t('Documents and files'), () => t('A document or uploaded file goes this long after it was added.')],
  ['activity', () => t('Activity log'), () => t('Workspace activity lines older than this are removed. At least 90 days.')],
];
const MODES = [['off', () => t('Off')], ['managers', () => t('Managers can share')], ['members', () => t('Managers and contributors can share')]];

function previewText(preview) {
  const lines = [];
  if (preview.held) lines.push(t('A legal hold is on: nothing is deleted until it is released.'));
  if (preview.chats) lines.push(t('Chats that would go now: {count}', { count: preview.chats.count }));
  if (preview.files) lines.push(t('Documents and files that would go now: {count}', { count: preview.files.count }));
  if (preview.activity) lines.push(t('Activity lines that would go now: {count}', { count: preview.activity.count }));
  if (!preview.chats && !preview.files && !preview.activity) lines.push(t('Everything is kept until someone deletes it.'));
  return lines;
}

async function renderWorkspace({ api, run, current, space, section }) {
  const [view, sharing] = await Promise.all([api(`/workspaces/${space.id}/retention`), api(`/workspaces/${space.id}/sharing`)]); if (!current()) return;
  const box = element('fieldset', undefined, 'rt-space'); box.append(element('legend', space.name));
  const selects = {};
  for (const [kind, label, tip] of KINDS) {
    const wrapper = element('label', label()); const select = element('select'); select.id = `rt-${kind}-${space.id}`; select.dataset.tip = tip();
    const keep = element('option', t('Keep until deleted')); keep.value = ''; select.append(keep);
    for (const days of view.choices) { if (kind === 'activity' && days < view.activityMinDays) continue; const option = element('option', daysName(days)); option.value = String(days); select.append(option); }
    select.value = String(view.rules.find(rule => rule.kind === kind)?.days ?? '');
    wrapper.append(select); box.append(wrapper); selects[kind] = select;
  }
  const rules = () => Object.fromEntries(Object.entries(selects).map(([kind, select]) => [kind, select.value ? Number(select.value) : null]));
  const preview = element('div', undefined, 'rt-preview'); preview.setAttribute('role', 'status');
  const show = (result, saved) => {
    preview.replaceChildren(...previewText(result).map(line => element('p', line)));
    const items = [...(result.chats?.items ?? []), ...(result.files?.items ?? [])];
    if (items.length) { const list = element('ul'); for (const item of items) list.append(element('li', `${item.title} · ${day(item.at)}`)); preview.append(list); }
    for (const rule of saved ?? []) if (Date.parse(rule.startsAt) > Date.now()) preview.append(element('p', t('First deletion for this rule: {date}', { date: day(rule.startsAt) }), 'muted'));
  };
  show(view.preview, view.rules);
  if (view.lastRun) box.append(element('p', view.lastRun.paused ? t('Last run {date}: paused by the legal hold.', { date: day(view.lastRun.at) }) : view.lastRun.deleted === 1 ? t('Last run {date}: 1 item deleted.', { date: day(view.lastRun.at) }) : t('Last run {date}: {count} items deleted.', { date: day(view.lastRun.at), count: view.lastRun.deleted }), 'muted'));
  const actions = element('div', undefined, 'actions');
  actions.append(button(t('Preview'), () => run(async () => show(await api(`/workspaces/${space.id}/retention/preview`, rules())))));
  const save = button(t('Save rules'), () => run(async () => {
    const draft = await api(`/workspaces/${space.id}/retention/preview`, rules());
    const going = (draft.chats?.count ?? 0) + (draft.files?.count ?? 0) + (draft.activity?.count ?? 0);
    if (going && !confirm(going === 1 ? t('These rules delete 1 item, starting in {days} days unless they change. Deleted items cannot be brought back. Save?', { days: view.graceDays }) : t('These rules delete {count} items, starting in {days} days unless they change. Deleted items cannot be brought back. Save?', { count: going, days: view.graceDays }))) return;
    const saved = await api(`/workspaces/${space.id}/retention`, rules()); show(saved.preview, saved.rules);
  }), 'primary');
  actions.append(save); box.append(preview, actions);
  const shareLabel = element('label', t('Sharing outside this workspace')); const mode = element('select'); mode.id = `rt-sharing-${space.id}`;
  mode.dataset.tip = t('Lets members share one chat or document with a colleague who is not in this workspace. Turning it off ends every share.');
  for (const [value, label] of MODES) { const option = element('option', label()); option.value = value; mode.append(option); }
  mode.value = sharing.mode;
  mode.onchange = () => run(async () => {
    if (mode.value === 'off' && !confirm(t('Turn sharing off and end every share of {name}?', { name: space.name }))) { mode.value = sharing.mode; return; }
    const result = await api(`/workspaces/${space.id}/sharing`, { mode: mode.value }); sharing.mode = result.mode;
  }, mode);
  shareLabel.append(mode); box.append(shareLabel);
  section.append(box);
}

export async function renderRetentionAdmin({ api, host, run, current, users }) {
  const section = element('section', undefined, 'sso-settings rt-admin'); section.id = 'rt-admin';
  section.append(element('h2', t('Retention and sharing')));
  section.append(element('p', t('By default everything is kept until someone deletes it and nothing is shared outside a workspace. A rule is checked every hour, deletes automatically, writes one line in the activity log and pauses while a legal hold is on.')));
  const spaces = await api('/workspaces'); if (!current()) return;
  for (const space of spaces) { await renderWorkspace({ api, run, current, space, section }); if (!current()) return; }
  section.append(element('h3', t('A member is leaving')));
  const pick = element('label', t('Person')); const select = element('select'); select.id = 'rt-person'; select.dataset.tip = t('One file with the chats they started, their messages, documents, files, comments, page work and shares. Nothing is deleted.');
  for (const user of users) { const option = element('option', user.name); option.value = user.id; select.append(option); }
  pick.append(select);
  const download = element('a', t('Download everything they wrote'), 'button'); download.setAttribute('download', '');
  const sync = () => { download.href = `/api/business/org/users/${select.value}/export`; };
  select.onchange = sync; sync();
  section.append(pick, download);
  host.append(section); attachTips(section);
}
