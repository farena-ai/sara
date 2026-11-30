// E5 / F7 (T74) / T80: read and watch together, the owner's only (src/read-together.ts,
// src/read-together-place.ts, src/watch-together.ts, src/routes/read-together.ts, web/read-together.js).
import { lazyRoutes, type Feature } from './types.ts';

export const readTogether: Feature = {
  id: 'read-together',
  task: 'F7',
  routes: lazyRoutes(['read-together'], () => import('../routes/read-together.ts'), (m) => m.createReadTogetherRoutes),
  // Offered only while a passage or a video is shared (src/read-together.ts readTogetherTools).
  tools: ['reading_point'],
};
