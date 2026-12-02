// T207 C (owner, 2026-12-02; docs/YOUR_DAY.md): Your day. Quick capture, focus blocks, plan my day,
// the evening wrap-up and do not disturb everywhere (src/day-flow/, src/routes/day.ts, web/day-flow.js).
// The person's own: a household member has their own in their own space. Settings → You → Your day.
// Its settings (settings.json `dayFlow`) are read and saved through /api/day/settings, not /api/settings.
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T207 C: Your day's choices (missing: the defaults). Checked by src/day-flow/settings.ts normDayFlow. */
    dayFlow?: import('../day-flow/settings.ts').DayFlowSettings;
  }
}

export const yourDay: Feature = {
  id: 'your-day',
  task: 'T207',
  routes: lazyRoutes(['day'], () => import('../routes/day.ts'), (m) => m.createDayRoutes),
  memberRoutes: ['day'],
  tools: ['capture', 'focus', 'do_not_disturb', 'plan_my_day', 'wrap_up'],
  pages: [{ id: 'you-day', keywords: ['your day', 'capture', 'quick capture', 'inbox', 'focus', 'pomodoro', 'timer', 'do not disturb', 'dnd', 'plan my day', 'time blocks', 'working hours', 'wrap-up', 'evening', 'journal line'] }],
};
