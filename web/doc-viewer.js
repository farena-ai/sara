// T90: the viewer beside the chat (a sheet at the top on a phone), the same pattern as Read together.
// A document she made or one the person opens (a web page, Markdown, PDF, text, code, Word and
// other kinds the Library has read, spreadsheets as tables) opens inside the app with one click on
// its chat card, with Open in a new tab, Download and Full screen. A web page she wrote runs in a
// sandboxed frame (sandbox="allow-scripts", never allow-same-origin; its own address and policy on
// the server, src/documents/viewer.ts): no Sara cookies, storage or API, and no internet unless
// "Let it load from the internet" is switched on for that document. The first document she makes
// in a turn opens here by itself (Appearance → Documents she makes: Wait until I press Open).
// The viewer belongs to the chat it was opened from: another chat (or companion) closes it, and
// every address names that chat so the server opens only that chat's own documents.
import { t } from './naming.js';
import { canSit, initChatSide, layoutSide } from './chat-side.js';

const $ = (sel) => document.querySelector(sel);
let deps = null;
/** The open document: { item, conv, target }, or null. */
let open = null;

const enc = encodeURIComponent;
const EXT = (name) => /\.([a-z0-9]{1,6})$/i.exec(String(name ?? ''))?.[1]?.toLowerCase() ?? '';
const TEXTISH = new Set(['md', 'markdown', 'csv', 'tsv', 'txt', 'log', 'json', 'js', 'mjs', 'ts', 'py', 'css', 'xml', 'yaml', 'yml', 'sql', 'sh']);

/** A shared file (send_file) the viewer can show: a web page, a PDF, text or code. */
export function canView(name) {
  const ext = EXT(name);
  return ext === 'html' || ext === 'htm' || ext === 'pdf' || TEXTISH.has(ext);
}

/** T121: a workspace file the viewer can show from its chip: a web page, an SVG, a PDF or a picture (T145: and Markdown or plain text). */
const WS_VIEW = new Set(['html', 'htm', 'svg', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'md', 'txt']);
export const canViewWs = (path) => WS_VIEW.has(EXT(path));

/**
 * Where an item is shown from. item: { type: 'made', id, name, format, live } | { type: 'lib', id, name } | { type: 'file', id, name } | { type: 'ws', ws, path, name }.
 * kind: 'run' (a web page whose scripts run in the sandbox), 'pdf' (the browser's viewer) or 'still' (no scripts).
 */
export function viewTarget(item, conv) {
  const c = conv ? `?c=${enc(conv)}` : '';
  const ext = EXT(item.name);
  // T121: a file in her workspace (a file chip): a page runs in the sandbox with its files beside it.
  if (item.type === 'ws') {
    const base = `/api/workspaces/${enc(item.ws || 'main')}`;
    const q = `?path=${enc(item.path)}`;
    const kind = ext === 'pdf' ? 'pdf' : ext === 'html' || ext === 'htm' ? 'run' : 'still';
    return { kind, view: `${base}/view${q}${conv ? `&c=${enc(conv)}` : ''}`, download: `${base}/view${q}&download=1`, net: kind === 'run' ? `${base}/net${q}` : null };
  }
  if (item.type === 'made') {
    const base = `/api/library/made/${enc(item.id)}`;
    const kind = item.format === 'pdf' ? 'pdf' : item.live ? 'run' : 'still';
    return { kind, view: `${base}/view${c}`, download: `${base}/file`, net: kind === 'run' ? `${base}/net` : null };
  }
  const base = item.type === 'lib' ? `/api/library/${enc(item.id)}` : `/api/files/${enc(item.id)}`;
  const kind = ext === 'pdf' ? 'pdf' : ext === 'html' || ext === 'htm' ? 'run' : 'still';
  return { kind, view: `${base}/view${c}`, download: item.type === 'lib' ? `${base}/file` : base, net: kind === 'run' ? `${base}/net` : null };
}

/** The frame's sandbox for a kind: scripts only for a web page, never allow-same-origin; none for a PDF (the browser's viewer needs it unsandboxed; the server serves only the PDF). */
export function frameSandbox(kind) {
  if (kind === 'run') return 'allow-scripts';
  if (kind === 'pdf') return null;
  return '';
}

/** A frame for an item: sandboxed, no referrer, full screen allowed (audio needs a click inside, as browsers do). */
export function viewFrame(target, title) {
  const f = document.createElement('iframe');
  const sb = frameSandbox(target.kind);
  if (sb !== null) f.setAttribute('sandbox', sb);
  f.setAttribute('referrerpolicy', 'no-referrer');
  f.setAttribute('allow', 'fullscreen');
  f.setAttribute('allowfullscreen', '');
  f.title = title;
  f.src = target.view;
  return f;
}

/** The chat on screen (every viewer address names it). */
export const viewerConv = () => deps?.current?.() ?? null;

/** Off: "Wait until I press Open" (this device). */
export const autoOpenOn = () => {
  try {
    return localStorage.getItem('sara.docOpen') !== 'off';
  } catch {
    return true;
  }
};

/** T94: beside the chat (web/chat-side.js), not the sheet at the top. */
const wideEnough = () => {
  const chat = $('#chat');
  return Boolean(chat && canSit(chat.getBoundingClientRect().width));
};

function setNote(text) {
  const n = $('#dv-note');
  if (!n) return;
  n.textContent = text;
  n.hidden = !text;
}

async function loadNet(target) {
  const box = $('#dv-net-row');
  if (!box) return;
  box.hidden = !target.net;
  if (!target.net) return;
  const input = $('#dv-net');
  input.checked = false;
  try {
    const r = await fetch(target.net, { credentials: 'same-origin' });
    if (r.ok) input.checked = Boolean((await r.json()).net);
  } catch {
    // Off unless the server says otherwise.
  }
}

function showFrame() {
  if (!open) return;
  const box = $('#dv-frame-box');
  box.replaceChildren(viewFrame(open.target, t('Viewer: {name}', { name: open.item.name ?? '' })));
}

/** Opens an item in the viewer (from the chat on screen). `auto`: she just made it (opened by itself). */
export function openViewer(item, { auto = false } = {}) {
  const panel = $('#dv-panel');
  if (!panel) return;
  const conv = deps?.current?.() ?? null;
  const target = viewTarget(item, conv);
  open = { item, conv, target };
  $('#dv-title').textContent = item.name ?? item.title ?? t('Document');
  $('#dv-tab').href = target.view;
  const dl = $('#dv-download');
  dl.href = target.download;
  dl.setAttribute('download', item.name ?? 'document');
  setNote(target.kind === 'run' ? t('Her page runs here in a closed box: it can’t see your {brand}, your files or your sign-in.') : '');
  panel.hidden = false;
  panel.classList.remove('dv-folded');
  $('#dv-fold')?.setAttribute('aria-expanded', 'true');
  $('#chat')?.classList.add('dv-open');
  layoutSide();
  showFrame();
  void loadNet(target);
  // Opened by itself on a phone: the sheet starts folded so the chat stays in view.
  if (auto && !wideEnough()) fold(true);
}

export function closeViewer() {
  open = null;
  const panel = $('#dv-panel');
  if (!panel) return;
  panel.hidden = true;
  $('#dv-frame-box')?.replaceChildren();
  $('#chat')?.classList.remove('dv-open');
  layoutSide();
}

/** Another chat opened (or the same one again): a viewer from another chat closes. */
export function viewerSwitched(convId) {
  if (open && open.conv !== convId) closeViewer();
}

function fold(on) {
  const panel = $('#dv-panel');
  panel.classList.toggle('dv-folded', on);
  const b = $('#dv-fold');
  b.setAttribute('aria-expanded', String(!on));
  b.textContent = on ? t('Show') : t('Hide');
}

/**
 * A small live picture of a document on its card: the same page, shrunk, loaded only while the
 * card is on screen (and emptied again when it scrolls away, so a long chat runs at most a few).
 */
export function docThumb(item, onOpen) {
  const target = viewTarget(item, deps?.current?.() ?? null);
  const box = document.createElement('button');
  box.type = 'button';
  box.className = 'doc-thumb';
  box.title = t('Open');
  box.setAttribute('aria-label', t('Open {name}', { name: item.name ?? '' }));
  box.addEventListener('click', onOpen);
  // T121: a PDF shows its first page, in the browser's own viewer with no toolbar (where it has one).
  const pdf = target.kind === 'pdf';
  if (pdf) box.classList.add(navigator.pdfViewerEnabled === false ? 'doc-thumb-none' : 'doc-thumb-pdf');
  if ((pdf && navigator.pdfViewerEnabled === false) || typeof IntersectionObserver !== 'function') return box;
  const shown = pdf ? { ...target, view: `${target.view}#page=1&toolbar=0&navpanes=0&scrollbar=0&view=FitH` } : target;
  let frame = null;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && !frame) {
        frame = viewFrame(shown, t('Preview of {name}', { name: item.name ?? '' }));
        frame.tabIndex = -1;
        frame.setAttribute('aria-hidden', 'true');
        frame.loading = 'lazy';
        box.append(frame);
      } else if (!e.isIntersecting && frame) {
        frame.remove();
        frame = null;
      }
    }
  }, { rootMargin: '200px 0px' });
  io.observe(box);
  return box;
}

export function initDocViewer(d) {
  deps = d;
  initChatSide();
  $('#dv-close')?.addEventListener('click', closeViewer);
  $('#dv-fold')?.addEventListener('click', () => fold(!$('#dv-panel').classList.contains('dv-folded')));
  $('#dv-reload')?.addEventListener('click', showFrame);
  $('#dv-full')?.addEventListener('click', () => {
    const f = $('#dv-frame-box iframe');
    void f?.requestFullscreen?.().catch(() => {});
  });
  $('#dv-net')?.addEventListener('change', async () => {
    if (!open?.target.net) return;
    const input = $('#dv-net');
    try {
      const r = await fetch(open.target.net, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: input.checked }) });
      if (!r.ok) throw new Error(String(r.status));
      input.checked = Boolean((await r.json()).net);
      showFrame();
    } catch {
      input.checked = !input.checked;
      setNote(t("That didn't save. Try again."));
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !document.querySelector('dialog[open]') && document.activeElement?.closest?.('#dv-panel')) closeViewer();
  });
}
