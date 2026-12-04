// T212 wave 2, group K (Noetrel 4.0.0, the "platform that helps all of the above" items):
// - P1 the cost on each model pick and "subscriptions first" (src/auto-route.ts; setting autoSubsFirst);
// - P4 overnight runs with checkpoints, a CPU cap, a cost cap and a morning report (src/overnight.ts);
// - P6 his own test sets for writing and pictures (src/own-tests.ts);
// - P7 the phone hub: cards to approve and builds, made for a phone (src/phone-hub.ts);
// - P8 offline and local-first: the GPU host's model when the internet drops (src/offline-fallback.ts).
// P3 (ratings and the safety review) lives in src/market.ts and src/market-review.ts; P5 (lessons per
// project) in src/project-lessons.ts. All of it is the owner's: members get 403 (not in MEMBER_ROUTES).
import { HttpError } from '../http.ts';
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 P1: Auto tries his subscriptions first (default on). */
    autoSubsFirst?: boolean;
    /** T212 P8: the GPU host's model when the internet drops, and for private conversations. */
    offlineFallback?: { on?: boolean; model?: { providerId: string; model: string }; private?: boolean };
    /** T212 P4: overnight runs: cores, the CPU stop, the cost stop, the morning report's time. */
    overnight?: { cores?: number; cpuStopPct?: number; maxUsd?: number; reportAt?: string };
  }
}

const bool = (v: unknown): boolean => {
  if (typeof v !== 'boolean') throw new HttpError(400, 'Bad request');
  return v;
};

/** The overnight limits with their defaults (src/overnight.ts reads the same). */
export function overnightLimits(s: { overnight?: unknown }): { cores: number; cpuStopPct: number; maxUsd: number; reportAt: string } {
  const v = (s.overnight ?? {}) as Record<string, unknown>;
  const n = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  return {
    cores: Math.round(n(v.cores, 2, 1, 8)),
    cpuStopPct: Math.round(n(v.cpuStopPct, 90, 50, 100)),
    maxUsd: Math.round(n(v.maxUsd, 5, 0, 100) * 100) / 100,
    reportAt: typeof v.reportAt === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.reportAt) ? v.reportAt : '07:00',
  };
}

export const platformPlus: Feature = {
  id: 'platform-plus',
  task: 'T212',
  routes: lazyRoutes(['overnight', 'own-tests', 'phone-hub', 'offline'], () => import('../routes/platform-plus.ts'), (m) => m.createPlatformPlusRoutes),
  settings: [
    {
      key: 'autoSubsFirst',
      default: true,
      read: (s) => s.autoSubsFirst !== false,
      write: (v) => ({ autoSubsFirst: bool(v) }),
    },
    {
      key: 'offlineFallback',
      default: { on: true, private: false },
      read: (s) => ({ on: s.offlineFallback?.on !== false, private: s.offlineFallback?.private === true, ...(s.offlineFallback?.model ? { model: s.offlineFallback.model } : {}) }),
      write: (v, s) => {
        const b = (v ?? {}) as Record<string, unknown>;
        const cur = s.offlineFallback ?? {};
        const m = b.model === undefined ? cur.model : (b.model as Record<string, unknown> | null);
        const model = m && typeof m.providerId === 'string' && typeof m.model === 'string' && m.providerId && m.model.trim() ? { providerId: m.providerId.slice(0, 41), model: m.model.trim().slice(0, 200) } : undefined;
        return { offlineFallback: { on: b.on === undefined ? cur.on !== false : bool(b.on), private: b.private === undefined ? cur.private === true : bool(b.private), ...(model ? { model } : {}) } };
      },
    },
    {
      key: 'overnight',
      default: { cores: 2, cpuStopPct: 90, maxUsd: 5, reportAt: '07:00' },
      read: (s) => overnightLimits(s),
      write: (v, s) => {
        const b = (v ?? {}) as Record<string, unknown>;
        if (b.reportAt !== undefined && (typeof b.reportAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.reportAt))) throw new HttpError(400, 'Bad request');
        return { overnight: overnightLimits({ overnight: { ...overnightLimits(s), ...b } }) };
      },
    },
  ],
  ownerSettings: ['autoSubsFirst', 'offlineFallback', 'overnight'],
  tools: ['project_lesson', 'overnight_run', 'overnight_runs', 'offline_status', 'my_tests'],
  // P4 + P7: one place for cards to approve, builds, overnight runs and the morning report (web/runhub.js).
  view: { id: 'runs', title: 'Runs and approvals', after: 'projects', dialog: 'runs', icon: 'moon', howto: { at: '#runs' } },
  pages: [
    { id: 'models-offline', keywords: ['offline', 'internet down', 'no internet', 'local model', 'local first', 'fallback model', 'gpu host model', 'private conversations', 'ollama on my pc'] },
    { id: 'models-mytests', keywords: ['my tests', 'test set', 'my own tests', 'blind test', 'rate answers', 'compare models', 'picture test', 'writing test', 'judge model'] },
  ],
};
