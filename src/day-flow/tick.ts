// T207 C: what Your day does on the reminders' tick (src/reminders.ts, no timer of its own): a focus
// block whose time is up ends and she asks what got done; do not disturb notes a busy calendar event
// (at most every five minutes, only when "Follow my calendar" is on) and, when it ends, sends one
// summary of what waited; the evening wrap-up goes out at its time. Only the main companion runs it
// (the person's day is shared by their companions, so it must not happen twice).
import type { AppContext } from '../chat.ts';
import { ownChat } from '../home-chat.ts';
import { en, trOwner } from '../i18n.ts';
import { identityOf } from '../persona.ts';
import { calendarEvents, hasCalendar } from '../today.ts';
import { dndNow, takeHeld, type CalBusy } from './dnd.ts';
import { focusDue } from './focus.ts';
import { dayFlowOf } from './settings.ts';
import { dayStore, dayStoreIfAny } from './store.ts';
import { wrapDue } from './wrap.ts';

const CAL_EVERY_MS = 5 * 60_000;
const inFlight = new WeakSet<object>();

export type BusyLookup = (app: AppContext, now: Date) => Promise<{ title: string; start: string; end?: string; allDay: boolean }[]>;
const lookup: BusyLookup = async (app, now) => (hasCalendar(app) ? calendarEvents(app, new Date(now.getTime() - 12 * 3_600_000), new Date(now.getTime() + 60 * 60_000), 25, 8000) : []);

/** The event going on now (timed, not all day), if any. */
export function busyNow(events: Awaited<ReturnType<BusyLookup>>, now: Date): { title: string; until: string } | undefined {
  const t = now.getTime();
  const e = events.find((x) => !x.allDay && x.end && Date.parse(x.start) <= t && Date.parse(x.end) > t);
  return e ? { title: e.title, until: new Date(e.end!).toISOString() } : undefined;
}

/** Looks at the calendar (when due) and notes the busy event for do not disturb. */
export async function refreshCalendarBusy(app: AppContext, now: Date = app.now(), look: BusyLookup = lookup, force = false): Promise<CalBusy | null> {
  const s = dayStore(app);
  const cur = s.get<CalBusy | null>('dnd.cal', null);
  if (!force && cur && now.getTime() - Date.parse(cur.checked) < CAL_EVERY_MS) return cur;
  let busy: { title: string; until: string } | undefined;
  try {
    busy = busyNow(await look(app, now), now);
  } catch {
    return cur;
  }
  // An event the person already turned do not disturb off for stays off (Settings: off means off).
  const off = busy && s.get<string | null>('dnd.calOff', null) === `${busy.title}|${busy.until}`;
  const next: CalBusy = busy && !off ? { until: busy.until, title: busy.title, checked: now.toISOString() } : { until: now.toISOString(), title: busy?.title ?? '', checked: now.toISOString() };
  s.set('dnd.cal', next);
  return next;
}

/**
 * Do not disturb moved from on to off (or the other way): one event for the open pages and, when it
 * ends with notices held, one summary in her own chat and one notification.
 */
export function dndSync(app: AppContext, now: Date = app.now()): { ended: boolean; held: number } {
  const s = dayStoreIfAny(app);
  if (!s) return { ended: false, held: 0 };
  const st = dndNow(app, now);
  const was = s.get<boolean>('dnd.was', false);
  if (was === st.on) return { ended: false, held: 0 };
  s.set('dnd.was', st.on);
  app.events?.publish({ type: 'day', what: 'dnd' });
  if (st.on) return { ended: false, held: 0 };
  const held = takeHeld(app);
  if (held.length && !app.demo) {
    const set = app.settings.get();
    const tr = (k: string, p?: Record<string, unknown>) => trOwner(k, set, p, identityOf(app.persona));
    const lines = held.slice(-20).map((h) => `- ${h.title}${h.text && h.text !== h.title ? `: ${h.text}` : ''}`);
    const more = held.length > 20 ? [tr(en('…and {n} more.'), { n: held.length - 20 })] : [];
    const text = [tr(held.length === 1 ? en('Do not disturb is off. One thing waited:') : en('Do not disturb is off. {n} things waited:'), { n: held.length }), ...lines, ...more].join('\n');
    const conv = ownChat(app);
    if (conv) {
      const msg = app.store.addMessage(conv.id, 'assistant', text, { dndSummary: held.length });
      app.events?.publish({ type: 'message', conversationId: conv.id, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: msg.meta }, reason: 'reminder' });
    }
    void app.push?.notifyOwner(tr(en('Do not disturb is off')), tr(held.length === 1 ? en('One thing waited for you.') : en('{n} things waited for you.'), { n: held.length }), conv?.id ?? '', 'dnd-summary').catch(() => undefined);
  }
  return { ended: true, held: held.length };
}

/** The tick (src/reminders.ts): everything above, each part on its own. */
export function dayTick(app: AppContext, now: Date = app.now(), o: { look?: BusyLookup } = {}): void {
  if (app.demo || (app.companionId && app.companionId !== 'main')) return;
  const set = dayFlowOf(app.settings.get());
  const s = dayStoreIfAny(app);
  if (s) focusDue(app, now);
  if (set.dnd.followCalendar && !inFlight.has(app)) {
    inFlight.add(app);
    void refreshCalendarBusy(app, now, o.look)
      .then(() => dndSync(app))
      .catch(() => undefined)
      .finally(() => inFlight.delete(app));
  }
  if (s) dndSync(app, now);
  if (set.wrap.on) wrapDue(app, now);
}
