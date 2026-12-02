// T207 (19, owner 2026-12-02): one "what's next" button in the header, on Today and the phone's Now
// card: the single most useful next thing, why in one line, one tap to start it (src/whats-next.ts,
// web/whats-next.js); her whats_next tool in chat.
import { lazyRoutes, type Feature } from './types.ts';

export const whatsNext: Feature = {
  id: 'whats-next',
  task: 'T207',
  routes: lazyRoutes(['next'], () => import('../routes/whats-next.ts'), (m) => m.createWhatsNextRoutes),
  memberRoutes: ['next'],
  tools: ['whats_next'],
};
