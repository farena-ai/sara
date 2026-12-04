// T208 F (owner, 2026-12-03): people, status and ease for every project. The project website (42),
// the feedback inbox (43), a shared project page (44) with sign-off (45), the weekly status report
// (46), simple or expert view (48), what she is doing now (49), a budget per project (50), phone
// approvals (52: project rows in the existing "Waiting on you" queue, src/waiting.ts) and project health (53). Logic in src/project-ease.ts,
// project-site.ts, project-feedback.ts, project-share.ts, project-report.ts and project-asks.ts; the
// owner's routes in src/routes/project-ease.ts; the public pages (/pp/, /fb/, /sp/) in
// src/routes/project-public.ts (wired in server.ts); her tools in src/tools/project-ease.ts (main.ts,
// owner only); the web half in web/project-ease.js (and the project rows of web/waiting.js). docs/PROJECT_EASE.md.
import { lazyRoutes, type Feature } from './types.ts';

export const projectEase: Feature = {
  id: 'project-ease',
  task: 'T208',
  routes: lazyRoutes(['project-ease', 'asks'], () => import('../routes/project-ease.ts'), (m) => m.createProjectEaseRoutes),
  tools: ['project_status', 'project_view', 'project_budget', 'project_site', 'project_feedback', 'project_share', 'project_share_make', 'project_report', 'project_report_send', 'project_blog', 'project_site_host'],
};
