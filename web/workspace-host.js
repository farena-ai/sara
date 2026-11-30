// G15 (T122): where a project's workspace runs. The project dialog's "Runs on" (this computer, one of
// the owner's servers over SSH with her key, or a Docker container), and the "runs on <host>" words
// in the chat's settings chip and on the project page. The server tries the machine before saving
// (src/workspace-host.ts setWorkspaceHost); files are never copied over.
import { t } from './naming.js';

const $ = (s) => document.querySelector(s);
let ctx = null;
const st = { hosts: {}, servers: [], loaded: false };

/** `c`: { api, demo: () => bool, member: () => bool }. */
export function initWorkspaceHost(c) {
  ctx = c;
  $('#pd-host')?.addEventListener('change', showRows);
}

/** Loads every workspace's machine once (and again after a change). Quietly empty on errors. */
export async function loadWorkspaceHosts() {
  if (!ctx || ctx.demo() || ctx.member()) return st;
  try {
    const r = await ctx.api('/workspace-hosts');
    st.hosts = r.hosts ?? {};
    st.servers = r.servers ?? [];
  } catch {
    st.hosts = {};
    st.servers = [];
  }
  st.loaded = true;
  return st;
}

/** The machine's name for a workspace, or '' on this computer. */
export function hostOf(ws) {
  return (ws && st.hosts[ws]?.label) || '';
}

/** "runs on web box" for a workspace, or ''. */
export function runsOnWords(ws) {
  const h = hostOf(ws);
  return h ? t('runs on {host}', { host: h }) : '';
}

function showRows() {
  const v = $('#pd-host').value;
  $('#pd-host-container-row').hidden = v !== 'docker';
  $('#pd-host-dir-row').hidden = !v;
  $('#pd-host-about').hidden = !v;
}

/** Fills the dialog's Runs on for this project (hidden for built-in projects, members and the demo). */
export async function fillHostRows(p, builtin) {
  const row = $('#pd-host-row');
  if (!row) return;
  const off = builtin || !ctx || ctx.demo() || ctx.member();
  row.hidden = off;
  if (off) {
    for (const id of ['#pd-host-container-row', '#pd-host-dir-row', '#pd-host-about']) $(id).hidden = true;
    return;
  }
  if (!st.loaded) await loadWorkspaceHosts();
  const cur = p?.workspace ? st.hosts[p.workspace] : undefined;
  const sel = $('#pd-host');
  const opts = [new Option(t('This computer'), '')];
  for (const s of st.servers) {
    const o = new Option(s.ready ? s.name : t('{name} (not connected yet)', { name: s.name }), `ssh:${s.id}`);
    o.disabled = !s.ready && cur?.server !== s.id;
    opts.push(o);
  }
  opts.push(new Option(t('A Docker container'), 'docker'));
  sel.replaceChildren(...opts);
  sel.value = cur ? (cur.kind === 'ssh' ? `ssh:${cur.server}` : 'docker') : '';
  $('#pd-host-container').value = cur?.container ?? '';
  $('#pd-host-dir').value = cur?.dir ?? '';
  showRows();
}

/** After the project is saved: sets where its workspace runs when that changed. Throws the server's words. */
export async function saveHostRows(ws) {
  const row = $('#pd-host-row');
  if (!row || row.hidden || !ws) return;
  const v = $('#pd-host').value;
  const cur = st.hosts[ws];
  const dir = $('#pd-host-dir').value.trim();
  const container = $('#pd-host-container').value.trim();
  const body = !v ? { kind: 'local' } : v === 'docker' ? { kind: 'docker', container, dir } : { kind: 'ssh', server: v.slice(4), dir };
  const same = !v ? !cur : cur && cur.kind === body.kind && (cur.server ?? '') === (body.server ?? '') && (cur.container ?? '') === (body.container ?? '') && cur.dir === dir;
  if (same) return;
  await ctx.api(`/workspaces/${encodeURIComponent(ws)}/host`, { method: 'PUT', body });
  await loadWorkspaceHosts();
}
