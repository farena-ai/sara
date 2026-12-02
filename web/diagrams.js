// T207 item 8 (docs/DIAGRAMS.md): Mermaid diagrams in the chat and in Library notes. A ```mermaid code
// block (web/markdown.js marks it data-mermaid) is drawn as a picture under its code, which folds away
// behind "Show the code". Mermaid (MIT, web/vendor/mermaid, copied by scripts/build-mermaid-vendor.mjs)
// loads the first time a diagram is shown, never with the page. securityLevel strict: no links, no
// scripts, no HTML in labels; nothing is fetched. The drawing is shown as an <img> of the SVG Mermaid
// wrote, so it runs nothing and its own styles stay inside it (the app's CSP allows no inline styles).
import { t } from './naming.js';

const SRC = '/vendor/mermaid/mermaid.min.js';
const MAX_CODE = 20_000;
let loading = null;
let made = 0;

/** Loads Mermaid once (a plain script: its browser build sets window.mermaid). */
export function loadMermaid(doc = document) {
  const w = doc.defaultView ?? window;
  if (w.mermaid) return Promise.resolve(w.mermaid);
  loading ??= new Promise((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => (w.mermaid ? resolve(w.mermaid) : reject(new Error('mermaid')));
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error('mermaid'));
    };
    doc.head.append(s);
  });
  return loading;
}

const dark = () => document.documentElement?.getAttribute?.('data-theme') !== 'light';

/** Mermaid's settings: strict, SVG text labels (no HTML), the app's light or dark. */
export function mermaidConfig(isDark = dark()) {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: isDark ? 'dark' : 'default',
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    maxTextSize: MAX_CODE,
    fontFamily: 'system-ui, sans-serif',
  };
}

/** The SVG text as a picture address the page may show (img-src allows blob:). */
function svgUrl(svg) {
  return URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
}

/**
 * Draws one block: the picture goes above the code, the code folds away. A diagram Mermaid can't
 * read keeps its code and says so.
 */
export async function drawDiagram(wrap, code) {
  if (wrap.dataset.drawn) return;
  wrap.dataset.drawn = '1';
  const fig = document.createElement('figure');
  fig.className = 'md-diagram';
  const state = document.createElement('p');
  state.className = 'muted small';
  state.textContent = t('Drawing the diagram…');
  fig.append(state);
  const head = wrap.querySelector('.code-head');
  if (head) head.after(fig);
  else wrap.prepend(fig);
  try {
    if (code.length > MAX_CODE) throw new Error('long');
    const mermaid = await loadMermaid();
    mermaid.initialize(mermaidConfig());
    const { svg } = await mermaid.render(`sara-diagram-${++made}`, code);
    const img = document.createElement('img');
    img.alt = t('Diagram');
    img.src = svgUrl(svg);
    img.className = 'md-diagram-img';
    fig.replaceChildren(img);
    const pre = wrap.querySelector('pre');
    if (pre) {
      pre.hidden = true;
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'ghost small md-diagram-code';
      show.textContent = t('Show the code');
      show.setAttribute('aria-expanded', 'false');
      show.addEventListener('click', () => {
        pre.hidden = !pre.hidden;
        show.setAttribute('aria-expanded', String(!pre.hidden));
        show.textContent = pre.hidden ? t('Show the code') : t('Hide the code');
      });
      wrap.querySelector('.code-head')?.append(show);
    }
  } catch {
    state.textContent = t('This diagram couldn’t be drawn; here is its code.');
  } finally {
    // Mermaid leaves its measuring box in the page when a diagram fails.
    document.getElementById?.(`dsara-diagram-${made}`)?.remove();
  }
}

/** Draws every Mermaid block inside `root` that isn't drawn yet. */
export function drawDiagrams(root) {
  if (!root?.querySelectorAll) return;
  for (const wrap of root.querySelectorAll('.code-block[data-mermaid]:not([data-drawn])')) {
    const code = wrap.querySelector('pre code')?.textContent ?? '';
    if (code.trim()) void drawDiagram(wrap, code);
  }
}

/** The ```mermaid blocks in plain text (a Library note's passages), in order. */
export function mermaidBlocks(text) {
  const out = [];
  const re = /^ {0,3}(`{3,}|~{3,})\s*mermaid\s*\n([\s\S]*?)\n {0,3}\1\s*$/gm;
  for (const m of String(text).matchAll(re)) if (m[2].trim()) out.push(m[2]);
  return out;
}

/** A code block the page can draw (the same shape web/markdown.js makes). */
export function diagramBlock(code, doc = document) {
  const wrap = doc.createElement('div');
  wrap.className = 'code-block';
  wrap.dataset.mermaid = '1';
  const head = doc.createElement('div');
  head.className = 'code-head';
  const lang = doc.createElement('span');
  lang.textContent = 'mermaid';
  head.append(lang);
  const pre = doc.createElement('pre');
  const c = doc.createElement('code');
  c.textContent = code;
  pre.append(c);
  wrap.append(head, pre);
  return wrap;
}
