// T207 B: shipping's part of the reminder tick (src/reminders.ts, every 15 seconds): the CI looks
// (each watched project at most every 15 minutes), the weekly package checks the owner turned on,
// and the uptime checks that are due. Nothing at all when nothing is set up; one round at a time.
import type { AppContext } from '../chat.ts';
import { checkProjectCi, ciDue } from './ci.ts';
import { packagesDue, weeklyPackages } from './packages.ts';
import { shipStore } from './store.ts';
import { uptimeTick } from './uptime.ts';

const busy = new WeakSet<object>();
const ROUND_MS = 60_000;
const lastRound = new WeakMap<object, number>();

export async function shippingTick(app: AppContext, now: Date): Promise<void> {
  if (app.member || busy.has(app.store)) return;
  // A cheap look first: at most one round a minute.
  const last = lastRound.get(app.store) ?? 0;
  if (now.getTime() - last < ROUND_MS && now.getTime() >= last) return;
  lastRound.set(app.store, now.getTime());
  busy.add(app.store);
  try {
    const st = shipStore(app);
    if (!st.projects().length && !st.monitors().length) return;
    for (const ws of ciDue(app, now)) await checkProjectCi(app, ws).catch((err) => console.warn(`shipping ci ${ws}: ${(err as Error).message}`));
    for (const ws of packagesDue(app, now)) {
      await weeklyPackages(app, ws).catch((err) => {
        // Tried this week: the next try is next week, not every minute.
        st.setState(ws, { packages: { ...st.state(ws).packages, lastCheck: now.toISOString() } });
        console.warn(`shipping packages ${ws}: ${(err as Error).message}`);
      });
    }
    await uptimeTick(app, now);
  } finally {
    busy.delete(app.store);
  }
}

/** Tests: forget the last round's time. */
export function resetShippingTick(app: AppContext): void {
  lastRound.delete(app.store);
}
