// D3 (docs/FEATURE_REGISTRY.md): every feature that declares itself in src/features/<name>.ts, and the
// lists the rest of Sara reads from them. A new feature: one file next to these, one line below.
// The web app's half (sidebar, Ctrl K, How do I…?, Settings tiles and search) is written to
// web/features.js by `node scripts/gen-features.ts` (test/d3-features.test.ts checks it is current).
import type { Settings } from '../settings.ts';
import { NEXT, type RouteCtx, type RouteHandler } from '../routes/context.ts';
import { av } from './av.ts';
import { board } from './board.ts';
import { buildLoop } from './build-loop.ts';
import { calendar } from './calendar.ts';
import { dayRecall } from './day-recall.ts';
import { creating } from './creating.ts';
import { gpu } from './gpu.ts';
import { devLoop } from './dev-loop.ts';
import { imaging } from './imaging.ts';
import { grokWebSearch } from './grok-web-search.ts';
import { habits } from './habits.ts';
import { infra } from './infra.ts';
import { langs } from './langs.ts';
import { intent } from './intent.ts';
import { lookFirst } from './look-first.ts';
import { ntfy } from './ntfy.ts';
import { projectBrief } from './project-brief.ts';
import { docProjects } from './doc-projects.ts';
import { projectEase } from './project-ease.ts';
import { projectHome } from './project-home.ts';
import { projectPlan } from './project-plan.ts';
import { quotaMeters } from './quota-meters.ts';
import { readLater } from './read-later.ts';
import { readTogether } from './read-together.ts';
import { shipping } from './shipping.ts';
import { platform } from './platform.ts';
import { tailscale } from './tailscale.ts';
import { tickers } from './tickers.ts';
import { uiLevel } from './ui-level.ts';
import { visual } from './visual.ts';
import { todoSync } from './todo-sync.ts';
import { yourDay } from './your-day.ts';
import type { Feature, FeaturePage, FeatureView } from './types.ts';
import { weekPlan } from './week-plan.ts';
import { whatsNext } from './whats-next.ts';
import { workDesk } from './work-desk.ts';
import { platformPlus } from './platform-plus.ts';
import { homeDash } from './home-dash.ts';

export type { Feature } from './types.ts';

export const FEATURES: readonly Feature[] = [tailscale, calendar, board, readTogether, lookFirst, grokWebSearch, ntfy, quotaMeters, tickers, projectHome, todoSync, habits, weekPlan, dayRecall, readLater, whatsNext, shipping, creating, yourDay, projectBrief, docProjects, buildLoop, intent, projectPlan, platform, projectEase, uiLevel, gpu, devLoop, imaging, workDesk, av, infra, platformPlus, /* T212 G */ langs, /* T212 J */ homeDash, /* T212 H */ visual];

/** `base` with each item placed right after the entry it names (an unknown one goes last). */
export function insertAfter<T>(base: readonly T[], items: readonly { item: T; after: T }[]): T[] {
  const out = [...base];
  for (const { item, after } of items) {
    if (out.includes(item)) continue;
    const at = out.indexOf(after);
    out.splice(at < 0 ? out.length : at + 1, 0, item);
  }
  return out;
}

const all = <K extends 'companionKeys' | 'inheritKeys' | 'ownerSettings' | 'memberRoutes' | 'backupSkip' | 'tools'>(k: K, list: readonly Feature[] = FEATURES): NonNullable<Feature[K]>[number][] => list.flatMap((f) => (f[k] ?? []) as NonNullable<Feature[K]>[number][]);

export const featureCompanionKeys = (list?: readonly Feature[]): (keyof Settings)[] => all('companionKeys', list);
export const featureInheritKeys = (list?: readonly Feature[]): (keyof Settings)[] => all('inheritKeys', list);
export const featureOwnerSettings = (list?: readonly Feature[]): (keyof Settings)[] => all('ownerSettings', list);
export const featureMemberRoutes = (list?: readonly Feature[]): string[] => all('memberRoutes', list);
export const featureBackupSkip = (list?: readonly Feature[]): RegExp[] => all('backupSkip', list);
export const featureTools = (list?: readonly Feature[]): string[] => all('tools', list);
export const featureViews = (list: readonly Feature[] = FEATURES): FeatureView[] => list.flatMap((f) => (f.view ? [f.view] : []));
export const featurePages = (list: readonly Feature[] = FEATURES): FeaturePage[] => list.flatMap((f) => f.pages ?? []);
export const featureSettings = (list: readonly Feature[] = FEATURES) => list.flatMap((f) => f.settings ?? []);

/** What a missing value of each feature setting means (src/companions.ts INHERIT_DEFAULTS and the settings pages). */
export function featureDefaults(list?: readonly Feature[]): Partial<Record<keyof Settings, unknown>> {
  return Object.fromEntries(featureSettings(list).map((s) => [s.key, s.default]));
}

/** GET /api/settings: each feature setting as the page shows it. */
export function featureSettingsView(s: Settings, list?: readonly Feature[]): Record<string, unknown> {
  return Object.fromEntries(featureSettings(list).map((x) => [x.key, x.read(s)]));
}

/** PUT /api/settings: the feature settings the body sends, checked (throws HttpError on the first bad one). */
export function featureSettingsPatch(body: Record<string, unknown>, s: Settings, list?: readonly Feature[]): Partial<Settings> {
  const patch: Partial<Settings> = {};
  for (const x of featureSettings(list)) if (body[x.key] !== undefined) Object.assign(patch, x.write(body[x.key], s));
  return patch;
}

/**
 * The features' routes for one server: a request whose first part is one of a feature's families goes
 * to that feature's route file (imported and made with this server's ctx on its first request).
 */
export function featureRoutes(ctx: RouteCtx, list: readonly Feature[] = FEATURES): RouteHandler {
  const byFamily = new Map<string, { load: () => Promise<RouteHandler> }>();
  for (const f of list) {
    if (!f.routes) continue;
    const r = f.routes;
    let made: Promise<RouteHandler> | undefined;
    const load = () => (made ??= r.load().then((make) => make(ctx)));
    for (const fam of r.families) byFamily.set(fam, { load });
  }
  return async (req, res, method, parts) => {
    const hit = byFamily.get(parts[0]);
    if (!hit) return NEXT;
    return (await hit.load())(req, res, method, parts);
  };
}
