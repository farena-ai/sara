// T207 (18, owner 2026-12-02): Read later. Links saved from chat, the share sheet, the browser
// extension, Telegram and Discord (/later); she reads each page through the guarded fetch and sums it
// up; a queue with read and archive; a Today tile while one waits (src/read-later.ts, web/read-later.js).
import { lazyRoutes, type Feature } from './types.ts';

export const readLater: Feature = {
  id: 'read-later',
  task: 'T207',
  routes: lazyRoutes(['later'], () => import('../routes/read-later.ts'), (m) => m.createReadLaterRoutes),
  memberRoutes: ['later'],
  tools: ['later_save', 'later_list', 'later_mark'],
  view: { id: 'later', title: 'Read later', after: 'library', dialog: 'later', icon: 'book', howto: { at: '#later' } },
};
