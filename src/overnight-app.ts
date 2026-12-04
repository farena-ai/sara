// T212 P4: the server's overnight runs for one space (src/overnight.ts), made on first use and kept
// per database. The owner's only: a member's space, the demo and off-the-record apps have none.
import type { AppContext } from './chat.ts';
import { batchesFor } from './creating/batches.ts';
import { quietNow } from './life.ts';
import { Overnight, serverLoad } from './overnight.ts';

const RUNS = new WeakMap<object, Overnight>();

/** The overnight runs of this space (undefined for members, the demo and off the record). */
export function overnightFor(app: AppContext): Overnight | undefined {
  if (app.member || app.demo || app.offRecord || !app.store?.db) return undefined;
  let o = RUNS.get(app.store.db);
  if (!o) {
    o = new Overnight({
      db: app.store.db,
      now: () => app.now(),
      settings: () => app.settings.get(),
      ...(app.jobs ? { jobs: app.jobs } : {}),
      ...(app.usage ? { usage: app.usage } : {}),
      newConversation: (title, workspace) => app.store.createConversation({ title, workspace, mode: 'coding', titleSource: 'owner' }).id,
      quiet: (now) => quietNow(app, now),
      notify: (title, text, conv) => void app.push?.notifyOwner(title, text, conv, 'overnight-report').catch(() => undefined),
      load: serverLoad,
      batches: (since) => {
        try {
          return batchesFor(app)
            .list(30)
            .filter((b) => b.endedAt && b.endedAt >= since && ['done', 'stopped'].includes(b.status))
            .map((b) => ({ title: b.prompt.slice(0, 80) || `#${b.id}`, status: b.status, made: b.made, count: b.count, usd: b.spentUsd, note: b.note }));
        } catch {
          return [];
        }
      },
    });
    RUNS.set(app.store.db, o);
  }
  return o;
}

/** The reminder tick's job: only spaces that ever made a run (no table, nothing to do). */
export function overnightTick(app: AppContext, now: Date): void {
  if (!app.store?.db || app.member || app.demo) return;
  if (!RUNS.has(app.store.db) && !app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'overnight_runs'").get()) return;
  overnightFor(app)?.tick(now);
}
