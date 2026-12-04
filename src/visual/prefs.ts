// T212 H (docs/VISUAL.md): the visual tools' few choices, in settings.json as `visual` (the owner's only).
// Each is shown where it is used, with its own "?" tip: the blur line in Our moments → Tidy up, the
// vision check choices on the Build tab, the Blender time limit in Image studio → 3D.
import type { AppContext } from '../chat.ts';

export interface VisualPrefs {
  /** Photos with a sharpness score under this are listed as blurry (5-200). */
  blurLine: number;
  /** Run the vision check on the preview after every build. */
  checkAfterBuild: boolean;
  /** A page counts as changed when more than this share of its pixels moved (0.1-50 %). */
  diffPercent: number;
  /** The longest one Blender run may take (1-30 minutes); it also uses at most 2 cores. */
  blenderMinutes: number;
}

export const DEFAULT_BLUR_LINE = 25;
export const VISUAL_DEFAULTS: VisualPrefs = { blurLine: DEFAULT_BLUR_LINE, checkAfterBuild: true, diffPercent: 1, blenderMinutes: 5 };
const RANGES = { blurLine: [5, 200], diffPercent: [0.1, 50], blenderMinutes: [1, 30] } as const;

export function visualPrefs(app: Pick<AppContext, 'settings'>): VisualPrefs {
  const s = (app.settings.get() as { visual?: Partial<VisualPrefs> }).visual ?? {};
  const num = (k: keyof typeof RANGES) => {
    const v = Number(s[k]);
    return Number.isFinite(v) ? Math.min(RANGES[k][1], Math.max(RANGES[k][0], v)) : VISUAL_DEFAULTS[k];
  };
  return { blurLine: num('blurLine'), checkAfterBuild: s.checkAfterBuild !== false, diffPercent: num('diffPercent'), blenderMinutes: num('blenderMinutes') };
}

/** Saves the choices given (each checked and kept in its range); returns them all. */
export function setVisualPrefs(app: Pick<AppContext, 'settings'>, patch: Record<string, unknown>): VisualPrefs {
  const cur = visualPrefs(app);
  const next: VisualPrefs = { ...cur };
  for (const k of Object.keys(RANGES) as (keyof typeof RANGES)[]) {
    if (patch[k] === undefined) continue;
    const v = Number(patch[k]);
    if (Number.isFinite(v)) next[k] = Math.min(RANGES[k][1], Math.max(RANGES[k][0], k === 'blenderMinutes' ? Math.round(v) : v));
  }
  if (patch.checkAfterBuild !== undefined) next.checkAfterBuild = patch.checkAfterBuild === true;
  app.settings.update({ visual: next } as never);
  return next;
}
