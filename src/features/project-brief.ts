// T208 wave 0 (owner, 2026-12-03): the project brief, one per Planner project (src/project-brief.ts).
// Its routes live under /api/projects/:id/brief and are answered for routes/planner.ts (which owns the
// /api/projects family; src/routes/project-brief.ts), so the feature lists no route family of its own.
// Her tools are made in main.ts (owner only); her prompt section in src/turn-context.ts; the web half
// is web/project-brief.js (the project page's Brief tab). docs/PROJECT_BRIEF.md.
import type { Feature } from './types.ts';

export const projectBrief: Feature = {
  id: 'project-brief',
  task: 'T208',
  tools: ['project_brief', 'project_brief_item'],
};
