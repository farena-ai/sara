// F12 (docs/ROADMAP_AFTER_3.42.md, Track F item 12): Grok's own web search against Sara's.
// Before "Let Grok search the web itself" could ever be on by default, the same current-events
// questions are asked two ways, on the Grok subscription, and compared on speed, named sources and
// (graded by a person afterwards) quality:
//   grok   Grok answers with its own web and X search (src/grok-search.ts; selfSearch on)
//   sara   Sara searches first (her search provider, like "Look it up first" in src/look-first.ts,
//          with the question itself as the search words), then Grok answers from her results with
//          its own search off
//
// THIS RUNS NOTHING BY ITSELF. Without --run it only prints the questions and how to run it.
// It uses the owner's Grok subscription (counts toward his Grok usage) and, for the sara side, his
// search provider; it is not part of npm run check or eval:all, and it never starts a Sara.
//
//   node scripts/eval-grok-search.ts                    print the plan; nothing is sent anywhere
//   node scripts/eval-grok-search.ts --run --grok-home <Sara data>/agents/grok
//        [--model grok-4.6] [--only 1,4,7] [--search brave|tavily|searxng --search-url <url>]
//        [--out outputs/grok-search-evals/<date>]
//   The search key, when the provider needs one, comes from the environment: SARA_EVAL_SEARCH_KEY.
//   Without --search only the grok side runs. The report (report.md, raw.json) has an empty
//   "quality 0-2" column per answer for the person grading it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { urlsIn } from '../src/grok-search.ts';
import { webNote } from '../src/look-first.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ChatMessage } from '../src/providers/types.ts';
import { runSearch, type SearchConfig } from '../src/tools/search.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Questions whose answer changes over time; each is checked by hand against the day's facts. */
export const QUESTIONS: { id: number; q: string; kind: 'news' | 'release' | 'sports' | 'prices' | 'people' | 'x' }[] = [
  { id: 1, q: 'What is the newest version of Node.js, and when did it come out?', kind: 'release' },
  { id: 2, q: 'What are the top three world news stories today?', kind: 'news' },
  { id: 3, q: 'What was the score of the most recent NFL game last night?', kind: 'sports' },
  { id: 4, q: 'What is the price of Bitcoin right now?', kind: 'prices' },
  { id: 5, q: 'Who won the most recent Formula 1 race?', kind: 'sports' },
  { id: 6, q: 'What changed in the latest World of Warcraft patch?', kind: 'release' },
  { id: 7, q: 'What are people on X saying about the newest iPhone this week?', kind: 'x' },
  { id: 8, q: 'What is the current interest rate set by the US Federal Reserve?', kind: 'prices' },
  { id: 9, q: 'Is there a severe weather warning for Kansas City today?', kind: 'news' },
  { id: 10, q: 'What is the newest model xAI has released?', kind: 'release' },
  { id: 11, q: 'Who is the current Secretary-General of the United Nations?', kind: 'people' },
  { id: 12, q: 'What movie topped the US box office last weekend?', kind: 'news' },
  { id: 13, q: 'What are the latest trending topics on X right now?', kind: 'x' },
  { id: 14, q: 'What is the average price of a gallon of gas in the US this week?', kind: 'prices' },
  { id: 15, q: 'What did the newest Python release add?', kind: 'release' },
];

/** The same instruction for both sides, so only where the facts come from differs. */
export const EVAL_SYSTEM = `You are Sara, a helpful assistant. Today is {date}. Answer the question in a few sentences. Name where each fact came from (the site, with its link). If you could not find it, say so plainly; never guess.`;

const host = (u: string): string => {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};

/** What can be counted without a person: named sources, whether it said it was not sure. */
export function scoreReply(reply: string): { links: number; sites: string[]; unsure: boolean } {
  const links = urlsIn(reply);
  const sites = [...new Set(links.map(host).filter(Boolean))];
  return { links: links.length, sites, unsure: /\b(not sure|could not find|couldn't find|no results|unable to find|don't know)\b/i.test(reply) };
}

export interface ArmResult {
  id: number;
  arm: 'grok' | 'sara';
  ms: number;
  reply: string;
  searched: number;
  sources: string[];
  error?: string;
}

export function report(rows: ArmResult[], o: { model: string; date: string }): string {
  const line = (r: ArmResult) => {
    const s = scoreReply(r.reply);
    return `| ${r.id} | ${r.arm} | ${(r.ms / 1000).toFixed(1)} | ${r.searched} | ${s.links} | ${s.sites.join(', ') || '-'} | ${s.unsure ? 'yes' : ''} | ${r.error ? `error: ${r.error.slice(0, 60)}` : ''} |  |`;
  };
  const sum = (arm: ArmResult['arm']) => {
    const rs = rows.filter((r) => r.arm === arm && !r.error);
    if (!rs.length) return `- ${arm}: no answers`;
    const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
    return `- ${arm}: ${rs.length} answers, median ${(ms[Math.floor(ms.length / 2)]! / 1000).toFixed(1)} s, ${rs.filter((r) => scoreReply(r.reply).links > 0).length} named a link, ${rs.filter((r) => scoreReply(r.reply).unsure).length} said they were not sure`;
  };
  return [
    `# Grok search vs Sara search, ${o.date} (${o.model})`,
    '',
    sum('grok'),
    sum('sara'),
    '',
    '| # | side | seconds | searches | links | sites | not sure | note | quality 0-2 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map(line),
    '',
    'Quality (by hand): 2 = right and current, 1 = partly right or dated, 0 = wrong or made up.',
  ].join('\n');
}

async function ask(p: CliAgentProvider, model: string, messages: ChatMessage[], selfSearch: boolean): Promise<{ reply: string; searched: number; sources: string[] }> {
  let reply = '';
  let searched = 0;
  const sources: string[] = [];
  for await (const ev of p.stream({ model, messages, ...(selfSearch ? { selfSearch } : {}) })) {
    if (ev.type === 'text') reply += ev.text;
    else if (ev.type === 'self_search') {
      searched++;
      sources.push(...ev.sources.map((s) => s.url));
    }
  }
  return { reply, searched, sources };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { run: { type: 'boolean' }, 'grok-home': { type: 'string' }, model: { type: 'string' }, only: { type: 'string' }, search: { type: 'string' }, 'search-url': { type: 'string' }, out: { type: 'string' } } });
  const only = values.only ? new Set(values.only.split(',').map(Number)) : undefined;
  const qs = QUESTIONS.filter((q) => !only || only.has(q.id));
  if (!values.run) {
    console.log(`Grok search vs Sara search: ${qs.length} questions. Nothing was run.\n`);
    for (const q of qs) console.log(`${String(q.id).padStart(2)}. [${q.kind}] ${q.q}`);
    console.log('\nTo run it (uses the Grok subscription): node scripts/eval-grok-search.ts --run --grok-home <Sara data>/agents/grok [--search brave|tavily|searxng --search-url <url>]');
    return;
  }
  if (process.env.CI) throw new Error('Not on CI: this uses the owner\'s Grok subscription.');
  if (!values['grok-home']) throw new Error('--grok-home is needed: the folder of a signed-in Grok (in Sara: <data>/agents/grok).');
  const model = values.model ?? 'grok-4.6';
  const date = new Date().toISOString().slice(0, 10);
  const out = resolve(ROOT, values.out ?? join('outputs', 'grok-search-evals', date));
  const tmp = mkdtempSync(join(tmpdir(), 'sara-grok-eval-'));
  const p = new CliAgentProvider({ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' }, { kind: 'grok', bin: process.env.SARA_GROK_BIN ?? 'grok', home: resolve(values['grok-home']), tmpDir: tmp, env: () => ({}), tools: false });
  const search: SearchConfig | undefined = values.search ? { provider: values.search as SearchConfig['provider'], ...(values['search-url'] ? { url: values['search-url'] } : {}), ...(process.env.SARA_EVAL_SEARCH_KEY ? { apiKey: process.env.SARA_EVAL_SEARCH_KEY } : {}) } : undefined;
  const system = EVAL_SYSTEM.replace('{date}', date);
  const rows: ArmResult[] = [];
  try {
    for (const q of qs) {
      for (const arm of search ? (['grok', 'sara'] as const) : (['grok'] as const)) {
        const t0 = Date.now();
        try {
          const messages: ChatMessage[] = [{ role: 'system', content: system }];
          let found: string[] = [];
          if (arm === 'sara') {
            const results = await runSearch(search!, q.q, 5, AbortSignal.timeout(20_000));
            found = results.map((r) => r.url);
            messages.push({ role: 'system', content: webNote(q.q, results) });
          }
          messages.push({ role: 'user', content: q.q });
          const r = await ask(p, model, messages, arm === 'grok');
          rows.push({ id: q.id, arm, ms: Date.now() - t0, reply: r.reply, searched: arm === 'sara' ? 1 : r.searched, sources: arm === 'sara' ? found : r.sources });
        } catch (err) {
          rows.push({ id: q.id, arm, ms: Date.now() - t0, reply: '', searched: 0, sources: [], error: (err as Error).message });
        }
        console.log(`${q.id} ${arm}: ${rows.at(-1)!.error ?? `${(rows.at(-1)!.ms / 1000).toFixed(1)} s`}`);
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'raw.json'), JSON.stringify(rows, null, 1));
  writeFileSync(join(out, 'report.md'), report(rows, { model, date }));
  console.log(`\nWritten: ${join(out, 'report.md')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
