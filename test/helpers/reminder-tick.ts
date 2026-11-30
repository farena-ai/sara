// T183 (D4): "X rides the reminder tick", checked by running the tick (src/reminders.ts) instead of
// matching `this.#app.X?.due(now)` in its source text.
import { ReminderScheduler } from '../../src/reminders.ts';
import { makeApp, tempDir } from '../helpers.ts';

/**
 * Runs one reminder tick on a test app whose `key` (app.crews, app.travel, …) is a stand-in, and
 * returns the times its `due` was called with. A job that rides the tick is called once, with the
 * app's clock (not the wall clock).
 */
export function dueCallsOnTick(key: string): { calls: Date[]; now: Date } {
  const { dir, cleanup } = tempDir();
  const now = new Date('2026-11-30T09:15:00Z');
  const app = makeApp(dir, { now });
  try {
    const calls: Date[] = [];
    (app as unknown as Record<string, unknown>)[key] = { due: (at: Date) => void calls.push(at) };
    new ReminderScheduler(app, app.planner!).tick();
    return { calls, now };
  } finally {
    app.store.close();
    cleanup();
  }
}
