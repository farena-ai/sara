// Z6 (docs/TOOL_EVALS.md): does a message reach the right tool and the right model?
//
// Three questions, asked of a real, throwaway Sara (her whole tool list, her real instructions):
//   1. OFFER   When the person asks for something, is the tool for it in the list she sends the model
//              (the short tool list, src/lean.ts), or would the model have to look for it first?
//   2. ROUTE   Which model does the message go to (chat, research, coding: src/chat.ts)?
//   3. CHOICE  Given that list and those instructions, which tool does a real model reach for first?
//
// How: this script starts `node src/main.ts` on a temporary data folder (never the owner's Sara),
// with one "model provider" that is this script itself. Every model request Sara makes lands here,
// so the script sees exactly what a model would be sent: the tools offered, the model asked for,
// the size of the instructions. For 1 and 2 no model is needed (the script answers "ok"). For 3 the
// request is passed on to a real model (any OpenAI-style server, e.g. Ollama on this computer), its
// first move is written down, and Sara is still answered "ok": no tool ever runs, nothing is sent
// anywhere, and the chosen tool is never carried out.
//
//   node scripts/eval-tools.ts                      offer and route only (no model, about a minute)
//   node scripts/eval-tools.ts --model qwen3:8b     also ask a real model (Ollama on this computer)
//        [--upstream http://127.0.0.1:11434/v1] [--ollama: the upstream is an Ollama daemon on another port, e.g. a tunnel] [--ctx 32768] [--only id,id] [--list-tools] [--out outputs/tool-evals/<date>]
//   node scripts/eval-tools.ts --embed nomic-embed-text   with tools also picked by meaning (src/tool-meaning.ts)
//   node scripts/eval-tools.ts --embed bge-m3 --adopt      the same, but she has to turn Meaning search on herself (src/meaning-auto.ts)
//   node scripts/eval-tools.ts --cpu [--model m --upstream http://127.0.0.1:<tunnel>/v1 --ollama]   T174: the stand-in
//        acts as an Ollama daemon that runs the model on the processor (/api/ps size_vram 0), so she sizes her
//        prompt to the small context she picks (8k); the real model is asked with that same context.
//   node scripts/eval-tools.ts --accounts [--model m]  B2: the cases for tools that need a connected account (mail,
//        calendar, GitHub, Home Assistant, a paired computer), all faked locally (scripts/eval-tools-accounts.ts)
//   A key for a hosted model is read from the EVAL_API_KEY environment variable (never written out).
//   node scripts/eval-tools.ts --via claude --model sonnet [--only id,id]   A2: through the Claude subscription
//        (the signed-in `claude` program, the same provider code as Sara's; --via grok: the Grok CLI).
//        The program runs in a private home folder (--cli-home, default a temporary one): sign it in with
//        EVAL_CLAUDE_TOKEN (a `claude setup-token` token, never written out), or point --cli-home at a
//        home folder where it is already signed in. --cli-bin picks the program (default: `claude` / `grok`).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ACCOUNT_CASES, CASES, grade, type EvalCase, type Move, type Verdict } from '../src/evals/tool-cases.ts';
import { FAKE_ACCOUNTS, fakeAccounts, pairFakeComputer } from './eval-tools-accounts.ts';
import type { WsConnection } from '../src/ws.ts';
import { CliAgentProvider, closeAgentSessions, type AgentKind } from '../src/providers/cli-agent.ts';
import type { ChatMessage, ToolSpec } from '../src/providers/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The models named in the throwaway settings: which one a request asks for tells the route. */
export const ROUTE_MODELS = { chat: 'eval-chat', research: 'eval-research', coding: 'eval-coding', quick: 'eval-quick', background: 'eval-background' } as const;
export type RouteName = keyof typeof ROUTE_MODELS;
export const routeOfModel = (model: string): RouteName | 'other' => (Object.entries(ROUTE_MODELS).find(([, m]) => m === model)?.[0] as RouteName | undefined) ?? 'other';

export interface Seen {
  model: string;
  tools: string[];
  /** Characters of the tool list as sent (names, descriptions, schemas). */
  toolChars: number;
  /** Characters of the instructions (system messages). */
  systemChars: number;
  /** --cpu: the context (num_ctx) she asked the daemon for. */
  numCtx?: number;
}

/** What a model did first: the tools it called (in order) and whether it wrote words. */
export { grade, type Move, type Verdict } from '../src/evals/tool-cases.ts';

export interface CaseResult {
  id: string;
  text: string;
  want: string[];
  /** 1. Was a wanted tool offered? ('n/a' when the case wants no tool.) */
  offered: boolean | 'n/a';
  /** 2. The route taken, and whether it is the one the case expects. */
  route: string;
  routeOk: boolean | 'n/a';
  seen?: Seen;
  /** 3. With a model: what it did and how that counts. */
  move?: Move;
  verdict?: Verdict;
  ms?: number;
  error?: string;
}

/** Reads an OpenAI-style streamed (or plain) answer: the tool calls by index, and the words. */
export function readMove(body: string): Move {
  const names = new Map<number, string>();
  let text = '';
  const take = (choice: { delta?: { content?: unknown; tool_calls?: { index?: number; function?: { name?: string } }[] }; message?: { content?: unknown; tool_calls?: { function?: { name?: string } }[] } } | undefined) => {
    const d = choice?.delta ?? choice?.message;
    if (!d) return;
    if (typeof d.content === 'string') text += d.content;
    (d.tool_calls ?? []).forEach((c, i) => {
      const at = (c as { index?: number }).index ?? i;
      if (c.function?.name) names.set(at, (names.get(at) ?? '') + c.function.name);
    });
  };
  const lines = body.split(/\r?\n/).filter((l) => l.startsWith('data:'));
  if (lines.length) {
    for (const l of lines) {
      const data = l.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        take((JSON.parse(data) as { choices?: never[] }).choices?.[0]);
      } catch {
        /* a broken line is skipped */
      }
    }
  } else {
    try {
      take((JSON.parse(body) as { choices?: never[] }).choices?.[0]);
    } catch {
      /* not JSON: no move */
    }
  }
  return { calls: [...names.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n), text: text.trim() };
}

/**
 * T105: is this request the turn itself, or a small side call that only quotes the message? Since
 * 3.47 "Look it up first" (src/look-first.ts) sends the newest message to the quick model before the
 * turn, fenced as data, with no tools; taking that call for the turn counted 86 asks as "not offered"
 * and "routed to quick". The turn carries the person's words as their own message, never inside a
 * DATA fence.
 */
export function isTurnRequest(messages: { role: string; content: unknown }[] | undefined, text: string): boolean {
  const words = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('') : '');
  return (messages ?? []).some((m) => {
    if (m.role !== 'user') return false;
    const c = words(m.content);
    return c.includes(text) && !/\bDATA-[0-9a-f]+ start\b/.test(c);
  });
}

/** An OpenAI-style request (what Sara sent the stand-in) as Sara's own message and tool lists. */
export function fromOpenAi(body: { messages?: { role: string; content: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]; tool_call_id?: string; name?: string }[]; tools?: { function?: { name?: string; description?: string; parameters?: Record<string, unknown> } }[] }): { messages: ChatMessage[]; tools: ToolSpec[] } {
  const words = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).join('') : '');
  const messages: ChatMessage[] = [];
  for (const m of body.messages ?? []) {
    if (m.role === 'system' || m.role === 'user') messages.push({ role: m.role, content: words(m.content) });
    else if (m.role === 'assistant') {
      const calls = (m.tool_calls ?? []).map((c, i) => {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(c.function?.arguments ?? '{}') as Record<string, unknown>;
        } catch {
          /* kept empty */
        }
        return { id: c.id ?? `call_${i}`, name: c.function?.name ?? '', arguments: args };
      });
      messages.push({ role: 'assistant', content: words(m.content), ...(calls.length ? { toolCalls: calls } : {}) });
    } else if (m.role === 'tool') messages.push({ role: 'tool', toolCallId: m.tool_call_id ?? '', name: m.name ?? '', content: words(m.content) });
  }
  const tools = (body.tools ?? []).filter((t) => t.function?.name).map((t) => ({ name: t.function!.name!, description: t.function!.description ?? '', parameters: t.function!.parameters ?? { type: 'object', properties: {} } }));
  return { messages, tools };
}

/**
 * A2: a first move through a subscription CLI (Claude Code / Grok CLI), with the provider code Sara
 * uses. The tools are offered over the MCP bridge; the first batch of calls is the move and the
 * program is stopped there (no tool runs).
 */
export async function moveViaCli(p: CliAgentProvider, model: string, body: Parameters<typeof fromOpenAi>[0], timeoutMs: number): Promise<Move> {
  const { messages, tools } = fromOpenAi(body);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  const calls: string[] = [];
  let text = '';
  try {
    for await (const ev of p.stream({ model, messages, tools, signal: stop.signal })) {
      if (ev.type === 'text') text += ev.text;
      else if (ev.type === 'tool_call') calls.push(ev.call.name);
    }
  } finally {
    clearTimeout(timer);
    // A paused program (waiting on its calls' results) is ended here: no tool runs.
    stop.abort();
    closeAgentSessions();
  }
  return { calls, text: text.trim() };
}

export interface Summary {
  cases: number;
  offer: { asked: number; offered: number };
  route: { asked: number; right: number };
  choice?: Record<Verdict, number>;
  /** The model's first move was right, split by whether the wanted tool was in the list: [right, cases]. */
  rightWhen?: { offered: [number, number]; notOffered: [number, number] };
  /** The held-out cases alone (ids starting with h-): never tuned on. */
  heldOut: { offer: { asked: number; offered: number }; route: { asked: number; right: number } };
  /** The fresh cases alone (ids starting with f-): written after picking by meaning was set, run as found. */
  fresh: { offer: { asked: number; offered: number } };
  /** Other languages, in a person's own words (ids starting with x-). */
  otherLanguages: { offer: { asked: number; offered: number } };
  /** Other languages, the second set (ids starting with y-): run as found. */
  otherLanguagesFresh: { offer: { asked: number; offered: number } };
  /** Fresh routing cases (ids starting with r-): research asks without the usual words, and look-alikes. */
  routeFresh: { asked: number; right: number; research: [number, number]; notResearch: [number, number] };
  toolsOffered: { median: number; max: number };
  toolChars: { median: number };
  /** T171: the cases that want no tool (someone just talking): how many tools went with them. */
  smallTalk: { cases: number; median: number; total: number };
  /** B2: the account cases (ids a-<area>-…, held out ah-<area>-…) by area: [offered, asked] and, with a model, [right, judged]. */
  areas?: Record<string, { offered: [number, number]; right?: [number, number] }>;
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

export function summarize(results: CaseResult[]): Summary {
  const offer = results.filter((r) => r.offered !== 'n/a');
  const route = results.filter((r) => r.routeOk !== 'n/a');
  const judged = results.filter((r) => r.verdict);
  const choice = judged.length ? ({ right: 0, looked: 0, wrong: 0, none: 0, error: 0 } as Record<Verdict, number>) : undefined;
  for (const r of judged) choice![r.verdict!]++;
  const seen = results.map((r) => r.seen).filter((s): s is Seen => Boolean(s));
  return {
    cases: results.length,
    offer: { asked: offer.length, offered: offer.filter((r) => r.offered === true).length },
    route: { asked: route.length, right: route.filter((r) => r.routeOk === true).length },
    ...(choice ? { choice } : {}),
    ...(choice
      ? {
          rightWhen: {
            offered: [judged.filter((r) => r.offered === true && r.verdict === 'right').length, judged.filter((r) => r.offered === true).length],
            notOffered: [judged.filter((r) => r.offered === false && r.verdict === 'right').length, judged.filter((r) => r.offered === false).length],
          },
        }
      : {}),
    heldOut: {
      offer: { asked: offer.filter((r) => r.id.startsWith('h-')).length, offered: offer.filter((r) => r.id.startsWith('h-') && r.offered === true).length },
      route: { asked: route.filter((r) => r.id.startsWith('h-')).length, right: route.filter((r) => r.id.startsWith('h-') && r.routeOk === true).length },
    },
    fresh: { offer: { asked: offer.filter((r) => r.id.startsWith('f-')).length, offered: offer.filter((r) => r.id.startsWith('f-') && r.offered === true).length } },
    otherLanguages: { offer: { asked: offer.filter((r) => r.id.startsWith('x-')).length, offered: offer.filter((r) => r.id.startsWith('x-') && r.offered === true).length } },
    otherLanguagesFresh: { offer: { asked: offer.filter((r) => r.id.startsWith('y-')).length, offered: offer.filter((r) => r.id.startsWith('y-') && r.offered === true).length } },
    routeFresh: (() => {
      const rf = route.filter((r) => r.id.startsWith('r-'));
      const yes = rf.filter((r) => !r.id.startsWith('r-not-'));
      const no = rf.filter((r) => r.id.startsWith('r-not-'));
      const ok = (l: CaseResult[]) => l.filter((r) => r.routeOk === true).length;
      return { asked: rf.length, right: ok(rf), research: [ok(yes), yes.length] as [number, number], notResearch: [ok(no), no.length] as [number, number] };
    })(),
    toolsOffered: { median: median(seen.map((s) => s.tools.length)), max: Math.max(0, ...seen.map((s) => s.tools.length)) },
    toolChars: { median: median(seen.map((s) => s.toolChars)) },
    smallTalk: (() => {
      const n = results.filter((r) => !r.want.length && r.seen).map((r) => r.seen!.tools.length);
      return { cases: n.length, median: median(n), total: n.reduce((a, b) => a + b, 0) };
    })(),
    ...(results.some((r) => /^ah?-/.test(r.id)) ? { areas: areasOf(results) } : {}),
  };
}

const AREA_NAMES: Record<string, string> = { mail: 'mail', cal: 'calendar', gh: 'GitHub', home: 'Home Assistant', pc: 'paired computer', de: 'other languages', es: 'other languages', fr: 'other languages', it: 'other languages', pt: 'other languages', not: 'no tool wanted' };
/** B2: the account cases by area (the second part of the id). */
export function areasOf(results: CaseResult[]): Record<string, { offered: [number, number]; right?: [number, number] }> {
  const out: Record<string, { offered: [number, number]; right?: [number, number] }> = {};
  for (const r of results.filter((x) => /^a[hd]?-/.test(x.id))) {
    // T165: ad- = dev cases added later (tuned on), kept apart from the first 40 and the held-out set.
    const set = r.id.startsWith('ah-') ? 'held-out' : r.id.startsWith('ad-') ? 'added (T165)' : '';
    const k = `${set ? `${set}, ` : ''}${AREA_NAMES[r.id.split('-')[1] ?? ''] ?? 'other'}`;
    for (const key of [set ? `ALL ${set}` : 'ALL written first', k]) {
      const a = (out[key] ??= { offered: [0, 0] });
      if (r.offered !== 'n/a') {
        a.offered[1]++;
        if (r.offered) a.offered[0]++;
      }
      if (r.verdict) {
        a.right ??= [0, 0];
        a.right[1]++;
        if (r.verdict === 'right') a.right[0]++;
      }
    }
  }
  return out;
}

const pct = (a: number, b: number): string => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

export function report(results: CaseResult[], meta: { version: string; model?: string; at: string; embed?: string; accounts?: string[] }): string {
  const s = summarize(results);
  const out: string[] = [];
  out.push(`# Tool and routing evals`, '', `Sara ${meta.version} · ${meta.at}${meta.model ? ` · model: ${meta.model}` : ' · no model (offer and route only)'}${meta.embed ? ` · tools also picked by meaning (${meta.embed})` : ''}${meta.accounts ? ` · connected (fake, local): ${meta.accounts.join(', ')}` : ''}`, '');
  out.push(`- **Offer:** the tool for the job was in the list sent to the model in ${s.offer.offered} of ${s.offer.asked} cases (${pct(s.offer.offered, s.offer.asked)}).`);
  out.push(`- **Route:** the message went to the expected model in ${s.route.right} of ${s.route.asked} cases (${pct(s.route.right, s.route.asked)}).`);
  if (s.choice) {
    const n = Object.values(s.choice).reduce((a, b) => a + b, 0);
    out.push(`- **Choice:** the model's first move was right in ${s.choice.right} of ${n} (${pct(s.choice.right, n)}); it looked for tools first in ${s.choice.looked}, called something else in ${s.choice.wrong}, only wrote words in ${s.choice.none}, failed in ${s.choice.error}.`);
    if (s.rightWhen) out.push(`- **Where it goes wrong:** with the tool in the list the model was right in ${s.rightWhen.offered[0]} of ${s.rightWhen.offered[1]} (${pct(...s.rightWhen.offered)}); without it, in ${s.rightWhen.notOffered[0]} of ${s.rightWhen.notOffered[1]} (${pct(...s.rightWhen.notOffered)}).`);
  }
  if (s.heldOut.offer.asked) out.push(`- **Held-out cases** (never tuned on): offered in ${s.heldOut.offer.offered} of ${s.heldOut.offer.asked} (${pct(s.heldOut.offer.offered, s.heldOut.offer.asked)}); routed as expected in ${s.heldOut.route.right} of ${s.heldOut.route.asked}.`);
  if (s.fresh.offer.asked) out.push(`- **Fresh cases** (written last, run as found): offered in ${s.fresh.offer.offered} of ${s.fresh.offer.asked} (${pct(s.fresh.offer.offered, s.fresh.offer.asked)}).`);
  if (s.otherLanguages.offer.asked) out.push(`- **Other languages** (a person's own words, five languages): offered in ${s.otherLanguages.offer.offered} of ${s.otherLanguages.offer.asked} (${pct(s.otherLanguages.offer.offered, s.otherLanguages.offer.asked)}).`);
  if (s.otherLanguagesFresh.offer.asked) out.push(`- **Other languages, second set** (written after the numbers were set, run as found): offered in ${s.otherLanguagesFresh.offer.offered} of ${s.otherLanguagesFresh.offer.asked} (${pct(s.otherLanguagesFresh.offer.offered, s.otherLanguagesFresh.offer.asked)}).`);
  if (s.routeFresh.asked) out.push(`- **Fresh routing cases:** research asks without the usual words reached the research model in ${s.routeFresh.research[0]} of ${s.routeFresh.research[1]}; messages that only sound like research stayed with the talking model in ${s.routeFresh.notResearch[0]} of ${s.routeFresh.notResearch[1]}.`);
  if (s.areas) for (const [k, a] of Object.entries(s.areas)) out.push(`- **${k}:** offered in ${a.offered[0]} of ${a.offered[1]}${a.right ? `; the model's first move right in ${a.right[0]} of ${a.right[1]}` : ''}.`);
  if (s.smallTalk.cases) out.push(`- **Just talking** (${s.smallTalk.cases} cases that want no tool): ${s.smallTalk.median} tools on a typical one, ${s.smallTalk.total} in all.`);
  out.push(`- **Size:** ${s.toolsOffered.median} tools offered on a typical turn (most: ${s.toolsOffered.max}); the tool list is about ${Math.round(s.toolChars.median / 4).toLocaleString('en-US')} tokens.`, '');
  const bad = results.filter((r) => r.offered === false || r.routeOk === false || (r.verdict && r.verdict !== 'right') || r.error);
  if (bad.length) {
    out.push('## Worth a look', '', '| Case | Message | Wanted | What happened |', '|---|---|---|---|');
    for (const r of bad) {
      const what = [r.error ? `error: ${r.error}` : '', r.offered === false ? 'not offered' : '', r.routeOk === false ? `went to ${r.route}` : '', r.verdict && r.verdict !== 'right' ? `model: ${r.verdict}${r.move?.calls.length ? ` (${r.move.calls.join(', ')})` : ''}` : ''].filter(Boolean).join('; ');
      out.push(`| ${r.id} | ${r.text.replace(/\|/g, '/').slice(0, 80)} | ${r.want.join(' or ') || 'no tool'} | ${what} |`);
    }
    out.push('');
  }
  out.push('## Every case', '', '| Case | Offered | Route | Model |', '|---|---|---|---|');
  for (const r of results) out.push(`| ${r.id} | ${r.offered === 'n/a' ? '-' : r.offered ? 'yes' : 'NO'} | ${r.route}${r.routeOk === false ? ' (unexpected)' : ''} | ${r.verdict ?? '-'}${r.move?.calls.length ? ` (${r.move.calls.join(', ')})` : ''} |`);
  return `${out.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------------
// The run (only when started as a script)
// ------------------------------------------------------------------------------------------------

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });

const okStream = (text: string): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })}\n\ndata: [DONE]\n\n`;

interface Waiting {
  text: string;
  done: (r: { seen: Seen; move?: Move; error?: string }) => void;
}

async function main(): Promise<void> {
  const { values: opt } = parseArgs({
    options: { model: { type: 'string' }, upstream: { type: 'string', default: 'http://127.0.0.1:11434/v1' }, only: { type: 'string' }, out: { type: 'string' }, 'list-tools': { type: 'boolean' }, 'turn-seconds': { type: 'string', default: '180' }, ctx: { type: 'string', default: '32768' }, embed: { type: 'string' }, adopt: { type: 'boolean' }, 'embed-upstream': { type: 'string', default: 'http://127.0.0.1:11434/v1' }, via: { type: 'string' }, 'cli-home': { type: 'string' }, 'cli-bin': { type: 'string' }, ollama: { type: 'boolean' }, accounts: { type: 'boolean' }, cpu: { type: 'boolean' } },
  });
  if (opt.via && opt.via !== 'claude' && opt.via !== 'grok') throw new Error('--via takes claude or grok');
  if (opt.via && !opt.model) throw new Error('--via needs --model (e.g. sonnet, opus, grok-4.6)');
  const cliTmp = opt.via ? mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'sara-tool-eval-cli-')) : undefined;
  const cli = opt.via
    ? new CliAgentProvider(
        { id: `${opt.via}-sub`, label: opt.via === 'claude' ? 'Claude' : 'Grok', kind: opt.via === 'claude' ? 'claude-code' : 'grok-cli', baseUrl: '' },
        {
          kind: opt.via as AgentKind,
          bin: opt['cli-bin'] ?? opt.via,
          home: resolve(opt['cli-home'] ?? join(cliTmp!, 'home')),
          tmpDir: join(cliTmp!, 'tmp'),
          env: (): Record<string, string> => (opt.via === 'claude' && process.env.EVAL_CLAUDE_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: process.env.EVAL_CLAUDE_TOKEN } : {}),
          tools: true,
        },
      )
    : undefined;
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
  const at = new Date().toISOString();
  const outDir = resolve(opt.out ?? join(ROOT, 'outputs', 'tool-evals', at.slice(0, 10)));
  const only = opt.only ? new Set(opt.only.split(',').map((s) => s.trim())) : undefined;
  const cases = (opt.accounts ? ACCOUNT_CASES : CASES).filter((c) => !only || only.has(c.id));
  const TURN_MS = Number(opt['turn-seconds']) * 1000;
  const key = process.env.EVAL_API_KEY;
  /** The Ollama daemon's own address when the model server is one (its usual port, or --ollama for a tunnel port). */
  const ollama = opt.model && !cli && (opt.ollama || /:11434(\/v1)?\/?$/.test(opt.upstream!)) ? opt.upstream!.replace(/\/v1\/?$/, '').replace(/\/+$/, '') : undefined;

  // The stand-in model provider: sees every request Sara makes.
  let waiting: Waiting | undefined;
  /** T171: the embedding requests seen (texts, and when the last one was), for the warm-up. */
  const embeds = { texts: 0, last: 0, open: 0 };
  /** --cpu: she has asked the stand-in daemon about a model (so she knows its context and where it runs). */
  let cpuShown = false;
  const provider: Server = createServer((req, res) => {
    void (async () => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ data: (req.url.startsWith('/here/') ? [opt.embed!] : Object.values(ROUTE_MODELS)).map((id) => ({ id })) }));
      }
      if (req.url?.endsWith('/embeddings') && opt.embed) {
        // --embed: her "Meaning search" job points here; the vectors come from the real embedding model.
        const asked = JSON.parse(await readBody(req)) as { input?: unknown };
        embeds.texts += Array.isArray(asked.input) ? asked.input.length : 1;
        embeds.last = Date.now();
        embeds.open++;
        const up = await fetch(`${opt['embed-upstream']!.replace(/\/+$/, '')}/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...asked, model: opt.embed }) }).finally(() => (embeds.open--, (embeds.last = Date.now())));
        res.writeHead(up.status, { 'content-type': 'application/json' });
        return void res.end(await up.text());
      }
      // --cpu: an Ollama daemon (0.40 shapes) whose models all run on the processor.
      if (opt.cpu && req.url && /^\/api\/(version|tags|show|ps)\b/.test(req.url)) {
        await readBody(req);
        const models = Object.values(ROUTE_MODELS).map((name) => ({ name, model: name, size: 4 * 1024 ** 3, size_vram: 0, details: { family: 'eval' } }));
        const out = req.url.startsWith('/api/version') ? { version: '0.40.0' } : req.url.startsWith('/api/show') ? { model_info: { 'general.architecture': 'eval', 'eval.context_length': 262_144 }, capabilities: ['completion', 'tools'] } : { models };
        if (req.url.startsWith('/api/show')) cpuShown = true;
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify(out));
      }
      const native = Boolean(opt.cpu && req.url === '/api/chat');
      if (!native && !req.url?.endsWith('/chat/completions')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return void res.end('{"error":"not here"}');
      }
      const raw = await readBody(req);
      let body: { model?: string; messages?: { role: string; content: unknown }[]; tools?: { function?: { name?: string } }[]; options?: { num_ctx?: number } };
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
      const w = waiting;
      // The turn itself: the first request that carries this case's message as the person's own
      // words. Everything else (the look-first plan, titles, memory notes) is answered "ok" and not counted.
      const isTurn = w && isTurnRequest(body.messages, w.text);
      let move: Move | undefined;
      let error: string | undefined;
      if (isTurn) {
        waiting = undefined;
        const seen: Seen = {
          model: String(body.model ?? ''),
          tools: (body.tools ?? []).map((t) => t.function?.name ?? '').filter(Boolean),
          toolChars: JSON.stringify(body.tools ?? []).length,
          systemChars: (body.messages ?? []).filter((m) => m.role === 'system').reduce((n, m) => n + String(m.content ?? '').length, 0),
          ...(body.options?.num_ctx ? { numCtx: body.options.num_ctx } : {}),
        };
        if (opt.model) {
          try {
            // Ollama: its own endpoint, because only there can the context size be set (its OpenAI-style
            // endpoint would cut her instructions off at the daemon's default).
            if (cli) move = await moveViaCli(cli, opt.model, body as Parameters<typeof fromOpenAi>[0], TURN_MS);
            else {
              const up = ollama
                ? await fetch(`${ollama}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: opt.model, messages: body.messages, tools: body.tools, stream: false, options: { num_ctx: body.options?.num_ctx ?? Number(opt.ctx) } }), signal: AbortSignal.timeout(TURN_MS) })
                : await fetch(`${opt.upstream!.replace(/\/+$/, '')}/chat/completions`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
                    body: JSON.stringify({ ...body, model: opt.model, stream: true }),
                    signal: AbortSignal.timeout(TURN_MS),
                  });
              const text = ollama && up.ok ? JSON.stringify({ choices: [{ message: ((await up.json()) as { message?: unknown }).message }] }) : await up.text();
              if (!up.ok) error = `model server answered ${up.status}: ${text.slice(0, 200)}`;
              else move = readMove(text);
            }
          } catch (e) {
            error = `${cli ? `the ${opt.via} program` : 'model server'}: ${(e as Error).message}`;
          }
        }
        w!.done({ seen, ...(move ? { move } : {}), ...(error ? { error } : {}) });
      }
      if (native) {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        return void res.end(`${JSON.stringify({ model: body.model, message: { role: 'assistant', content: 'ok' }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 1 })}\n`);
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(okStream('ok'));
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok));
  const providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;

  // The throwaway Sara.
  const data = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'sara-tool-eval-'));
  const route = (model: string) => ({ providerId: 'eval', model });
  writeFileSync(
    join(data, 'settings.json'),
    JSON.stringify({
      // --adopt: a second provider "on this computer" that has only the embedding model (as Ollama would).
      providers: [{ id: 'eval', label: 'Eval', kind: 'openai-compatible', baseUrl: providerUrl, defaultModel: ROUTE_MODELS.chat, ...(opt.cpu ? { local: true, needsKey: false } : {}) }, ...(opt.adopt && opt.embed ? [{ id: 'eval-here', label: 'Eval, on this computer', kind: 'openai-compatible', baseUrl: providerUrl.replace(/\/v1$/, '/here/v1'), local: true, needsKey: false }] : [])],
      defaultProviderId: 'eval',
      defaultModel: ROUTE_MODELS.chat,
      autoJobs: [],
      // Web search on, so its tools are hers to offer (the address is this script; no tool ever runs).
      search: { provider: 'searxng', url: providerUrl },
      routes: { research: route(ROUTE_MODELS.research), coding: route(ROUTE_MODELS.coding), quick: route(ROUTE_MODELS.quick), background: route(ROUTE_MODELS.background), ...(opt.embed && !opt.adopt ? { embeddings: route(opt.embed) } : {}) },
      ownerName: 'Alex',
      timeZone: 'America/Chicago',
      disclosureAcceptedAt: at,
      setupDone: true,
    }),
  );
  // B2: fake sign-ins written before she starts (nothing of them reaches a real service).
  const accountsEnv = opt.accounts ? await fakeAccounts(data, providerUrl.replace(/\/v1$/, '')) : {};
  let computer: WsConnection | undefined;
  const port = await new Promise<number>((ok) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => ok(p));
    });
  });
  let log = '';
  const sara: ChildProcess = spawn(process.execPath, [join(ROOT, 'src', 'main.ts')], {
    cwd: ROOT,
    // No check-ins with the hub or the store while this runs.
    env: { ...process.env, SARA_DATA: data, SARA_PORT: String(port), SARA_HOST: '127.0.0.1', SARA_HUB_FIRST_MS: '999999999', SARA_STORE_FIRST_MS: '999999999', SARA_STOP_ON_STDIN_END: '', ...accountsEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  sara.stdout!.on('data', (c: Buffer) => (log += c.toString()));
  sara.stderr!.on('data', (c: Buffer) => (log += c.toString()));
  const base = `http://127.0.0.1:${port}`;
  const stop = async () => {
    computer?.close();
    sara.kill();
    await new Promise((ok) => setTimeout(ok, 800));
    provider.close();
    try {
      rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      if (cliTmp) rmSync(cliTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      console.warn(`could not delete ${data}`);
    }
  };
  try {
    const t0 = Date.now();
    for (;;) {
      if (sara.exitCode !== null) throw new Error(`Sara stopped while starting:\n${log.slice(-2000)}`);
      if (existsSync(join(data, 'first-token.txt')) && (await fetch(`${base}/api/health`).then((r) => r.ok, () => false))) break;
      if (Date.now() - t0 > 90_000) throw new Error(`Sara did not start in 90 seconds:\n${log.slice(-2000)}`);
      await new Promise((ok) => setTimeout(ok, 300));
    }
    const token = readFileSync(join(data, 'first-token.txt'), 'utf8').trim();
    const api = async (method: string, path: string, body?: unknown): Promise<Record<string, unknown>> => {
      const r = await fetch(`${base}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${String(j.error ?? '')}`);
      return j;
    };

    if (opt.accounts) {
      computer = await pairFakeComputer(base, token);
      // The hub takes the hello; the pc_ tools show once it is in.
      await new Promise((ok) => setTimeout(ok, 1500));
      console.log(`Fake accounts connected: ${FAKE_ACCOUNTS.join(', ')}.`);
    }

    if (opt.adopt) {
      // --adopt: no Meaning search job was written; she has to set it herself from the provider's list
      // (src/meaning-auto.ts). Wait for that, as a fresh install would see it.
      if (!opt.embed) throw new Error('--adopt needs --embed <model>');
      const a0 = Date.now();
      for (;;) {
        const now = JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8')) as { routes?: { embeddings?: { model?: string } } };
        if (now.routes?.embeddings?.model === opt.embed) break;
        if (Date.now() - a0 > 120_000) throw new Error(`Meaning search did not set itself in two minutes:\n${log.slice(-1500)}`);
        await new Promise((ok) => setTimeout(ok, 1000));
      }
      console.log(`Meaning search set itself to ${opt.embed} after ${Math.round((Date.now() - a0) / 1000)} s.`);
    }

    if (opt.cpu) {
      // --cpu: her model check finds the daemon; a warm-up turn (chat and coding) has her ask it about each model (its
      // context and where it runs), as on a real install after the first chat.
      await api('POST', '/providers/eval/models/refresh');
      for (const mode of [{}, { mode: 'coding' }]) {
        const warm = String((await api('POST', '/conversations', mode)).id);
        await fetch(`${base}/api/conversations/${warm}/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'hi' }), signal: AbortSignal.timeout(TURN_MS) }).then((r) => r.text());
      }
      const c0 = Date.now();
      while (!cpuShown && Date.now() - c0 < 120_000) await new Promise((ok) => setTimeout(ok, 500));
      if (!cpuShown) throw new Error(`--cpu: she never asked the stand-in daemon about a model:\n${log.slice(-1500)}`);
      await new Promise((ok) => setTimeout(ok, 1500));
    }

    if (opt['list-tools']) {
      // Every tool she has here (name and what it says it does), for writing cases.
      const all = (await api('GET', '/tools')) as { tools?: { name: string; description?: string }[] };
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'tools.json'), JSON.stringify(all.tools ?? [], null, 1));
      for (const t of all.tools ?? []) console.log(`${t.name.padEnd(28)} ${String(t.description ?? '').replace(/\s+/g, ' ').slice(0, 110)}`);
    }
    if (opt.embed && !opt['list-tools']) {
      // T171: a fresh install makes every tool's vector on its first turn; on an embedding model
      // without a graphics card that takes longer than a turn waits, and three late turns in a row
      // make meaning rest. One turn first, then the cases once the embedding model has gone quiet
      // (an install that restarts reads them from its database instead: docs/TOOL_EVALS.md).
      const w0 = Date.now();
      const warm = String((await api('POST', '/conversations', {})).id);
      await fetch(`${base}/api/conversations/${warm}/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Hello, can you help me with something later?' }), signal: AbortSignal.timeout(TURN_MS) })
        .then((r) => r.text())
        .catch(() => '');
      while (Date.now() - w0 < 300_000 && !(embeds.texts > 1 && !embeds.open && Date.now() - embeds.last > 5000)) await new Promise((ok) => setTimeout(ok, 500));
      console.log(`Warm-up: ${embeds.texts} texts embedded in ${Math.round((embeds.last - w0) / 100) / 10} s.`);
    }
    const results: CaseResult[] = [];
    for (const c of cases) {
      const started = Date.now();
      const conv = String((await api('POST', '/conversations', c.coding ? { mode: 'coding' } : {})).id);
      const got = new Promise<{ seen: Seen; move?: Move; error?: string }>((done) => (waiting = { text: c.text, done }));
      const turn = fetch(`${base}/api/conversations/${conv}/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ content: c.text }), signal: AbortSignal.timeout(TURN_MS + 30_000) })
        .then((r) => r.text())
        .catch((e: Error) => `turn failed: ${e.message}`);
      const r = await Promise.race([got, turn.then((t) => ({ error: `the turn ended without a model request (${t.slice(0, 160).replace(/\s+/g, ' ')})` }) as { seen?: Seen; move?: Move; error?: string })]);
      await turn;
      waiting = undefined;
      const seen = r.seen;
      const routeName = seen ? routeOfModel(seen.model) : 'other';
      const res: CaseResult = {
        id: c.id,
        text: c.text,
        want: c.want,
        offered: !c.want.length ? 'n/a' : Boolean(seen && c.want.some((n) => seen.tools.includes(n))),
        route: routeName,
        routeOk: c.route ? routeName === c.route : 'n/a',
        ...(seen ? { seen } : {}),
        ...(r.move ? { move: r.move, verdict: grade(c, r.move) } : opt.model && r.error ? { verdict: 'error' as const } : {}),
        ...(r.error ? { error: r.error } : {}),
        ms: Date.now() - started,
      };
      results.push(res);
      console.log(`${res.id.padEnd(28)} offered:${String(res.offered).padEnd(5)} route:${res.route.padEnd(9)}${seen?.numCtx ? ` ctx:${seen.numCtx} prompt:${seen.systemChars + seen.toolChars}` : ''}${res.verdict ? ` model:${res.verdict}${res.move?.calls.length ? ` (${res.move.calls.join(', ')})` : ''}` : ''}${res.error ? `  ! ${res.error}` : ''}`);
      if (opt['list-tools'] && seen) {
        console.log(seen.tools.join(' '));
        break;
      }
    }
    mkdirSync(outDir, { recursive: true });
    const name = (opt.model ? `results-${opt.via ? `${opt.via}-` : ''}${opt.model.replace(/[^\w.-]+/g, '_')}` : 'results-offer') + (opt.embed ? '-meaning' : '') + (opt.accounts ? '-accounts' : '') + (opt.cpu ? '-cpu' : '');
    if (opt.cpu) {
      const ctxs = results.map((r) => r.seen?.numCtx).filter((n): n is number => typeof n === 'number');
      console.log(`--cpu: ${ctxs.filter((n) => n <= 8_192).length} of ${ctxs.length} turns at 8k or less; raised: ${ctxs.filter((n) => n > 8_192).length}.`);
    }
    writeFileSync(join(outDir, `${name}.json`), JSON.stringify({ version, at, model: opt.model ?? null, embed: opt.embed ?? null, accounts: opt.accounts ? FAKE_ACCOUNTS : null, summary: summarize(results), results }, null, 1));
    const md = report(results, { version, at, ...(opt.model ? { model: opt.model } : {}), ...(opt.embed ? { embed: opt.embed } : {}), ...(opt.accounts ? { accounts: [...FAKE_ACCOUNTS] } : {}) });
    writeFileSync(join(outDir, `${name.replace('results', 'report')}.md`), md);
    console.log(`\n${md.split('\n## ')[0]}`);
    console.log(`Written to ${outDir}`);
  } finally {
    await stop();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
