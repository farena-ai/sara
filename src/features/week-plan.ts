// T207 (16, owner 2026-12-02): weekly planning after the weekly look back: next week's top three from
// goals, board cards and to-dos, each with a time (due dates, goal steps, an event on the calendar when
// ticked). src/week-plan.ts, web/week-plan.js, her week_plan tool.
import { lazyRoutes, type Feature } from './types.ts';

export const weekPlan: Feature = {
  id: 'week-plan',
  task: 'T207',
  routes: lazyRoutes(['week-plan'], () => import('../routes/week-plan.ts'), (m) => m.createWeekPlanRoutes),
  memberRoutes: ['week-plan'],
  tools: ['week_plan'],
};
