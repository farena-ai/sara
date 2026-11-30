// D3 (docs/FEATURE_REGISTRY.md): what one feature declares about itself, in one file (src/features/<name>.ts).
// Plain data plus small functions: no feature file imports server code at load time (its routes are
// loaded on the first request that reaches them), so the settings, companion and guide modules can
// read the registry without pulling the whole server in.
import type { Settings } from '../settings.ts';
import type { RouteCtx, RouteHandler } from '../routes/context.ts';

/** A setting the feature keeps in settings.json, as GET/PUT /api/settings show and take it. */
export interface FeatureSetting {
  /** The key in settings.json (and the field in /api/settings). */
  key: keyof Settings;
  /** What a missing value means (new installs and settings saved before the feature). */
  default: unknown;
  /** GET /api/settings: the value shown (the default when nothing is saved). */
  read: (s: Settings) => unknown;
  /** PUT /api/settings: the checked value as a patch (throws HttpError on a bad one). */
  write: (value: unknown, s: Settings) => Partial<Settings>;
}

/** The feature's own /api/<family> routes, loaded on the first request to one of them. */
export interface FeatureRoutes {
  /** The first parts after /api/ the routes answer (no other route file answers these). */
  families: string[];
  /** The route file's factory, imported when first needed. */
  load: () => Promise<(ctx: RouteCtx) => RouteHandler>;
}

/** A place of the web app (the sidebar, #view=<id>, the guide's index). */
export interface FeatureView {
  id: string;
  /** Its name in the app (the guide's index, src/guide-howto.ts VIEW_TITLES). */
  title: string;
  /** The place it follows in the sidebar, the guide and the default pins. */
  after: string;
  /** Pinned in the sidebar on new devices. */
  pin?: boolean;
  /** The window or view element that is open while it shows (web/nav.js DIALOG). */
  dialog?: string;
  /** Its keyboard shortcut as shown (the opening itself stays in web/app.js SHORTCUTS). */
  key?: string;
  /** Its line icon in Ctrl K (web/icons.js name). */
  icon?: string;
  /** Where its How do I…? block goes (web/howto.js VIEW_HOWTO); `append`: at the end of that element, with class `cls`. */
  howto?: { at: string; append?: boolean; cls?: string };
}

/** A Settings page of the feature (web/settings-*.js). */
export interface FeaturePage {
  id: string;
  /** Two letters on its Apps and services tile. */
  mark?: string;
  /** The words people type to find it (web/settings-search.js SETTINGS_KEYWORDS). */
  keywords?: string[];
}

export interface Feature {
  /** Short id, the file's name. */
  id: string;
  /** The roadmap item that made it (T95, F7…). */
  task: string;
  routes?: FeatureRoutes;
  settings?: FeatureSetting[];
  /** Settings keys each companion has of her own (src/companions.ts COMPANION_KEYS). */
  companionKeys?: (keyof Settings)[];
  /** Settings keys a companion follows from the main companion until she has her own (INHERIT_KEYS). */
  inheritKeys?: (keyof Settings)[];
  /** Settings keys only the owner sets; members follow the owner's (src/household.ts OWNER_SETTINGS). */
  ownerSettings?: (keyof Settings)[];
  /** Route families a household member may use in their own space (src/household.ts MEMBER_ROUTES). */
  memberRoutes?: string[];
  /** Paths under the data folder that backups leave out (src/backup.ts). */
  backupSkip?: RegExp[];
  /** Tool names the feature adds (made where the companion's tools are built; listed so the map is whole). */
  tools?: string[];
  view?: FeatureView;
  pages?: FeaturePage[];
}

/** Routes from a route file, loaded on first use: `lazyRoutes(['calendar'], () => import(...), (m) => m.create…)`. */
export function lazyRoutes<M>(families: string[], load: () => Promise<M>, pick: (m: M) => (ctx: RouteCtx) => RouteHandler): FeatureRoutes {
  return { families, load: async () => pick(await load()) };
}
