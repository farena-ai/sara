// T207 (15, owner 2026-12-02): habits with a rhythm (every day or N times a week), ticked off on the
// Today tile, the Habits page, in chat, Telegram and Discord (/habit); streaks; an optional gentle
// check-in (src/habits.ts, src/routes/habits.ts, src/tools/habits.ts, web/habits.js). Each space's own.
import { lazyRoutes, type Feature } from './types.ts';

export const habits: Feature = {
  id: 'habits',
  task: 'T207',
  routes: lazyRoutes(['habits'], () => import('../routes/habits.ts'), (m) => m.createHabitRoutes),
  memberRoutes: ['habits'],
  tools: ['habit_list', 'habit_check', 'habit_add'],
  view: { id: 'habits', title: 'Habits', after: 'goals', dialog: 'habits', icon: 'target', howto: { at: '#habits' } },
};
