// T179 (B8, BACKLOG "U1.1 eval script"): scripts/eval-real.ts runs throwaway in-process apps on temp
// data folders. On Windows a folder can't be deleted while a database file in it is still open, so
// every store a world opened is closed first (each on its own: one that fails doesn't keep the others
// open), then the folder is removed, with a few retries for files Windows releases a moment later.
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

type Closable = { close(): unknown };
const closable = (x: unknown): x is Closable => Boolean(x) && typeof (x as Closable).close === 'function';

/**
 * Closes what an eval app holds open: the stores a world adds (messages, shared boards, research,
 * any database kept on the app itself, `extra`), the main store last. Returns what failed to close.
 */
export function closeEvalApp(app: Record<string, unknown>, extra: Closable[] = []): string[] {
  const failed: string[] = [];
  const steps: [string, unknown][] = [
    ...extra.map((x, i): [string, unknown] => [`extra ${i + 1}`, x]),
    ['messages', app.messages],
    ['sharedBoards', (app.sharedBoards as { store?: unknown } | undefined)?.store],
    ['research', app.research],
    ...Object.entries(app).filter(([, v]) => v instanceof DatabaseSync),
    ['store', app.store],
  ];
  const done = new Set<unknown>();
  for (const [name, x] of steps) {
    if (!closable(x) || done.has(x)) continue;
    done.add(x);
    if (x instanceof DatabaseSync && !x.isOpen) continue;
    try {
      x.close();
    } catch (e) {
      // Already closed is fine; anything else is reported.
      if (!/not open|closed/i.test(String((e as Error).message))) failed.push(`${name}: ${(e as Error).message}`);
    }
  }
  return failed;
}

/** Removes a throwaway data folder; false (and the reason through `log`) when something still holds it. */
export function removeEvalDir(dir: string, log: (s: string) => void = () => undefined): boolean {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return true;
  } catch (e) {
    log(`left ${dir}: ${(e as Error).message}`);
    return false;
  }
}
