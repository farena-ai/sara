// T144 (F8): file watches wake on file events. src/watch.ts stays a plain reader on the reminder
// scheduler's tick; this file is the only place with fs.watch and timers for it. One fs.watch per
// active local watch (the folder itself, or for a file the folder that holds it, so a rotated log is
// seen too). Events only make a check come sooner: a burst folds into one check after wakeDelayMs,
// and a watch is checked at most once per wakeGapMs however busy the file is. When fs.watch can't
// start or fails (network drives, some containers), nothing changes: the every-N-minutes check on
// the tick is the fallback.
import { watch as fsWatch, type FSWatcher } from 'node:fs';

export interface WakeTarget {
  id: number;
  /** The folder to watch. */
  dir: string;
  /** Only events for this name count (a file watch); null = any change in the folder. */
  leaf: string | null;
}

export class WatchWaker {
  readonly #wake: (id: number) => void;
  readonly #delayMs: number;
  readonly #gapMs: number;
  readonly #watchers = new Map<number, { key: string; w: FSWatcher }>();
  readonly #timers = new Map<number, NodeJS.Timeout>();
  readonly #wokeAt = new Map<number, number>();

  constructor(wake: (id: number) => void, o: { delayMs: number; gapMs: number }) {
    this.#wake = wake;
    this.#delayMs = o.delayMs;
    this.#gapMs = o.gapMs;
  }

  /** Makes the watched set exactly `targets` (new ones start, gone or moved ones close). */
  sync(targets: readonly WakeTarget[]): void {
    const want = new Map(targets.map((x) => [x.id, { ...x, key: `${x.dir}\n${x.leaf ?? ''}` }]));
    for (const [id, cur] of this.#watchers) {
      if (want.get(id)?.key === cur.key) continue;
      this.#drop(id);
    }
    for (const [id, x] of want) {
      if (this.#watchers.has(id)) continue;
      try {
        const w = fsWatch(x.dir, { persistent: false }, (_ev, name) => {
          if (x.leaf && name && String(name) !== x.leaf) return;
          this.#soon(id);
        });
        w.on('error', () => {
          if (this.#watchers.get(id)?.w === w) this.#drop(id);
          else w.close();
        });
        this.#watchers.set(id, { key: x.key, w });
      } catch {
        // No events here: the regular check is the fallback.
      }
    }
  }

  /** Watch ids that wake on events now. */
  ids(): number[] {
    return [...this.#watchers.keys()];
  }

  close(): void {
    for (const id of [...this.#watchers.keys()]) this.#drop(id);
  }

  #drop(id: number): void {
    this.#watchers.get(id)?.w.close();
    this.#watchers.delete(id);
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
  }

  #soon(id: number): void {
    if (this.#timers.has(id)) return;
    const since = Date.now() - (this.#wokeAt.get(id) ?? 0);
    const t = setTimeout(() => {
      this.#timers.delete(id);
      this.#wokeAt.set(id, Date.now());
      this.#wake(id);
    }, Math.max(this.#delayMs, this.#gapMs - since));
    t.unref?.();
    this.#timers.set(id, t);
  }
}
