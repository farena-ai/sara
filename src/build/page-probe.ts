// T208 group C: one look at a preview of her app in her testing browser (src/browser.ts), for "point
// and say" (item 20) and the quality passes (item 29). Only previews are opened (never the web): the
// browser goes through her browser guard with the web off, so nothing outside this computer is reached.
// Tests swap `probeDeps.make` for a stand-in page.
import type { AppContext } from '../chat.ts';
import { browserAddress, VIEWPORTS } from '../browser.ts';
import { en } from '../i18n.ts';
import type { Preview } from '../preview.ts';
import type { Project } from '../planner.ts';
import { BuildError } from './store.ts';

export interface Viewport {
  width: number;
  height: number;
  mobile: boolean;
}
export const DESKTOP: Viewport = { ...VIEWPORTS.desktop };
export const PHONE: Viewport = { ...VIEWPORTS.phone };

export interface PageProbe {
  open(url: string): Promise<{ title: string; status: number; error?: string }>;
  viewport(v: Viewport): Promise<void>;
  screenshot(v: Viewport): Promise<{ data: string; mime: string; width: number; height: number }>;
  /** A script's value (its promise awaited). */
  evaluate<T>(expression: string): Promise<T>;
  /** The browser's own counters (Performance.getMetrics), when it has them. */
  metrics(): Promise<Record<string, number>>;
  /** Script errors and failed loads seen since the page opened. */
  errors(): string[];
  close(): Promise<void>;
}

export const probeDeps = {
  make: async (app: AppContext, key: string): Promise<PageProbe> => {
    if (!app.browsers) throw new BuildError(en('No testing browser is available on this server.'), 409);
    const s = await app.browsers.session(key, false);
    return {
      open: (url) => s.open(url),
      viewport: (v) => s.setViewport(v),
      screenshot: (v) => s.screenshot(v),
      evaluate: async <T>(expression: string) => {
        const r = (await s.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, s.sessionId)) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
        if (r.exceptionDetails) throw new BuildError(en("The page couldn't be read."), 502);
        return r.result?.value as T;
      },
      metrics: async () => {
        try {
          await s.cdp.send('Performance.enable', {}, s.sessionId);
          const m = (await s.cdp.send('Performance.getMetrics', {}, s.sessionId)) as { metrics?: { name: string; value: number }[] };
          return Object.fromEntries((m.metrics ?? []).map((x) => [x.name, x.value]));
        } catch {
          return {};
        }
      },
      errors: () => [...s.errors],
      close: async () => void (await app.browsers?.close(key)),
    };
  },
};

/** A preview link of this project's workspace: the preview itself and the address her browser opens. */
export function projectPreview(app: AppContext, p: Project, url: string): { preview: Preview; address: string } {
  const a = browserAddress(String(url ?? ''));
  if (!a || a.kind !== 'preview') throw new BuildError(en('That is not a preview of this project.'));
  const preview = app.previews?.get(a.token);
  if (!preview || !p.workspace || preview.workspace !== p.workspace) throw new BuildError(en('That is not a preview of this project.'));
  return { preview, address: a.address };
}

/** The probe for one look (its own browser, closed after). */
export async function withProbe<T>(app: AppContext, key: string, fn: (probe: PageProbe) => Promise<T>): Promise<T> {
  const probe = await probeDeps.make(app, key);
  try {
    return await fn(probe);
  } finally {
    await probe.close().catch(() => undefined);
  }
}

/**
 * The page's visible elements with their boxes and a CSS selector each (point and say). Runs in the
 * page; the selector is an id when the page has it once, else tag and classes with :nth-of-type.
 */
export const ELEMENT_MAP = `/*sara:elements*/(() => {
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\\w-]/g, '\\\\$&'));
  const sel = (el) => {
    const parts = [];
    for (let e = el, i = 0; e && e.nodeType === 1 && i < 5; e = e.parentElement, i++) {
      if (e.id && document.querySelectorAll('#' + esc(e.id)).length === 1) { parts.unshift('#' + esc(e.id)); break; }
      let p = e.tagName.toLowerCase();
      const cls = [...e.classList].filter((c) => /^[A-Za-z_][\\w-]*$/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.map(esc).join('.');
      const sib = e.parentElement ? [...e.parentElement.children].filter((x) => x.tagName === e.tagName) : [];
      if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(e) + 1) + ')';
      parts.unshift(p);
      if (e.tagName === 'BODY') break;
    }
    return parts.join(' > ');
  };
  const items = [];
  for (const el of document.body ? document.body.querySelectorAll('*') : []) {
    if (items.length >= 600) break;
    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|META|LINK|BR)$/.test(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    items.push({ sel: sel(el), tag: el.tagName.toLowerCase(), text, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  }
  return { w: innerWidth, h: innerHeight, items };
})()`;
