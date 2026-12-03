// T209 D (owner, 2026-12-03; docs/design/T209_MAIN.md): Simple or Expert for the whole app. Logic in
// src/ui-level.ts; GET/PUT /api/ui-level in src/routes/ui-level.ts (a member reads, only the owner sets);
// her tool app_level in src/tools/ui-level.ts (main.ts, owner only); the web half in web/ui-level.js
// (the switch in the sidebar footer and Settings → You → Appearance, web/main-nav.js).
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T209 D: the app-wide level; missing until first decided (src/ui-level.ts uiLevelOf). */
    uiLevel?: 'simple' | 'expert';
  }
}

export const uiLevel: Feature = {
  id: 'ui-level',
  task: 'T209',
  routes: lazyRoutes(['ui-level'], () => import('../routes/ui-level.ts'), (m) => m.createUiLevelRoutes),
  memberRoutes: ['ui-level'],
  tools: ['app_level'],
};
