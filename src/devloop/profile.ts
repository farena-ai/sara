// T212 group A item C9 (owner, 2026-12-04): "Profiling: CPU and memory profiles for node, dotnet and Rust
// apps, flame graphs on the card, and 'make this faster' with before and after numbers."
// - node: --cpu-prof (CPU) and --heap-prof (memory), read from V8's own files.
// - .NET: dotnet-trace (CPU, written as speedscope JSON) and dotnet-counters (CPU %, memory, GC).
// - Rust (and any native program): perf record with call stacks, read from `perf script`.
// Each run is a command in the project's workspace sandbox (network off, the usual refusals), with a
// time limit (5 minutes by default) and a CPU cap (2 cores by default: taskset and nice on Linux, thread
// caps everywhere; src/devloop/capped.ts). It shows in the jobs strip. The profile's files are read into
// the database (numbers, the hottest functions, a flame graph tree) and then deleted from the workspace.
// "Make this faster": her coding turn gets the hottest functions, changes the code (tests still
// green), then the same profile runs again and the card shows before and after.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { buildProject, codeDir, herTurn, ownerName, projectChat } from '../build/common.ts';
import { findOnPath } from '../lsp.ts';
import { runProjectCommand } from '../persist.ts';
import { capEnv, capPrefix } from './capped.ts';
import { clip, DevError, devChat, devDb, devLimits, jsonOf, type Row } from './store.ts';

export type ProfileKind = 'node-cpu' | 'node-heap' | 'dotnet-trace' | 'dotnet-counters' | 'perf';
export const PROFILE_KINDS: readonly ProfileKind[] = ['node-cpu', 'node-heap', 'dotnet-trace', 'dotnet-counters', 'perf'];
export type ProfileState = 'waiting' | 'running' | 'done' | 'failed';

/** A flame graph node: name, inclusive value, self value, children. */
export interface FlameNode {
  n: string;
  v: number;
  s: number;
  c?: FlameNode[];
}
export interface HotSpot {
  name: string;
  self: number;
  total: number;
}
export interface Counter {
  name: string;
  avg: number;
  max: number;
  unit: string;
}
export interface Parsed {
  unit: 'ms' | 'bytes' | 'samples';
  total: number;
  samples: number;
  top: HotSpot[];
  flame: FlameNode | null;
  counters?: Counter[];
}
export interface Profile {
  id: number;
  projectId: number;
  kind: ProfileKind;
  command: string;
  label: string;
  state: ProfileState;
  unit: Parsed['unit'];
  total: number | null;
  samples: number | null;
  top: HotSpot[];
  flame: FlameNode | null;
  counters: Counter[];
  compareTo: number | null;
  conversationId: string | null;
  jobId: number | null;
  error: string | null;
  createdAt: string;
  endedAt: string | null;
}

// ---------------------------------------------------------------- parsers

interface Building {
  n: string;
  v: number;
  s: number;
  kids: Map<string, Building>;
}
const fresh = (n: string): Building => ({ n, v: 0, s: 0, kids: new Map() });

/** Adds one stack (root first) with a weight. */
function addStack(root: Building, stack: string[], w: number): void {
  root.v += w;
  let at = root;
  for (const f of stack) {
    let k = at.kids.get(f);
    if (!k) at.kids.set(f, (k = fresh(f)));
    k.v += w;
    at = k;
  }
  at.s += w;
}

/** The tree for the card: small children dropped (under 0.5% of the whole), 30 levels, 1500 nodes. */
function finish(root: Building): FlameNode | null {
  if (root.v <= 0) return null;
  const min = root.v * 0.005;
  let count = 0;
  const walk = (b: Building, depth: number): FlameNode => {
    count++;
    const kids = depth < 30 ? [...b.kids.values()].filter((k) => k.v >= min).sort((x, y) => y.v - x.v) : [];
    const c: FlameNode[] = [];
    for (const k of kids) {
      if (count > 1500) break;
      c.push(walk(k, depth + 1));
    }
    const r = (x: number) => Math.round(x * 100) / 100;
    return { n: b.n, v: r(b.v), s: r(b.s), ...(c.length ? { c } : {}) };
  };
  return walk(root, 0);
}

/** The hottest functions by their own time (or bytes), summed over every place they appear. */
function hotSpots(root: Building, n = 15): HotSpot[] {
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  const walk = (b: Building, seen: Set<string>) => {
    if (b !== root) {
      self.set(b.n, (self.get(b.n) ?? 0) + b.s);
      if (!seen.has(b.n)) total.set(b.n, (total.get(b.n) ?? 0) + b.v);
    }
    const next = new Set(seen).add(b.n);
    for (const k of b.kids.values()) walk(k, next);
  };
  walk(root, new Set());
  const r = (x: number) => Math.round(x * 100) / 100;
  return [...self.entries()]
    .filter(([name, s]) => s > 0 && !/^\((program|idle|garbage collector|root)\)$/.test(name))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, s]) => ({ name, self: r(s), total: r(total.get(name) ?? s) }));
}

const frameName = (cf: { functionName?: string; url?: string; lineNumber?: number }): string => {
  const fn = cf.functionName || '(anonymous)';
  const file = (cf.url ?? '').replace(/^file:\/\/\/?/, '').split(/[\\/]/).slice(-2).join('/');
  return file ? `${fn} ${file}:${(cf.lineNumber ?? 0) + 1}` : fn;
};

/** A V8 .cpuprofile (node --cpu-prof): time per node from its samples. */
export function parseCpuProfile(text: string): Parsed {
  const p = JSON.parse(text) as { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number; children?: number[] }[]; startTime: number; endTime: number; samples?: number[]; timeDeltas?: number[] };
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const totalMs = Math.max(0, (p.endTime - p.startTime) / 1000);
  const hits = new Map<number, number>();
  if (p.samples?.length) for (const s of p.samples) hits.set(s, (hits.get(s) ?? 0) + 1);
  else for (const n of p.nodes) if (n.hitCount) hits.set(n.id, n.hitCount);
  const samples = [...hits.values()].reduce((a, b) => a + b, 0);
  const per = samples ? totalMs / samples : 0;
  const root = fresh('all');
  for (const [id, h] of hits) {
    const stack: string[] = [];
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
      const n = byId.get(at);
      if (!n) break;
      if (parent.get(at) === undefined && n.callFrame.functionName === '(root)') break;
      stack.unshift(frameName(n.callFrame));
    }
    addStack(root, stack, h * per);
  }
  return { unit: 'ms', total: Math.round(totalMs * 100) / 100, samples, top: hotSpots(root), flame: finish(root) };
}

/** A V8 .heapprofile (node --heap-prof): sampled bytes allocated per call stack. */
export function parseHeapProfile(text: string): Parsed {
  interface H {
    callFrame: { functionName: string; url: string; lineNumber: number };
    selfSize: number;
    children?: H[];
  }
  const p = JSON.parse(text) as { head: H; samples?: unknown[] };
  const root = fresh('all');
  const walk = (h: H, stack: string[]) => {
    const here = h === p.head ? stack : [...stack, frameName(h.callFrame)];
    if (h.selfSize > 0) addStack(root, here, h.selfSize);
    for (const c of h.children ?? []) walk(c, here);
  };
  walk(p.head, []);
  return { unit: 'bytes', total: Math.round(root.v), samples: p.samples?.length ?? 0, top: hotSpots(root), flame: finish(root) };
}

/** speedscope JSON (dotnet-trace --format speedscope): evented or sampled profiles, all threads together. */
export function parseSpeedscope(text: string): Parsed {
  const p = JSON.parse(text) as { shared: { frames: { name: string }[] }; profiles: ({ type: 'evented'; unit?: string; events: { type: 'O' | 'C'; frame: number; at: number }[] } | { type: 'sampled'; unit?: string; samples: number[][]; weights: number[] })[] };
  const names = p.shared.frames.map((f) => f.name);
  const root = fresh('all');
  let n = 0;
  const scale = (u?: string) => (u === 'nanoseconds' ? 1e-6 : u === 'microseconds' ? 1e-3 : u === 'seconds' ? 1000 : 1);
  for (const prof of p.profiles) {
    const k = scale(prof.unit);
    if (prof.type === 'sampled') {
      prof.samples.forEach((s, i) => {
        addStack(root, s.map((f) => names[f] ?? '?'), (prof.weights[i] ?? 1) * k);
        n++;
      });
    } else {
      const open: { frame: number; at: number }[] = [];
      let last = prof.events[0]?.at ?? 0;
      for (const ev of prof.events) {
        if (open.length && ev.at > last) addStack(root, open.map((o) => names[o.frame] ?? '?'), (ev.at - last) * k);
        last = ev.at;
        if (ev.type === 'O') open.push({ frame: ev.frame, at: ev.at });
        else {
          const i = open.map((o) => o.frame).lastIndexOf(ev.frame);
          if (i >= 0) open.splice(i, 1);
        }
        n++;
      }
    }
  }
  return { unit: 'ms', total: Math.round(root.v * 100) / 100, samples: n, top: hotSpots(root), flame: finish(root) };
}

/** `perf script` output: one stack per sample (innermost frame first), separated by blank lines. */
export function parsePerfScript(text: string): Parsed {
  const root = fresh('all');
  let n = 0;
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) continue;
    const frames = lines
      .slice(1)
      .map((l) => /^\s*[0-9a-fA-F]+\s+(.+?)(\s+\(([^)]*)\))?$/.exec(l))
      .filter((m): m is RegExpExecArray => Boolean(m))
      .map((m) => m[1].replace(/\+0x[0-9a-f]+$/i, '').trim())
      .filter((f) => f && f !== '[unknown]');
    if (!frames.length) continue;
    addStack(root, frames.reverse(), 1);
    n++;
  }
  return { unit: 'samples', total: n, samples: n, top: hotSpots(root), flame: finish(root) };
}

/** dotnet-counters JSON: the average and the highest of each counter. */
export function parseCounters(text: string): Parsed {
  const p = JSON.parse(text) as { Events?: { name: string; value: number; counterType?: string }[] };
  const m = new Map<string, number[]>();
  for (const e of p.Events ?? []) if (Number.isFinite(e.value)) m.set(e.name, [...(m.get(e.name) ?? []), e.value]);
  const counters = [...m.entries()].slice(0, 40).map(([name, v]) => {
    const unit = /\(([^)]+)\)\s*$/.exec(name)?.[1] ?? '';
    const r = (x: number) => Math.round(x * 100) / 100;
    return { name, avg: r(v.reduce((a, b) => a + b, 0) / v.length), max: r(Math.max(...v)), unit };
  });
  const cpu = counters.find((c) => /cpu/i.test(c.name));
  return { unit: 'ms', total: cpu ? cpu.avg : 0, samples: (p.Events ?? []).length, top: [], flame: null, counters };
}

// ---------------------------------------------------------------- running

const DIR = '.sara-profiles';
const isFile = (t: string) => /^[\w./-]+\.(c|m)?(js|ts)\b/.test(t.trim());

/** The program each kind needs (undefined: there). */
export const profileDeps = {
  has: (bin: string): boolean => Boolean(findOnPath(bin)) || (bin.startsWith('dotnet-') && existsSync(join(process.env.HOME ?? process.env.USERPROFILE ?? '', '.dotnet', 'tools', process.platform === 'win32' ? `${bin}.exe` : bin))),
  run: runProjectCommand,
};

const NEEDS: Partial<Record<ProfileKind, { bin: string; lines: string[] }>> = {
  'dotnet-trace': { bin: 'dotnet-trace', lines: ['dotnet tool install --global dotnet-trace'] },
  'dotnet-counters': { bin: 'dotnet-counters', lines: ['dotnet tool install --global dotnet-counters'] },
  perf: { bin: 'perf', lines: ['sudo apt install linux-tools-common linux-tools-generic   (or: sudo dnf install perf)'] },
};

/** The commands of one profile run (run one after another), the file to read, and how. */
export function profileCommands(kind: ProfileKind, target: string, out: string): { commands: string[]; file: RegExp; parse: (t: string) => Parsed } {
  const t = target.trim();
  if (kind === 'node-cpu' || kind === 'node-heap') {
    if (!isFile(t)) throw new DevError('For a node profile, name the file to run, e.g. bench/sort.js (arguments may follow).');
    if (/[;&|`$<>\r\n]/.test(t)) throw new DevError('For a node profile, give the file and its arguments only (no ; & | $ < > or backticks).');
    return kind === 'node-cpu'
      ? { commands: [`node --cpu-prof --cpu-prof-dir=${out} ${t}`], file: /\.cpuprofile$/, parse: parseCpuProfile }
      : { commands: [`node --heap-prof --heap-prof-dir=${out} ${t}`], file: /\.heapprofile$/, parse: parseHeapProfile };
  }
  if (!t) throw new DevError('Say what to run, e.g. "dotnet run -c Release" or "target/release/app".');
  if (kind === 'dotnet-trace') return { commands: [`dotnet-trace collect --format speedscope -o ${out}/trace.nettrace -- ${t}`], file: /\.speedscope\.json$/, parse: parseSpeedscope };
  if (kind === 'dotnet-counters') return { commands: [`dotnet-counters collect --format json -o ${out}/counters.json -- ${t}`], file: /counters\.json$/, parse: parseCounters };
  return { commands: [`perf record -F 99 -g -o ${out}/perf.data -- ${t}`, `perf script -i ${out}/perf.data -F comm,pid,tid,time,event,ip,sym,dso`], file: /^$/, parse: parsePerfScript };
}

function view(r: Row): Profile {
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    kind: String(r.kind) as ProfileKind,
    command: String(r.command),
    label: String(r.label),
    state: String(r.state) as ProfileState,
    unit: String(r.unit) as Parsed['unit'],
    total: r.total === null ? null : Number(r.total),
    samples: r.samples === null ? null : Number(r.samples),
    top: jsonOf<HotSpot[]>(r.top, []),
    flame: jsonOf<FlameNode | null>(r.flame, null),
    counters: jsonOf<Counter[]>(r.counters, []),
    compareTo: r.compare_to === null ? null : Number(r.compare_to),
    conversationId: r.conversation_id === null ? null : String(r.conversation_id),
    jobId: r.job_id === null ? null : Number(r.job_id),
    error: r.error === null ? null : String(r.error),
    createdAt: String(r.created_at),
    endedAt: r.ended_at === null ? null : String(r.ended_at),
  };
}

export function profile(app: AppContext, id: number): Profile | undefined {
  const r = devDb(app).prepare('SELECT * FROM dev_profiles WHERE id = ?').get(id) as Row | undefined;
  return r ? view(r) : undefined;
}

/** The project's profiles, newest first (without their flame graphs unless `full`). */
export function profiles(app: AppContext, projectId: number, limit = 20, full = false): Profile[] {
  return (devDb(app).prepare('SELECT * FROM dev_profiles WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map((r) => {
    const v = view(r);
    return full ? v : { ...v, flame: null };
  });
}

function patch(app: AppContext, id: number, p: Record<string, string | number | null>): Profile {
  const keys = Object.keys(p);
  devDb(app).prepare(`UPDATE dev_profiles SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => p[k]), id);
  return profile(app, id)!;
}

/** Tests: resolves when a profile run ends. */
const running = new Map<number, Promise<void>>();
export async function profileFinished(id: number): Promise<void> {
  while (running.has(id)) await running.get(id);
}

/** Starts one profile run (in the background); returns its row at once. */
export function runProfile(app: AppContext, projectId: number, o: { kind: ProfileKind; target: string; label?: string; compareTo?: number; conversationId?: string }): Profile {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  if (!PROFILE_KINDS.includes(o.kind)) throw new DevError(`The kind must be one of: ${PROFILE_KINDS.join(', ')}.`);
  const need = NEEDS[o.kind];
  if (need && !profileDeps.has(need.bin)) throw new DevError(`${need.bin} is not installed on this server. Install it with: ${need.lines.join(' ; ')}`, 409);
  if ([...running.keys()].some((id) => profile(app, id)?.projectId === p.id)) throw new DevError('A profile is running for this project already. Wait for it to end.', 409);
  const target = String(o.target ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 400);
  const now = app.now().toISOString();
  const conversationId = o.conversationId && app.store.getConversation(o.conversationId) ? o.conversationId : devChat(app, p.id, 'profile', () => projectChat(app, p, `Profiles: ${p.name}`));
  const id = Number(devDb(app).prepare("INSERT INTO dev_profiles (project_id, kind, command, label, state, unit, compare_to, conversation_id, created_at) VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)").run(p.id, o.kind, target, clip(o.label?.trim() || target, 120), o.kind === 'node-heap' ? 'bytes' : o.kind === 'perf' ? 'samples' : 'ms', o.compareTo ?? null, conversationId, now).lastInsertRowid);
  const out = `${DIR}/${id}`;
  const plan = profileCommands(o.kind, target, out);
  const limits = devLimits(app.settings.get());
  const prefix = capPrefix(limits.cores);
  const work = async (signal: AbortSignal): Promise<{ ok: boolean; output: string }> => {
    const abs = join(dir, DIR, String(id));
    mkdirSync(abs, { recursive: true });
    try {
      let last = '';
      for (const cmd of plan.commands) {
        const r = await profileDeps.run(app, dir, `${prefix}${cmd}`, { signal, timeoutMs: limits.profileMinutes * 60_000, maxBytes: o.kind === 'perf' ? 8_000_000 : 400_000, env: capEnv(limits.cores) });
        if (r.refused || r.error !== undefined) throw new DevError(r.refused ?? r.error ?? 'The run did not start.');
        if (r.timedOut) throw new DevError(`The run took longer than the ${limits.profileMinutes}-minute limit, so it was stopped.`);
        if (r.exitCode !== 0) throw new DevError(`The run failed (exit code ${r.exitCode ?? 'none'}): ${clip(r.out.trim().split('\n').slice(-3).join(' '), 300)}`);
        last = r.out;
      }
      let text = last;
      if (o.kind !== 'perf') {
        const f = existsSync(abs) ? readdirSync(abs).find((n) => plan.file.test(n)) : undefined;
        if (!f) throw new DevError('The run ended but wrote no profile file.');
        text = readFileSync(join(abs, f), 'utf8');
      }
      const parsed = plan.parse(text);
      patch(app, id, { state: 'done', unit: parsed.unit, total: parsed.total, samples: parsed.samples, top: JSON.stringify(parsed.top), flame: parsed.flame ? JSON.stringify(parsed.flame) : null, counters: parsed.counters ? JSON.stringify(parsed.counters) : null, ended_at: app.now().toISOString() });
      return { ok: true, output: profileText(profile(app, id)!, o.compareTo ? profile(app, o.compareTo) : undefined) };
    } catch (err) {
      const msg = clip((err as Error).message, 600);
      patch(app, id, { state: 'failed', error: msg, ended_at: app.now().toISOString() });
      return { ok: false, output: msg };
    } finally {
      try {
        rmSync(abs, { recursive: true, force: true });
      } catch {
        /* left for the next run to clear */
      }
    }
  };
  let task: Promise<unknown>;
  if (app.jobs && p.workspace) {
    try {
      const j = app.jobs.startTask({ conversationId, workspace: p.workspace, label: `Profile: ${clip(target, 80)}`, run: (signal) => work(signal) });
      patch(app, id, { job_id: j.job.id });
      task = j.done;
    } catch {
      task = work(AbortSignal.timeout(limits.profileMinutes * 60_000 + 30_000));
    }
  } else task = work(AbortSignal.timeout(limits.profileMinutes * 60_000 + 30_000));
  const done = task.then(() => undefined, () => undefined).finally(() => running.delete(id));
  running.set(id, done);
  return profile(app, id)!;
}

/** Before and after: the change of the whole and of each hot spot (negative = faster or smaller). */
export function compareProfiles(before: Profile, after: Profile): { total: { before: number; after: number; change: number }; spots: { name: string; before: number; after: number; change: number }[] } | null {
  if (before.total === null || after.total === null || before.unit !== after.unit) return null;
  const pct = (a: number, b: number) => (a ? Math.round(((b - a) / a) * 1000) / 10 : 0);
  const after1 = new Map(after.top.map((t) => [t.name, t.self]));
  const spots = before.top.slice(0, 10).map((t) => ({ name: t.name, before: t.self, after: after1.get(t.name) ?? 0, change: pct(t.self, after1.get(t.name) ?? 0) }));
  return { total: { before: before.total, after: after.total, change: pct(before.total, after.total) }, spots };
}

const fmt = (v: number, unit: Parsed['unit']) => (unit === 'bytes' ? (v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : `${(v / 1024).toFixed(1)} KB`) : unit === 'samples' ? `${Math.round(v)} samples` : `${v.toFixed(1)} ms`);

/** Her words for one profile (and its before, when it has one). */
export function profileText(x: Profile, before?: Profile): string {
  if (x.state === 'running' || x.state === 'waiting') return `Profile #${x.id} (${x.kind}) of ${x.label}: ${x.state}.`;
  if (x.state === 'failed') return `Profile #${x.id} (${x.kind}) of ${x.label} failed: ${x.error ?? 'no reason'}`;
  const lines = [`Profile #${x.id} (${x.kind}) of ${x.label}: ${x.total !== null ? fmt(x.total, x.unit) : '?'} in all${x.samples ? `, ${x.samples} samples` : ''}.`];
  if (x.top.length) lines.push(`Hottest (own ${x.unit === 'bytes' ? 'memory' : 'time'}):`, ...x.top.slice(0, 10).map((t, i) => `  ${i + 1}. ${t.name}: ${fmt(t.self, x.unit)} own, ${fmt(t.total, x.unit)} with what it calls`));
  if (x.counters.length) lines.push('Counters (average / highest):', ...x.counters.slice(0, 12).map((c) => `  ${c.name}: ${c.avg} / ${c.max}`));
  const cmp = before ? compareProfiles(before, x) : null;
  if (cmp && before) lines.push(`Before #${before.id}: ${fmt(cmp.total.before, x.unit)} → after: ${fmt(cmp.total.after, x.unit)} (${cmp.total.change > 0 ? '+' : ''}${cmp.total.change}%).`);
  return lines.join('\n');
}

/**
 * "Make this faster": her coding turn in the project's profiles chat with the hottest functions; when
 * it ends the same profile runs again (compared with this one). Returns the chat; the after-profile
 * appears in the list when it starts.
 */
export function makeFaster(app: AppContext, projectId: number, profileId: number): { conversationId: string; done: Promise<Profile | undefined> } {
  const before = profile(app, profileId);
  if (!before || before.projectId !== projectId) throw new DevError('No such profile in this project.', 404);
  if (before.state !== 'done') throw new DevError('That profile has not finished.', 409);
  const p = buildProject(app, projectId);
  codeDir(app, p);
  const conversationId = devChat(app, p.id, 'profile', () => projectChat(app, p, `Profiles: ${p.name}`));
  const prompt = [
    `Make this faster. ${ownerName(app)} profiled "${before.label}" (${before.kind}) and wants the same behaviour in less ${before.unit === 'bytes' ? 'memory' : 'time'}.`,
    profileText(before),
    'Look at the hottest functions first. Change only what makes it faster, keep the behaviour the same and run the tests: they must still pass. Say what you changed and why. The same profile runs again when you are done, so before and after are compared.',
  ].join('\n\n');
  const done = herTurn(app, conversationId, prompt).then((t) => {
    if (t.error) return undefined;
    const after = runProfile(app, projectId, { kind: before.kind, target: before.command, label: `${before.label} (after)`, compareTo: before.id, conversationId });
    return profileFinished(after.id).then(() => profile(app, after.id));
  });
  done.catch(() => undefined);
  return { conversationId, done };
}
