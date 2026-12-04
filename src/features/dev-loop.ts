// T212 group A (owner, 2026-12-04; docs/DEV_LOOP.md): the dev loop. Test first with the red-to-green
// history on the card (C1, src/devloop/red-green.ts), a debugger over the Debug Adapter Protocol and
// the node inspector (C2, src/devloop/debug.ts), "where is X used" and "what breaks if I change Y"
// (C3, src/devloop/impact.ts), CPU and memory profiles with flame graphs and before and after numbers
// (C9, src/devloop/profile.ts), pair mode in VS Code (C15, clients/vscode/pair.js) and the crew of four
// on one card (C16, src/devloop/crew.ts). Routes /api/devloop (owner only), her tools in
// src/tools/devloop.ts, the web half in web/dev-loop.js (the project's Build tab and Settings →
// Projects & building → Debugging and profiling, saved through /api/devloop/limits).
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 group A: the limits of debug sessions, profile runs and test-first fix rounds. */
    devLoop?: import('../devloop/store.ts').DevLoopSettings;
  }
}

export const devLoop: Feature = {
  id: 'dev-loop',
  task: 'T212',
  routes: lazyRoutes(['devloop'], () => import('../routes/devloop.ts'), (m) => m.createDevLoopRoutes),
  ownerSettings: ['devLoop'],
  tools: ['debugger', 'code_impact', 'profile_code'],
  pages: [{ id: 'pj-devloop', keywords: ['debug', 'debugger', 'breakpoint', 'profile', 'profiler', 'flame graph', 'test first', 'red to green', 'cpu cap', 'time limit'] }],
};
