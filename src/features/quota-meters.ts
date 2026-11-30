// T131 (owner request, Track H): how much of each signed-in subscription is left, as small meters in
// the top bar (src/quota.ts, src/routes/quota.ts, web/quota.js). Settings → Models & usage →
// Subscriptions → "Show what is left in the top bar". On by default; meters only ever show where a
// provider really reports something, so with nothing signed in nothing changes on screen.
import { HttpError } from '../http.ts';
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T131: the subscription quota meters in the top bar (default on; shown only where data exists). */
    quotaMeters?: boolean;
  }
}

export const quotaMetersOn = (s: { quotaMeters?: unknown }): boolean => s.quotaMeters !== false;

export const quotaMeters: Feature = {
  id: 'quota-meters',
  task: 'T131',
  routes: lazyRoutes(['quota'], () => import('../routes/quota.ts'), (m) => m.createQuotaRoutes),
  settings: [
    {
      key: 'quotaMeters',
      default: true,
      read: quotaMetersOn,
      write: (v) => {
        if (typeof v !== 'boolean') throw new HttpError(400, 'The quota meters are on or off.');
        return { quotaMeters: v };
      },
    },
  ],
  inheritKeys: ['quotaMeters'],
  // The latest readings are a cache that the next reply refills: not worth a place in a backup.
  backupSkip: [/^quota-meters\.json$/],
  // A household member sees the meters of the subscriptions the owner shares with them (the route filters).
  memberRoutes: ['quota'],
};
