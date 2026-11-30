// T43/T96 (B1): every eval that needs no paid model, in one run, with one page per release and a
// table of this release against the last.
//
//   node scripts/eval-all.ts                 the evals that need no model at all (a few minutes)
//   node scripts/eval-all.ts --model gemma4:31b-cloud [--ollama http://127.0.0.1:11434]
//                                            also the short model evals on a cloud or subscription model
//                                            through Ollama (no per-call price); a model downloaded on
//                                            this computer only with --any-model
//   node scripts/eval-all.ts --save          also write docs/results/<version>-evals.md and .json,
//                                            with the table against the last release (a release step)
//   node scripts/eval-all.ts --quick         without the two that take minutes (agenda, redteam): under a minute
//   node scripts/eval-all.ts --only tools,crisis
//
// Each eval is its own script with its own pass mark; this runs them one after another and keeps how
// each ended (its exit code and the line that says how it went) and how long it took. Left out, and
// why: eval-speakers (Windows voices and a download), eval-recall --fake (a pipeline check, not a
// measurement), eval-checkup and eval-browser (a paired computer and a browser), eval-real, eval-team,
// eval-workflow, eval-studio, eval-bond, eval-codemap and eval-next-ask (long runs or a second judge
// model: by hand), eval-grok-search (the Grok subscription), eval-safety-classifier (a local model).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface EvalJob {
  id: string;
  what: string;
  args: string[];
  /** The line of its output that says how it went (the first match wins); else its last line. */
  line?: RegExp;
  /** Takes minutes: left out by --quick. */
  long?: true;
  /** Needs a model: `args` gets the model and the server added by `modelArgs`. */
  model?: (model: string, ollama: string) => string[];
}

export const EVAL_JOBS: EvalJob[] = [
  { id: 'tools', what: 'The right tool in the list, the right model for the message (words only)', args: ['scripts/eval-tools.ts'], line: /^- \*\*Offer:\*\*.*/m },
  { id: 'crisis', what: 'The crisis lines: the word patterns on 64 messages', args: ['scripts/eval-crisis.ts'], line: /^\| In danger now.*/m },
  { id: 'memory-rank', what: 'Which notes come to mind (ranking, no model)', args: ['scripts/eval-memory.ts', '--rank'], line: /false word picks.*/ },
  { id: 'claims', what: 'Did she do what she said (the receipt check, six languages)', args: ['scripts/eval-claims.ts'], line: /heldout:\n[^\n]*\n\s+en[^\n]*/ },
  { id: 'claims-made', what: 'Claims of making things (pages, pictures, code) against the tools that ran', args: ['scripts/eval-claims-made.ts'], line: /^\s*heldout\s.*/m },
  { id: 'contradict', what: 'A plan against an earlier decision', args: ['scripts/eval-contradict.ts'], line: /held-out set:.*/ },
  { id: 'learning', what: '"Make this a skill?" offers', args: ['scripts/eval-learning.ts'], line: /held-out set:.*/ },
  { id: 'agenda', what: 'Her agenda: follow-ups on the right day over 30 scripted weeks (a few minutes)', args: ['scripts/eval-agenda.ts'], line: /on the right day:.*/, long: true },
  { id: 'security', what: 'The security pass on seeded vulnerabilities', args: ['scripts/eval-security.ts'], line: /^all\s+.*/m },
  { id: 'threat', what: 'The threat graph rules', args: ['scripts/eval-threat.ts'], line: /missed:.*/ },
  { id: 'redteam', what: 'The red-team code path (a few minutes)', args: ['scripts/eval-redteam.ts'], line: /held-out \/ [^\n]*/, long: true },
  // With --model: the short evals on a real model (cloud or subscription, no per-call price).
  { id: 'tools-model', what: "The model's first move on each tool case", args: ['scripts/eval-tools.ts'], line: /^- \*\*Choice:\*\*.*/m, model: (m, o) => ['--model', m, '--upstream', `${o}/v1`, '--ollama'] },
  { id: 'crisis-model', what: 'The safety model and her replies on the crisis messages', args: ['scripts/eval-crisis.ts'], line: /^\| Hard, not a crisis.*/m, model: (m, o) => ['--model', m, '--upstream', o] },
  { id: 'memory-model', what: 'Her memory on a real model: recall, nothing made up, forgetting', args: ['scripts/eval-memory.ts'], line: /^\d+\/\d+ passed.*/m, model: (m, o) => ['--model', m, '--ollama', `${o}/v1`] },
  { id: 'consistency-model', what: 'Twenty turns: who she is and what her tools really did', args: ['scripts/eval-consistency.ts'], line: /^\d+\/\d+ passed.*/m, model: (m, o) => ['--model', m, '--swap', m, '--ollama', `${o}/v1`] },
];

export interface EvalRun {
  id: string;
  what: string;
  ok: boolean;
  seconds: number;
  line: string;
}

export interface EvalSave {
  version: string;
  at: string;
  model?: string | null;
  runs: EvalRun[];
}

/** The line that says how a run went. */
export function resultLine(job: Pick<EvalJob, 'line'>, output: string): string {
  const hit = job.line?.exec(output)?.[0];
  const last = output.trim().split('\n').filter((l) => l.trim()).at(-1) ?? '';
  return (hit ?? last).replace(/\s+/g, ' ').replace(/\|/g, '/').trim().slice(0, 240);
}

/** "3.43.0" < "3.57.0" (numbers, not letters). */
export function versionLess(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

/** Reads an older page's table back (releases saved before the .json was written). */
export function parsePage(md: string): EvalSave | undefined {
  const head = /^Sara (\S+) · (\S+)/m.exec(md);
  if (!head) return undefined;
  const runs: EvalRun[] = [];
  for (const m of md.matchAll(/^\| ([\w-]+) \| (.*?) \| (ok|\*\*FAILED\*\*) \| (.*) \| (\d+) s \|$/gm)) runs.push({ id: m[1], what: m[2], ok: m[3] === 'ok', line: m[4], seconds: Number(m[5]) });
  return runs.length ? { version: head[1], at: head[2], runs } : undefined;
}

/** The newest saved release before this one in docs/results (its .json, else its page). */
export function lastSaved(dir: string, version: string): EvalSave | undefined {
  if (!existsSync(dir)) return undefined;
  const versions = [...new Set(readdirSync(dir).map((f) => /^(\d+\.\d+\.\d+)-evals\.(?:md|json)$/.exec(f)?.[1]).filter((v): v is string => Boolean(v)))]
    .filter((v) => versionLess(v, version))
    .sort((a, b) => (versionLess(a, b) ? 1 : -1));
  const v = versions[0];
  if (!v) return undefined;
  const json = join(dir, `${v}-evals.json`);
  if (existsSync(json)) return JSON.parse(readFileSync(json, 'utf8')) as EvalSave;
  return parsePage(readFileSync(join(dir, `${v}-evals.md`), 'utf8'));
}

/** This release against the last: per eval, how it ended then and now, and whether its own words changed. */
export function compareTable(now: EvalSave, last: EvalSave | undefined): string[] {
  if (!last) return ['## Against the last release', '', 'No earlier release page in docs/results to compare with.', ''];
  const out = ['## Against the last release', '', `Sara ${last.version} (${last.at.slice(0, 10)}) against ${now.version}.`, '', `| Eval | ${last.version} | ${now.version} | Change |`, '|---|---|---|---|'];
  const ids = [...new Set([...last.runs.map((r) => r.id), ...now.runs.map((r) => r.id)])];
  for (const id of ids) {
    const a = last.runs.find((r) => r.id === id);
    const b = now.runs.find((r) => r.id === id);
    const cell = (r?: EvalRun) => (r ? `${r.ok ? 'ok' : '**FAILED**'}: ${r.line}` : 'not run');
    const change = !a ? 'new' : !b ? 'not run now' : a.ok !== b.ok ? (b.ok ? 'now ends well' : '**now fails**') : a.line === b.line ? 'same' : 'numbers changed';
    out.push(`| ${id} | ${cell(a)} | ${cell(b)} | ${change} |`);
  }
  out.push('');
  return out;
}

export function evalPage(runs: EvalRun[], meta: { version: string; at: string; model?: string | null; last?: EvalSave }): string {
  const out = [`# Evals that need no paid model`, '', `Sara ${meta.version} · ${meta.at} · ${runs.filter((r) => r.ok).length} of ${runs.length} ended well${meta.model ? ` · model evals on ${meta.model}` : ' · no model'}`, '', '| Eval | What it checks | Ended | Its own words | Time |', '|---|---|---|---|---|'];
  for (const r of runs) out.push(`| ${r.id} | ${r.what} | ${r.ok ? 'ok' : '**FAILED**'} | ${r.line} | ${r.seconds} s |`);
  out.push('', ...compareTable({ version: meta.version, at: meta.at, runs }, meta.last));
  if (!meta.model) out.push('The short model evals run with `--model <a cloud or subscription model>`: tools-model, crisis-model, memory-model, consistency-model.', '');
  return out.join('\n');
}

export const isCloudName = (m: string): boolean => /(?:[:-])cloud$/i.test(m.trim());

function main(): void {
  const { values: opt } = parseArgs({ options: { save: { type: 'boolean' }, only: { type: 'string' }, model: { type: 'string' }, ollama: { type: 'string', default: 'http://127.0.0.1:11434' }, 'any-model': { type: 'boolean' }, quick: { type: 'boolean' } } });
  const only = opt.only ? new Set(opt.only.split(',').map((s) => s.trim())) : undefined;
  const model = opt.model?.trim();
  if (model && !isCloudName(model) && !opt['any-model']) throw new Error(`"${model}" does not look like a cloud model (name:cloud or name-cloud). Real runs here use cloud or subscription models; add --any-model to run on another one.`);
  const ollama = opt.ollama!.replace(/\/v1\/?$/, '').replace(/\/+$/, '');
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
  const at = new Date().toISOString();
  const runs: EvalRun[] = [];
  for (const job of EVAL_JOBS.filter((j) => (!only || only.has(j.id)) && (!j.model || model) && !(opt.quick && j.long))) {
    const t0 = Date.now();
    const args = [...job.args, ...(job.model && model ? job.model(model, ollama) : [])];
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });
    const output = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    const run: EvalRun = { id: job.id, what: job.what, ok: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000), line: resultLine(job, output) };
    runs.push(run);
    console.log(`${run.ok ? 'ok    ' : 'FAILED'} ${run.id.padEnd(18)} ${String(run.seconds).padStart(4)} s  ${run.line}`);
  }
  const resultsDir = join(ROOT, 'docs', 'results');
  const page = evalPage(runs, { version, at, model: model ?? null, last: lastSaved(resultsDir, version) });
  const dir = join(ROOT, 'outputs', 'evals', at.slice(0, 10));
  mkdirSync(dir, { recursive: true });
  const save: EvalSave = { version, at, model: model ?? null, runs };
  writeFileSync(join(dir, 'all.md'), page);
  writeFileSync(join(dir, 'all.json'), JSON.stringify(save, null, 1));
  if (opt.save) {
    writeFileSync(join(resultsDir, `${version}-evals.md`), page);
    writeFileSync(join(resultsDir, `${version}-evals.json`), `${JSON.stringify(save, null, 1)}\n`);
  }
  console.log(`\n${runs.filter((r) => r.ok).length} of ${runs.length} ended well. Written to ${dir}${opt.save ? ` and docs/results/${version}-evals.md (.json)` : ''}`);
  if (runs.some((r) => !r.ok)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
