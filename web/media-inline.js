// T90: pictures and videos in the chat itself, like every other chat app. Every picture or video she
// makes or receives (picture tools, her look pictures, ComfyUI and Grok results, a clip from
// video_make, files from tools, the person's own photos) shows in its message: a picture, or a
// playable video with controls, sized to the column. Tap or click to see it large (a lightbox),
// with a Download button. Long chats stay light: pictures load lazily, a video fetches only its
// first frame and duration when it comes near the screen, and nothing plays by itself.
import { t } from './naming.js';

const PICTURE = /^image\/(png|jpe?g|gif|webp)$/i;
const VIDEO = /^video\/(mp4|webm|quicktime|x-m4v)$/i;
const AUDIO = /^audio\/(mpeg|mp4|ogg|wav|x-wav|webm)$/i;
const BY_NAME = [
  [/\.(png|jpe?g|gif|webp)$/i, 'image'],
  [/\.(mp4|webm|mov|m4v)$/i, 'video'],
  [/\.(mp3|m4a|ogg|wav)$/i, 'audio'],
];

/** 'image', 'video', 'audio' or '' for a shared file (its type first, then its name). SVG never: it can hold scripts. */
export function mediaKind(mime, name = '') {
  const m = String(mime ?? '').split(';')[0].trim();
  if (PICTURE.test(m)) return 'image';
  if (VIDEO.test(m)) return 'video';
  if (AUDIO.test(m)) return 'audio';
  if (m && m !== 'application/octet-stream') return '';
  for (const [re, kind] of BY_NAME) if (re.test(String(name))) return kind;
  return '';
}

/** The address a shared file is shown from inline (the server checks its bytes; downloads stay downloads). */
export const inlineUrl = (fileId) => `/api/files/${encodeURIComponent(fileId)}?inline=1`;
export const downloadUrl = (fileId) => `/api/files/${encodeURIComponent(fileId)}`;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

// A video asks for its first frame only when it comes near the screen (a long history stays light).
let near = null;
function whenNear(node, fn) {
  if (typeof IntersectionObserver !== 'function') return void fn();
  near ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      near.unobserve(e.target);
      e.target._near?.();
    }
  }, { rootMargin: '600px 0px' });
  node._near = fn;
  near.observe(node);
}

function downloadLink(item) {
  const a = el('a', 'chat-media-dl');
  a.href = item.download ?? item.src;
  a.setAttribute('download', item.name || (item.kind === 'video' ? 'video.mp4' : 'picture'));
  a.title = t('Download');
  a.setAttribute('aria-label', t('Download {name}', { name: item.name || '' }));
  a.textContent = '⤓';
  return a;
}

/**
 * One picture, video or audio clip in a message.
 * item: { kind: 'image'|'video'|'audio', src, name?, download?, alt? }
 */
export function mediaItem(item) {
  const fig = el('figure', `chat-media chat-media-${item.kind}`);
  fig.dataset.kind = item.kind;
  if (item.kind === 'image') {
    const open = el('button', 'chat-media-open');
    open.type = 'button';
    open.title = t('See it larger');
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = item.src;
    img.alt = item.alt || item.name || t('Picture');
    open.append(img);
    open.addEventListener('click', () => openLightbox(item));
    fig.append(open);
  } else if (item.kind === 'video') {
    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.preload = 'none';
    v.setAttribute('aria-label', item.name || t('Video'));
    whenNear(v, () => {
      v.preload = 'metadata';
      v.src = item.src;
    });
    const big = el('button', 'chat-media-big', '⛶');
    big.type = 'button';
    big.title = t('See it larger');
    big.setAttribute('aria-label', t('See it larger'));
    big.addEventListener('click', () => {
      v.pause();
      openLightbox({ ...item, at: v.currentTime || 0 });
    });
    fig.append(v, big);
  } else {
    const a = document.createElement('audio');
    a.controls = true;
    a.preload = 'none';
    a.src = item.src;
    a.setAttribute('aria-label', item.name || t('Audio'));
    fig.append(a);
  }
  fig.append(downloadLink(item));
  if (item.name && item.kind !== 'image') fig.append(el('figcaption', 'chat-media-name muted small', item.name));
  return fig;
}

/** A row of media for one message. */
export function mediaRow(items, cls = '') {
  const row = el('div', `chat-media-row${cls ? ` ${cls}` : ''}`);
  for (const it of items) row.append(mediaItem(it));
  return row;
}

/** The picture or video large, over the app. */
export function openLightbox(item) {
  let dlg = document.getElementById('media-lightbox');
  if (!dlg) {
    dlg = el('dialog', 'media-lightbox');
    dlg.id = 'media-lightbox';
    dlg.setAttribute('aria-label', t('Picture or video'));
    const bar = el('div', 'media-lightbox-bar');
    // The window's own ✕, Esc and a click outside close it (web/dialogs.js).
    bar.append(el('span', 'media-lightbox-name'), el('a', 'button small media-lightbox-dl', t('Download')));
    dlg.append(bar, el('div', 'media-lightbox-stage'));
    dlg.addEventListener('close', () => dlg.querySelector('.media-lightbox-stage').replaceChildren());
    document.body.append(dlg);
  }
  dlg.querySelector('.media-lightbox-name').textContent = item.name || '';
  const dl = dlg.querySelector('.media-lightbox-dl');
  dl.href = item.download ?? item.src;
  dl.setAttribute('download', item.name || 'picture');
  const stage = dlg.querySelector('.media-lightbox-stage');
  if (item.kind === 'video') {
    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.src = item.src;
    if (item.at) v.currentTime = item.at;
    stage.replaceChildren(v);
  } else {
    const img = document.createElement('img');
    img.src = item.src;
    img.alt = item.alt || item.name || t('Picture');
    stage.replaceChildren(img);
  }
  if (!dlg.open) dlg.showModal();
}
