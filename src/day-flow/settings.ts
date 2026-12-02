// T207 C: the "Your day" settings (Settings → You → Your day), one key in settings.json: `dayFlow`.
// Every choice is on a short list; a missing or bad value reads as its default.
import { en } from '../i18n.ts';

/** The person's errors (shown to them; the English text is the translation key). */
export class DayError extends Error {
  readonly status: number;
  readonly params?: Record<string, unknown>;
  constructor(message: string, status = 400, params?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.params = params;
  }
}

export const SORT_MODES = ['confirm', 'auto', 'off'] as const;
export type SortMode = (typeof SORT_MODES)[number];
export const SHARE_TO = ['chat', 'capture'] as const;
export const FOCUS_MINUTES = [25, 50, 90] as const;
export const ESTIMATES = [15, 30, 45, 60, 90] as const;

export interface DayFlowSettings {
  capture: { sort: SortMode; shareTo: (typeof SHARE_TO)[number] };
  focus: { minutes: number; short: boolean };
  dnd: { followFocus: boolean; followCalendar: boolean };
  plan: { from: string; to: string; estimate: number };
  wrap: { on: boolean; at: string; apps: boolean };
}

export const DEFAULT_DAY_FLOW: DayFlowSettings = {
  capture: { sort: 'confirm', shareTo: 'chat' },
  focus: { minutes: 25, short: true },
  dnd: { followFocus: true, followCalendar: false },
  plan: { from: '09:00', to: '17:00', estimate: 30 },
  wrap: { on: false, at: '20:00', apps: true },
};

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const minutesOf = (hm: string): number => {
  const m = HM.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const pick = <T>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const clock = (v: unknown, d: string): string => (typeof v === 'string' && HM.test(v) ? v : d);

/** The settings as they apply (missing or bad values: the defaults, or `base`). `strict`: a bad value throws. */
export function normDayFlow(raw: unknown, base: DayFlowSettings = DEFAULT_DAY_FLOW, strict = false): DayFlowSettings {
  const r = rec(raw);
  const c = rec(r.capture);
  const f = rec(r.focus);
  const d = rec(r.dnd);
  const p = rec(r.plan);
  const w = rec(r.wrap);
  if (strict) {
    for (const [v, ok] of [
      [p.from, p.from === undefined || (typeof p.from === 'string' && HM.test(p.from))],
      [p.to, p.to === undefined || (typeof p.to === 'string' && HM.test(p.to))],
      [w.at, w.at === undefined || (typeof w.at === 'string' && HM.test(w.at))],
    ] as const)
      if (!ok) throw new DayError(en('Give a time like 09:00.'), 400, { time: String(v) });
  }
  const out: DayFlowSettings = {
    capture: { sort: pick(c.sort, SORT_MODES, base.capture.sort), shareTo: pick(c.shareTo, SHARE_TO, base.capture.shareTo) },
    focus: { minutes: pick(Number(f.minutes), FOCUS_MINUTES as readonly number[], base.focus.minutes), short: bool(f.short, base.focus.short) },
    dnd: { followFocus: bool(d.followFocus, base.dnd.followFocus), followCalendar: bool(d.followCalendar, base.dnd.followCalendar) },
    plan: { from: clock(p.from, base.plan.from), to: clock(p.to, base.plan.to), estimate: pick(Number(p.estimate), ESTIMATES as readonly number[], base.plan.estimate) },
    wrap: { on: bool(w.on, base.wrap.on), at: clock(w.at, base.wrap.at), apps: bool(w.apps, base.wrap.apps) },
  };
  if (strict && minutesOf(out.plan.to) <= minutesOf(out.plan.from)) throw new DayError(en('The working day has to end after it starts.'));
  return out;
}

/** The person's settings (settings.json `dayFlow`). */
export const dayFlowOf = (s: { dayFlow?: unknown }): DayFlowSettings => normDayFlow(s.dayFlow);
