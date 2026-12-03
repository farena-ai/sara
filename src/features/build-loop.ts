// T208 group C (owner, 2026-12-03): the build loop. Build a card in its own worktree with her coding
// turn, checks, preview and the owner's OK to merge (roles optional), previews for every kind of
// project, point and say on a preview, tests from the brief's done means with a coverage view, crash
// to fix, quality passes on a preview and "what did you change and why" with one-tap undo. The logic
// is in src/build/, the routes in src/routes/build.ts (/api/build), her tools in src/tools/build.ts
// (made in main.ts, owner only), the web half in web/build-loop.js (the project home's Build panels
// and Point and say in the preview pane). docs/BUILD_LOOP.md.
import { lazyRoutes, type Feature } from './types.ts';

export const buildLoop: Feature = {
  id: 'build-loop',
  task: 'T208',
  routes: lazyRoutes(['build'], () => import('../routes/build.ts'), (m) => m.createBuildRoutes),
  tools: ['build_card', 'done_means_tests', 'quality_pass', 'explain_change', 'project_preview'],
};
