// T209 D (docs/design/T209_MAIN.md): Simple or Expert for the whole app. Simple shows the everyday places
// and hides the developer places (Team, Findings, Evals…) and advanced panels; Expert shows everything.
// The owner's choice is kept in settings.json (`uiLevel`). When it was never chosen it is decided once and
// saved: Expert for an install that already has coding work (a coding conversation, or a project whose
// brief is a code kind), Simple otherwise, so nobody loses what they use. Project pages follow it unless a
// project has its own view (src/project-ease.ts easeDefaults). The web half is web/ui-level.js.
import type { AppContext } from './chat.ts';
import { en } from './i18n.ts';

export type UiLevel = 'simple' | 'expert';
export const UI_LEVELS: readonly UiLevel[] = ['simple', 'expert'];
/** The brief kinds that are code (src/project-brief.ts BRIEF_KINDS without document, creative, other). */
export const CODE_KINDS = ['web', 'mobile', 'desktop', 'tool', 'api', 'extension'] as const;

export class UiLevelError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UiLevelError';
    this.status = status;
  }
}

export const cleanLevel = (v: unknown): UiLevel | null => (v === 'simple' || v === 'expert' ? v : null);

/** The saved level, or null when it was never chosen or decided. */
export const savedLevel = (app: Pick<AppContext, 'settings'>): UiLevel | null => cleanLevel(app.settings.get().uiLevel);

/** True when this install already has coding work: a coding conversation or a project with a code-kind brief. */
export function hasCodingWork(app: Pick<AppContext, 'store'>): boolean {
  const db = app.store?.db;
  if (!db) return false;
  try {
    if (db.prepare("SELECT 1 FROM conversations WHERE mode = 'coding' LIMIT 1").get()) return true;
  } catch {
    /* an old database without the mode column: no coding conversations */
  }
  try {
    const rows = db.prepare('SELECT fields FROM project_briefs').all() as { fields: string }[];
    for (const r of rows) {
      try {
        const kind = (JSON.parse(r.fields) as { kind?: unknown }).kind;
        if ((CODE_KINDS as readonly unknown[]).includes(kind)) return true;
      } catch {
        /* a damaged row says nothing */
      }
    }
  } catch {
    /* no briefs table yet */
  }
  return false;
}

/** What an install starts with when nobody chose: Expert with coding work, Simple without. */
export const firstLevel = (app: Pick<AppContext, 'store'>): UiLevel => (hasCodingWork(app) ? 'expert' : 'simple');

/**
 * The app-wide level. `decide`: when it was never chosen, decide it now and save it (the owner's
 * server only; a member or the demo reads without saving). `chosen` is false while it is the decided default.
 */
export function uiLevelOf(app: Pick<AppContext, 'settings' | 'store'>, o: { decide?: boolean } = {}): { level: UiLevel; decided: boolean } {
  const saved = savedLevel(app);
  if (saved) return { level: saved, decided: false };
  const level = firstLevel(app);
  if (o.decide) {
    app.settings.update({ uiLevel: level });
    return { level, decided: true };
  }
  return { level, decided: false };
}

/** Sets the app-wide level (the owner's). */
export function setUiLevel(app: Pick<AppContext, 'settings'>, v: unknown): UiLevel {
  const level = cleanLevel(v);
  if (!level) throw new UiLevelError(en('Pick simple or expert.'));
  app.settings.update({ uiLevel: level });
  return level;
}
