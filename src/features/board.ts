// T207 (owner, 2026-12-02): the Kanban board (Phase 99, src/board.ts) gets its own place in the sidebar,
// right under Calendar and pinned, instead of living only as the Planner's Board tab. It opens the
// Planner on that tab (web/app.js openBoard); the routes stay the Planner's.
import type { Feature } from './types.ts';

export const board: Feature = {
  id: 'board',
  task: 'T207',
  view: { id: 'board', title: 'Board', after: 'calendar', pin: true, dialog: 'planner', key: 'Alt+K', icon: 'board' },
};
