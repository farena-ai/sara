// T95: the Calendar under Planner (src/calendar-view.ts, src/routes/calendar-view.ts, web/calendar.js).
import { lazyRoutes, type Feature } from './types.ts';

export const calendar: Feature = {
  id: 'calendar',
  task: 'T95',
  routes: lazyRoutes(['calendar'], () => import('../routes/calendar-view.ts'), (m) => m.createCalendarViewRoutes),
  // Google's calendar_update (src/tools/google.ts); Outlook's through src/tools/mail.ts routeCalendarTools.
  tools: ['calendar_update'],
  view: { id: 'calendar', title: 'Calendar', after: 'planner', pin: true, dialog: 'calendar', key: 'Alt+C', icon: 'calendar', howto: { at: '#calendar .cal-foot', append: true, cls: 'cal-howto' } },
};
