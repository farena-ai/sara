// T76: the person's own day. Not everyone works nine to five: a night worker is at work at 3 am and
// asleep at noon. Their work and sleep hours (each weekday its own, with presets for days, evenings and
// nights) are a fact about the person, so they live in the space's settings outside the companion keys
// (src/companions.ts): every companion of the same person goes by the same day, and a household member's
// space has its own. Set in Settings → You → About you → Your day, or learned from what the person says
// in their own chats ("I work nights", "I sleep during the day", "my shift is 10pm to 6am", and the same
// in Spanish, French, German, Brazilian Portuguese and Italian since T81), with the
// same gates as "How she works with you" (src/working-style.ts): only their own direct messages, never
// private, partner, imported, group or off-record chats.
//
// Everything that used to assume a day schedule asks here instead: the time line to the model (late
// means late for them), greetings (morning is when they wake), quiet hours for what she sends first and
// for calls (their sleep window), the briefing's default time, the default hour of a date-only reminder,
// and her own energy through the day (she keeps their hours). With no day set, the old clock rules stay.
import { attributableClauses } from './attunement.ts';
import { zonedParts } from './planner.ts';

export type DayPreset = 'day' | 'evening' | 'night' | 'custom';
export interface Span { from: string; to: string }
/** One weekday: the work that starts that day (null: no work) and the sleep that starts that day. */
export interface DayPlan { work: Span | null; sleep: Span | null }
export interface MyDay {
  /** 'none': not set (the clock rules apply). */
  preset: DayPreset | 'none';
  /** Sunday first (index = getDay()). */
  week: DayPlan[];
  /** Quiet hours for what she sends first, and calls, follow the sleep hours (default on). */
  quietFollowsSleep: boolean;
  /** Learn it from what the person says (default on). */
  learn: boolean;
  source: 'said' | 'settings';
  /** What was learned and from which message (an id and a short summary, never the copied text). */
  said?: { messageId: number; at: string; what: string };
  updatedAt: string;
}
type SettingsLike = { myDay?: Partial<MyDay>; timeZone?: string; ownerName?: string };

const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const mins = (hm: string): number => {
  const m = HM.exec(hm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};
const hm = (n: number): string => {
  const v = ((Math.round(n) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};
/** "16:00" → "4:00 PM". */
export function clock12(t: string): string {
  const v = mins(t);
  const h = Math.floor(v / 60);
  return `${h % 12 || 12}:${String(v % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const WEEKDAYS = [1, 2, 3, 4, 5];
const PRESETS: Record<Exclude<DayPreset, 'custom'>, { work: Span; sleep: Span; workDays: number[] }> = {
  day: { work: { from: '09:00', to: '17:00' }, sleep: { from: '23:00', to: '07:00' }, workDays: WEEKDAYS },
  evening: { work: { from: '15:00', to: '23:00' }, sleep: { from: '01:00', to: '09:00' }, workDays: WEEKDAYS },
  // Shifts start Sunday to Thursday night (Monday to Friday mornings); sleep after the shift, up at 4 pm.
  night: { work: { from: '22:00', to: '06:00' }, sleep: { from: '08:00', to: '16:00' }, workDays: [0, 1, 2, 3, 4] },
};

/** A week from a preset (the same sleep every day, work on its usual days). */
export function presetWeek(p: Exclude<DayPreset, 'custom'>, workDays?: number[]): DayPlan[] {
  const d = PRESETS[p];
  const on = workDays ?? d.workDays;
  return Array.from({ length: 7 }, (_, i) => ({ work: on.includes(i) ? { ...d.work } : null, sleep: { ...d.sleep } }));
}

/** The person's day, or null when it isn't set. */
export function myDayOf(s: SettingsLike): MyDay | null {
  const d = s.myDay;
  if (!d || !d.preset || d.preset === 'none' || !Array.isArray(d.week) || d.week.length !== 7) return null;
  return { quietFollowsSleep: true, learn: true, source: 'settings', updatedAt: '', ...d } as MyDay;
}
/** Is learning from what they say on? (On unless they turned it off.) */
export const learnOn = (s: SettingsLike): boolean => s.myDay?.learn !== false;

// ------------------------------------------------------------------ checking what is saved

const span = (v: unknown, what: string): Span | null => {
  if (v === null || v === undefined || v === '') return null;
  const o = v as Record<string, unknown>;
  const from = String(o.from ?? '').trim();
  const to = String(o.to ?? '').trim();
  if (!from && !to) return null;
  if (!HM.test(from) || !HM.test(to)) throw new Error(`${what}: use times like 22:00.`);
  if (from === to) throw new Error(`${what}: the start and the end are the same time.`);
  return { from: hm(mins(from)), to: hm(mins(to)) };
};

/** Checks a day from Settings (throws a plain message); `cur` keeps what isn't sent. */
export function cleanMyDay(input: Record<string, unknown>, cur: Partial<MyDay> | undefined, now: Date): MyDay {
  const preset = input.preset === undefined ? cur?.preset ?? 'none' : String(input.preset);
  if (!['none', 'day', 'evening', 'night', 'custom'].includes(preset)) throw new Error(`Unknown day "${preset}".`);
  const flag = (v: unknown, d: boolean) => (v === undefined ? d : v === true);
  const base = { quietFollowsSleep: flag(input.quietFollowsSleep, cur?.quietFollowsSleep !== false), learn: flag(input.learn, cur?.learn !== false), source: 'settings' as const, updatedAt: now.toISOString() };
  if (preset === 'none') return { preset: 'none', week: [], ...base };
  let week: DayPlan[];
  if (Array.isArray(input.week)) {
    if (input.week.length !== 7) throw new Error('A week has seven days.');
    week = input.week.map((d, i) => {
      const o = (d ?? {}) as Record<string, unknown>;
      const name = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i];
      return { work: span(o.work, `${name} work`), sleep: span(o.sleep, `${name} sleep`) };
    });
  } else if (preset !== 'custom') week = presetWeek(preset as Exclude<DayPreset, 'custom'>);
  else if (cur?.week?.length === 7) week = cur.week;
  else throw new Error('Give the hours for each day.');
  if (!week.some((d) => d.sleep)) throw new Error('Give your sleep hours for at least one day.');
  return { preset: preset as DayPreset, week, ...base };
}

// ------------------------------------------------------------------ where they are in their day

export interface DayView {
  set: true;
  /** Inside their sleep hours right now (awake when they'd usually sleep). */
  asleepHours: boolean;
  /** At work right now, and how far into the shift (0 to 1). */
  atWork: boolean;
  workShare: number;
  /** Minutes since they usually woke up (undefined: unknown). */
  awakeMin?: number;
  /** When they woke ("16:00") and when they go to bed next ("08:00"). */
  wake?: string;
  bed?: string;
  sleepNow?: Span;
  /** A work shift today (or one going on). */
  workToday: boolean;
  /** "works nights", "works evenings", "works days", "keeps their own hours". */
  kind: string;
  preset: DayPreset;
}

type Win = { start: number; end: number; span: Span };
function windows(week: DayPlan[], key: 'work' | 'sleep', wd: number): Win[] {
  const out: Win[] = [];
  for (let k = -2; k <= 1; k++) {
    const w = week[(((wd + k) % 7) + 7) % 7]?.[key];
    if (!w) continue;
    const s = mins(w.from);
    const dur = (mins(w.to) - s + 1440) % 1440 || 1440;
    out.push({ start: k * 1440 + s, end: k * 1440 + s + dur, span: w });
  }
  return out;
}

function kindOf(d: MyDay): string {
  if (d.preset === 'night') return 'works nights';
  if (d.preset === 'evening') return 'works evenings';
  if (d.preset === 'day') return 'works days';
  const starts = d.week.filter((x) => x.work).map((x) => mins(x.work!.from));
  if (!starts.length) return 'keeps their own hours';
  const s = starts.sort((a, b) => a - b)[Math.floor(starts.length / 2)];
  return s >= 19 * 60 || s < 4 * 60 ? 'works nights' : s >= 13 * 60 ? 'works evenings' : 'works days';
}

/** Where the person is in their own day at `now` (null when no day is set). */
export function dayView(s: SettingsLike, now: Date): DayView | null {
  const d = myDayOf(s);
  if (!d) return null;
  const p = zonedParts(now, s.timeZone);
  return viewAt(d, p.wd, p.h * 60 + p.mi);
}
/** The same for weekday `wd` at minute `t` of that day. */
function viewAt(d: MyDay, wd: number, t: number): DayView {
  const sleeps = windows(d.week, 'sleep', wd);
  const works = windows(d.week, 'work', wd);
  const inSleep = sleeps.find((w) => w.start <= t && t < w.end);
  const woke = sleeps.filter((w) => w.end <= t).sort((a, b) => b.end - a.end)[0];
  const next = sleeps.filter((w) => w.start > t).sort((a, b) => a.start - b.start)[0];
  const work = works.find((w) => w.start <= t && t < w.end);
  const awakeMin = inSleep || !woke ? undefined : t - woke.end;
  return {
    set: true,
    asleepHours: Boolean(inSleep),
    atWork: Boolean(work),
    workShare: work ? (t - work.start) / (work.end - work.start) : 0,
    ...(awakeMin !== undefined && awakeMin < 22 * 60 ? { awakeMin, wake: woke!.span.to } : {}),
    ...(next ? { bed: next.span.from } : {}),
    ...(inSleep ? { sleepNow: inSleep.span } : {}),
    workToday: Boolean(work) || works.some((w) => w.start >= 0 && w.start < 1440),
    kind: kindOf(d),
    preset: d.preset as DayPreset,
  };
}

export type GreetingKey = 'late' | 'morning' | 'afternoon' | 'evening';
/** Today's greeting by their own day ("morning" when they just woke at 4 pm); the clock without a day. */
export function greetingKeyFor(s: SettingsLike, now: Date): GreetingKey {
  const v = dayView(s, now);
  if (!v || (v.awakeMin === undefined && !v.asleepHours)) {
    const h = zonedParts(now, s.timeZone).h;
    return h < 5 ? 'late' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  }
  if (v.asleepHours) return 'late';
  const a = v.awakeMin!;
  return a < 5 * 60 ? 'morning' : a < 10 * 60 ? 'afternoon' : 'evening';
}

/** Is it the start of their day (their "morning")? The clock's morning without a day. */
export function theirMorning(s: SettingsLike, now: Date): boolean {
  return greetingKeyFor(s, now) === 'morning';
}

/**
 * How far their day is moved from an ordinary one (up at 7 am), in minutes, for her own energy through
 * the day: she keeps their hours. 0 without a day or when it is within three hours of ordinary.
 */
export function dayShiftMin(s: SettingsLike, now: Date): number {
  const d = myDayOf(s);
  if (!d) return 0;
  const wd = zonedParts(now, s.timeZone).wd;
  const sleep = d.week[wd]?.sleep ?? d.week.find((x) => x.sleep)?.sleep;
  if (!sleep) return 0;
  let shift = mins(sleep.to) - 7 * 60;
  if (shift > 720) shift -= 1440;
  if (shift < -720) shift += 1440;
  return Math.abs(shift) >= 180 ? shift : 0;
}

/** The hour a reminder with only a date gets: an hour after they wake (9 am without a day). */
export function dayStartHour(s: SettingsLike, now: Date): number | undefined {
  const d = myDayOf(s);
  if (!d) return undefined;
  const sleep = d.week[zonedParts(now, s.timeZone).wd]?.sleep ?? d.week.find((x) => x.sleep)?.sleep;
  return sleep ? Math.floor((mins(sleep.to) + 60) / 60) % 24 : undefined;
}

/** When the briefing goes when it was left at its default time: half an hour after they wake. */
export function briefingTimeFor(s: SettingsLike, saved: string, dflt: string, now: Date): string {
  if (saved !== dflt) return saved;
  const d = myDayOf(s);
  const sleep = d ? d.week[zonedParts(now, s.timeZone).wd]?.sleep ?? d.week.find((x) => x.sleep)?.sleep : undefined;
  return sleep ? hm(mins(sleep.to) + 30) : saved;
}

/** The sleep hours that apply now (the window they are in, else today's), when quiet hours follow them. */
export function sleepQuiet(s: SettingsLike, now: Date): Span | null {
  const d = myDayOf(s);
  if (!d || !d.quietFollowsSleep) return null;
  const p = zonedParts(now, s.timeZone);
  const t = p.h * 60 + p.mi;
  const all = windows(d.week, 'sleep', p.wd);
  const w = all.find((x) => x.start <= t && t < x.end) ?? all.find((x) => x.start >= 0 && x.start < 1440) ?? all[0];
  return w ? w.span : null;
}
/** The same as whole hours (proactive quiet hours are hours): from the hour it starts to the hour it ends. */
export function sleepQuietHours(s: SettingsLike, now: Date): { start: number; end: number } | null {
  const w = sleepQuiet(s, now);
  if (!w) return null;
  return { start: Math.floor(mins(w.from) / 60), end: Math.ceil(mins(w.to) / 60) % 24 };
}

/** When they get up today ("16:00"): the end of the sleep that ends today (null without a day). */
export function wakeToday(s: SettingsLike, now: Date): string | null {
  const d = myDayOf(s);
  if (!d) return null;
  const wd = zonedParts(now, s.timeZone).wd;
  const w = windows(d.week, 'sleep', wd).filter((x) => x.end > 0 && x.end <= 1440).sort((a, b) => b.end - a.end)[0];
  return w ? w.span.to : d.week[wd]?.sleep?.to ?? d.week.find((x) => x.sleep)?.sleep?.to ?? null;
}

/**
 * T81: the Home Assistant "lights on in the morning" window. Left at its default (05:00 to 11:00, made
 * for someone up around 7), it moves with their wake time: from two hours before to four hours after.
 */
export function morningWindowFor(s: SettingsLike, saved: Span, dflt: Span, now: Date): Span {
  if (saved.from !== dflt.from || saved.to !== dflt.to) return saved;
  const w = wakeToday(s, now);
  return w ? { from: hm(mins(w) - 120), to: hm(mins(w) + 240) } : saved;
}

/** Awake (outside their sleep hours) right now; undefined when no day is set (the caller's clock rule applies). */
export function awakeNow(s: SettingsLike, now: Date): boolean | undefined {
  const v = dayView(s, now);
  return v ? !v.asleepHours : undefined;
}

/** "Every morning" / "every evening" in their day: an hour after they get up, five hours before bed (null without a day). */
export function dayClockWords(s: SettingsLike, now: Date): { morning: string; evening: string } | null {
  const d = myDayOf(s);
  if (!d) return null;
  const sleep = d.week[zonedParts(now, s.timeZone).wd]?.sleep ?? d.week.find((x) => x.sleep)?.sleep;
  if (!sleep) return null;
  return { morning: hm(mins(sleep.to) + 60), evening: hm(mins(sleep.from) - 300) };
}

export type HoursPart = 'work' | 'sleep' | 'morning' | 'afternoon' | 'evening';
const BAND_MID: Record<string, number> = { morning: 8 * 60 + 30, afternoon: 14 * 60 + 30, evening: 20 * 60, night: 2 * 60 };
/**
 * T81: where a clock band of "her usual hours" (src/working-style.ts: morning 5–12, afternoon 12–17,
 * evening 17–23, night 23–5) falls in their own day, the most common answer over the week (null without
 * a day). A night worker's "night" is their work time, not a late hour.
 */
export function hoursPart(s: SettingsLike, band: string): HoursPart | null {
  const d = myDayOf(s);
  const t = BAND_MID[band];
  if (!d || t === undefined) return null;
  const count = new Map<HoursPart, number>();
  for (let wd = 0; wd < 7; wd++) {
    const v = viewAt(d, wd, t);
    const part: HoursPart | null = v.atWork ? 'work' : v.asleepHours ? 'sleep' : v.awakeMin === undefined ? null : v.awakeMin < 5 * 60 ? 'morning' : v.awakeMin < 10 * 60 ? 'afternoon' : 'evening';
    if (part) count.set(part, (count.get(part) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// ------------------------------------------------------------------ words for the model

const share = (x: number) => (x < 0.25 ? 'the start' : x < 0.75 ? 'the middle' : 'near the end');

/**
 * The sentence after the clock: where the person is in their own day, so she never calls an hour late
 * (or early) from the clock alone. `msgId`: the message this turn answers (a day learned from that very
 * message is acknowledged once, here). Without a day, only a caution at night-time hours.
 */
export function dayNote(s: SettingsLike, now: Date, msgId?: number): string | undefined {
  const who = s.ownerName?.trim().slice(0, 40) || 'the owner';
  const v = dayView(s, now);
  const p = zonedParts(now, s.timeZone);
  const time = clock12(`${p.h}:${String(p.mi).padStart(2, '0')}`);
  if (!v) {
    return p.h >= 21 || p.h < 7 ? `${who}'s work and sleep hours are not known: do not assume this hour is late (or early) for ${who}.` : undefined;
  }
  let out = `It is ${time}; ${who} ${v.kind}`;
  if (v.atWork) out += `, so this is ${share(v.workShare)} of ${who}'s workday.`;
  else if (v.asleepHours && v.sleepNow) out += `; this is inside ${who}'s usual sleep hours (${clock12(v.sleepNow.from)} to ${clock12(v.sleepNow.to)}), so it is late for ${who}.`;
  else if (v.awakeMin !== undefined && v.wake) {
    const part = v.awakeMin < 5 * 60 ? 'morning' : v.awakeMin < 10 * 60 ? 'afternoon' : 'evening';
    out += `; ${who} got up around ${clock12(v.wake)}, so this is ${who}'s ${part}${v.workToday ? '' : ` (no work today)`}${v.bed ? `, and ${who}'s bedtime is around ${clock12(v.bed)}` : ''}.`;
  } else out += '.';
  out += ` Go by ${who}'s day, not the clock: an hour is late or early only for ${who}'s own hours.`;
  const d = myDayOf(s);
  if (d?.said && msgId !== undefined && d.said.messageId === msgId) out += ` Just learned from ${who}'s own words: ${who} ${d.said.what}. Say once, briefly, that you will go by ${who}'s hours from now on (Settings, You, About you, Your day can change them).`;
  return out;
}

// ------------------------------------------------------------------ T151: defaults that follow their day
//
// Only defaults move. Each caller passes what is saved and its old default; a time the person picked
// stays exactly as picked. With no day set, every function here returns null (the clock defaults stay).

/** The awake stretches around weekday `wd`, in minutes from that day's midnight (sleep to sleep). */
function awakeGaps(week: DayPlan[], wd: number): { start: number; end: number }[] {
  const sleeps: { start: number; end: number }[] = [];
  for (let k = -2; k <= 2; k++) {
    const w = week[(((wd + k) % 7) + 7) % 7]?.sleep;
    if (!w) continue;
    const s = k * 1440 + mins(w.from);
    sleeps.push({ start: s, end: s + ((mins(w.to) - mins(w.from) + 1440) % 1440 || 1440) });
  }
  sleeps.sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  for (let i = 0; i + 1 < sleeps.length; i++) {
    const start = sleeps[i].end;
    const end = Math.min(sleeps[i + 1].start, start + 20 * 60);
    if (end > start) out.push({ start, end });
  }
  return out;
}

/**
 * Their waking day that starts on weekday `wd`: when they get up and when they go to bed, in minutes
 * from that day's midnight (bed may be past 1440: a night worker's bedtime is the next morning).
 */
export function wakingDayOn(s: SettingsLike, wd: number): { wake: number; bed: number } | null {
  const d = myDayOf(s);
  if (!d) return null;
  const g = awakeGaps(d.week, wd)
    .filter((x) => x.start >= 0 && x.start < 1440)
    .sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  return g ? { wake: g.start, bed: g.end } : null;
}

/** The usual waking day on school and work days (Monday to Friday, the middle value of each). */
function usualDay(s: SettingsLike): { wake: number; bed: number } | null {
  const days = [1, 2, 3, 4, 5].map((wd) => wakingDayOn(s, wd)).filter((x): x is { wake: number; bed: number } => Boolean(x));
  if (!days.length) return null;
  const mid = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  return { wake: mid(days.map((x) => x.wake)), bed: mid(days.map((x) => x.bed)) };
}

/**
 * "This morning", "this afternoon", "this evening" and "tonight" in their day: two hours after they got
 * up, eight hours after, and three hours before bed, in the waking stretch they are in (the next one
 * while they sleep). Up at 7 and in bed at 11, that is 9:00, 15:00 and 20:00, the clock's own words.
 */
export function dayWordTimes(s: SettingsLike, now: Date): { morning: Date; afternoon: Date; evening: Date } | null {
  const d = myDayOf(s);
  if (!d) return null;
  const p = zonedParts(now, s.timeZone);
  const t = p.h * 60 + p.mi;
  const gaps = awakeGaps(d.week, p.wd);
  const g = gaps.find((x) => x.start <= t && t < x.end) ?? gaps.filter((x) => x.start > t).sort((a, b) => a.start - b.start)[0];
  if (!g) return null;
  const base = Math.floor(now.getTime() / 60_000) * 60_000 - t * 60_000;
  const at = (m: number) => new Date(base + m * 60_000);
  return { morning: at(g.start + 120), afternoon: at(g.start + 480), evening: at(Math.max(g.start + 120, g.end - 180)) };
}

/**
 * Her own follow-ups on the day of something he mentioned (src/agenda.ts): a reminder three hours after
 * he gets up and "how did it go" four hours before bed (10:00 and 19:00 in an ordinary day). Minutes
 * from that date's midnight (may run into the next date), or null without a day.
 */
export function followUpMinute(s: SettingsLike, wd: number, kind: 'remind' | 'ask'): number | null {
  const w = wakingDayOn(s, wd);
  if (!w) return null;
  return kind === 'remind' ? w.wake + 180 : Math.max(w.wake + 180, w.bed - 240);
}

/**
 * A weekly evening slot left at its default (the weekly review at 18:00, her week at 17:00): `beforeBed`
 * minutes before their bedtime on that weekday when that is still the same date, else two hours after they
 * get up (a night worker's "evening" is the next morning). `saved` stays when it isn't the default or
 * `picked` says the person chose it.
 */
export function weeklyTimeFor(s: SettingsLike, saved: string, dflt: string, wd: number, beforeBed: number, picked?: boolean): string {
  if (picked || saved !== dflt) return saved;
  const w = wakingDayOn(s, wd);
  if (!w) return saved;
  const m = w.bed - beforeBed;
  return hm(m < 1440 && m > w.wake ? m : w.wake + 120);
}

/**
 * A child's band bedtime (src/family.ts) in a household that gets up earlier or later than 7: moved with
 * the parent's usual wake time, at most an hour, in quarter hours. A parent on evenings or nights (up more
 * than three hours off) moves nothing: the children keep school hours.
 */
export function kidBedtimeFor(s: SettingsLike, dflt: Span): Span {
  const u = usualDay(s);
  if (!u) return dflt;
  const raw = (((u.wake - 7 * 60) % 1440) + 1440 + 720) % 1440 - 720;
  if (Math.abs(raw) > 180) return dflt;
  const shift = Math.round(Math.max(-60, Math.min(60, raw)) / 15) * 15;
  return shift ? { from: hm(mins(dflt.from) + shift), to: hm(mins(dflt.to) + shift) } : dflt;
}

/**
 * The family screen's night dimming (default 21:00 to 06:30): two hours before the parent's usual bedtime
 * to half an hour before they get up, when they sleep at night (bed between 20:00 and 3:00). A parent who
 * sleeps in the day keeps the default: the rest of the house is up then.
 */
export function screenDimFor(s: SettingsLike): Span | null {
  const u = usualDay(s);
  if (!u) return null;
  const bed = u.bed % 1440;
  if (!(bed >= 20 * 60 || bed < 3 * 60)) return null;
  return { from: hm(u.bed - 120), to: hm(u.wake - 30) };
}

// ------------------------------------------------------------------ learning from what they say

export interface DayHeard { preset?: Exclude<DayPreset, 'custom'>; work?: Span; sleep?: Partial<Span>; days?: number[]; what: string }

const NOT = /\b(?:don'?t|do not|doesn'?t|didn'?t|never|no longer|not anymore|used to|won'?t|will|i'?ll|might|maybe|if|would|should|could|next week|last week|tonight only|once)\b/;
const T = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?';
const RANGE = `(?:from\\s+)?${T}\\s*(?:to|till|until|through|-|–)\\s*${T}`;
const DAYNAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY = '(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*';

/** One time from regex groups; `pm` decides when no am/pm was said (undefined: 24-hour or unclear). */
function timeOf(h: string | undefined, m: string | undefined, ap: string | undefined): { min: number; sure: boolean } | null {
  if (h === undefined) return null;
  let hh = Number(h);
  const mm = m ? Number(m) : 0;
  if (hh > 23 || mm > 59) return null;
  const a = ap?.[0];
  if (a === 'p' && hh < 12) hh += 12;
  if (a === 'a' && hh === 12) hh = 0;
  return { min: hh * 60 + mm, sure: Boolean(a) || hh > 12 || hh === 0 || Boolean(m && Number(h) >= 13) };
}
/** A range like "10pm to 6am" or "22:00-06:00"; an unsaid am/pm is picked so the span is 4 to 14 hours. */
function rangeOf(g: (string | undefined)[], maxH = 14): Span | null {
  return rangeFrom(timeOf(g[0], g[1], g[2]), timeOf(g[3], g[4], g[5]), maxH);
}
type T12 = { min: number; sure: boolean } | null;
function rangeFrom(a: T12, b: T12, maxH: number): Span | null {
  if (!a || !b || (!a.sure && !b.sure)) return null;
  const len = (x: number, y: number) => (y - x + 1440) % 1440;
  const opts = (t: { min: number; sure: boolean }) => (t.sure ? [t.min] : [t.min, (t.min + 720) % 1440]);
  for (const x of opts(a)) for (const y of opts(b)) if (len(x, y) >= 240 && len(x, y) <= maxH * 60) return { from: hm(x), to: hm(y) };
  return null;
}
function daysOf(c: string): number[] | undefined {
  if (/\bweekends?\b/.test(c)) return [0, 6];
  if (/\bweekdays\b|\bmonday (?:to|through|-) friday\b/.test(c)) return undefined; // the preset's usual days
  const r = new RegExp(`\\b${DAY}\\s*(?:to|through|thru|-|–)\\s*${DAY}\\b`).exec(c);
  if (!r) return undefined;
  const a = DAYNAMES.findIndex((d) => d.startsWith(r[1]));
  const b = DAYNAMES.findIndex((d) => d.startsWith(r[2]));
  if (a < 0 || b < 0) return undefined;
  const out: number[] = [];
  for (let i = a; ; i = (i + 1) % 7) {
    out.push(i);
    if (i === b || out.length > 7) break;
  }
  return out;
}

// ---- T81: the same in Spanish, French, German, Brazilian Portuguese and Italian.
// Only first-person verbs count ("trabajo de noche", not "mi hermano trabaja de noche"); "trabajo",
// "trabalho" and "lavoro" after a determiner are the noun ("mi trabajo de noche"), not the verb. The same
// exclusions as in English: questions, negations, past, future, maybes, one-offs and reported speech.
const W = (src: string) => new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${src})(?![\p{L}\p{N}_])`, 'u');
const NOT_OTHER = W([
  // negations
  String.raw`no (?:trabajo|curro|hago|tengo|estoy|soy|duermo|me|entro)|ya no|nunca|jamás|ne|jamais|nicht|nie|niemals|kein(?:e|en)?|não|já não|non`,
  // past
  String.raw`solía|solia|antes|trabajaba|trabajé|curraba|hacía|hice|dormía|tenía|estaba|estuve|ayer|anoche|la semana pasada|el mes pasado|travaillais|travaillé|autrefois|faisais|dormais|étais|hier|la semaine dernière|le mois dernier|arbeitete|gearbeitet|früher|damals|gestern|letzte woche|letzten monat|war|hatte|trabalhava|trabalhei|costumava|fazia|dormia|estava|ontem|semana passada|mês passado|lavoravo|lavorato|facevo|dormivo|ero|ieri|la settimana scorsa|il mese scorso`,
  // future, wishes, maybes and one-offs ("tomorrow", "tonight", "this week")
  String.raw`voy a(?! (?:dormir|la cama))|vas a|va a|trabajaré|haré|tendré|empezaré|quizás|quizá|tal vez|a lo mejor|puede que|podría|debería|me gustaría|esta noche|esta semana|hoy|la semana que viene|la próxima semana|el próximo mes|(?<!(?:la|las|de|por) )mañana|je vais(?! (?:me coucher|dormir|au lit))|travaillerai|ferai|peut-être|ce soir|cette nuit|cette semaine|la semaine prochaine|demain|aujourd'hui|pourrais|devrais|aimerais|werde|vielleicht|heute|diese woche|nächste woche|morgen|könnte|sollte|möchte|würde|vou(?! (?:dormir|deitar|para a cama))|trabalharei|farei|talvez|hoje|esta noite|essa semana|semana que vem|próxima semana|amanhã|poderia|deveria|gostaria|lavorerò|farò|andrò|forse|magari|stasera|stanotte|oggi|questa settimana|la prossima settimana|settimana prossima|domani|potrei|dovrei|vorrei|se`,
  // someone else's words
  String.raw`dice|dijo|dicen|cree|piensa|según|dit|disent|pense|croit|selon|sagt|sagte|meint|glaubt|denkt|laut|diz|disse|dizem|acha|dicono|detto|crede|secondo`,
].join('|'));
/** "Je n'ai pas…", "je ne travaille plus…": the elided French negation. */
const NOT_ELIDED = /(?:^|\s)n'/u;
const ADV = String.raw`(?: (?:siempre|normalmente|habitualmente|ahora|toujours|normalement|d'habitude|actuellement|immer|meistens|normalerweise|zurzeit|gerade|momentan|nur|sempre|agora|atualmente|di solito|solitamente|ora|adesso))?`;
/** The verb, not the noun: "trabajo de noche" but not "mi trabajo de noche". */
const VERB = String.raw`(?<!(?:mi|tu|su|el|un|este|ese|del|al|meu|teu|seu|o|um|do|no|ao|nosso|mio|tuo|suo|il|nel|questo|quel)\s)`;
const ES_W = String.raw`${VERB}(?:yo )?(?:trabajo|curro)${ADV}`;
const FR_W = String.raw`je (?:travaille|bosse)${ADV}`;
// German puts more before the time word ("ich arbeite am Wochenende nachts").
const DE_W = String.raw`(?:ich arbeite|arbeite ich)(?: [\p{L}]+){0,2}?`;
const PT_W = String.raw`${VERB}(?:eu )?trabalho${ADV}`;
const IT_W = String.raw`${VERB}(?:io )?lavoro${ADV}`;
const NIGHT_OTHER = W([
  String.raw`${ES_W} (?:de noche|por las? noches?|en (?:el )?turno (?:de noche|nocturno)|en horario nocturno|de madrugada)|(?:hago|tengo) (?:el )?(?:turno de noche|turno nocturno|noches)|estoy en el turno de noche|soy (?:enfermer[oa]|vigilante|guardia|camarer[oa]|conductora?) (?:de noche|nocturn[oa]|del turno de noche)`,
  String.raw`${FR_W} (?:de nuit|la nuit|en nuit|en horaires? de nuit|en équipe de nuit|en poste de nuit)|je fais (?:les|des) nuits|je suis (?:de nuit|en poste de nuit|en équipe de nuit|veilleur de nuit|veilleuse de nuit|infirmière de nuit|infirmier de nuit)`,
  String.raw`${DE_W} (?:nachts|in der nacht|in der nachtschicht|nachtschicht|im nachtdienst)|ich (?:habe|mache|schiebe)${ADV} (?:nachtschicht(?:en)?|nachtdienst(?:e)?)|ich bin${ADV} (?:im nachtdienst|in der nachtschicht|nachtschwester|nachtwächter(?:in)?|nachtarbeiter(?:in)?)|nachts arbeite ich`,
  String.raw`${PT_W} (?:à noite|a noite|de noite|durante a noite|de madrugada|no turno da noite|no turno noturno|no período noturno)|faço (?:o )?(?:turno da noite|turno noturno|plantão noturno|plantões noturnos|noites)|estou no turno da noite|sou (?:enfermeir[oa]|vigia|segurança|porteir[oa]) (?:da noite|noturn[oa]|do turno da noite)`,
  String.raw`${IT_W} (?:di notte|la notte|nel turno di notte|nei turni di notte|sul turno di notte|a turni di notte|nel turno notturno)|faccio (?:il turno di notte|i turni di notte|le notti|il notturno)|sono (?:di turno di notte|nel turno di notte|infermier[ae] (?:di notte|notturn[oa])|guardia notturna|guardiano notturno)`,
].join('|'));
const EVENING_OTHER = W([
  String.raw`${ES_W} (?:de tarde|por las tardes|por la tarde|en (?:el )?turno (?:de tarde|vespertino))|(?:hago|tengo) (?:el )?turno de tarde|estoy en el turno de tarde`,
  String.raw`${FR_W} (?:le soir|en soirée|de soirée|l'après-midi|d'après-midi|en équipe d'après-midi)|je fais les soirs|je suis (?:d'après-midi|du soir)`,
  String.raw`${DE_W} (?:abends|in der spätschicht|spätschicht|im spätdienst)|ich (?:habe|mache)${ADV} (?:spätschicht(?:en)?|spätdienst(?:e)?)|ich bin${ADV} in der spätschicht`,
  String.raw`${PT_W} (?:à tarde|de tarde|no turno da tarde|no período da tarde|no turno vespertino)|faço (?:o )?turno da tarde|estou no turno da tarde`,
  String.raw`${IT_W} (?:di sera|la sera|il pomeriggio|di pomeriggio|nel turno (?:del pomeriggio|serale|di sera))|faccio (?:il )?turno (?:del pomeriggio|serale|di sera)`,
].join('|'));
const DAY_OTHER = W([
  String.raw`${ES_W} (?:de día|por el día|durante el día|por las mañanas|por la mañana|de mañana|en (?:el )?turno de (?:mañana|día)|en horario de oficina)|(?:hago|tengo) (?:el )?turno de mañana`,
  String.raw`${FR_W} (?:de jour|la journée|en journée|le matin|en horaires de bureau)|je suis du matin`,
  String.raw`${DE_W} (?:tagsüber|am tag|in der frühschicht|frühschicht|in der tagschicht|im frühdienst)|ich (?:habe|mache)${ADV} (?:frühschicht(?:en)?|frühdienst(?:e)?|tagschicht(?:en)?)`,
  String.raw`${PT_W} (?:de dia|durante o dia|de manhã|pela manhã|no turno da manhã|no turno do dia|em horário comercial)|faço (?:o )?turno da manhã`,
  String.raw`${IT_W} (?:di giorno|di mattina|la mattina|il mattino|nel turno (?:di giorno|del mattino|di mattina))|faccio (?:il )?turno (?:del mattino|di mattina|di giorno)`,
].join('|'));
const SLEEP_DAY_OTHER = W(String.raw`duermo${ADV} (?:de día|durante el día|por el día|por las mañanas)|je dors${ADV} (?:le jour|la journée|pendant la journée|de jour|en journée)|ich schlafe${ADV} (?:tagsüber|am tag|am tage)|(?:eu )?durmo${ADV} (?:de dia|durante o dia)|(?:io )?dormo${ADV} (?:di giorno|durante il giorno)`);

// A time: "23", "23:30", "23h30", "23 h", "7 Uhr", "11 pm", "11 de la noche", "7h du matin", "10 Uhr abends".
const AP_OTHER = String.raw`a\.?m\.?|p\.?m\.?|de la (?:mañana|madrugada|tarde|noche)|du (?:matin|soir)|de l'après-midi|de la nuit|(?:in der )?(?:früh|morgens|vormittags|nachmittags|abends|nachts)|da (?:manhã|madrugada|tarde|noite)|di (?:mattina|sera|notte|pomeriggio)|del (?:mattino|pomeriggio)|della (?:mattina|sera|notte)`;
const TO = String.raw`(\d{1,2})(?:[:.h]\s?(\d{2}))?\s*(?:(h|hs|uhr)(?![\p{L}]))?\.?\s*(${AP_OTHER})?`;
const ART = String.raw`(?:(?:las?|les|le|um|as|os)\s+)?`;
const RANGE_OTHER = String.raw`(?:(?:from|de|desde|von|das|dalle|dès|entre|zwischen|tra|fra)\s+${ART})?${TO}\s*(?:a|à|á|às|ás|as|al|alle|ao|hasta|bis|y|e|et|und|-|–)\s*${ART}${TO}`;
function timeOther(h: string | undefined, m: string | undefined, suf: string | undefined, word: string | undefined): T12 {
  if (h === undefined) return null;
  let hh = Number(h);
  const mm = m ? Number(m) : 0;
  if (hh > 23 || mm > 59) return null;
  if (word) {
    const w = word.replace(/^in der /, '');
    if (/^[ap]\.?m/.test(w)) return timeOf(h, m, w);
    const night = /noche|nuit|nachts|noite|notte/.test(w);
    const early = /mañana|madrugada|matin|früh|morgens|vormittags|manhã|mattin/.test(w);
    if (night) hh = hh === 12 ? 0 : hh >= 6 && hh < 12 ? hh + 12 : hh;
    else if (!early && hh < 12) hh += 12;
    else if (early && hh === 12) hh = 0;
    return { min: hh * 60 + mm, sure: true };
  }
  // "23h" / "7h" is how French and Portuguese write the 24-hour clock.
  return { min: hh * 60 + mm, sure: hh > 12 || hh === 0 || suf === 'h' || suf === 'hs' };
}
const rangeOther = (g: (string | undefined)[], maxH = 14): Span | null => rangeFrom(timeOther(g[0], g[1], g[2], g[3]), timeOther(g[4], g[5], g[6], g[7]), maxH);
const FILL = String.raw`(?:\s+[\p{L}']+){0,3}?\s+`;
const WORK_LEAD = [
  String.raw`${VERB}(?:yo )?(?:trabajo|curro)|mi (?:turno|horario|jornada) (?:es|va)|(?:tengo|hago) (?:turno|guardia)`,
  String.raw`je (?:travaille|bosse)|mon (?:service|poste|horaire|équipe) (?:est|va)|mes horaires sont|je suis (?:de service|au travail|en poste)`,
  String.raw`ich arbeite|arbeite ich|meine schicht (?:ist|geht|dauert|läuft)|mein dienst (?:ist|geht)|ich habe (?:schicht|dienst)`,
  String.raw`${VERB}(?:eu )?trabalho|(?:o )?meu (?:turno|horário|plantão|expediente) (?:é|vai)|faço (?:turno|plantão)|estou de plantão`,
  String.raw`${VERB}(?:io )?lavoro|il mio (?:turno|orario) (?:è|va)|faccio (?:il )?turno|sono di turno`,
].join('|');
const WORK_RANGE_OTHER = W(String.raw`(?:${WORK_LEAD})${FILL}${RANGE_OTHER}`);
const AT = String.raw`(?:a las?|sobre las?|hacia las?|como a las?|à|vers|aux alentours de|um|gegen|às|as|lá pelas|por volta das|alle|verso le|intorno alle)`;
const START_END_OTHER = W(String.raw`(?:entro|empiezo|comienzo|je commence|ich fange|ich beginne|começo|inizio|attacco)(?:\s+(?:a trabajar|à trabalhar|a trabalhar|a lavorare|le travail|mon service|mon poste|meine schicht))?\s+${AT}\s+${TO}(?:\s*an)?\s*(?:,|y|e|et|und)\s*(?:je\s+|ich\s+)?(?:salgo|termino|acabo|finis|termine|sors|höre|bin|saio|esco|finisco|stacco)\s+${AT}\s+${TO}`);
const SLEEP_RANGE_OTHER = W(String.raw`(?:duermo|je dors|ich schlafe|(?:eu )?durmo|(?:io )?dormo)${ADV}\s+${RANGE_OTHER}`);
const BED_OTHER = W(String.raw`(?:me (?:acuesto|voy a (?:la cama|dormir))|(?:suelo|normalmente) acostarme|je (?:me couche|vais (?:me coucher|dormir|au lit))|(?:eu )?(?:vou (?:dormir|deitar|para a cama)|me deito|deito)|vado (?:a letto|a dormire)|mi corico|mi addormento)${ADV}\s+${AT}\s+${TO}|ich gehe(?: \S+){0,2}? (?:um|gegen)\s+${TO}\s*(?:ins bett|schlafen)`);
const UP_OTHER = W(String.raw`(?:me (?:levanto|despierto)|je (?:me lève|me réveille)|(?:eu )?(?:acordo|levanto|me levanto)|mi (?:sveglio|alzo))${ADV}\s+${AT}\s+${TO}|(?:ich stehe|ich wache)(?: \S+){0,2}? (?:um|gegen)\s+${TO}\s*auf`);
const DAYS_OTHER = [
  ['domingo', 'dimanche', 'sonntag', 'domenica'],
  ['lunes', 'lundi', 'montag', 'segunda', 'lunedì'],
  ['martes', 'mardi', 'dienstag', 'terça', 'martedì'],
  ['miércoles', 'mercredi', 'mittwoch', 'quarta', 'mercoledì'],
  ['jueves', 'jeudi', 'donnerstag', 'quinta', 'giovedì'],
  ['viernes', 'vendredi', 'freitag', 'sexta', 'venerdì'],
  ['sábado', 'samedi', 'samstag', 'sonnabend', 'sabato'],
];
const DNAME = `(${DAYS_OTHER.flat().join('|')})(?:-feira|s)?`;
const DAY_RANGE_OTHER = W(String.raw`(?:(?:de|du|von|dalla|dal|da|desde)\s+)?${DNAME}\s+(?:a|al|au|bis|à|até|alla|al)\s+(?:la\s+)?${DNAME}`);
const WEEKEND_OTHER = W(String.raw`fines? de semana|(?:le|les) week-?ends?|am wochenende|an wochenenden|wochenends|(?:nos )?fins? de semana|(?:nel|il|i) fine settimana`);
function daysOther(c: string): number[] | undefined {
  if (WEEKEND_OTHER.test(c)) return [0, 6];
  const r = DAY_RANGE_OTHER.exec(c);
  if (!r) return undefined;
  const a = DAYS_OTHER.findIndex((d) => d.includes(r[1]));
  const b = DAYS_OTHER.findIndex((d) => d.includes(r[2]));
  if (a < 0 || b < 0 || (a === 1 && b === 5)) return undefined; // Monday to Friday: the preset's usual days
  const out: number[] = [];
  for (let i = a; ; i = (i + 1) % 7) {
    out.push(i);
    if (i === b || out.length > 7) break;
  }
  return out;
}

/** One clause in another language: what it says about their hours (empty when nothing or excluded). */
function hearOther(c: string, prev: DayHeard | null): (Partial<DayHeard> & { what: string })[] {
  if (c.includes('¿') || NOT_OTHER.test(c) || NOT_ELIDED.test(c)) return [];
  const out: (Partial<DayHeard> & { what: string })[] = [];
  const days = daysOther(c);
  const dd = days ? { days } : {};
  if (NIGHT_OTHER.test(c)) out.push({ preset: 'night', ...dd, what: 'works nights' });
  else if (EVENING_OTHER.test(c)) out.push({ preset: 'evening', ...dd, what: 'works evenings' });
  else if (DAY_OTHER.test(c)) out.push({ preset: 'day', ...dd, what: 'works days' });
  const w = WORK_RANGE_OTHER.exec(c) ?? START_END_OTHER.exec(c);
  const r = w && rangeOther(w.slice(1, 9));
  if (r) out.push({ work: r, ...dd, what: `works ${clock12(r.from)} to ${clock12(r.to)}` });
  if (SLEEP_DAY_OTHER.test(c) && !prev?.preset && !out.some((x) => x.preset)) out.push({ preset: 'night', what: 'sleeps during the day' });
  const s = SLEEP_RANGE_OTHER.exec(c);
  const sr = s && rangeOther(s.slice(1, 9), 12);
  if (sr) out.push({ sleep: sr, what: `sleeps ${clock12(sr.from)} to ${clock12(sr.to)}` });
  let sleep: Partial<Span> | undefined = prev?.sleep;
  const one = (m: RegExpExecArray | null): T12 => {
    if (!m) return null;
    const i = m.findIndex((x, k) => k > 0 && x !== undefined);
    return i < 0 ? null : timeOther(m[i], m[i + 1], m[i + 2], m[i + 3]);
  };
  const bt = one(BED_OTHER.exec(c));
  if (bt?.sure) {
    sleep = { ...sleep, from: hm(bt.min) };
    out.push({ sleep, what: `goes to bed around ${clock12(hm(bt.min))}` });
  }
  const ut = one(UP_OTHER.exec(c));
  if (ut?.sure) {
    sleep = { ...sleep, to: hm(ut.min) };
    out.push({ sleep, what: `gets up around ${clock12(hm(ut.min))}` });
  }
  return out;
}

/** The person's plain statement of their hours in one message, or null (questions, maybes and reported speech never count). */
export function hearDay(text: string): DayHeard | null {
  if (!text || text.length > 4000) return null;
  const clauses = attributableClauses(text.replace(/[’‘]/g, "'")).map((c) => c.text.toLowerCase().replace(/[’‘]/g, "'"));
  let out: DayHeard | null = null;
  const add = (x: Partial<DayHeard> & { what: string }) => {
    out = { ...(out ?? {}), ...x, what: out ? `${out.what}; ${x.what}` : x.what } as DayHeard;
  };
  for (const c of clauses) {
    if (NOT.test(c)) continue;
    const days = daysOf(c);
    const me = "(?:i|i'm|i am|im)";
    if (new RegExp(`\\b(?:i (?:work|do)|${me} (?:working|on|doing)) (?:the )?(?:nights|night shifts?|overnights?|overnight shifts?|graveyard(?: shifts?)?|third shift|nightshift)\\b|\\b${me} (?:a )?night(?: shift|shift)? (?:worker|nurse|guard|driver)\\b|\\bi work (?:at|during the) night\\b`).test(c)) add({ preset: 'night', ...(days ? { days } : {}), what: 'works nights' });
    else if (new RegExp(`\\b(?:i (?:work|do)|${me} (?:working|on)) (?:the )?(?:evenings|evening shifts?|second shift|swing shifts?|lates)\\b`).test(c)) add({ preset: 'evening', ...(days ? { days } : {}), what: 'works evenings' });
    else if (new RegExp(`\\b(?:i (?:work|do)|${me} (?:working|on)) (?:the )?(?:days|day shifts?|first shift|nine to five|9 to 5|9-5)\\b`).test(c)) add({ preset: 'day', ...(days ? { days } : {}), what: 'works days' });
    const w = new RegExp(`\\b(?:i work|i'm working|i am working|my shifts? (?:is|are|runs?|goes)|${me} on shift|i'm at work|i am at work)\\s+${RANGE}`).exec(c);
    if (w) {
      const r = rangeOf(w.slice(1, 7));
      if (r) add({ work: r, ...(days ? { days } : {}), what: `works ${clock12(r.from)} to ${clock12(r.to)}` });
    }
    if (/\bi (?:sleep|go to (?:bed|sleep)) (?:during|in) the day(?:time)?\b|\bi sleep days\b/.test(c) && !(out as DayHeard | null)?.preset) add({ preset: 'night', what: 'sleeps during the day' });
    const s = new RegExp(`\\bi (?:sleep|am asleep|'m asleep)\\s+${RANGE}`).exec(c);
    if (s) {
      const r = rangeOf(s.slice(1, 7), 12);
      if (r) add({ sleep: r, what: `sleeps ${clock12(r.from)} to ${clock12(r.to)}` });
    }
    const bed = new RegExp(`\\bi (?:usually |normally )?(?:go to (?:bed|sleep)|fall asleep|crash) (?:at|around|about) ${T}`).exec(c);
    const bt = bed && timeOf(bed[1], bed[2], bed[3]);
    if (bt?.sure) add({ sleep: { ...(out as DayHeard | null)?.sleep, from: hm(bt.min) }, what: `goes to bed around ${clock12(hm(bt.min))}` });
    const up = new RegExp(`\\bi (?:usually |normally )?(?:wake up|get up|wake) (?:at|around|about) ${T}`).exec(c);
    const ut = up && timeOf(up[1], up[2], up[3]);
    if (ut?.sure) add({ sleep: { ...(out as DayHeard | null)?.sleep, to: hm(ut.min) }, what: `gets up around ${clock12(hm(ut.min))}` });
    for (const x of hearOther(c, out)) add(x);
  }
  return out;
}

/** What they said, merged into the day they have (a preset, or their own hours on top of it). */
export function applyHeard(cur: MyDay | null, h: DayHeard, at: Date, messageId: number): MyDay {
  const basePreset = h.preset ?? (cur ? undefined : h.work ? (kindFromWork(h.work) as Exclude<DayPreset, 'custom'>) : 'day');
  let week: DayPlan[] = basePreset ? presetWeek(basePreset, h.days) : cur!.week.map((d) => ({ work: d.work && { ...d.work }, sleep: d.sleep && { ...d.sleep } }));
  let preset: DayPreset = basePreset ?? cur!.preset as DayPreset;
  if (h.work) {
    const on = h.days ?? (week.some((d) => d.work) ? week.map((d, i) => (d.work ? i : -1)).filter((i) => i >= 0) : WEEKDAYS);
    week = week.map((d, i) => ({ ...d, work: on.includes(i) ? { ...h.work! } : d.work && !h.days ? null : d.work }));
    preset = 'custom';
    // Night work with no sleep said: sleep starts two hours after the shift.
    if (!h.sleep && !h.preset) {
      const end = mins(h.work.to);
      if (kindFromWork(h.work) === 'night') week = week.map((d) => ({ ...d, sleep: { from: hm(end + 120), to: hm(end + 600) } }));
    }
  }
  if (h.sleep) {
    week = week.map((d) => {
      const cs = d.sleep ?? { from: '23:00', to: '07:00' };
      const from = h.sleep!.from ?? (h.sleep!.to ? hm(mins(h.sleep!.to) - ((mins(cs.to) - mins(cs.from) + 1440) % 1440 || 480)) : cs.from);
      const to = h.sleep!.to ?? hm(mins(from) + ((mins(cs.to) - mins(cs.from) + 1440) % 1440 || 480));
      return { ...d, sleep: { from, to } };
    });
    preset = 'custom';
  }
  return { preset, week, quietFollowsSleep: cur?.quietFollowsSleep ?? true, learn: true, source: 'said', said: { messageId, at: at.toISOString(), what: h.what }, updatedAt: at.toISOString() };
}
function kindFromWork(w: Span): 'day' | 'evening' | 'night' {
  const s = mins(w.from);
  return s >= 19 * 60 || s < 4 * 60 ? 'night' : s >= 13 * 60 ? 'evening' : 'day';
}

/**
 * Learns from one of the person's own messages (the caller checked the conversation). Saves it into the
 * space's settings (outside the companion keys: every companion of the person goes by it). Returns the
 * new day, or null when nothing in the message was about their hours.
 */
export function learnDay(settings: { get(): SettingsLike; update(p: Record<string, unknown>): unknown }, text: string, messageId: number, now: Date): MyDay | null {
  const s = settings.get();
  if (!learnOn(s)) return null;
  const h = hearDay(text);
  if (!h) return null;
  const next = applyHeard(myDayOf(s), h, now, messageId);
  settings.update({ myDay: next });
  return next;
}
