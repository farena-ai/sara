// T208 D item 26: a design system per project. Colours, type, spacing, corner radius and component
// notes, saved once per product and shared by its web, phone and desktop versions: the tokens are
// written into the workspace as CSS variables (design/tokens.css), JSON (design/tokens.json) and a
// module the phone and desktop apps import (design/tokens.js), with a preview page
// (design/preview.html). It can come from a screenshot (the main colours of the picture) or from the
// project's reference board (pictures and colour codes in the brief's references). Her prompt names
// the tokens in a chat of the project (src/platform/prompt.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { decodePng } from '../app-icon.ts';
import { decodeJpeg } from '../jpeg.ts';
import { briefItems } from '../project-brief.ts';
import type { Project } from '../planner.ts';
import { getConfig, PlatformError, setConfig, workspaceOf } from './common.ts';

export const COLOR_KEYS = ['primary', 'secondary', 'accent', 'background', 'surface', 'text', 'muted', 'success', 'warning', 'danger'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

export interface DesignSystem {
  colors: Record<ColorKey, string>;
  fonts: { heading: string; body: string; mono: string };
  /** Base text size in px and the step between sizes (1.125 … 1.5). */
  type: { base: number; ratio: number };
  /** The spacing unit in px (the steps are multiples of it). */
  space: number;
  radius: { small: number; medium: number; large: number };
  /** Short notes per component (button, card, input…). */
  components: { name: string; notes: string }[];
  source: 'default' | 'manual' | 'image' | 'references';
  updatedAt: string;
}

export const DEFAULT_DESIGN: Omit<DesignSystem, 'updatedAt'> = {
  colors: { primary: '#3b5bdb', secondary: '#5f3dc4', accent: '#f08c00', background: '#ffffff', surface: '#f4f5f7', text: '#1c1e21', muted: '#667085', success: '#2b8a3e', warning: '#e67700', danger: '#c92a2a' },
  fonts: { heading: 'system-ui, sans-serif', body: 'system-ui, sans-serif', mono: 'ui-monospace, Menlo, Consolas, monospace' },
  type: { base: 16, ratio: 1.25 },
  space: 8,
  radius: { small: 4, medium: 8, large: 16 },
  components: [
    { name: 'Button', notes: 'Primary filled, secondary outlined; medium radius; one primary per screen.' },
    { name: 'Card', notes: 'Surface colour, medium radius, 2 spacing units inside.' },
    { name: 'Input', notes: 'Full width on phones; label above; small radius.' },
  ],
  source: 'default',
};

const HEX = /^#[0-9a-f]{6}$/i;
const FONT = /^[\w\s,'"-]{1,80}$/;

export function getDesign(app: AppContext, projectId: number): DesignSystem | undefined {
  return getConfig<DesignSystem>(app, projectId, 'design');
}

/** The design to show: the saved one, or the defaults (not saved). */
export function designOrDefault(app: AppContext, projectId: number): DesignSystem & { saved: boolean } {
  const d = getDesign(app, projectId);
  return d ? { ...d, saved: true } : { ...DEFAULT_DESIGN, updatedAt: '', saved: false };
}

const num = (v: unknown, min: number, max: number, what: string): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new PlatformError(`${what} must be between ${min} and ${max}.`);
  return Math.round(n * 1000) / 1000;
};

/** Saves changes (only the keys given), checked. */
export function saveDesign(app: AppContext, projectId: number, patch: Record<string, unknown>, source: DesignSystem['source'] = 'manual'): DesignSystem {
  const cur = designOrDefault(app, projectId);
  const next: DesignSystem = { colors: { ...cur.colors }, fonts: { ...cur.fonts }, type: { ...cur.type }, space: cur.space, radius: { ...cur.radius }, components: [...cur.components], source, updatedAt: app.now().toISOString() };
  const colors = patch.colors as Record<string, unknown> | undefined;
  if (colors && typeof colors === 'object') {
    for (const [k, v] of Object.entries(colors)) {
      if (!(COLOR_KEYS as readonly string[]).includes(k)) throw new PlatformError(`Unknown colour “${k}”.`);
      const hex = String(v).trim().toLowerCase();
      if (!HEX.test(hex)) throw new PlatformError(`Give ${k} as a colour code like #3b5bdb.`);
      next.colors[k as ColorKey] = hex;
    }
  }
  const fonts = patch.fonts as Record<string, unknown> | undefined;
  if (fonts && typeof fonts === 'object') {
    for (const k of ['heading', 'body', 'mono'] as const) {
      if (fonts[k] === undefined) continue;
      const f = String(fonts[k]).trim();
      if (!FONT.test(f)) throw new PlatformError('A font is a name like “Inter, sans-serif”.');
      next.fonts[k] = f;
    }
  }
  const type = patch.type as Record<string, unknown> | undefined;
  if (type && typeof type === 'object') {
    if (type.base !== undefined) next.type.base = num(type.base, 10, 24, 'The base text size');
    if (type.ratio !== undefined) next.type.ratio = num(type.ratio, 1.05, 1.618, 'The size step');
  }
  if (patch.space !== undefined) next.space = num(patch.space, 2, 16, 'The spacing unit');
  const radius = patch.radius as Record<string, unknown> | undefined;
  if (radius && typeof radius === 'object') for (const k of ['small', 'medium', 'large'] as const) if (radius[k] !== undefined) next.radius[k] = num(radius[k], 0, 48, 'A corner radius');
  if (Array.isArray(patch.components)) {
    next.components = (patch.components as unknown[]).slice(0, 20).map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      return { name: String(o.name ?? '').trim().slice(0, 40), notes: String(o.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) };
    }).filter((c) => c.name);
  }
  setConfig(app, projectId, 'design', next);
  return next;
}

// ---------------------------------------------------------------- the files

const SPACE_STEPS = [0, 0.5, 1, 1.5, 2, 3, 4, 6, 8];
const SIZE_STEPS = [-2, -1, 0, 1, 2, 3, 4];
const SIZE_NAMES = ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'];

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** The tokens as one plain object (the JSON file and the module). */
export function tokens(d: Pick<DesignSystem, 'colors' | 'fonts' | 'type' | 'space' | 'radius'>) {
  return {
    color: { ...d.colors },
    font: { ...d.fonts },
    size: Object.fromEntries(SIZE_STEPS.map((s, i) => [SIZE_NAMES[i], Math.round(d.type.base * d.type.ratio ** s * 10) / 10])),
    space: Object.fromEntries(SPACE_STEPS.map((s, i) => [String(i), s * d.space])),
    radius: { ...d.radius },
  };
}

export function tokensCss(d: DesignSystem): string {
  const t = tokens(d);
  const lines = [':root {'];
  for (const [k, v] of Object.entries(t.color)) lines.push(`  --color-${kebab(k)}: ${v};`);
  for (const [k, v] of Object.entries(t.font)) lines.push(`  --font-${k}: ${v};`);
  for (const [k, v] of Object.entries(t.size)) lines.push(`  --size-${k}: ${v / 16}rem;`);
  for (const [k, v] of Object.entries(t.space)) lines.push(`  --space-${k}: ${v}px;`);
  for (const [k, v] of Object.entries(t.radius)) lines.push(`  --radius-${k}: ${v}px;`);
  lines.push('}');
  return `/* Design tokens of this project (made by Sara from the project's design system; change them there). */\n${lines.join('\n')}\n`;
}

export function tokensModule(d: DesignSystem): string {
  return `// Design tokens of this project (React Native, Electron, Tauri and the web can all import this).\n// Made from the project's design system; change them there, not here.\nexport const tokens = ${JSON.stringify(tokens(d), null, 2)};\nexport default tokens;\n`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A self-contained preview page (no scripts, no fetches): colours, type sizes, spacing and the components. */
export function previewHtml(d: DesignSystem, name: string): string {
  const t = tokens(d);
  const sw = Object.entries(t.color).map(([k, v]) => `<div class="sw"><span style="background:${v}"></span><b>${esc(k)}</b><code>${v}</code></div>`).join('');
  const sizes = Object.entries(t.size).reverse().map(([k, v]) => `<p style="font-size:${v}px;margin:4px 0">${esc(k)} · ${v}px · The quick brown fox</p>`).join('');
  const spaces = Object.entries(t.space).map(([k, v]) => `<div class="sp"><code>${k}</code><span style="width:${v}px"></span>${v}px</div>`).join('');
  const comps = d.components.map((c) => `<li><b>${esc(c.name)}</b> · ${esc(c.notes)}</li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)} · design system</title><style>
${tokensCss(d)}
body{margin:0;padding:var(--space-4);font-family:var(--font-body);font-size:var(--size-md);color:var(--color-text);background:var(--color-background)}
h1,h2{font-family:var(--font-heading)}h2{margin-top:var(--space-6)}
.grid{display:flex;flex-wrap:wrap;gap:var(--space-3)}
.sw{display:flex;flex-direction:column;gap:2px;width:120px;font-size:var(--size-sm)}.sw span{display:block;height:56px;border-radius:var(--radius-medium);border:1px solid rgba(0,0,0,.1)}
.sp{display:flex;align-items:center;gap:var(--space-2);font-size:var(--size-sm)}.sp span{display:inline-block;height:12px;background:var(--color-primary)}
.btn{font:inherit;padding:var(--space-2) var(--space-4);border-radius:var(--radius-medium);border:1px solid var(--color-primary);cursor:pointer}
.btn.p{background:var(--color-primary);color:#fff}.btn.s{background:transparent;color:var(--color-primary)}
.card{background:var(--color-surface);border-radius:var(--radius-medium);padding:var(--space-4);max-width:360px}
.card p{color:var(--color-muted)}input{font:inherit;padding:var(--space-2);border-radius:var(--radius-small);border:1px solid var(--color-muted);width:100%;box-sizing:border-box}
.ok{color:var(--color-success)}.warn{color:var(--color-warning)}.bad{color:var(--color-danger)}code{font-family:var(--font-mono)}
</style></head><body>
<h1>${esc(name)}</h1><p>Design system preview. The same tokens are in design/tokens.css, design/tokens.json and design/tokens.js.</p>
<h2>Colours</h2><div class="grid">${sw}</div>
<h2>Type</h2><p><code>${esc(d.fonts.heading)}</code> for headings, <code>${esc(d.fonts.body)}</code> for text.</p>${sizes}
<h2>Spacing</h2>${spaces}
<h2>Components</h2><div class="grid"><button class="btn p">Primary</button><button class="btn s">Secondary</button></div>
<div class="card"><h3>A card</h3><p>Muted text on the surface colour.</p><label>Label<br><input placeholder="An input"></label></div>
<p><span class="ok">Saved</span> · <span class="warn">Check this</span> · <span class="bad">Something failed</span></p>
<ul>${comps}</ul>
</body></html>
`;
}

/** Writes the token files and the preview page into the workspace. Returns the paths written. */
export function writeDesignFiles(app: AppContext, p: Project): string[] {
  const dir = workspaceOf(app, p);
  if (!dir) throw new PlatformError('This project has no workspace to write the files into.', 409);
  const d = getDesign(app, p.id) ?? saveDesign(app, p.id, {}, 'default');
  const out = join(dir, 'design');
  mkdirSync(out, { recursive: true });
  const files: [string, string][] = [
    ['tokens.css', tokensCss(d)],
    ['tokens.json', `${JSON.stringify(tokens(d), null, 2)}\n`],
    ['tokens.js', tokensModule(d)],
    ['preview.html', previewHtml(d, p.name)],
  ];
  for (const [f, text] of files) writeFileSync(join(out, f), text);
  return files.map(([f]) => `design/${f}`);
}

// ---------------------------------------------------------------- from a picture

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
function lum(h: string): number {
  const [r, g, b] = rgbOf(h).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const sat = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
};
const hue = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  if (mx === mn) return 0;
  const d = mx - mn;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return hex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
};

/** Decodes a PNG or JPEG to RGB pixels (undefined for anything else). */
export function decodePicture(buf: Buffer): { w: number; h: number; rgb: (i: number) => [number, number, number] } | undefined {
  const png = decodePng(buf);
  if (png) return { w: png.w, h: png.h, rgb: (i) => [png.px[i * 4], png.px[i * 4 + 1], png.px[i * 4 + 2]] };
  const jpg = decodeJpeg(buf);
  if (jpg) return { w: jpg.width, h: jpg.height, rgb: (i) => [jpg.data[i * 3], jpg.data[i * 3 + 1], jpg.data[i * 3 + 2]] };
  return undefined;
}

/** The main colours of a picture as a palette: background, surface, text, primary, secondary, accent. */
export function paletteFromPicture(buf: Buffer): Partial<Record<ColorKey, string>> {
  const img = decodePicture(buf);
  if (!img) throw new PlatformError('That isn’t a PNG or JPEG picture I can read.');
  const n = img.w * img.h;
  const step = Math.max(1, Math.floor(n / 40_000));
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < n; i += step) {
    const [r, g, b] = img.rgb(i);
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    buckets.set(k, e);
  }
  const list = [...buckets.values()].sort((a, b) => b.n - a.n).map((e) => ({ n: e.n, r: e.r / e.n, g: e.g / e.n, b: e.b / e.n }));
  if (!list.length) throw new PlatformError('The picture is empty.');
  const bgC = list[0];
  const background = hex(bgC.r, bgC.g, bgC.b);
  const dark = lum(background) < 0.35;
  const colorful = list.filter((c) => sat(c.r, c.g, c.b) > 0.35 && Math.max(c.r, c.g, c.b) > 60 && c.n > list[0].n * 0.002);
  const picked: { h: number; hex: string }[] = [];
  for (const c of colorful) {
    const h = hue(c.r, c.g, c.b);
    if (picked.every((p) => Math.min(Math.abs(p.h - h), 360 - Math.abs(p.h - h)) > 30)) picked.push({ h, hex: hex(c.r, c.g, c.b) });
    if (picked.length >= 3) break;
  }
  const near = list.slice(1).find((c) => sat(c.r, c.g, c.b) < 0.2 && contrast(hex(c.r, c.g, c.b), background) < 1.4);
  const textC = list.slice(1, 40).map((c) => hex(c.r, c.g, c.b)).filter((h) => contrast(h, background) >= 4.5).sort((a, b) => contrast(b, background) - contrast(a, background))[0];
  const text = textC ?? (dark ? '#f5f5f5' : '#1c1e21');
  const out: Partial<Record<ColorKey, string>> = {
    background,
    surface: near ? hex(near.r, near.g, near.b) : mix(background, dark ? '#ffffff' : '#000000', 0.04),
    text,
    muted: mix(text, background, 0.4),
  };
  if (picked[0]) out.primary = picked[0].hex;
  if (picked[1]) out.secondary = picked[1].hex;
  if (picked[2]) out.accent = picked[2].hex;
  return out;
}

/** A palette from a picture's bytes, saved (source: image). */
export function designFromPicture(app: AppContext, projectId: number, buf: Buffer): DesignSystem {
  return saveDesign(app, projectId, { colors: paletteFromPicture(buf) }, 'image');
}

/**
 * From the project's reference board (the brief's references): colour codes written in their notes or
 * likes first, then the first picture there that can be read (an upload, a Library or workspace file).
 */
export function designFromReferences(app: AppContext, p: Project): { design: DesignSystem; used: string[] } {
  const refs = briefItems(app, p.id, 'references');
  if (!refs.length) throw new PlatformError('The project has no references yet. Add screenshots or links to its reference board first.', 409);
  const codes: string[] = [];
  const used: string[] = [];
  for (const r of refs) {
    const words = [r.note, ...(r.likes ?? [])].join(' ');
    const found = words.match(/#[0-9a-f]{6}\b/gi) ?? [];
    if (found.length) used.push(r.id);
    for (const c of found) if (!codes.includes(c.toLowerCase())) codes.push(c.toLowerCase());
  }
  let colors: Partial<Record<ColorKey, string>> = {};
  const ws = workspaceOf(app, p);
  for (const r of refs.filter((x) => x.kind === 'image' && x.path)) {
    const path = r.path!;
    const candidates = [app.uploads?.get(path.replace(/^.*[\\/]/, ''))?.path, isAbsolute(path) ? path : undefined, ws ? join(ws, path) : undefined].filter((x): x is string => Boolean(x));
    const file = candidates.find((f) => existsSync(f));
    if (!file) continue;
    try {
      colors = paletteFromPicture(readFileSync(file));
      used.push(r.id);
      break;
    } catch {
      /* the next picture */
    }
  }
  const keys: ColorKey[] = ['primary', 'secondary', 'accent'];
  codes.slice(0, 3).forEach((c, i) => (colors[keys[i]] = c));
  if (!Object.keys(colors).length) throw new PlatformError('None of the references has a picture or a colour code I can use.', 409);
  return { design: saveDesign(app, p.id, { colors }, 'references'), used };
}

/** Her short words for the design system (the prompt section and her tool). */
export function designText(d: DesignSystem, written: boolean): string {
  const c = d.colors;
  return `Design system (${d.source}): primary ${c.primary}, secondary ${c.secondary}, accent ${c.accent}, background ${c.background}, surface ${c.surface}, text ${c.text}, muted ${c.muted}; fonts ${d.fonts.heading} / ${d.fonts.body}; base size ${d.type.base}px ×${d.type.ratio}; spacing unit ${d.space}px; radius ${d.radius.small}/${d.radius.medium}/${d.radius.large}px.${d.components.length ? ` Components: ${d.components.map((x) => `${x.name} (${x.notes})`).join('; ')}.` : ''}${written ? ' Use the variables in design/tokens.css (web) or design/tokens.js (phone and desktop) instead of new colours or sizes.' : ''}`;
}

export const designFilesWritten = (dir: string | undefined): boolean => Boolean(dir && existsSync(join(dir, 'design', 'tokens.css')));
