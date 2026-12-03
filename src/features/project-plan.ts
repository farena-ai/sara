// T208 wave 1, group B (owner, 2026-12-03): direction and planning on the project brief: show me
// options first, the reference board, "done means", plan from the brief (milestones and board cards
// with sizes and blockers, shown for OK), the scope cut, risks with spikes, the stack advisor, starters
// by type and progress against the plan. Routes /api/project-plan (src/routes/project-plan.ts); her
// tools are made in main.ts (owner only); the web half is web/project-plan.js on the project home.
// docs/PROJECT_PLAN.md.
import { lazyRoutes, type Feature } from './types.ts';

export const projectPlan: Feature = {
  id: 'project-plan',
  task: 'T208',
  routes: lazyRoutes(['project-plan'], () => import('../routes/project-plan.ts'), (m) => m.createProjectPlanRoutes),
  tools: ['project_plan', 'project_options', 'project_reference', 'project_done_means', 'document_starter'],
};
