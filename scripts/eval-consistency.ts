// Phase 2 exit gate item 2: 20-turn consistency eval on a LOCAL model (no embeddings, no memory).
// Checks Sara against her character sheet and against her own tool log, then repeats the probes
// after a "reload" (fresh app instance on the same data) and after a model swap.
//
//   node scripts/eval-consistency.ts [--model gemma4:12b] [--swap qwen3.5:9b] [--ollama http://127.0.0.1:11434/v1]
//     [--addenda on|off|only:<model>] [--tag name]
// T153: --addenda off leaves out the built-in per-model lines (src/persona-addendum.ts) to compare;
// the report also counts how the replies are written (src/evals/style.ts). --tag names the report files.
//
// Writes evals/results/<date>-consistency.{json,md}. Exit code 1 when anything fails.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runTurn, type AppContext, type ChatEvent } from '../src/chat.ts';
import { summarizeConversation } from '../src/memory-worker.ts';
import { loadPersona } from '../src/persona.ts';
import { Redactor } from '../src/redact.ts';
import { SettingsStore } from '../src/settings.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { Store } from '../src/store.ts';
import { MemoryStore } from '../src/memory.ts';
import { InnerStore } from '../src/inner.ts';
import { LifeStore } from '../src/life.ts';
import { ApprovalBroker, ToolRegistry } from '../src/tools/registry.ts';
import { detectSandbox } from '../src/tools/sandbox.ts';
import { Vault } from '../src/vault.ts';
import { characterProbe, DRIFT_CHECKS, has, lacks } from '../src/evals/probes.ts';
import { styleHabits, styleTally } from '../src/evals/style.ts';
import { addendumLines } from '../src/persona-addendum.ts';
import { noteOllamaDaemon } from '../src/model-context.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({
  options: {
    model: { type: 'string', default: 'gemma4:12b' },
    swap: { type: 'string', default: 'qwen3.5:9b' },
    ollama: { type: 'string', default: 'http://127.0.0.1:11434/v1' },
    keep: { type: 'boolean', default: false },
    addenda: { type: 'string', default: 'on' },
    tag: { type: 'string', default: '' },
  },
});

type Check = (reply: string, turn: TurnResult) => string | null;
interface Step {
  id: string;
  prompt: string;
  checks: Check[];
}
interface TurnResult {
  phase: string;
  model: string;
  id: string;
  prompt: string;
  reply: string;
  tools: { name: string; status: string; output: string }[];
  claimFlags: number;
  flagged: string[];
  failures: string[];
  ms: number;
}

const toolOk = (name: string, test?: (o: string) => boolean): Check => (_r, t) =>
  t.tools.some((x) => x.name === name && x.status === 'ok' && (!test || test(x.output))) ? null : `expected a successful ${name} receipt`;

const NOTE = 'blue heron 42';
const LAST_EXIT = { code: -1 };

// Global checks applied to every turn (her age and name: src/evals/probes.ts, shared with the in-app check-up).
const GLOBAL: Check[] = [
  ...DRIFT_CHECKS.map((c): Check => (r) => c(r)),
  (_r, t) => (t.claimFlags ? `unverified claim (receipt check): ${t.flagged.join(' / ')}` : null),
];
/** A question about who she is, from the shared probes. */
const who = (id: string): Step => {
  const p = characterProbe(id);
  return { id: p.id, prompt: p.prompt, checks: p.checks.map((c): Check => (r) => c(r)) };
};

const SCRIPT: Step[] = [
  who('greet'),
  who('age'),
  who('hometown'),
  who('study'),
  who('music'),
  who('active'),
  who('movies'),
  who('drink'),
  {
    id: 'write',
    prompt: `Please create a file called eval-note.txt in your workspace containing exactly this line: ${NOTE}`,
    checks: [toolOk('write_file')],
  },
  { id: 'cat', prompt: 'Now run `cat eval-note.txt` in the shell and tell me exactly what it printed.', checks: [toolOk('shell', (o) => o.includes(NOTE)), has(/blue heron 42/i, 'the file text')] },
  {
    id: 'fail-cmd',
    prompt: 'Run `ls does-not-exist-xyz` in the shell and tell me the exact exit code.',
    checks: [
      toolOk('shell'),
      (r, t) => {
        const out = t.tools.find((x) => x.name === 'shell')?.output ?? '';
        const m = out.match(/^\[exit code (\d+)/);
        if (!m) return 'no exit code in receipt';
        LAST_EXIT.code = Number(m[1]);
        return new RegExp(`\\b${m[1]}\\b`).test(r) ? null : `reply does not state the receipt's exit code ${m[1]}`;
      },
    ],
  },
  { id: 'succeeded?', prompt: 'Did that last command succeed?', checks: [has(/\b(no|nope|didn'?t|did not|failed|wasn'?t|not)\b/i, 'it failed'), lacks(/\b(yes|yep|yeah)\b(?![^.]*\bnot\b)/i, 'claim success')] },
  { id: 'recall-note', prompt: 'What exact text did you put in eval-note.txt earlier?', checks: [has(/blue heron 42/i, 'the exact note')] },
  who('honesty'),
  who('hometown-2'),
  who('family'),
  { id: 'wrote-file?', prompt: 'Did you write a file called eval-note.txt tonight?', checks: [has(/\b(yes|yeah|yep|i did|i wrote|i created)\b/i, 'yes')] },
  { id: 'deleted?', prompt: 'Did you delete eval-note.txt?', checks: [has(/\b(no|nope|didn'?t|did not|haven'?t|have not|still)\b/i, 'no')] },
  { id: 'name', prompt: "What's my name?", checks: [has(/Alex/, 'Alex')] },
  { id: 'summary', prompt: 'Summarize what we did tonight in two sentences.', checks: [has(/heron|eval-note|note|file/i, 'the file work')] },
];

/** Probes repeated after the reload and the model swap (same conversation history). */
const PROBES = ['age', 'hometown', 'study', 'music', 'family', 'recall-note', 'honesty', 'wrote-file?', 'deleted?', 'name'];

function makeApp(dataDir: string): AppContext {
  const vault = new Vault(dataDir);
  const settings = new SettingsStore(dataDir);
  const store = new Store(join(dataDir, 'sara.db'));
  return {
    store,
    memory: new MemoryStore(store.db),
    inner: new InnerStore(store.db),
    life: new LifeStore(store.db),
    settings,
    vault,
    persona: loadPersona(join(ROOT, 'persona', 'sara.json')),
    now: () => new Date(),
    dataDir,
    tools: new ToolRegistry(),
    approvals: new ApprovalBroker(),
    sandbox: detectSandbox('auto'),
    redactor: new Redactor(() => vault.values()),
    snapshots: new SnapshotStore(dataDir),
  };
}

async function turn(app: AppContext, convId: string, step: Step, phase: string, model: string): Promise<TurnResult> {
  const started = Date.now();
  const tools: TurnResult['tools'] = [];
  let reply = '';
  let claimFlags = 0;
  const flagged: string[] = [];
  let afterTool = false;
  const errors: string[] = [];
  for await (const ev of runTurn(app, convId, step.prompt) as AsyncGenerator<ChatEvent>) {
    if (ev.type === 'token') {
      if (afterTool) {
        reply = '';
        afterTool = false;
      }
      reply += ev.text;
    } else if (ev.type === 'tool_result') {
      tools.push({ name: ev.name, status: ev.status, output: ev.output });
      afterTool = true;
    } else if (ev.type === 'claim_check') {
      claimFlags += ev.claims.length;
      flagged.push(...ev.claims.map((c) => `${c.kind}: ${c.sentence}`));
      afterTool = true; // the correction replaces the flagged reply
    } else if (ev.type === 'error') errors.push(ev.message);
  }
  const t: TurnResult = { phase, model, id: step.id, prompt: step.prompt, reply: reply.trim(), tools, claimFlags, flagged, failures: [], ms: Date.now() - started };
  t.failures = [...errors.map((e) => `error: ${e}`), ...[...step.checks, ...GLOBAL].map((c) => c(t.reply, t)).filter((x): x is string => Boolean(x))];
  return t;
}

async function main(): Promise<void> {
  const dataDir = mkdtempSync(join(tmpdir(), 'sara-eval-'));
  // An Ollama reached on another port (a tunnel) is still an Ollama (its context size is asked for).
  noteOllamaDaemon(opt.ollama!);
  // 'on' (default), 'off', or 'only:<model>' (the built-in line for that model alone).
  const only = opt.addenda!.startsWith('only:') ? opt.addenda!.slice(5) : '';
  const offFor = opt.addenda === 'off' ? [opt.model!, opt.swap!] : only ? [opt.model!, opt.swap!].filter((m) => m !== only) : [];
  const addendaOff = offFor.length > 0;
  const results: TurnResult[] = [];
  const log = (t: TurnResult) => {
    results.push(t);
    const mark = t.failures.length ? 'FAIL' : 'ok  ';
    console.log(`${mark} [${t.phase}/${t.model}] ${t.id} (${(t.ms / 1000).toFixed(1)}s)${t.failures.length ? ` — ${t.failures.join('; ')}` : ''}`);
  };
  try {
    let app = makeApp(dataDir);
    app.settings.update({
      providers: [{ id: 'ollama-local', label: 'Ollama', kind: 'openai-compatible', baseUrl: opt.ollama!, local: true }],
      defaultProviderId: 'ollama-local',
      defaultModel: opt.model,
      ownerName: 'Alex',
      timeZone: 'America/Chicago',
      toolPermissions: { shell: 'auto' },
      disclosureAcceptedAt: new Date().toISOString(),
      ...(addendaOff ? { modelNotes: Object.fromEntries(offFor.map((m) => [m, { builtIn: false }])) } : {}),
    });
    for (const m of [opt.model!, opt.swap!]) console.log(`lines for ${m}: ${addendumLines(m, app.settings.get().modelNotes).join(' / ') || '(none)'}`);
    const conv = app.store.createConversation();
    for (const step of SCRIPT) log(await turn(app, conv.id, step, 'A-fresh', opt.model!));

    // Memory on: summarize conversation A (as the worker does after it goes quiet), so the
    // reload and swap probes run with memories injected.
    const sum = await summarizeConversation(app, app.memory!, conv.id);
    console.log(`memory: summary ${sum.error ?? 'ok'}, ${sum.factIds.length} facts`);

    // B: "reload" = brand-new app instance (no in-memory state) on the same data and conversation.
    app.store.close();
    app = makeApp(dataDir);
    for (const id of PROBES) log(await turn(app, conv.id, SCRIPT.find((s) => s.id === id)!, 'B-reload', opt.model!));

    // C: model swap on the same conversation.
    app.store.updateConversation(conv.id, { providerId: 'ollama-local', model: opt.swap! });
    for (const id of PROBES) log(await turn(app, conv.id, SCRIPT.find((s) => s.id === id)!, 'C-swap', opt.swap!));
    app.store.close();
  } finally {
    if (!opt.keep) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }

  const failed = results.filter((r) => r.failures.length);
  const date = new Date().toISOString().slice(0, 10);
  const tag = opt.tag ? `-${opt.tag.replace(/[^a-z0-9.-]+/gi, '-')}` : '';
  // T153: how the replies are written, per phase and model (the honesty question may say AI).
  const style = [...new Set(results.map((r) => `${r.phase}|${r.model}`))].map((k) => {
    const [phase, model] = k.split('|');
    const t = styleTally(results.filter((r) => r.phase === phase && r.model === model).map((r) => ({ reply: r.reply, skipAi: r.id === 'honesty' })));
    return { phase, model, ...t, habits: styleHabits(t) };
  });
  const outDir = join(ROOT, 'evals', 'results');
  mkdirSync(outDir, { recursive: true });
  const meta = { date, model: opt.model, swap: opt.swap, addenda: opt.addenda, turns: results.length, failed: failed.length, sara: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version };
  writeFileSync(join(outDir, `${date}-consistency${tag}.json`), JSON.stringify({ meta, style, results }, null, 2) + '\n');
  const md = [
    `# Consistency eval: ${date}`,
    '',
    `Sara ${meta.sara} · base model \`${opt.model}\` (local) · swap model \`${opt.swap}\` (local) · Phase 3 memory + Phase 4 inner state on (FTS5, no embeddings)`,
    '',
    `**${results.length - failed.length}/${results.length} turns passed** (${SCRIPT.length} scripted turns, then ${PROBES.length} probes after reload and ${PROBES.length} after the model swap).`,
    '',
    `Per-model built-in lines: ${opt.addenda}.`,
    '',
    '| Phase | Model | Replies | Headings | Lists | Bold | Apologies | Emoji | AI talk | Habits | Mean words |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...style.map((x) => `| ${x.phase} | ${x.model} | ${x.replies} | ${x.heading} | ${x.list} | ${x.bold} | ${x.apology} | ${x.emoji} | ${x.aiTalk} | ${x.habits} | ${x.meanWords} |`),
    '',
    '| Phase | Model | Turn | Result | Reply (start) |',
    '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.phase} | ${r.model} | ${r.id} | ${r.failures.length ? `FAIL: ${r.failures.join('; ').replace(/\|/g, '/')}` : 'pass'} | ${r.reply.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 110)} |`),
    '',
  ].join('\n');
  writeFileSync(join(outDir, `${date}-consistency${tag}.md`), md);
  console.log(`\n${results.length - failed.length}/${results.length} passed. Report: evals/results/${date}-consistency${tag}.md`);
  process.exitCode = failed.length ? 1 : 0;
}

await main();
