// T212 H (docs/VISUAL.md): the visual tools' background jobs (a batch of photo fixes, a Blender model or
// render, image to 3D on the GPU host). One small list per space, like the audio and video jobs
// (src/av/core.ts): each job has a step line, the Library items it made, Cancel, and a time limit.
// Asked for in a chat, a job also runs on the jobs strip there (Stop, her report when it ends).
import { randomBytes } from 'node:crypto';
import type { AppContext } from '../chat.ts';

export type VisualJobKind = 'photo-fix' | 'blender' | 'to3d';
export type VisualJobStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface VisualJob {
  id: string;
  kind: VisualJobKind;
  label: string;
  status: VisualJobStatus;
  step: string;
  /** 0-1 when known. */
  progress?: number;
  /** Library ids of what it made. */
  made: number[];
  /** A short note when it ends (what was done, what was skipped). */
  note?: string;
  error?: string;
  startedAt: string;
  endedAt?: string;
  stripJob?: number;
}

export class VisualError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface JobIO {
  signal: AbortSignal;
  step: (line: string, progress?: number) => void;
  /** Adds a Library item to the job's results as soon as it is made. */
  made: (libraryId: number) => void;
}

type Live = VisualJob & { ctl: AbortController };
const lists = new WeakMap<object, Map<string, Live>>();
const listOf = (app: AppContext): Map<string, Live> => {
  let m = lists.get(app.store.db);
  if (!m) lists.set(app.store.db, (m = new Map()));
  return m;
};

const view = ({ ctl: _c, ...j }: Live): VisualJob => ({ ...j, made: [...j.made] });

export const visualJobs = (app: AppContext): VisualJob[] => [...listOf(app).values()].reverse().slice(0, 30).map(view);
export function visualJob(app: AppContext, id: string): VisualJob | undefined {
  const j = listOf(app).get(id);
  return j ? view(j) : undefined;
}
export function cancelVisualJob(app: AppContext, id: string): VisualJob | undefined {
  const j = listOf(app).get(id);
  if (j?.status === 'running') {
    j.ctl.abort();
    if (j.stripJob) app.jobs?.stop(j.stripJob);
  }
  return visualJob(app, id);
}

/** At most this many visual jobs run at once in a space. */
export const MAX_RUNNING = 3;

/**
 * Starts a job and returns at once. `timeoutMs` stops it (the work sees `signal` abort). Asked for in a
 * chat with a workspace, it also shows on the jobs strip there.
 */
export function startVisualJob(app: AppContext, spec: { kind: VisualJobKind; label: string; timeoutMs: number; conversationId?: string }, work: (io: JobIO) => Promise<{ note?: string }>): VisualJob {
  const map = listOf(app);
  if ([...map.values()].filter((x) => x.status === 'running').length >= MAX_RUNNING) throw new VisualError('Three of these jobs are already running; wait for one to finish or cancel one.', 429);
  const j: Live = { id: randomBytes(6).toString('hex'), kind: spec.kind, label: spec.label.slice(0, 160), status: 'running', step: 'Starting…', made: [], startedAt: app.now().toISOString(), ctl: new AbortController() };
  map.set(j.id, j);
  while (map.size > 60) map.delete(map.keys().next().value!);
  let timedOut = false;
  const run = async (outer: AbortSignal, line?: (s: string) => void): Promise<boolean> => {
    const timer = setTimeout(() => {
      timedOut = true;
      j.ctl.abort();
    }, Math.max(1000, spec.timeoutMs));
    timer.unref?.();
    const stop = () => j.ctl.abort();
    outer.addEventListener('abort', stop, { once: true });
    try {
      const r = await work({
        signal: j.ctl.signal,
        step: (s, p) => {
          j.step = s.slice(0, 200);
          if (p !== undefined) j.progress = Math.max(0, Math.min(1, p));
          line?.(j.step);
        },
        made: (id) => {
          j.made.push(id);
          app.events?.publish({ type: 'library', id });
        },
      });
      if (j.ctl.signal.aborted && !timedOut) throw new Error('cancelled');
      if (timedOut) throw new VisualError(`Stopped at the time limit (${Math.round(spec.timeoutMs / 60_000) || 1} min).`);
      j.status = 'done';
      j.step = 'Done';
      if (r.note) j.note = r.note.slice(0, 600);
      return true;
    } catch (err) {
      j.status = j.ctl.signal.aborted && !timedOut ? 'cancelled' : 'failed';
      if (j.status === 'failed') j.error = (timedOut ? `Stopped at the time limit (${Math.round(spec.timeoutMs / 60_000) || 1} min).` : (err as Error).message).slice(0, 600);
      return false;
    } finally {
      clearTimeout(timer);
      outer.removeEventListener('abort', stop);
      j.endedAt = app.now().toISOString();
    }
  };
  const ws = spec.conversationId ? app.store.getConversation(spec.conversationId)?.workspace : undefined;
  if (app.jobs && spec.conversationId && ws) {
    try {
      const { job } = app.jobs.startTask({
        conversationId: spec.conversationId,
        workspace: ws,
        label: spec.label,
        run: async (signal, progress) => {
          const ok = await run(signal, progress);
          const out = j.status === 'done' ? `Done: ${spec.label}. Library items: ${j.made.map((x) => `#${x}`).join(', ') || 'none'}.${j.note ? ` ${j.note}` : ''}` : j.status === 'cancelled' ? 'Stopped.' : `Failed: ${j.error ?? ''}`;
          return { ok, output: out, result: { summary: out, library: j.made } };
        },
      });
      j.stripJob = job.id;
      return view(j);
    } catch {
      /* the strip is full: it runs on its own below */
    }
  }
  void run(j.ctl.signal);
  return view(j);
}

/** Waits for a job (her tools); still running after `ms` = the job as it is. */
export async function waitVisualJob(app: AppContext, id: string, ms: number, signal?: AbortSignal): Promise<VisualJob> {
  const end = Date.now() + ms;
  for (;;) {
    const j = visualJob(app, id)!;
    if (j.status !== 'running' || Date.now() > end || signal?.aborted) return j;
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** What she says about a job in chat. */
export function jobText(j: VisualJob): string {
  if (j.status === 'done') return `Done: ${j.label}.${j.made.length ? ` In the Library: ${j.made.map((x) => `#${x}`).join(', ')}.` : ''}${j.note ? ` ${j.note}` : ''}`;
  if (j.status === 'cancelled') return 'Stopped; nothing more was made.';
  if (j.status === 'failed') return `It did not work: ${j.error ?? 'unknown problem'}`;
  return `Still working (${j.step}). It shows in the Library when it is done.`;
}

/** Puts a file in the Library (kept, not learned from) and returns its id. */
export function keepInLibrary(app: AppContext, name: string, bytes: Buffer, note: string): number {
  const lib = app.library;
  if (!lib) throw new VisualError('The Library is not available here.', 503);
  const clean = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
  const doc = lib.add({ name: clean, bytes, keep: true, origin: 'library', learn: false, conversationId: null });
  // Pictures get their words now (like the studio's); other files (PDF, SVG, 3D) are read by the Library's own reader.
  if (/\.(png|jpe?g|webp)$/i.test(clean)) {
    try {
      lib.setRead(doc.id, { kind: 'image', title: clean.replace(/\.[^.]+$/, ''), parts: [{ text: note.slice(0, 1500), where: 'picture' }], warnings: [] });
    } catch {
      /* the reader fills it in later */
    }
  }
  app.libraryNudge?.();
  return doc.id;
}

/**
 * The workflow check after the picture was uploaded: ComfyUI's node list was read before the upload, so
 * "the image is not in the list" about the picture just sent is not a problem.
 */
export function checkAfterUpload<C extends { ok: boolean; missingNodes: string[]; missingModels: string[]; problems: string[] }>(c: C, image: string): C {
  const problems = c.problems.filter((p) => !p.includes(`"${image}"`));
  return { ...c, problems, ok: !c.missingNodes.length && !c.missingModels.length && !problems.length };
}
