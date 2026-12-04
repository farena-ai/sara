// T212 F: the work desk's part of the reminder tick (src/reminders.ts): reply drafts (when on), live
// sheets that are due, approved social posts whose time has come, and support mail. The owner's space
// only; a part that was never used costs one table lookup.
import type { AppContext } from '../chat.ts';
import { ownerDesk } from './common.ts';

let running = new WeakSet<object>();
const has = (app: AppContext, table: string) => Boolean(app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));

export async function workDeskTick(app: AppContext, now: Date): Promise<void> {
  if (!ownerDesk(app) || running.has(app)) return;
  running.add(app);
  try {
    if (has(app, 'social_posts')) await (await import('./social.ts')).socialFor(app).due(now);
    if (has(app, 'desk_sheets')) await (await import('./sheets.ts')).sheetsFor(app).due(now);
    if (has(app, 'iz_drafts')) await (await import('./inbox-zero.ts')).inboxZeroFor(app).due();
    if (has(app, 'support_desks')) await (await import('./support.ts')).supportFor(app).due();
  } finally {
    running.delete(app);
  }
}
/** Tests: forget a stuck round. */
export function resetWorkDeskTick(): void {
  running = new WeakSet<object>();
}
