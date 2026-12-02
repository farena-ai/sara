// T131 (owner request, Track H): how much of each signed-in subscription is left, as small meters in
// the top bar (src/quota.ts, src/routes/quota.ts, web/quota.js). Settings → Models & usage →
// Subscriptions → "Show what is left in the top bar". On by default; with nothing signed in nothing
// changes on screen. T134: every signed-in subscription has a meter (muted until it reports), and
// each one can be taken out of the top bar on its own (quotaHidden).
import { HttpError } from '../http.ts';
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T131: the subscription quota meters in the top bar (default on; shown only where data exists). */
    quotaMeters?: boolean;
    /**
     * T134: the subscriptions (provider ids) whose meter the owner took out of the top bar. Missing
     * means none: every signed-in subscription shows, on new and existing installs alike.
     */
    quotaHidden?: string[];
  }
}

export const quotaMetersOn = (s: { quotaMeters?: unknown }): boolean => s.quotaMeters !== false;
/** T134: the provider ids whose meter is taken out of the top bar. */
export const quotaHiddenIds = (s: { quotaHidden?: unknown }): string[] => (Array.isArray(s.quotaHidden) ? s.quotaHidden.filter((x): x is string => typeof x === 'string') : []);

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
    {
      key: 'quotaHidden',
      default: [],
      read: quotaHiddenIds,
      write: (v) => {
        if (!Array.isArray(v) || v.length > 64 || !v.every((x) => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(x))) throw new HttpError(400, 'The meters to hide are a list of provider ids.');
        return { quotaHidden: [...new Set(v as string[])] };
      },
    },
  ],
  inheritKeys: ['quotaMeters', 'quotaHidden'],
  // The latest readings are a cache that the next reply refills: not worth a place in a backup.
  // T202: nor the week of reply counts next to them.
  backupSkip: [/^quota-meters\.json$/, /^quota-used\.json$/],
  // A household member sees the meters of the subscriptions the owner shares with them (the route filters).
  memberRoutes: ['quota'],
};
