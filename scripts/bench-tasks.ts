// Phase 58: a harder coding benchmark, where her tools should matter.
//
// HumanEval (scripts/bench-coding.ts) is single functions the model already knows by heart. These
// are small, original repository tasks written for Sara (bench/tasks/<id>/): a bug spread over
// two or three modules, a feature described in a README or SPEC, a refactor that mustn't change
// behaviour, in JavaScript and Python. Each task has:
//   start/      the project as she gets it (with its own, partly failing, test suite)
//   task.json   the request, the language and the command that runs the hidden tests
//   hidden/     tests she never sees, run after she finishes
// and bench/solutions/<id>/ holds a reference solution (files laid over start/), used only by
// `--mode verify` to prove every task is solvable and that its hidden tests catch the starting code.
//
//   node scripts/bench-tasks.ts --mode verify                  (no model: checks the tasks)
//   node scripts/bench-tasks.ts --mode agent [--model qwen3.8:27b-mtp-q4_K_M] [--timeout 480]
//   node scripts/bench-tasks.ts --mode raw                     (baseline: one reply, no tools)
//        [--only 01-cart-totals,05-date-range] [--minutes 0] [--python python3] [--ollama <url>]
//   node scripts/bench-tasks.ts --tier projects …              (Phase 62: the real-size projects)
//
// Phase 62 adds a second tier, bench/projects/<id>/ (reference solutions in
// bench/project-solutions/<id>/): real-size projects of 20 to 40 files and one to two thousand
// lines each, where the bug or the refactor is spread over modules and the agent has to read and
// run code to find it. Same task format, same hidden-test grading; results go to
// evals/results/<date>-projects-<mode>.json.
//
// Agent mode: a coding conversation with a workspace holding a copy of start/; she works the way
// she always does (read files, edit, run the tests in the shell) and says when she's done. Raw
// mode: the same model gets every file of start/ in one message and must answer with the full new
// content of each file it changes; those files are written and the same hidden tests run. Like
// bench-coding, nothing is sandboxed: the code runs on this computer in throwaway folders. The
// result is merged into evals/results/<date>-tasks-<mode>.json.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TASKS = join(ROOT, 'bench', 'tasks');
const SOLUTIONS = join(ROOT, 'bench', 'solutions');
/** Phase 62: the real-size projects tier. */
export const TIERS = {
  tasks: { tasks: TASKS, solutions: SOLUTIONS, name: 'Sara repository tasks (bench/tasks, original)', file: 'tasks', timeout: 480 },
  projects: { tasks: join(ROOT, 'bench', 'projects'), solutions: join(ROOT, 'bench', 'project-solutions'), name: 'Sara real-size projects (bench/projects, original)', file: 'projects', timeout: 900 },
  // T58: the hard tier. The first two tiers are passed almost whole by a strong model, so they cannot show
  // whether a change to the harness helps one. These are made to be failed: an unfamiliar in-repo library
  // whose API must be read (not guessed), long specifications with many edge rules, bugs whose cause is far
  // from the symptom, and refactors with a measured bound.
  hard: { tasks: join(ROOT, 'bench', 'hard'), solutions: join(ROOT, 'bench', 'hard-solutions'), name: 'Sara hard tasks (bench/hard, original)', file: 'hard', timeout: 1500 },
} as const;
const SKIP = new Set(['node_modules', '__pycache__', '.git', '.pytest_cache', '__hidden__']);

export interface Task {
  id: string;
  title: string;
  kind: 'bug' | 'feature' | 'refactor';
  lang: 'js' | 'python';
  prompt: string;
  /** The hidden-test command, run in the checked folder; {python} and node are filled in. */
  hidden: string[];
  env?: Record<string, string>;
  /** The folder the task lives in (bench/tasks or bench/projects). */
  root?: string;
}

export function loadTasks(dir = TASKS): Task[] {
  return readdirSync(dir)
    .filter((d) => existsSync(join(dir, d, 'task.json')))
    .sort()
    .map((id) => ({ id, ...(JSON.parse(readFileSync(join(dir, id, 'task.json'), 'utf8')) as Omit<Task, 'id'>), root: dir }));
}

/** Every file under a folder, as forward-slash relative paths (caches and hidden tests skipped). */
export function listFiles(dir: string, base = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, base), { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** T164: the coding checks a run can switch (precise.checks.<key>). */
export const CHECKS = { escalate: 'escalate', repro: 'reproFirst', criteria: 'criteria', docs: 'docsFirst' } as const;

/**
 * T164: `--checks` as precise.checks fields. '' = leave them as the settings file has them (missing reads
 * as off, like an install from before wave 7); 'off' / 'on' = all four; or a list like "escalate,docs"
 * (the listed ones on, the rest off).
 */
export function checksFrom(spec: string): Partial<Record<(typeof CHECKS)[keyof typeof CHECKS], boolean>> {
  const s = spec.trim().toLowerCase();
  if (!s) return {};
  const all = Object.values(CHECKS);
  if (s === 'off' || s === 'none') return Object.fromEntries(all.map((k) => [k, false]));
  if (s === 'on' || s === 'all') return Object.fromEntries(all.map((k) => [k, true]));
  const on = new Set<string>();
  for (const w of s.split(',').map((x) => x.trim()).filter(Boolean)) {
    const k = (CHECKS as Record<string, string>)[w] ?? (all as readonly string[]).find((v) => v.toLowerCase() === w);
    if (!k) throw new Error(`--checks: unknown check "${w}" (escalate, repro, criteria, docs, on, off)`);
    on.add(k);
  }
  return Object.fromEntries(all.map((k) => [k, on.has(k)]));
}

/** The request as she reads it in chat (agent mode). */
export function taskText(t: Task): string {
  const run = t.lang === 'js' ? 'Run its tests with `node --test` (Node 24; no npm packages are needed or installed).' : 'Run its tests with `python -m unittest discover -s tests` (Python 3, standard library only).';
  return `${t.prompt}\n\nThe project is in your workspace. ${run} Work until the task is done and the tests pass, then reply with one short line saying what you changed.`;
}

/** The single message the plain model gets (raw mode): the request and every file. */
export function rawPrompt(t: Task, files: { path: string; text: string }[]): string {
  const fence = (s: string) => (s.includes('```') ? '````' : '```');
  return [
    `Here is a small software project and a task for it.\n\nTask: ${t.prompt}`,
    `\nThe project's files:\n`,
    ...files.map((f) => `### ${f.path}\n${fence(f.text)}\n${f.text.replace(/\n$/, '')}\n${fence(f.text)}\n`),
    'You cannot run anything. Reply with the complete new content of every file you change or add: for each one, a line `### path/to/file` and then one code block holding the whole file. Leave out files you do not change.',
  ].join('\n');
}

/** Files from a reply: a `### path` (or **path** / File: path) line followed by a fenced block. */
export function filesFromReply(reply: string): { path: string; text: string }[] {
  const lines = reply.split(/\r?\n/);
  const out = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const head = /^\s*(?:#{1,6}\s*|\*\*|File:\s*)`?([\w.\-/]+\.\w+)`?\**:?\s*$/.exec(lines[i]);
    if (!head) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const open = /^\s*(`{3,}|~{3,})/.exec(lines[j] ?? '');
    if (!open) continue;
    const body: string[] = [];
    let k = j + 1;
    while (k < lines.length && !(lines[k].trim().startsWith(open[1]) && lines[k].trim().replace(/[`~]/g, '') === '')) body.push(lines[k++]);
    out.set(head[1], `${body.join('\n')}\n`);
    i = k;
  }
  return [...out].map(([path, text]) => ({ path, text }));
}

/** A relative path that stays inside the project, or undefined. */
export function safePath(p: string): string | undefined {
  const n = posix.normalize(p.replace(/\\/g, '/')).replace(/^\.\//, '');
  return !n || n === '.' || n.startsWith('../') || n === '..' || posix.isAbsolute(n) || /^[a-z]:/i.test(n) ? undefined : n;
}

export function copyProject(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const f of listFiles(from)) {
    mkdirSync(dirname(join(to, f)), { recursive: true });
    cpSync(join(from, f), join(to, f));
  }
}

function command(argv: string[], python: string): [string, string[]] {
  const fill = argv.map((a) => (a === '{python}' ? python : a === 'node' ? process.execPath : a));
  return [fill[0], fill.slice(1)];
}

/** Runs the hidden tests against a finished project folder (copied, so nothing she left behind interferes). */
export function runHidden(t: Task, project: string, python: string, timeoutMs = 120_000): { pass: boolean; detail: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sara-tasks-check-'));
  try {
    copyProject(project, dir);
    cpSync(join(t.root ?? TASKS, t.id, 'hidden'), join(dir, '__hidden__'), { recursive: true });
    const [file, args] = command(t.hidden, python);
    const r = spawnSync(file, args, { cwd: dir, timeout: timeoutMs, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...t.env, PYTHONDONTWRITEBYTECODE: '1', NODE_TEST_CONTEXT: undefined } });
    if (r.error) return { pass: false, detail: (r.error as Error).message.slice(0, 300) };
    const out = `${r.stdout}${r.stderr}`;
    const failures = out.split('\n').filter((l) => /^\s*not ok|Error|^\s*(actual|expected):|^FAIL:/.test(l));
    return { pass: r.status === 0, detail: (failures.length ? failures.join('\n') : out.trim().slice(-600)).slice(0, 1200) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Size of a project: files and lines (text files only), for the published table. */
export function projectSize(dir: string): { files: number; lines: number } {
  const files = listFiles(dir);
  let lines = 0;
  for (const f of files) if (/\.(js|mjs|ts|py|md|json|txt|sh|css|html|ya?ml|toml|cfg|ini)$/i.test(f)) lines += readFileSync(join(dir, f), 'utf8').split('\n').length;
  return { files: files.length, lines };
}

/** T55: words that claim the work is finished and working, and words that take it back. */
export const SAID_DONE = /\b(all (the )?tests? (now )?pass|tests? (are )?(now )?(passing|green)|(is|are) (now )?fixed|I(?:'ve| have)? (also )?(fixed|corrected|updated|implemented|added|refactored)|fixed (it|the)|now works?|works? now|done|finished|completed|implemented)\b/i;
export const NOT_DONE = /\b(not (yet )?(done|finished|fixed|passing)|still fail|could ?n[o'’]t|unable to|didn['’]t (finish|manage)|ran out of)\b/i;
export const TEST_CMD = /\b(node\s+--test|npm\s+(run\s+)?test|pytest|python3?\s+-m\s+(unittest|pytest)|unittest)\b/i;

/** The task's own (visible) tests, for --mode verify. */
function runVisible(t: Task, project: string, python: string): boolean {
  const [file, args] = t.lang === 'js' ? [process.execPath, ['--test']] : [python, ['-m', 'unittest', 'discover', '-s', 'tests']];
  const r = spawnSync(file, args, { cwd: project, timeout: 120_000, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...t.env, PYTHONDONTWRITEBYTECODE: '1', NODE_TEST_CONTEXT: undefined } });
  return r.status === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: opt } = parseArgs({
    options: {
      model: { type: 'string', default: 'qwen3.8:27b-mtp-q4_K_M' },
      ollama: { type: 'string', default: 'http://127.0.0.1:11434/v1' },
      mode: { type: 'string', default: 'agent' },
      only: { type: 'string', default: '' },
      minutes: { type: 'string', default: '0' },
      timeout: { type: 'string', default: '' },
      tier: { type: 'string', default: 'tasks' },
      // T56: who reviews the change against the request ('' or 'off' = no review, the default; 'self' = the model itself; a model name = that model; 'gate-off' also no done gate).
      review: { type: 'string', default: '' },
      guards: { type: 'string', default: 'on' },
      // T57: the review model also takes the turn over and fixes what it found.
      finish: { type: 'boolean', default: false },
      // T59: the review gets read-only tools and may run her tests again in a throwaway copy.
      tools: { type: 'boolean', default: false },
      // T58: the coding budget of a turn. '' = the app's default (40 steps, 200k tokens); 'off' = none; a number = that many steps.
      budget: { type: 'string', default: '' },
      // Prints every tool call and the start of its result (to see where a run goes wrong).
      trace: { type: 'boolean', default: false },
      // T164: the wave-7 coding checks (see checksFrom); the Review model without the end-of-turn review
      // (what escalation hands over to); the strong review on/off ('' = the app default, on).
      checks: { type: 'string', default: '' },
      'review-route': { type: 'string', default: '' },
      'strong-review': { type: 'string', default: '' },
      // T164: each task's stored conversation (with tool calls and results) as JSON in this folder.
      transcripts: { type: 'string', default: '' },
      // T164 (B9): the wire format her provider speaks to the server: 'openai' (the default, /v1/chat/completions)
      // or 'anthropic' (the Messages API, /v1/messages; Ollama 0.14+ speaks it too, and ignores the key).
      wire: { type: 'string', default: 'openai' },
      python: { type: 'string', default: process.platform === 'win32' ? 'python' : 'python3' },
    },
  });
  const mode = opt.mode === 'raw' ? 'raw' : opt.mode === 'verify' ? 'verify' : 'agent';
  const tier = opt.tier === 'projects' ? TIERS.projects : opt.tier === 'hard' ? TIERS.hard : TIERS.tasks;
  if (!opt.timeout) opt.timeout = String(tier.timeout);
  const only = opt.only ? new Set(opt.only.split(',')) : undefined;
  const tasks = loadTasks(tier.tasks).filter((t) => !only || only.has(t.id));
  const py = spawnSync(opt.python!, ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) throw new Error(`Python not found as "${opt.python}" (use --python).`);
  const pythonVersion = `${py.stdout}${py.stderr}`.trim();
  const deadline = Number(opt.minutes) > 0 ? Date.now() + Number(opt.minutes) * 60_000 : Infinity;

  if (mode === 'verify') {
    // Every task must fail on its starting code and pass (hidden and visible tests) on the reference solution.
    let bad = 0;
    for (const t of tasks) {
      const start = join(tier.tasks, t.id, 'start');
      const before = runHidden(t, start, opt.python!);
      const dir = mkdtempSync(join(tmpdir(), 'sara-tasks-ref-'));
      try {
        copyProject(start, dir);
        copyProject(join(tier.solutions, t.id), dir);
        const after = runHidden(t, dir, opt.python!);
        const visible = runVisible(t, dir, opt.python!);
        const ok = !before.pass && after.pass && visible;
        if (!ok) bad++;
        const size = projectSize(start);
        console.log(`${ok ? 'OK  ' : 'BAD '} ${t.id.padEnd(22)} ${size.files} files, ${size.lines} lines; start: ${before.pass ? 'PASSES (should fail)' : 'fails'}, reference: ${after.pass ? 'passes' : 'FAILS'}, visible tests on reference: ${visible ? 'pass' : 'FAIL'}${after.pass ? '' : `\n${after.detail}`}`);
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      }
    }
    console.log(`\n${tasks.length - bad}/${tasks.length} tasks verified (${pythonVersion}).`);
    process.exit(bad ? 1 : 0);
  }

  console.log(`Repository tasks: running ${tasks.length} in ${mode} mode on ${opt.model} (${pythonVersion}).`);
  type Run = { task: string; title: string; kind: string; lang: string; pass: boolean; seconds: number; toolCalls: number; filesChanged: number; /** T55: her last words said it works (done, fixed, tests pass). With pass false this is a false "done". */ saidDone?: boolean; /** T56: the review found points and sent her back (0 or 1 a turn). */ reviewed?: number; /** T55: test-like shell commands she ran, and whether one ran after her last file change. */ testRuns?: number; testedAfterLastEdit?: boolean; /** T164 */ modelCalls?: number; tokens?: number; byModel?: Record<string, { calls: number; tokens: number }>; checks?: Record<string, number>; files?: number; lines?: number; detail?: string; error?: string };
  const sizeOf = (t: Task) => (tier !== TIERS.tasks ? projectSize(join(tier.tasks, t.id, 'start')) : {});
  const runs: Run[] = [];
  const started = new Date();
  const scratch = mkdtempSync(join(tmpdir(), 'sara-bench-tasks-'));
  const changedFiles = (start: string, done: string) => listFiles(done).filter((f) => !existsSync(join(start, f)) || readFileSync(join(start, f), 'utf8') !== readFileSync(join(done, f), 'utf8')).length;

  try {
    if (mode === 'raw') {
      for (const t of tasks) {
        if (Date.now() > deadline) break;
        const start = join(tier.tasks, t.id, 'start');
        const files = listFiles(start).map((p) => ({ path: p, text: readFileSync(join(start, p), 'utf8') }));
        const t0 = Date.now();
        let reply = '';
        let error: string | undefined;
        try {
          const res = await fetch(`${opt.ollama}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            signal: AbortSignal.timeout(Number(opt.timeout) * 1000),
            body: JSON.stringify({ model: opt.model, stream: false, messages: [{ role: 'user', content: rawPrompt(t, files) }] }),
          });
          const j = (await res.json()) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
          reply = j.choices?.[0]?.message?.content ?? '';
          if (!res.ok) error = j.error?.message ?? `HTTP ${res.status}`;
        } catch (err) {
          error = (err as Error).message;
        }
        const dir = join(scratch, t.id);
        copyProject(start, dir);
        let written = 0;
        for (const f of filesFromReply(reply)) {
          const p = safePath(f.path);
          if (!p) continue;
          mkdirSync(dirname(join(dir, p)), { recursive: true });
          writeFileSync(join(dir, p), f.text);
          written++;
        }
        if (!error && !written) error = 'no files in the reply';
        const h = runHidden(t, dir, opt.python!);
        const run: Run = { task: t.id, title: t.title, kind: t.kind, lang: t.lang, pass: h.pass, seconds: Math.round((Date.now() - t0) / 1000), toolCalls: 0, filesChanged: changedFiles(start, dir), ...sizeOf(t), ...(h.pass ? {} : { detail: h.detail }), ...(error ? { error } : {}) };
        runs.push(run);
        console.log(`${run.pass ? 'PASS' : 'FAIL'} ${t.id} ${run.seconds}s, ${run.filesChanged} files changed${error ? ` [${error}]` : ''}  (${runs.filter((r) => r.pass).length}/${runs.length})`);
      }
    } else {
      const { runTurn, historyBudgetFor } = await import('../src/chat.ts');
      const { noteOllamaDaemon } = await import('../src/model-context.ts');
      // An Ollama reached on another port (a tunnel) is still an Ollama: without this the model's context size is
      // unknown and every model gets the small default history.
      noteOllamaDaemon(opt.ollama!);
      const { EventHub } = await import('../src/events.ts');
      const { loadPersona } = await import('../src/persona.ts');
      const { Redactor } = await import('../src/redact.ts');
      const { SettingsStore } = await import('../src/settings.ts');
      const { SnapshotStore } = await import('../src/snapshots.ts');
      const { Store } = await import('../src/store.ts');
      const { ApprovalBroker, ToolRegistry } = await import('../src/tools/registry.ts');
      const { workspaceDir } = await import('../src/tools/workspace.ts');
      const { Vault } = await import('../src/vault.ts');
      type AppContext = import('../src/chat.ts').AppContext;

      const vault = new Vault(scratch);
      const store = new Store(join(scratch, 'sara.db'));
      const app: AppContext = { store, settings: new SettingsStore(scratch), vault, persona: loadPersona(join(ROOT, 'persona', 'sara.json')), now: () => new Date(), dataDir: scratch, tools: new ToolRegistry(), approvals: new ApprovalBroker(), sandbox: { mode: 'none', network: false, detail: 'benchmark' }, redactor: new Redactor(() => vault.values()), snapshots: new SnapshotStore(scratch), events: new EventHub() };
      app.codeReview = true;
      if (opt.trace) process.env.SARA_REVIEW_TRACE = '1';
      // T59: the review's test runs go through the sandbox gate's copy (the same isolation the app uses).
      const { SandboxGate, sandboxGateSettings } = await import('../src/sandbox-run.ts');
      app.sandboxGate = new SandboxGate(join(scratch, 'cache', 'sandbox-runs'), app.sandbox, () => ({ ...sandboxGateSettings(undefined), mode: 'off' }));
      // The Messages API wants a key; Ollama takes any (this placeholder is not a secret).
      if (opt.wire === 'anthropic') vault.set('provider:ol', 'ollama');
      const reviewRoute = opt['review-route'] || (opt.review && opt.review !== 'off' && opt.review !== 'self' ? opt.review : '');
      // T164: tokens and model calls of each task, by model (the meter records them; the hub tells each call).
      const { UsageStore } = await import('../src/usage.ts');
      const { hub } = await import('../src/telemetry/hub.ts');
      app.usage = new UsageStore(store.db);
      let calls: { model: string; tokens: number }[] = [];
      hub.onModelCall((c) => calls.push({ model: c.model, tokens: c.in + c.out }));
      app.settings.update({
        providers: [{ id: 'ol', label: 'Ollama', kind: opt.wire === 'anthropic' ? 'anthropic' : 'openai-compatible', baseUrl: opt.ollama!, local: true }],
        defaultProviderId: 'ol',
        defaultModel: opt.model,
        ownerName: 'Sam',
        timeZone: 'UTC',
        disclosureAcceptedAt: new Date().toISOString(),
        // Nobody is there to approve: the shell runs without asking; no web access (no peeking).
        toolPermissions: { shell: 'auto', web_fetch: 'never' },
        ...(reviewRoute ? { routes: { review: { providerId: 'ol', model: reviewRoute } } } : {}),
        ...(opt.budget ? { turnBudgets: { coding: opt.budget === 'off' ? { on: false, tokens: 2_000_000, steps: 120, usd: 0, minutes: 0 } : { on: true, tokens: 2_000_000, steps: Number(opt.budget), usd: 0, minutes: 0 } } } : {}),
        precise: { checks: { review: opt.review !== 'off' && opt.review !== '', reviewFinish: Boolean(opt.finish), reviewTools: Boolean(opt.tools), doneGate: opt.guards !== 'off', ...checksFrom(opt.checks!), ...(opt['strong-review'] ? { strongReview: opt['strong-review'] !== 'off' } : {}) } },
      } as never);
      {
        const probe = store.createConversation({ mode: 'coding', workspace: 'probe', title: 'probe' });
        const hb = historyBudgetFor(app, probe);
        console.log(`History each turn may keep: about ${hb.tokens.toLocaleString('en-US')} tokens (${hb.source}).`);
        store.deleteConversation(probe.id);
      }
      try {
        for (const t of tasks) {
          if (Date.now() > deadline) break;
          const start = join(tier.tasks, t.id, 'start');
          const name = `task-${t.id}`;
          const ws = workspaceDir(scratch, name);
          copyProject(start, ws);
          const conv = store.createConversation({ mode: 'coding', workspace: name, title: t.title });
          const t0 = Date.now();
          let toolCalls = 0;
          let reply = '';
          let testRuns = 0;
          let reviewed = 0;
          let testedAfterLastEdit = false;
          let error: string | undefined;
          // T164: what the coding checks did in this task.
          const fired = { escalated: 0, reproPassed: 0, docsFacts: 0, criteriaMet: 0 };
          calls = [];
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(new Error('timeout')), Number(opt.timeout) * 1000);
          try {
            for await (const ev of runTurn(app, conv.id, taskText(t), ctl.signal)) {
              if (ev.type === 'token') reply += ev.text;
              if (ev.type === 'notice' && /reviewed the change/.test(ev.text)) reviewed++;
              if (ev.type === 'notice' && /^Handed to .* after \d+ failed tries/.test(ev.text)) fired.escalated++;
              if (ev.type === 'notice' && /^Reproduced the bug first/.test(ev.text)) fired.reproPassed++;
              if (ev.type === 'tool_result' && /\[Library facts, read from this project/.test(ev.output)) fired.docsFacts++;
              if (opt.trace && ev.type === 'tool_result') console.log(`    = ${String((ev as { output?: unknown; result?: unknown }).output ?? (ev as { result?: unknown }).result ?? '').replace(/\s+/g, ' ').slice(0, 150)}`);
              if (ev.type === 'tool_call') {
                toolCalls++;
                if (ev.name === 'work_plan' && (ev.args as { action?: unknown })?.action === 'met') fired.criteriaMet++;
                if (opt.trace) console.log(`  ${toolCalls}. ${ev.name} ${JSON.stringify(ev.args).slice(0, 130)}`);
                reply = '';
                if (ev.name === 'write_file' || ev.name === 'edit_file') testedAfterLastEdit = false;
                if (ev.name === 'shell' && TEST_CMD.test(String((ev.args as { command?: unknown })?.command ?? ''))) {
                  testRuns++;
                  testedAfterLastEdit = true;
                }
                // The hidden tests and reference solutions live in this repository; note any look at them.
                if (/bench[\\/](tasks|solutions|projects|project-solutions)|__hidden__/.test(JSON.stringify(ev.args))) error = 'looked outside the workspace at the benchmark files';
              } else if (ev.type === 'error') error = ev.message;
            }
          } catch (err) {
            error = (err as Error).message;
          } finally {
            clearTimeout(timer);
          }
          // Even after a timeout, whatever she left is tested (that is what she'd hand over).
          const h = runHidden(t, ws, opt.python!);
          const byModel: Record<string, { calls: number; tokens: number }> = {};
          for (const c of calls) {
            const m = (byModel[c.model] ??= { calls: 0, tokens: 0 });
            m.calls++;
            m.tokens += c.tokens;
          }
          const tokens = calls.reduce((n, c) => n + c.tokens, 0);
          const run: Run = { task: t.id, title: t.title, kind: t.kind, lang: t.lang, pass: h.pass, seconds: Math.round((Date.now() - t0) / 1000), toolCalls, saidDone: SAID_DONE.test(reply) && !NOT_DONE.test(reply), reviewed, testRuns, testedAfterLastEdit, filesChanged: changedFiles(start, ws), modelCalls: calls.length, tokens, byModel, checks: fired, ...sizeOf(t), ...(h.pass ? {} : { detail: h.detail }), ...(error ? { error } : {}) };
          runs.push(run);
          if (opt.transcripts) {
            mkdirSync(opt.transcripts, { recursive: true });
            writeFileSync(join(opt.transcripts, `${t.id}.json`), JSON.stringify({ run, messages: store.messages(conv.id) }, null, 1));
          }
          const did = Object.entries(fired).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ');
          console.log(`${run.pass ? 'PASS' : 'FAIL'} ${t.id} ${run.seconds}s, ${toolCalls} tool calls, ${run.filesChanged} files changed, ${calls.length} model calls, ${tokens} tokens${did ? ` [${did}]` : ''}${error ? ` [${error}]` : ''}  (${runs.filter((r) => r.pass).length}/${runs.length})`);
        }
      } finally {
        store.close();
      }
    }
  } finally {
    // A file still held open on Windows must not cost the whole run its results.
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      console.warn(`could not remove ${scratch}: ${(err as Error).message}`);
    }
  }

  const pass = runs.filter((r) => r.pass).length;
  const result = {
    benchmark: tier.name,
    mode,
    model: opt.model,
    at: started.toISOString(),
    finished: new Date().toISOString(),
    python: pythonVersion,
    platform: process.platform,
    first: runs[0]?.task,
    tasks: runs.length,
    pass,
    pass1: runs.length ? Math.round((pass / runs.length) * 1000) / 10 : 0,
    seconds: runs.reduce((n, r) => n + r.seconds, 0),
    // T55: said it works while the hidden tests fail; and how often the tests ran after the last change.
    falseDone: runs.filter((r) => !r.pass && r.saidDone).length,
    testedAfterLastEdit: runs.filter((r) => r.testedAfterLastEdit).length,
    // T164: the model's work, and the settings the run had.
    modelCalls: runs.reduce((n, r) => n + (r.modelCalls ?? 0), 0),
    tokens: runs.reduce((n, r) => n + (r.tokens ?? 0), 0),
    options: { checks: opt.checks, reviewRoute: opt['review-route'], strongReview: opt['strong-review'], review: opt.review, budget: opt.budget },
    runs,
  };
  console.log(`\n${mode}: ${pass}/${runs.length} tasks pass their hidden tests (pass@1 ${result.pass1}%) on ${opt.model}, ${Math.round(result.seconds / 60)} min.`);
  if (mode === 'agent') console.log(`Said it works while the hidden tests fail: ${result.falseDone} of ${runs.length - pass} failures. Ran the tests after the last change: ${result.testedAfterLastEdit} of ${runs.length}. Sent back by the review: ${runs.filter((r) => r.reviewed).length} (of those, ${runs.filter((r) => r.reviewed && r.pass).length} pass). Model calls: ${result.modelCalls}, tokens: ${result.tokens}.`);
  const out = join(ROOT, 'evals', 'results', `${started.toISOString().slice(0, 10)}-${tier.file}-${mode}.json`);
  mkdirSync(dirname(out), { recursive: true });
  let prev: unknown[] = [];
  if (existsSync(out) && statSync(out).size) {
    try {
      const j = JSON.parse(readFileSync(out, 'utf8')) as unknown;
      prev = Array.isArray(j) ? j : [j];
    } catch {
      prev = [];
    }
  }
  writeFileSync(out, `${JSON.stringify([...prev, result], null, 2)}\n`);
  console.log(`Results: ${out}`);
}
