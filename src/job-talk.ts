// G4: jobs she can talk to. Numbered output lines for job_status `since` (only what is new), and the
// last line of defence that ends running jobs' processes when Sara's own process exits (a kept
// watcher or dev server never outlives Sara; a normal stop goes through JobManager.stopAll first).
import { spawn } from 'node:child_process';

const KEEP_LINES = 2000;
const LINE_MAX = 4000;

/** A job's output as numbered lines (1, 2, 3, …); the newest KEEP_LINES are kept. */
export class JobLines {
  readonly #redact: (t: string) => string;
  #lines: string[] = [];
  /** How many complete lines there have been (the number of the newest one). */
  #total = 0;
  #partial = '';

  constructor(redact: (t: string) => string) {
    this.#redact = redact;
  }

  get total(): number {
    return this.#total;
  }

  push(text: string): void {
    const parts = (this.#partial + text).split('\n');
    this.#partial = parts.pop() ?? '';
    // One endless line (a progress bar without newlines) is cut into pieces, not held forever.
    while (this.#partial.length > LINE_MAX) {
      parts.push(this.#partial.slice(0, LINE_MAX));
      this.#partial = this.#partial.slice(LINE_MAX);
    }
    for (const p of parts) this.#add(p);
  }

  /** The job has ended: a last line without a newline counts too. */
  end(): void {
    if (this.#partial) this.#add(this.#partial);
    this.#partial = '';
  }

  #add(line: string): void {
    this.#lines.push(this.#redact(line.replace(/\r$/, '').slice(0, LINE_MAX)));
    this.#total++;
    if (this.#lines.length > KEEP_LINES) this.#lines.splice(0, this.#lines.length - KEEP_LINES);
  }

  /**
   * Lines after line number `since` (every kept line without it). `from` is the first line's number,
   * `next` the number to pass as `since` next time, `missed` how many new lines were no longer kept.
   */
  after(since?: number): { lines: string[]; from: number; next: number; missed: number } {
    const first = this.#total - this.#lines.length + 1;
    const start = Math.max(first, Math.max(0, Math.floor(since ?? 0)) + 1);
    const missed = since === undefined ? 0 : Math.max(0, first - Math.max(0, Math.floor(since)) - 1);
    return { lines: this.#lines.slice(start - first), from: start, next: this.#total, missed };
  }
}

/** Process ids of running jobs, ended when this process exits (see killOnExit.add). */
class ExitKiller {
  readonly #pids = new Set<number>();
  #armed = false;

  add(pid: number): void {
    this.#pids.add(pid);
    if (this.#armed) return;
    this.#armed = true;
    process.once('exit', () => this.killAll());
  }

  delete(pid: number): void {
    this.#pids.delete(pid);
  }

  has(pid: number): boolean {
    return this.#pids.has(pid);
  }

  /** Runs inside the 'exit' event: nothing here waits. */
  killAll(): void {
    for (const pid of this.#pids) {
      try {
        // Linux and macOS: jobs start in their own process group (detached), so the group goes.
        if (process.platform !== 'win32') process.kill(-pid, 'SIGKILL');
        // Windows: taskkill for the whole tree, started on its own so it finishes after Sara has
        // gone (on a busy PC it takes several seconds; Windows never ends children with their parent).
        else spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, detached: true }).on('error', () => {}).unref();
      } catch {
        /* already gone */
      }
    }
    this.#pids.clear();
  }
}

export const killOnExit = new ExitKiller();
