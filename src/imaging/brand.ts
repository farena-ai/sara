// T212 D item I5 (docs/IMAGE_STUDIO.md "Brand kit"): one brand kit per project, used by every picture,
// slide deck and website she makes for it. Built on the project's design system (src/platform/design.ts):
// the colours and fonts ARE the design system's (one place; changing them here changes it there), and
// the kit adds the logos (Library pictures), the name, a tagline, the voice, and where it is used.
//   pictures  the studio adds the brand colours to the prompt when this project is picked
//   slides    make_document (PowerPoint, web page) in a chat of the project takes the colours, and the
//             main logo on the cover slide
//   sites     brand/ in the workspace (logo files, brand.json, the design tokens) and a line in her
//             prompt for the project, so the site she builds uses them
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { measure } from '../documents/images.ts';
import type { Project } from '../planner.ts';
import { getConfig, PlatformError, setConfig, workspaceOf } from '../platform/common.ts';
import { designOrDefault, saveDesign, writeDesignFiles, type DesignSystem } from '../platform/design.ts';

export const LOGO_ROLES = ['main', 'mark', 'light', 'dark'] as const;
export type LogoRole = (typeof LOGO_ROLES)[number];

export interface BrandKit {
  name: string;
  tagline: string;
  /** How the brand speaks (a few words: "warm, plain, a little playful"). */
  voice: string;
  /** Library picture ids: main logo, a small mark (square), one for dark and one for light backgrounds. */
  logos: { role: LogoRole; libraryId: number }[];
  use: { images: boolean; slides: boolean; sites: boolean };
  updatedAt: string;
}

export type BrandView = BrandKit & { saved: boolean; colors: DesignSystem['colors']; fonts: DesignSystem['fonts']; designSaved: boolean };

const EMPTY: Omit<BrandKit, 'updatedAt'> = { name: '', tagline: '', voice: '', logos: [], use: { images: true, slides: true, sites: true } };

export function getBrand(app: AppContext, p: Pick<Project, 'id' | 'name'>): BrandView {
  const kit = getConfig<BrandKit>(app, p.id, 'brand');
  const d = designOrDefault(app, p.id);
  return { ...EMPTY, updatedAt: '', ...(kit ?? {}), name: kit?.name || p.name, use: { ...EMPTY.use, ...(kit?.use ?? {}) }, saved: Boolean(kit), colors: d.colors, fonts: d.fonts, designSaved: d.saved };
}

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Saves the kit; colours and fonts go into the project's design system (the one source for both). */
export function saveBrand(app: AppContext, p: Project, patch: Record<string, unknown>): BrandView {
  const cur = getBrand(app, p);
  const next: BrandKit = { name: cur.name, tagline: cur.tagline, voice: cur.voice, logos: [...cur.logos], use: { ...cur.use }, updatedAt: app.now().toISOString() };
  if (patch.name !== undefined) next.name = clean(patch.name, 80) || p.name;
  if (patch.tagline !== undefined) next.tagline = clean(patch.tagline, 160);
  if (patch.voice !== undefined) next.voice = clean(patch.voice, 200);
  if (Array.isArray(patch.logos)) {
    const logos: BrandKit['logos'] = [];
    for (const l of patch.logos.slice(0, 8) as Record<string, unknown>[]) {
      const role = (LOGO_ROLES as readonly string[]).includes(String(l?.role)) ? (String(l.role) as LogoRole) : 'main';
      const id = Number(l?.libraryId);
      if (!logoBytes(app, id)) throw new PlatformError(`Library item #${Number.isFinite(id) ? id : '?'} is not a PNG or JPEG picture.`);
      if (!logos.some((x) => x.role === role)) logos.push({ role, libraryId: id });
    }
    next.logos = logos;
  }
  const use = patch.use as Record<string, unknown> | undefined;
  if (use && typeof use === 'object') for (const k of ['images', 'slides', 'sites'] as const) if (use[k] !== undefined) next.use[k] = Boolean(use[k]);
  if (patch.colors || patch.fonts) saveDesign(app, p.id, { ...(patch.colors ? { colors: patch.colors } : {}), ...(patch.fonts ? { fonts: patch.fonts } : {}) });
  setConfig(app, p.id, 'brand', next);
  return getBrand(app, p);
}

/** A logo's bytes (PNG or JPEG from the Library), or undefined. */
export function logoBytes(app: AppContext, libraryId: number): Buffer | undefined {
  const doc = Number.isInteger(libraryId) && libraryId > 0 ? app.library?.get(libraryId) : undefined;
  const bytes = doc ? app.library!.file(doc) : undefined;
  const pic = bytes ? measure(bytes) : undefined;
  return pic && (pic.mime === 'image/png' || pic.mime === 'image/jpeg') ? bytes : undefined;
}

export const mainLogo = (kit: Pick<BrandKit, 'logos'>, role: LogoRole = 'main'): number | undefined => (kit.logos.find((l) => l.role === role) ?? kit.logos.find((l) => l.role === 'main') ?? kit.logos[0])?.libraryId;

// ---------------------------------------------------------------- colour words (for picture prompts)

const rgbOf = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];

/** A plain colour name a picture model understands ("deep blue", "light orange", "near black"). */
export function colourName(hex: string): string {
  const [r, g, b] = rgbOf(hex).map((x) => x / 255);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d < 0.08) return l > 0.92 ? 'white' : l < 0.12 ? 'near black' : l > 0.6 ? 'light grey' : l < 0.35 ? 'dark grey' : 'grey';
  const h = (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  const hue = (h + 360) % 360;
  const names: [number, string][] = [[15, 'red'], [40, 'orange'], [65, 'yellow'], [160, 'green'], [190, 'teal'], [250, 'blue'], [290, 'purple'], [335, 'pink'], [360, 'red']];
  const name = names.find(([lim]) => hue < lim)![1];
  return `${l > 0.72 ? 'light ' : l < 0.3 ? 'deep ' : ''}${name}`;
}

/** The words a picture gets for this brand ("brand colours: deep blue and orange, clean modern look"). */
export function brandPromptWords(b: Pick<BrandView, 'colors' | 'voice'>): string {
  const cols = [b.colors.primary, b.colors.secondary, b.colors.accent].map(colourName);
  const uniq = [...new Set(cols)];
  return `colour palette of ${uniq.slice(0, -1).join(', ')}${uniq.length > 1 ? ' and ' : ''}${uniq[uniq.length - 1]}${b.voice ? `, ${b.voice} feel` : ''}`;
}

/** The colours a document takes (make_document's theme: hex without #). */
export function brandTheme(b: Pick<BrandView, 'colors' | 'logos'>): { accent: string; muted: string; head: string; logo?: string } {
  const c = b.colors;
  const [r, g, bl] = rgbOf(c.primary);
  const head = [r, g, bl].map((x) => Math.round(x + (255 - x) * 0.85).toString(16).padStart(2, '0')).join('');
  const logo = mainLogo(b);
  return { accent: c.primary.slice(1), muted: c.muted.slice(1), head, ...(logo ? { logo: `library:${logo}` } : {}) };
}

/** The brand of a chat's project, when that project has a kit and it is on for `what`. */
export function brandForConversation(app: AppContext, conversationId: string | undefined, what: keyof BrandKit['use']): BrandView | undefined {
  try {
    if (!conversationId || app.member || app.demo) return undefined;
    const conv = app.store.getConversation(conversationId);
    if (!conv?.projectId) return undefined;
    const p = app.planner?.projects().find((x) => x.id === conv.projectId);
    if (!p) return undefined;
    const b = getBrand(app, p);
    return b.saved && b.use[what] ? b : undefined;
  } catch {
    return undefined;
  }
}

/** Writes brand/ into the workspace (logo files, brand.json, a README) and the design token files. */
export function writeBrandFiles(app: AppContext, p: Project): string[] {
  const dir = workspaceOf(app, p);
  if (!dir) throw new PlatformError('This project has no workspace to write the files into.', 409);
  const b = getBrand(app, p);
  const out = join(dir, 'brand');
  mkdirSync(out, { recursive: true });
  const files: string[] = [];
  for (const l of b.logos) {
    const bytes = logoBytes(app, l.libraryId);
    if (!bytes) continue;
    const f = `logo-${l.role}.${bytes[0] === 0x89 ? 'png' : 'jpg'}`;
    writeFileSync(join(out, f), bytes);
    files.push(`brand/${f}`);
  }
  const json = { name: b.name, tagline: b.tagline, voice: b.voice, colors: b.colors, fonts: b.fonts, logos: files };
  writeFileSync(join(out, 'brand.json'), `${JSON.stringify(json, null, 2)}\n`);
  writeFileSync(join(out, 'README.md'), `# ${b.name} brand kit\n\n${b.tagline ? `${b.tagline}\n\n` : ''}Made by ${app.persona?.name ?? 'Sara'} from the project's brand kit; change it there, not here.\n\n- Colours: ${Object.entries(b.colors).map(([k, v]) => `${k} ${v}`).join(', ')}\n- Fonts: ${b.fonts.heading} (headings), ${b.fonts.body} (text)\n${files.length ? `- Logos: ${files.join(', ')}\n` : ''}${b.voice ? `- Voice: ${b.voice}\n` : ''}- The same colours and sizes as CSS variables: design/tokens.css\n`);
  files.push('brand/brand.json', 'brand/README.md', ...writeDesignFiles(app, p));
  return files;
}

/** Her line for a chat of the project (src/platform/prompt.ts), when the kit is on for sites. */
export function brandText(b: BrandView): string {
  return `Brand kit: ${b.name}${b.tagline ? ` — "${b.tagline}"` : ''}${b.voice ? `; voice: ${b.voice}` : ''}; logos ${b.logos.length ? b.logos.map((l) => `${l.role} (brand/logo-${l.role}.*)`).join(', ') : 'none yet'}. Use these logos and the design colours on every site, slide and picture of this project.`;
}
