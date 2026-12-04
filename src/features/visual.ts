// T212 H (docs/VISUAL.md): photo cleanup (Our moments → Photos → Tidy up), image to code and the vision
// check (Build tab), charts and infographics, 3D and print-ready PDFs (Image studio tabs).
// Server: src/visual/*.ts, src/routes/visual.ts, her tools src/tools/visual.ts. Web: web/visual*.js, web/visual.css.
// Owner only (members get 403: 'visual' is not a member route).
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 H: blur line, the check after each build, the change line, Blender minutes (src/visual/prefs.ts). */
    visual?: Partial<import('../visual/prefs.ts').VisualPrefs>;
  }
}

export const visual: Feature = {
  id: 'visual',
  task: 'T212',
  routes: lazyRoutes(['visual'], () => import('../routes/visual.ts'), (m) => m.createVisualRoutes),
  ownerSettings: ['visual'],
  tools: ['photo_cleanup', 'page_from_picture', 'match_look', 'make_chart', 'vision_check', 'make_3d', 'print_ready'],
};
