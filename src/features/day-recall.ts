// T207 (17, owner 2026-12-02): ask about any day. "What did I do last Tuesday?" from conversations,
// calendar, commits, the journal, finished to-dos and moments: the Calendar's "What happened this day"
// (web/day-recall.js, #view=day) and her day_recall tool (the journal stays out of it). src/day-recall.ts.
import { lazyRoutes, type Feature } from './types.ts';

export const dayRecall: Feature = {
  id: 'day-recall',
  task: 'T207',
  routes: lazyRoutes(['day-recall'], () => import('../routes/day-recall.ts'), (m) => m.createDayRecallRoutes),
  memberRoutes: ['day-recall'],
  tools: ['day_recall'],
};
