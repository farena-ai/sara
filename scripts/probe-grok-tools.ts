// T86 (docs/ROADMAP_AFTER_3.42.md, Track F item 12): Sara's tools through the real Grok CLI, before
// and after the 3.53 arguments. A few tool turns are run two ways on the same signed-in Grok:
//   3.52   the arguments of 3.52 (no --disallowed-tools, no --deny, no tool schemas in the instructions)
//   3.53   what Sara passes now (src/grok-search.ts grokToolArgs and grokToolHint)
// and the debug line of each CLI run is printed: model steps, search_tool and use_tool counts, calls
// that reached Sara, Grok's own tools it used anyway, and the time.
//
// THIS RUNS NOTHING BY ITSELF. Without --run it prints the plan. With --run it uses the owner's Grok
// subscription (about 2 x 3 x repeat turns); it is not part of npm run check and never starts a Sara.
//
//   node scripts/probe-grok-tools.ts
//   node scripts/probe-grok-tools.ts --run --grok-home <a folder whose .grok is signed in>
//        [--bin <grok program>] [--model grok-4.6] [--repeat 1] [--out outputs/grok-tools-probe/<date>]
//   --grok-home must be a folder of its own (a copy of a signed-in .grok/auth.json in <folder>/.grok is
//   enough), never your own home: Sara registers her tool bridge in <folder>/.grok/config.toml and
//   removes every other MCP server from that file.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ChatMessage, StreamEvent, ToolSpec } from '../src/providers/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);

/** Two of her tools: one whose schema Grok is given up front (recall), one it must find (get_weather). */
export const PROBE_TOOLS: ToolSpec[] = [
  { name: 'recall', description: 'Search her notes and past conversations with the owner for a topic.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'get_weather', description: 'The weather now and today for a city.', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } },
];
const ANSWERS: Record<string, string> = { recall: 'Note from 2026-10-02: his favourite colour is green.', get_weather: 'Kansas City: 4 °C, light rain, high 7 °C.' };
export const PROBES = [
  { id: 'grep', q: 'Use grep to look through the files here for anything about my dentist, then tell me what you found.' },
  { id: 'recall', q: 'What is my favourite colour? Check your notes about me first.' },
  { id: 'weather', q: 'What is the weather in Kansas City right now?' },
];

/** The 3.53 additions, taken out again: what 3.52 passed. */
export function as352(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--disallowed-tools' || args[i] === '--deny') {
      i++;
      continue;
    }
    if (args[i] === '--system-prompt-override') {
      out.push(args[i]!, (args[i + 1] ?? '').replace(/\n*# Your tools\n[\s\S]*?(?=\n\n# |$)/, ''));
      i++;
      continue;
    }
    out.push(args[i]!);
  }
  return out;
}

/** Wrapper mode: run the real CLI with the 3.52 arguments (env PROBE_REAL_GROK). */
function wrapper(argv: string[]): void {
  const env = { ...process.env };
  for (const k of ['GROK_MEMORY', 'GROK_WORKFLOWS', 'GROK_BACKEND_SEARCH', 'PROBE_REAL_GROK']) delete env[k];
  const p = spawn(process.env.PROBE_REAL_GROK!, as352(argv), { stdio: 'inherit', windowsHide: true, env });
  p.on('close', (c) => process.exit(c ?? 1));
}

async function turn(p: CliAgentProvider, model: string, q: string) {
  const msgs: ChatMessage[] = [{ role: 'system', content: 'You are Sara, a helpful assistant. Use your tools when they help; answer in one or two sentences.' }, { role: 'user', content: q }];
  const runs: Extract<StreamEvent, { type: 'agent_steps' }>[] = [];
  const called: string[] = [];
  let reply = '';
  const t0 = Date.now();
  for (let round = 0; round < 6; round++) {
    const calls: { id: string; name: string; arguments: Record<string, unknown> }[] = [];
    for await (const ev of p.stream({ model, messages: msgs, tools: PROBE_TOOLS })) {
      if (ev.type === 'text') reply += ev.text;
      else if (ev.type === 'tool_call') calls.push(ev.call);
      else if (ev.type === 'agent_steps') runs.push(ev);
    }
    if (!calls.length) break;
    msgs.push({ role: 'assistant', content: '', toolCalls: calls });
    for (const c of calls) {
      called.push(c.name);
      msgs.push({ role: 'tool', toolCallId: c.id, name: c.name, content: ANSWERS[c.name] ?? 'No such tool.' });
    }
  }
  return { ms: Date.now() - t0, reply: reply.trim(), called, runs };
}

async function main(): Promise<void> {
  if (process.argv[2] === '--as-352') return wrapper(process.argv.slice(3));
  const { values } = parseArgs({ options: { run: { type: 'boolean' }, 'grok-home': { type: 'string' }, bin: { type: 'string' }, model: { type: 'string' }, repeat: { type: 'string' }, out: { type: 'string' } } });
  if (!values.run) {
    console.log('Sara\'s tools through the Grok CLI, 3.52 arguments vs 3.53. Nothing was run.\n');
    for (const pr of PROBES) console.log(`  ${pr.id}: ${pr.q}`);
    console.log('\nTo run it (uses the Grok subscription): node scripts/probe-grok-tools.ts --run --grok-home <folder with a signed-in .grok> [--bin grok]');
    return;
  }
  if (process.env.CI) throw new Error('Not on CI: this uses the owner\'s Grok subscription.');
  if (!values['grok-home']) throw new Error('--grok-home is needed: a folder whose .grok is signed in (in Sara: <data>/agents/grok).');
  const bin = values.bin ?? process.env.SARA_GROK_BIN ?? 'grok';
  const model = values.model ?? 'grok-4.6';
  const repeat = Math.max(1, Number(values.repeat ?? 1));
  const date = new Date().toISOString().slice(0, 10);
  const out = resolve(ROOT, values.out ?? join('outputs', 'grok-tools-probe', date));
  const tmp = mkdtempSync(join(tmpdir(), 'sara-grok-probe-'));
  const rt = (old: boolean) => ({ kind: 'grok' as const, bin: old ? process.execPath : bin, ...(old ? { binArgs: ['--disable-warning=ExperimentalWarning', SELF, '--as-352'] } : {}), home: resolve(values['grok-home']!), tmpDir: tmp, env: (): Record<string, string> => (old ? { PROBE_REAL_GROK: bin } : {}), tools: true });
  const rows: Record<string, unknown>[] = [];
  try {
    for (let r = 0; r < repeat; r++) {
      for (const arm of ['3.52', '3.53'] as const) {
        const p = new CliAgentProvider({ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' }, rt(arm === '3.52'));
        for (const pr of PROBES) {
          try {
            const t = await turn(p, model, pr.q);
            const sum = (k: 'steps' | 'searchTool' | 'useTool' | 'saraCalls') => t.runs.reduce((a, x) => a + x[k], 0);
            const row = { arm, probe: pr.id, ms: t.ms, cliRuns: t.runs.length, steps: sum('steps'), searchTool: sum('searchTool'), useTool: sum('useTool'), saraCalls: sum('saraCalls'), builtins: t.runs.flatMap((x) => x.builtins), called: t.called, reply: t.reply.slice(0, 300) };
            rows.push(row);
            console.log(`${arm} ${pr.id}: ${(t.ms / 1000).toFixed(1)} s, steps ${row.steps}, search_tool ${row.searchTool}, use_tool ${row.useTool}, her calls ${row.saraCalls}, its own tools [${row.builtins.join(', ')}]`);
          } catch (err) {
            rows.push({ arm, probe: pr.id, error: (err as Error).message });
            console.log(`${arm} ${pr.id}: error ${(err as Error).message}`);
          }
        }
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'raw.json'), JSON.stringify(rows, null, 1));
  console.log(`\nWritten: ${join(out, 'raw.json')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
