// T208 group E (owner, 2026-12-03; docs/DOC_PROJECTS.md): document projects on the writing projects
// (src/creating/doc-projects.ts): sections as board cards with stages, audience and style from the
// brief, sources and the claim check, learned formats, versions and tracked changes, review readers,
// slides and spreadsheets from the work, and checked exports (Word with the company template, PDF,
// Google Docs with an OK). Owner only. Routes: src/routes/doc-projects.ts; her tool: src/tools/doc-project.ts
// (made in main.ts); the web half: web/doc-project.js (project home panel and Create → Writing tools).
import { lazyRoutes, type Feature } from './types.ts';

export const docProjects: Feature = {
  id: 'doc-projects',
  task: 'T208',
  routes: lazyRoutes(['doc-projects', 'doc-formats'], () => import('../routes/doc-projects.ts'), (m) => m.createDocProjectRoutes),
  tools: ['doc_project'],
};
