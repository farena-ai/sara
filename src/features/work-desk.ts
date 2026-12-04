// T212 F (Noetrel 4.0.0, W1–W6): the Work desk. Inbox zero (unsubscribe suggestions, reply drafts in
// his voice), comparison tables with price watches, sheets (cleaning, charts, live sheets), meeting
// agendas, social posts and support desks. The owner's only; everything that goes out waits for his OK
// on an approval card (src/work/*, src/routes/work-desk.ts, src/tools/work-desk.ts, web/desk*.js).
import { lazyRoutes, type Feature } from './types.ts';

export const workDesk: Feature = {
  id: 'work-desk',
  task: 'T212',
  routes: lazyRoutes(['desk'], () => import('../routes/work-desk.ts'), (m) => m.createWorkDeskRoutes),
  tools: ['desk_inbox', 'desk_reply_send', 'desk_unsubscribe', 'compare_table', 'sheet', 'meeting_agenda', 'social_posts', 'social_post_now', 'support_desk', 'support_reply'],
  backupSkip: [],
  view: { id: 'desk', title: 'Work desk', after: 'bizpack', dialog: 'desk', icon: 'job', howto: { at: '#desk' } },
};
