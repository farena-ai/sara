// T180 (C29 left 2): a progress line for long tool steps. A tool that knows how far it is (an SSH
// copy first: bytes of the total) calls `ctx.progress` (src/tools/types.ts); the turn turns those
// calls into `step_progress` events while the tool runs, at most one every `everyMs`, the last one
// always kept. The web chat shows it on the running step and in the activity line, chat apps in their
// progress message (src/bridges/progress.ts). Only numbers travel: never a path, a name or output.
import { en, tr } from './i18n.ts';

export type ProgressUnit = 'bytes' | 'items';
/** What a tool reports: how much is done, of how much (when it knows), counted in bytes or items. */
export interface StepProgress { done: number; total?: number; unit?: ProgressUnit }
export type ProgressReport = (p: StepProgress) => void;
export interface StepProgressEvent { type: 'step_progress'; id: string; name: string; done: number; total?: number; unit: ProgressUnit }

const EVERY_MS = 700;

/** A report as it may travel: whole numbers, never negative, done never past the total. Anything else: undefined. */
export function cleanProgress(p: unknown): StepProgress & { unit: ProgressUnit } | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const r = p as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);
  const done = num(r.done);
  if (done === undefined) return undefined;
  const total = num(r.total);
  const unit: ProgressUnit = r.unit === 'items' ? 'items' : 'bytes';
  return total !== undefined && total > 0 ? { done: Math.min(done, total), total, unit } : { done, unit };
}

/** "45 MB" in a language (units are translated: "Mo" in French), the words web/checkup-view.js fmtSize uses. */
export function sizeText(n: number, lang?: string): string {
  if (n >= 1024 ** 3) return tr(en('{n} GB'), lang, { n: (n / 1024 ** 3).toFixed(n >= 100 * 1024 ** 3 ? 0 : 1) });
  if (n >= 1024 ** 2) return tr(en('{n} MB'), lang, { n: String(Math.round(n / 1024 ** 2)) });
  return tr(en('{n} KB'), lang, { n: String(Math.max(0, Math.round(n / 1024))) });
}

/** The line itself ("45 MB of 120 MB (37%)"), in a language. web/steps.js has the same words for t(). */
export function progressText(p: { done: number; total?: number; unit?: ProgressUnit }, lang?: string): string {
  const items = p.unit === 'items';
  const done = items ? String(p.done) : sizeText(p.done, lang);
  if (p.total === undefined || p.total <= 0) return items ? tr(en('{done} done'), lang, { done }) : tr(en('{done} so far'), lang, { done });
  const total = items ? String(p.total) : sizeText(p.total, lang);
  if (items) return tr(en('{done} of {total}'), lang, { done, total });
  return tr(en('{done} of {total} ({pct}%)'), lang, { done, total, pct: Math.min(100, Math.floor((p.done / p.total) * 100)) });
}

/**
 * Runs `start` (the tool), handing it a report function, and yields its progress as events while
 * it runs; returns (or throws) what the tool does. Reports come at any rate: only the newest is
 * kept, one event at most every `everyMs`, and nothing is sent after the tool has finished.
 */
export async function* withProgress<T>(id: string, name: string, start: (report: ProgressReport) => Promise<T>, opts: { everyMs?: number; now?: () => number } = {}): AsyncGenerator<StepProgressEvent, T> {
  const every = opts.everyMs ?? EVERY_MS;
  const now = opts.now ?? Date.now;
  let latest: ReturnType<typeof cleanProgress>;
  let wake: (() => void) | undefined;
  let finished = false;
  const report: ProgressReport = (p) => {
    if (finished) return;
    const c = cleanProgress(p);
    if (!c) return;
    latest = c;
    wake?.();
  };
  const work = start(report);
  const settled = work.then(() => { finished = true; }, () => { finished = true; });
  let lastAt = -Infinity;
  let lastSent = '';
  while (!finished) {
    if (latest) {
      const wait = lastAt + every - now();
      if (wait <= 0) {
        const p = latest;
        latest = undefined;
        const key = `${p.done}/${p.total ?? ''}/${p.unit}`;
        if (key !== lastSent) {
          lastSent = key;
          lastAt = now();
          yield { type: 'step_progress', id, name, done: p.done, ...(p.total !== undefined ? { total: p.total } : {}), unit: p.unit };
        }
        continue;
      }
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([settled, new Promise<void>((r) => { timer = setTimeout(r, wait); timer.unref?.(); })]);
      clearTimeout(timer);
      continue;
    }
    await Promise.race([settled, new Promise<void>((r) => { wake = r; })]);
    wake = undefined;
  }
  return await work;
}
