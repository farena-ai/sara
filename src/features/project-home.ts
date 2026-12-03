// T207 (owner, 2026-12-02) items 1, 2, 9 and 10: the project home (one page per coding project), the
// daily dev log (/standup, the Today tile, each morning if turned on), time per project recorded
// automatically (off until turned on) and starting from one of the owner's own projects. The logic is
// in src/project-home.ts, src/dev-log.ts, src/project-time.ts and src/project-copy.ts; the web half
// in web/project-home.js (the project page's Home tab, the Settings → Project defaults switches).
import { lazyRoutes, type Feature } from './types.ts';

export const projectHome: Feature = {
  id: 'project-home',
  task: 'T207',
  routes: lazyRoutes(['project-home', 'devlog', 'project-templates'], () => import('../routes/project-home.ts'), (m) => m.createProjectHomeRoutes),
  tools: ['project_home', 'dev_log', 'project_from_mine'],
};
