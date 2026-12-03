// T208 group C item 29 (owner, 2026-12-03): quality passes on a preview of her app, all on this
// computer (no network, no outside service): accessibility (a small set of axe-like rules written here,
// read from the page by one script), speed (page weight, big files, long tasks, load time, the browser's
// own counters) and a phone layout check (a phone-width screenshot, sideways scrolling, tiny text and
// tap targets). Each finding has "Fix this": her turn in a project chat, her tools asking as usual.
import type { AppContext } from '../chat.ts';
import { en, fill } from '../i18n.ts';
import { buildProject, herTurn, ownerName, projectChat } from './common.ts';
import { DESKTOP, PHONE, projectPreview, withProbe } from './page-probe.ts';
import { BuildError, buildDb, clip, json, type Row } from './store.ts';
import { uploadsOf } from './common.ts';

export type Area = 'a11y' | 'speed' | 'mobile';
export type Severity = 'bad' | 'warn';
export interface Finding {
  area: Area;
  rule: string;
  severity: Severity;
  /** English, plain (the template filled). */
  text: string;
  /** The English template and its values: the app shows it in the owner's language. */
  key: string;
  params: Record<string, string | number>;
  selector?: string;
}

// ---------------------------------------------------------------- what the page tells

export interface A11yFacts {
  lang: string;
  title: string;
  imgs: { sel: string }[];
  fields: { sel: string }[];
  controls: { sel: string; tag: string }[];
  headings: number[];
  dupIds: string[];
  texts: { sel: string; fg: string; bg: string; size: number; bold: boolean }[];
  tabindex: { sel: string }[];
}
export interface SpeedFacts {
  bytes: number;
  requests: number;
  load: number;
  big: { name: string; bytes: number }[];
  long: number[];
  nodes: number;
}
export interface MobileFacts {
  vw: number;
  sw: number;
  meta: boolean;
  tinyText: number;
  taps: { sel: string; w: number; h: number }[];
}

const SEL = `const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
  const sel = (el) => { const parts = []; for (let e = el, i = 0; e && e.nodeType === 1 && i < 4; e = e.parentElement, i++) { if (e.id) { parts.unshift('#' + esc(e.id)); break; } let p = e.tagName.toLowerCase(); const c = [...e.classList].filter((x) => /^[A-Za-z_][\\w-]*$/.test(x)).slice(0, 2); if (c.length) p += '.' + c.join('.'); const sib = e.parentElement ? [...e.parentElement.children].filter((x) => x.tagName === e.tagName) : []; if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(e) + 1) + ')'; parts.unshift(p); } return parts.join(' > '); };
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };`;

export const A11Y_SCRIPT = `/*sara:a11y*/(() => {
  ${SEL}
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ') || el.textContent || [...el.querySelectorAll('img[alt]')].map((i) => i.alt).join(' ') || el.value || '').trim();
  const out = { lang: document.documentElement.getAttribute('lang') || '', title: document.title || '', imgs: [], fields: [], controls: [], headings: [], dupIds: [], texts: [], tabindex: [] };
  for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt') && img.getAttribute('role') !== 'presentation' && img.getAttribute('aria-hidden') !== 'true' && shown(img)) out.imgs.push({ sel: sel(img) });
  for (const f of document.querySelectorAll('input, select, textarea')) {
    if (/^(hidden|submit|button|image|reset)$/i.test(f.type || '') || !shown(f)) continue;
    if (!(f.labels && f.labels.length) && !f.getAttribute('aria-label') && !f.getAttribute('aria-labelledby') && !f.getAttribute('title')) out.fields.push({ sel: sel(f) });
  }
  for (const c of document.querySelectorAll('button, a[href], [role=button], input[type=submit], input[type=button]')) if (shown(c) && !name(c)) out.controls.push({ sel: sel(c), tag: c.tagName.toLowerCase() });
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) if (shown(h)) out.headings.push(Number(h.tagName[1]));
  const ids = new Map(); for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) || 0) + 1);
  out.dupIds = [...ids].filter(([, n]) => n > 1).map(([id]) => id).slice(0, 20);
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\\(.*,\\s*0\\)$/.test(b) && b !== 'transparent') return b; } return 'rgb(255, 255, 255)'; };
  for (const el of document.body ? document.body.querySelectorAll('*') : []) {
    if (out.texts.length >= 300) break;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
    if (!shown(el)) continue;
    const s = getComputedStyle(el);
    out.texts.push({ sel: sel(el), fg: s.color, bg: bgOf(el), size: parseFloat(s.fontSize) || 16, bold: Number(s.fontWeight) >= 700 });
  }
  for (const e of document.querySelectorAll('[tabindex]')) if (Number(e.getAttribute('tabindex')) > 0) out.tabindex.push({ sel: sel(e) });
  return out;
})()`;

export const SPEED_SCRIPT = `/*sara:speed*/(async () => {
  const long = await new Promise((done) => { const got = []; try { const o = new PerformanceObserver((l) => got.push(...l.getEntries().map((e) => e.duration))); o.observe({ type: 'longtask', buffered: true }); setTimeout(() => { o.disconnect(); done(got); }, 300); } catch { done(got); } });
  const nav = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource');
  const size = (r) => r.transferSize || r.encodedBodySize || 0;
  return { bytes: (nav ? size(nav) : 0) + res.reduce((n, r) => n + size(r), 0), requests: res.length + 1, load: nav ? Math.round(nav.loadEventEnd - nav.startTime) : 0, big: res.filter((r) => size(r) > 300000).map((r) => ({ name: r.name.replace(/^https?:\\/\\/[^/]+/, '').slice(-120), bytes: size(r) })).slice(0, 10), long: long.map((d) => Math.round(d)), nodes: document.getElementsByTagName('*').length };
})()`;

export const MOBILE_SCRIPT = `/*sara:mobile*/(() => {
  ${SEL}
  let tiny = 0; const taps = [];
  for (const el of document.body ? document.body.querySelectorAll('*') : []) {
    if (!shown(el)) continue;
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && (parseFloat(getComputedStyle(el).fontSize) || 16) < 12) tiny++;
    if (el.matches('a[href], button, input, select, textarea, [role=button]') && taps.length < 30) { const r = el.getBoundingClientRect(); if (r.width < 24 || r.height < 24) taps.push({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height) }); }
  }
  return { vw: innerWidth, sw: document.documentElement.scrollWidth, meta: Boolean(document.querySelector('meta[name=viewport]')), tinyText: tiny, taps };
})()`;

// ---------------------------------------------------------------- the rules (pure)

/** "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" → [r, g, b, a]. */
export function parseColor(s: string): [number, number, number, number] | undefined {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(String(s).trim());
  if (!m) return undefined;
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}
const lum = ([r, g, b]: number[]) => {
  const c = [r, g, b].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** The WCAG contrast ratio of a text colour on its background (a see-through text colour is blended first). */
export function contrast(fg: string, bg: string): number | undefined {
  const f = parseColor(fg);
  const b = parseColor(bg);
  if (!f || !b) return undefined;
  const mix = f[3] < 1 ? [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])) : f.slice(0, 3);
  const [l1, l2] = [lum(mix), lum(b)].sort((x, y) => y - x);
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

const cap = <T>(list: T[], n: number) => list.slice(0, n);
const made = (area: Area, rule: string, severity: Severity, key: string, params: Record<string, string | number>, selector?: string): Finding => ({ area, rule, severity, key, params, text: fill(key, params), ...(selector ? { selector } : {}) });

export function a11yFindings(f: A11yFacts): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, severity: Severity, key: string, params: Record<string, string | number> = {}, selector?: string) => out.push(made('a11y', rule, severity, key, params, selector));
  if (!f.lang) add('html-lang', 'warn', en('The page does not say its language (lang on <html>), so screen readers may read it wrong.'));
  if (!f.title.trim()) add('page-title', 'warn', en('The page has no title.'));
  for (const x of cap(f.imgs, 8)) add('img-alt', 'bad', en('A picture has no text for people who cannot see it (alt).'), {}, x.sel);
  for (const x of cap(f.fields, 8)) add('field-label', 'bad', en('A field has no label, so a screen reader cannot say what it is for.'), {}, x.sel);
  for (const x of cap(f.controls, 8)) add('control-name', 'bad', en('A button or link has no name a screen reader can say.'), {}, x.sel);
  for (let i = 1; i < f.headings.length; i++) {
    if (f.headings[i] > f.headings[i - 1] + 1) {
      add('heading-order', 'warn', en('A heading level is skipped (for example h2 then h4).'));
      break;
    }
  }
  if (f.headings.length && !f.headings.includes(1)) add('heading-one', 'warn', en('The page has no main heading (h1).'));
  for (const id of cap(f.dupIds, 5)) add('duplicate-id', 'warn', en('Two elements share the same id.'), {}, `#${id}`);
  let low = 0;
  for (const x of f.texts) {
    const r = contrast(x.fg, x.bg);
    const large = x.size >= 24 || (x.bold && x.size >= 18.66);
    if (r !== undefined && r < (large ? 3 : 4.5) && low++ < 8) add('contrast', 'bad', en('Text is too faint on its background to read easily.'), {}, x.sel);
  }
  for (const x of cap(f.tabindex, 5)) add('tabindex', 'warn', en('A positive tabindex changes the keyboard order in a confusing way.'), {}, x.sel);
  return out;
}

export function speedFindings(f: SpeedFacts, metrics: Record<string, number> = {}): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, severity: Severity, key: string, params: Record<string, string | number> = {}, selector?: string) => out.push(made('speed', rule, severity, key, params, selector));
  const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10;
  if (f.bytes > 3 * 1024 * 1024) add('page-weight', 'bad', en('The page downloads {mb} MB. Over 3 MB is slow on phones.'), { mb: mb(f.bytes) });
  else if (f.bytes > 1.5 * 1024 * 1024) add('page-weight', 'warn', en('The page downloads {mb} MB. Under 1.5 MB loads faster.'), { mb: mb(f.bytes) });
  for (const b of cap(f.big, 5)) add('big-file', 'warn', en('A big file ({kb} KB): {name}'), { kb: Math.round(b.bytes / 1024), name: b.name }, b.name);
  const long = f.long.filter((d) => d >= 50);
  if (long.length) add('long-tasks', long.some((d) => d >= 200) ? 'bad' : 'warn', en('{n} long script tasks froze the page (longest {ms} ms).'), { n: long.length, ms: Math.max(...long) });
  if (f.load > 3000) add('load-time', f.load > 6000 ? 'bad' : 'warn', en('The page took {s} s to load.'), { s: Math.round(f.load / 100) / 10 });
  const nodes = Math.max(f.nodes, metrics.Nodes ?? 0);
  if (nodes > 1500) add('dom-size', 'warn', en('The page has {n} elements. Over 1500 makes it slow to update.'), { n: nodes });
  if ((metrics.JSHeapUsedSize ?? 0) > 50 * 1024 * 1024) add('memory', 'warn', en('Its scripts use {mb} MB of memory.'), { mb: mb(metrics.JSHeapUsedSize) });
  return out;
}

export function mobileFindings(f: MobileFacts): Finding[] {
  const out: Finding[] = [];
  const add = (rule: string, severity: Severity, key: string, params: Record<string, string | number> = {}, selector?: string) => out.push(made('mobile', rule, severity, key, params, selector));
  if (f.sw > f.vw + 1) add('sideways-scroll', 'bad', en('On a phone the page is {sw} px wide on a {vw} px screen, so it scrolls sideways.'), { sw: f.sw, vw: f.vw });
  if (!f.meta) add('viewport-meta', 'bad', en('The page has no viewport tag, so phones show it zoomed out.'));
  if (f.tinyText > 5) add('tiny-text', 'warn', en('{n} pieces of text are smaller than 12 px on a phone.'), { n: f.tinyText });
  for (const x of cap(f.taps, 6)) add('tap-target', 'warn', en('A button or link is only {w} by {h} px: hard to tap (24 px or more).'), { w: x.w, h: x.h }, x.sel);
  return out;
}

// ---------------------------------------------------------------- a pass

export interface Pass {
  id: number;
  projectId: number;
  url: string;
  summary: Record<Area, { bad: number; warn: number }>;
  shots: { desktop?: string; phone?: string };
  errors: string[];
  createdAt: string;
}
export interface FindingRow extends Finding {
  id: number;
  passId: number;
  state: 'open' | 'sent' | 'dismissed';
  conversationId: string | null;
}

const passOf = (r: Row): Pass => ({ id: Number(r.id), projectId: Number(r.project_id), url: String(r.url), summary: json(r.summary, { a11y: { bad: 0, warn: 0 }, speed: { bad: 0, warn: 0 }, mobile: { bad: 0, warn: 0 } }), shots: json(r.shots, {}), errors: json<string[]>(r.errors, []), createdAt: String(r.created_at) });
const findingOf = (r: Row): FindingRow => ({ id: Number(r.id), passId: Number(r.pass_id), area: String(r.area) as Area, rule: String(r.rule), severity: r.severity === 'bad' ? 'bad' : 'warn', text: String(r.text), key: json<{ key?: string }>(r.params, {}).key ?? String(r.text), params: json<{ params?: Record<string, string | number> }>(r.params, {}).params ?? {}, ...(r.selector ? { selector: String(r.selector) } : {}), state: (['open', 'sent', 'dismissed'].includes(String(r.state)) ? r.state : 'open') as FindingRow['state'], conversationId: r.conversation_id === null ? null : String(r.conversation_id) });

/** The latest pass of a project with its findings (none yet: undefined). */
export function latestPass(app: AppContext, projectId: number): { pass: Pass; findings: FindingRow[] } | undefined {
  const r = buildDb(app).prepare('SELECT * FROM build_passes WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId) as Row | undefined;
  if (!r) return undefined;
  const findings = (buildDb(app).prepare("SELECT * FROM build_findings WHERE pass_id = ? ORDER BY (severity = 'bad') DESC, id").all(Number(r.id)) as Row[]).map(findingOf);
  return { pass: passOf(r), findings };
}

/** Runs the three passes on one preview of the project (her testing browser, the web off). */
export async function runQualityPass(app: AppContext, projectId: number, url: string): Promise<{ pass: Pass; findings: FindingRow[] }> {
  const p = buildProject(app, projectId);
  const { address } = projectPreview(app, p, url);
  const got = await withProbe(app, `build-quality:${p.id}`, async (probe) => {
    await probe.viewport(DESKTOP);
    const opened = await probe.open(address);
    if (opened.error) throw new BuildError(en('The preview did not open.'), 502);
    const a11y = await probe.evaluate<A11yFacts>(A11Y_SCRIPT);
    const speed = await probe.evaluate<SpeedFacts>(SPEED_SCRIPT);
    const metrics = await probe.metrics();
    const desktop = await probe.screenshot(DESKTOP);
    const errors = probe.errors();
    await probe.viewport(PHONE);
    await probe.open(address);
    const mobile = await probe.evaluate<MobileFacts>(MOBILE_SCRIPT);
    const phone = await probe.screenshot(PHONE);
    return { a11y, speed, metrics, mobile, desktop, phone, errors: [...new Set([...errors, ...probe.errors()])] };
  });
  const findings = [...a11yFindings(fillA11y(got.a11y)), ...speedFindings(fillSpeed(got.speed), got.metrics), ...mobileFindings(fillMobile(got.mobile))];
  const shot = (s: { data: string }) => {
    try {
      return uploadsOf(app).saveBytes(Buffer.from(s.data, 'base64')).id;
    } catch {
      return undefined;
    }
  };
  const summary: Pass['summary'] = { a11y: { bad: 0, warn: 0 }, speed: { bad: 0, warn: 0 }, mobile: { bad: 0, warn: 0 } };
  for (const f of findings) summary[f.area][f.severity]++;
  const now = app.now().toISOString();
  const db = buildDb(app);
  const passId = Number(db.prepare('INSERT INTO build_passes (project_id, url, summary, shots, errors, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, url, JSON.stringify(summary), JSON.stringify({ desktop: shot(got.desktop), phone: shot(got.phone) }), JSON.stringify(got.errors.slice(0, 20)), now).lastInsertRowid);
  for (const f of findings) db.prepare("INSERT INTO build_findings (project_id, pass_id, area, rule, severity, text, params, selector, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)").run(p.id, passId, f.area, f.rule, f.severity, clip(f.text, 400), JSON.stringify({ key: f.key, params: f.params }), f.selector ? clip(f.selector, 300) : null, now);
  // Only the latest few passes are kept.
  for (const old of db.prepare('SELECT id FROM build_passes WHERE project_id = ? ORDER BY id DESC LIMIT -1 OFFSET 5').all(p.id) as Row[]) {
    db.prepare('DELETE FROM build_findings WHERE pass_id = ?').run(Number(old.id));
    db.prepare('DELETE FROM build_passes WHERE id = ?').run(Number(old.id));
  }
  return latestPass(app, p.id)!;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const fillA11y = (f: Partial<A11yFacts> | undefined): A11yFacts => ({ lang: String(f?.lang ?? ''), title: String(f?.title ?? ''), imgs: arr(f?.imgs), fields: arr(f?.fields), controls: arr(f?.controls), headings: arr<number>(f?.headings).map(Number), dupIds: arr<string>(f?.dupIds).map(String), texts: arr(f?.texts), tabindex: arr(f?.tabindex) });
const fillSpeed = (f: Partial<SpeedFacts> | undefined): SpeedFacts => ({ bytes: Number(f?.bytes) || 0, requests: Number(f?.requests) || 0, load: Number(f?.load) || 0, big: arr(f?.big), long: arr<number>(f?.long).map(Number), nodes: Number(f?.nodes) || 0 });
const fillMobile = (f: Partial<MobileFacts> | undefined): MobileFacts => ({ vw: Number(f?.vw) || 0, sw: Number(f?.sw) || 0, meta: f?.meta !== false, tinyText: Number(f?.tinyText) || 0, taps: arr(f?.taps) });

function finding(app: AppContext, projectId: number, id: number): FindingRow {
  const r = buildDb(app).prepare('SELECT * FROM build_findings WHERE id = ? AND project_id = ?').get(id, projectId) as Row | undefined;
  if (!r) throw new BuildError(en('No such finding.'), 404);
  return findingOf(r);
}

/** "Fix this": her turn in the pass's own chat, with the finding and where it is. */
export async function fixFinding(app: AppContext, projectId: number, id: number): Promise<{ conversationId: string }> {
  const p = buildProject(app, projectId);
  const f = finding(app, p.id, id);
  const pass = buildDb(app).prepare('SELECT url FROM build_passes WHERE id = ?').get(f.passId) as Row | undefined;
  const same = buildDb(app).prepare('SELECT conversation_id FROM build_findings WHERE pass_id = ? AND conversation_id IS NOT NULL LIMIT 1').get(f.passId) as Row | undefined;
  const conversationId = same?.conversation_id && app.store.getConversation(String(same.conversation_id)) ? String(same.conversation_id) : projectChat(app, p, `Quality fixes: ${p.name}`);
  const area = { a11y: 'accessibility', speed: 'speed', mobile: 'phone layout' }[f.area];
  const prompt = [`A ${area} check of the app's preview${pass?.url ? ` (${String(pass.url).replace(/^\/preview\/[0-9a-f]{32}/i, '') || '/'})` : ''} found this, and ${ownerName(app)} asked you to fix it:`, `"${f.text}"`, ...(f.selector ? [`Where: \`${f.selector}\``] : []), `Rule: ${f.rule}. Fix it in the code, then check the preview again.`].join('\n');
  buildDb(app).prepare("UPDATE build_findings SET state = 'sent', conversation_id = ? WHERE id = ?").run(conversationId, f.id);
  void herTurn(app, conversationId, prompt);
  return { conversationId };
}

export function dismissFinding(app: AppContext, projectId: number, id: number): FindingRow {
  const f = finding(app, projectId, id);
  buildDb(app).prepare("UPDATE build_findings SET state = 'dismissed' WHERE id = ?").run(f.id);
  return { ...f, state: 'dismissed' };
}
