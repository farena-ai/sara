// T189 (D10, long runs): a day of use compressed into a configurable run against a real server.
//
//   npm run soak                                  a day in about 10 minutes (port 7985)
//   npm run soak -- --minutes 30                  the same day, stretched over 30 minutes
//   npm run soak -- --hours 24                    a real day; --hours 168 is a week (one "day" of use per 24 h)
//   npm run soak -- --smoke                       about 30 seconds: every step once, small (the test runs this)
//
// Options: --port 7985, --out <file.md> (default docs/results/<date>-soak.md), --json <file>, --keep (keep the
// data folder), --turns-per-day 60, --pdf-pages 320, --disk-full-s <seconds>, --sample-s <seconds>,
// --delay-ms 450 (the fake model's time to first token), --token-ms 25, --fail-rate 0.03, --rate-limit-rate 0.03,
// --slow-rate 0.05, --root <checkout> (default: this one), --model-url <OpenAI-compatible /v1 URL> and
// --model-name <model> to talk to a real model instead of the fake (nothing in the run then fails on purpose).
//
// The server is src/main.ts on a temp SARA_DATA (HOME too), private local mode, loaded with scripts/soak-hook.ts,
// which writes its heap, handles and event-loop delay to a file and can make the data disk "full" on request.
// The fake model is an OpenAI-compatible server with realistic latency: a delay before the first token,
// streamed pieces, now and then a slow reply, a 429 or a failed reply. A day of use is: chat turns (some with
// tool calls: reminders set and listed), new chats now and then (the memory worker summarizes the quiet ones),
// reminders firing on the tick, small uploads and one large PDF, a hard kill in the middle (recovery measured
// until /api/health answers and a turn works), and a few seconds of a full disk (a turn and an upload must
// fail with a clear message, the server must stay up, the store must stay whole, and turns must work again
// once the space is back). Results: a Markdown file with the numbers over time.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, createReadStream, existsSync, fstatSync, openSync, readSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { makeBigPdf } from './make-big-pdf.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const execFileP = promisify(execFile);

export interface SoakOptions {
  root: string;
  port: number;
  totalMs: number;
  days: number;
  turnsPerDay: number;
  pdfPages: number;
  diskFullMs: number;
  sampleMs: number;
  statsMs: number;
  out: string;
  json?: string;
  keep: boolean;
  smoke: boolean;
  restart: boolean;
  diskFull: boolean;
  model: { delayMs: number; tokenMs: number; failRate: number; rateLimitRate: number; slowRate: number; seed: number };
  modelUrl?: string;
  modelName?: string;
}

export function parseSoakArgs(argv: string[], today = new Date()): SoakOptions {
  const { values: v } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string' }, port: { type: 'string', default: '7985' },
      minutes: { type: 'string' }, hours: { type: 'string' }, smoke: { type: 'boolean', default: false },
      'turns-per-day': { type: 'string' }, 'pdf-pages': { type: 'string' }, 'disk-full-s': { type: 'string' }, 'sample-s': { type: 'string' },
      'delay-ms': { type: 'string' }, 'token-ms': { type: 'string' }, 'fail-rate': { type: 'string' }, 'rate-limit-rate': { type: 'string' }, 'slow-rate': { type: 'string' }, seed: { type: 'string', default: '189' },
      out: { type: 'string' }, json: { type: 'string' }, keep: { type: 'boolean', default: false },
      'no-restart': { type: 'boolean', default: false }, 'no-disk-full': { type: 'boolean', default: false },
      'model-url': { type: 'string' }, 'model-name': { type: 'string' },
    },
  });
  const smoke = v.smoke;
  const num = (s: string | undefined, d: number) => (s === undefined ? d : Number(s));
  const totalMs = smoke ? 30_000 : v.hours ? Number(v.hours) * 3600_000 : num(v.minutes, 10) * 60_000;
  if (!(totalMs > 0)) throw new Error('--minutes / --hours must be a positive number');
  const days = smoke ? 1 : Math.max(1, Math.round(totalMs / 86_400_000));
  const dayMs = totalMs / days;
  const real = Boolean(v['model-url']);
  return {
    root: resolve(v.root ?? join(HERE, '..')),
    port: Number(v.port),
    totalMs, days,
    turnsPerDay: num(v['turns-per-day'], smoke ? 6 : 60),
    pdfPages: num(v['pdf-pages'], smoke ? 12 : 320),
    diskFullMs: num(v['disk-full-s'], smoke ? 4 : Math.min(120, Math.max(20, (dayMs / 1000) * 0.03))) * 1000,
    sampleMs: num(v['sample-s'], smoke ? 2 : Math.min(300, Math.max(5, totalMs / 1000 / 80))) * 1000,
    statsMs: smoke ? 1000 : 2000,
    out: resolve(v.out ?? join(HERE, '..', 'docs', 'results', `${today.toISOString().slice(0, 10)}-soak.md`)),
    ...(v.json ? { json: resolve(v.json) } : {}),
    keep: v.keep,
    smoke,
    restart: !v['no-restart'],
    diskFull: !v['no-disk-full'],
    model: {
      delayMs: num(v['delay-ms'], smoke ? 60 : 450), tokenMs: num(v['token-ms'], smoke ? 5 : 25),
      failRate: real ? 0 : num(v['fail-rate'], smoke ? 0 : 0.03), rateLimitRate: real ? 0 : num(v['rate-limit-rate'], smoke ? 0 : 0.03), slowRate: real ? 0 : num(v['slow-rate'], smoke ? 0 : 0.05),
      seed: Number(v.seed),
    },
    ...(v['model-url'] ? { modelUrl: v['model-url'], modelName: v['model-name'] ?? 'model' } : {}),
  };
}

// ------------------------------------------------------------------ fake model

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

export interface FakeModelStats { calls: number; chat: number; memory: number; json: number; toolCalls: number; failed: number; rateLimited: number; slow: number; cut: number }

type Msg = { role: string; content?: unknown; tool_calls?: unknown };
const text = (m: Msg | undefined) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? (m!.content as { text?: string }[]).map((p) => p.text ?? '').join(' ') : '');

/** An OpenAI-compatible model with realistic latency, streaming, and now and then a slow, failed or rate-limited reply. */
export function startFakeModel(o: SoakOptions['model']): Promise<{ url: string; stats: FakeModelStats; close: () => void }> {
  const r = rng(o.seed);
  const stats: FakeModelStats = { calls: 0, chat: 0, memory: 0, json: 0, toolCalls: 0, failed: 0, rateLimited: 0, slow: 0, cut: 0 };
  const called = new Set<string>();
  const words = 'sure that sounds good I will keep it in mind the garden looks lovely today and the tea is ready let me know how the meeting goes'.split(' ');
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ data: [{ id: 'soak-model' }] }));
      }
      if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
        res.writeHead(404);
        return void res.end();
      }
      stats.calls++;
      let j: { messages?: Msg[]; tools?: { function?: { name?: string } }[]; stream?: boolean; response_format?: unknown } = {};
      try {
        j = JSON.parse(body);
      } catch {
        /* answer anyway */
      }
      const msgs = j.messages ?? [];
      const sys = msgs.filter((m) => m.role === 'system').map(text).join('\n');
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
      const tools = new Set((j.tools ?? []).map((t) => t.function?.name ?? ''));
      // What to answer.
      let reply = '';
      let call: { name: string; args: Record<string, unknown> } | undefined;
      if (/memory notes/i.test(sys)) {
        stats.memory++;
        reply = JSON.stringify({ summary: 'They talked about the day, the garden and a meeting.', facts: [], sara: [], dates: [], decisions: [], promises: [], milestones: [] });
      } else if (/only (valid )?JSON|Return only the JSON|JSON object/i.test(sys + text(lastUser)) || j.response_format) {
        stats.json++;
        reply = '{}';
      } else {
        stats.chat++;
        const said = text(lastUser);
        // One tool call per request the soak makes (each carries its own tag); the step after it answers in words.
        const tag = /\[(?:remind|list)\][^(]*\(([^)]*)\)/.exec(said)?.[1];
        const again = tag !== undefined && called.has(tag);
        if (tag !== undefined && tools.has('remind')) called.add(tag);
        if (again || msgs.at(-1)?.role === 'tool') reply = 'Done, that is set.';
        else if (/\[remind\]/.test(said) && tools.has('remind')) call = { name: 'remind', args: { action: 'set', text: `stretch ${Math.floor(r() * 1000)}`, when: 'in 1 minute' } };
        else if (/\[list\]/.test(said) && tools.has('remind')) call = { name: 'remind', args: { action: 'list' } };
        else reply = Array.from({ length: 20 + Math.floor(r() * 60) }, () => words[Math.floor(r() * words.length)]).join(' ') + '.';
      }
      // How it goes.
      const roll = r();
      const failing = roll < o.rateLimitRate ? 'rate' : roll < o.rateLimitRate + o.failRate ? 'fail' : '';
      const slow = !failing && r() < o.slowRate;
      if (slow) stats.slow++;
      const wait = o.delayMs * (0.5 + r()) * (slow ? 6 : 1);
      await delay(wait);
      if (failing === 'rate') {
        stats.rateLimited++;
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' });
        return void res.end(JSON.stringify({ error: { message: 'Rate limit reached for requests', type: 'rate_limit_error' } }));
      }
      if (failing === 'fail' && r() < 0.5) {
        stats.failed++;
        res.writeHead(500, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ error: { message: 'The server had an error while processing your request', type: 'server_error' } }));
      }
      if (call) stats.toolCalls++;
      if (j.stream === false) {
        res.writeHead(200, { 'content-type': 'application/json' });
        const message = call ? { role: 'assistant', content: null, tool_calls: [{ id: `call_${stats.calls}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { role: 'assistant', content: reply };
        return void res.end(JSON.stringify({ id: `c${stats.calls}`, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: Math.round(reply.length / 4) + 1, total_tokens: 0 } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (x: unknown) => res.write(`data: ${JSON.stringify(x)}\n\n`);
      if (call) {
        chunk({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${stats.calls}`, type: 'function', function: { name: call.name, arguments: '' } }] } }] });
        await delay(o.tokenMs);
        chunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(call.args) } }] } }] });
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
      } else {
        const pieces = reply.match(/.{1,12}/gs) ?? [reply];
        for (let i = 0; i < pieces.length; i++) {
          if (failing === 'fail' && i === Math.floor(pieces.length / 2)) {
            stats.cut++;
            return void res.destroy(); // the connection drops in the middle of the answer
          }
          chunk({ choices: [{ index: 0, delta: i === 0 ? { role: 'assistant', content: pieces[i] } : { content: pieces[i] } }] });
          if (o.tokenMs) await delay(o.tokenMs);
        }
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      }
      chunk({ choices: [], usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: Math.round(reply.length / 4) + 1, total_tokens: 0 } });
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`, stats, close: () => (srv.close(), srv.closeAllConnections()) })));
}

// ------------------------------------------------------------------ the server

interface Server { child: ChildProcess; pid: number; startedAt: number; listeningAt: number; logs: () => string; exited: Promise<unknown>; expectExit: boolean }

/** The process's open handles as the OS counts them (Windows: HandleCount; Linux: open file descriptors). */
async function osHandles(pid: number): Promise<number | null> {
  try {
    if (process.platform === 'win32') {
      const r = await execFileP('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).HandleCount`], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
      const n = Number(r.stdout.trim());
      return Number.isFinite(n) && r.stdout.trim() ? n : null;
    }
    return readdirSync(`/proc/${pid}/fd`).length;
  } catch {
    return null;
  }
}

function folderBytes(dir: string): number {
  let n = 0;
  const walk = (d: string) => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const name of names) {
      const p = join(d, name);
      try {
        const s = statSync(p);
        if (s.isDirectory()) walk(p);
        else n += s.size;
      } catch {
        /* gone meanwhile */
      }
    }
  };
  walk(dir);
  return n;
}

const fileBytes = (p: string) => {
  try {
    return statSync(p).size;
  } catch {
    return 0;
  }
};

export interface Sample {
  t: number; segment: number; pid: number;
  rssMb: number | null; heapMb: number | null; liveHeapMb: number | null; externalMb: number | null; resources: number | null; resourceTypes: Record<string, number> | null; osHandles: number | null;
  lagP50: number | null; lagP99: number | null; lagMax: number | null;
  dbMb: number; walMb: number; dataMb: number;
}

export interface TurnResult { at: number; ok: boolean; ttftMs: number; totalMs: number; error?: string; status: number; tool: boolean }

export interface SoakResult {
  options: Omit<SoakOptions, 'root'> & { root?: string };
  startedAt: string;
  version: string;
  durationMs: number;
  samples: Sample[];
  turns: TurnResult[];
  model: FakeModelStats | null;
  uploads: { name: string; bytes: number; status: number; ms: number; error?: string }[];
  bigPdf: { pages: number; bytes: number; uploadMs: number; readyMs: number | null; status: string; passages: number; stateAtKill?: string } | null;
  restarts: { killAt: number; integrity: string; listeningMs: number; healthMs: number; turnMs: number; turnTries: number }[];
  diskFull: { turn: { status: number; error?: string; ok: boolean } | null; upload: { status: number; error?: string } | null; settingsSave: { status: number; error?: string } | null; healthDuring: number; aliveAfter: boolean; recoveredTurnOk: boolean; recoveredMs: number; logLines: string[] }[];
  end: { integrity: string; settingsOk: boolean; memories: Record<string, number>; reminders: Record<string, number>; summarized: number; conversations: number; messages: number; libraryDocs: Record<string, number> };
  crashes: string[];
  logCounts: Record<string, number>;
  failures: string[];
}

/** The results file goes into the repo: no temp folder or home paths (they name the user). */
export function hideSoakPaths(line: string, work: string): string {
  return line.split(work).join('<temp>').split(pathToFileURL(work).href).join('<temp>').replace(/[A-Za-z]:\\Users\\[^\\\s']+/g, '<home>').replace(/\/(?:home|Users)\/[^/\s']+/g, '<home>');
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'LD_LIBRARY_PATH']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

export async function runSoak(o: SoakOptions, log: (s: string) => void = console.log): Promise<SoakResult> {
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const say = (s: string) => log(`[${(at() / 1000).toFixed(1)} s] ${s}`);
  const work = mkdtempSync(join(tmpdir(), 't189-soak-'));
  const data = join(work, 'data');
  const home = join(work, 'home');
  mkdirSync(data, { recursive: true });
  mkdirSync(home, { recursive: true });
  const flag = join(work, 'disk-full.flag');
  const fake = o.modelUrl ? null : await startFakeModel(o.model);
  const modelUrl = o.modelUrl ?? fake!.url;
  const modelName = o.modelName ?? 'soak-model';
  writeFileSync(join(data, 'settings.json'), JSON.stringify({
    providers: [{ id: 'soak', label: 'Soak', kind: 'openai-compatible', baseUrl: modelUrl }], defaultProviderId: 'soak', defaultModel: modelName,
    ownerName: 'Alex', timeZone: 'America/Chicago', setupDone: true, checklistHidden: true, modelAutoSwitch: false, disclosureAcceptedAt: '2026-01-01T00:00:00.000Z',
    memory: { enabled: true, quietMinutes: 1, injectBudgetChars: 2500, budgetMoved: true },
  }, null, 2));
  const result: SoakResult = {
    options: { ...o, root: undefined }, startedAt: new Date(t0).toISOString(), version: JSON.parse(readFileSync(join(o.root, 'package.json'), 'utf8')).version, durationMs: 0,
    samples: [], turns: [], model: fake?.stats ?? null, uploads: [], bigPdf: null, restarts: [], diskFull: [],
    end: { integrity: '', settingsOk: false, memories: {}, reminders: {}, summarized: 0, conversations: 0, messages: 0, libraryDocs: {} }, crashes: [], logCounts: {}, failures: [],
  };
  const base = `http://127.0.0.1:${o.port}`;
  let token = '';
  let segment = 0;
  let allLogs = '';
  let server: Server | undefined;
  const statsFile = (seg: number) => join(work, `stats-${seg}.jsonl`);
  const hidePaths = (line: string) => hideSoakPaths(line, work);

  async function boot(): Promise<Server> {
    segment++;
    const env = { ...cleanEnv(), HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, SARA_DATA: data, SARA_HOST: '127.0.0.1', SARA_PORT: String(o.port), SARA_PRIVATE_LOCAL: '1', SARA_SETUP: 'off', SARA_SANDBOX: 'none', SARA_STOP_ON_STDIN_END: '1', SOAK_STATS_FILE: statsFile(segment), SOAK_STATS_MS: String(o.statsMs), SOAK_DISK_FULL_FLAG: flag };
    const startedAt = Date.now();
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--expose-gc', '--import', pathToFileURL(join(HERE, 'soak-hook.ts')).href, join(o.root, 'src/main.ts')], { cwd: o.root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let logs = '';
    const add = (b: Buffer) => {
      const s = b.toString();
      logs = (logs + s).slice(-400_000);
      allLogs = (allLogs + s).slice(-2_000_000);
    };
    child.stdout!.on('data', add);
    child.stderr!.on('data', add);
    const s: Server = { child, pid: child.pid!, startedAt, listeningAt: 0, logs: () => logs, exited: once(child, 'exit'), expectExit: false };
    void s.exited.then(() => {
      if (!s.expectExit) {
        result.crashes.push(`server exited by itself at ${Math.round(at() / 1000)} s (code ${child.exitCode}): ${hidePaths(logs.slice(-1500))}`);
        say(`!! server exited by itself (code ${child.exitCode})`);
      }
    });
    const until = Date.now() + 180_000;
    while (!/is listening on/.test(logs) && child.exitCode === null && Date.now() < until) await delay(5);
    if (!/is listening on/.test(logs)) throw new Error(`the server did not start: ${logs.slice(-3000)}`);
    s.listeningAt = Date.now();
    if (!token) {
      const f = join(data, 'first-token.txt');
      token = existsSync(f) ? readFileSync(f, 'utf8').trim() : '';
      if (!token) throw new Error('no owner token after the first start');
    }
    return s;
  }

  const call = (path: string, init: RequestInit & { json?: unknown } = {}) =>
    fetch(base + path, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) }, ...(init.json !== undefined ? { body: JSON.stringify(init.json), method: init.method ?? 'POST' } : {}), signal: init.signal ?? AbortSignal.timeout(180_000) });

  async function newConversation(): Promise<string> {
    const r = await call('/api/conversations', { json: {} });
    if (!r.ok) throw new Error(`new chat: HTTP ${r.status} ${await r.text()}`);
    return ((await r.json()) as { id: string }).id;
  }

  async function turn(conv: string, content: string, tool = false): Promise<TurnResult> {
    const start = Date.now();
    let ttft = 0;
    try {
      const res = await call(`/api/conversations/${conv}/messages`, { json: { content } });
      if (!res.ok || !res.body) {
        const body = await res.text();
        let msg = body;
        try {
          msg = (JSON.parse(body) as { error?: string }).error ?? body;
        } catch {
          /* plain */
        }
        return { at: at(), ok: false, ttftMs: 0, totalMs: Date.now() - start, error: `HTTP ${res.status}: ${msg.slice(0, 300)}`, status: res.status, tool };
      }
      let buf = '';
      const dec = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        if (!ttft && /event: token/.test(buf)) ttft = Date.now() - start;
      }
      const err = /event: error\ndata: (.*)\n/.exec(buf);
      if (err) {
        let msg = err[1];
        try {
          msg = (JSON.parse(err[1]) as { message: string }).message;
        } catch {
          /* raw */
        }
        return { at: at(), ok: false, ttftMs: ttft, totalMs: Date.now() - start, error: msg.slice(0, 300), status: res.status, tool };
      }
      if (!/event: done\n/.test(buf)) return { at: at(), ok: false, ttftMs: ttft, totalMs: Date.now() - start, error: 'the answer stopped without an end or an error', status: res.status, tool };
      return { at: at(), ok: true, ttftMs: ttft, totalMs: Date.now() - start, status: res.status, tool };
    } catch (e) {
      return { at: at(), ok: false, ttftMs: ttft, totalMs: Date.now() - start, error: `request failed: ${(e as Error).message}`, status: 0, tool };
    }
  }

  async function upload(name: string, file: string): Promise<{ status: number; ms: number; body: Record<string, unknown> | null; error?: string }> {
    const start = Date.now();
    const size = statSync(file).size;
    try {
      const res = await fetch(`${base}/api/library?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'content-length': String(size) }, body: createReadStream(file) as unknown as BodyInit, duplex: 'half', signal: AbortSignal.timeout(300_000) } as RequestInit);
      const txt = await res.text();
      let body: Record<string, unknown> | null = null;
      try {
        body = JSON.parse(txt);
      } catch {
        body = null;
      }
      return { status: res.status, ms: Date.now() - start, body, ...(res.ok ? {} : { error: String(body?.error ?? txt).slice(0, 300) }) };
    } catch (e) {
      return { status: 0, ms: Date.now() - start, body: null, error: (e as Error).message };
    }
  }

  async function docState(id: number): Promise<{ status: string; passages: number } | null> {
    try {
      const r = await call('/api/library', { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return null;
      const j = (await r.json()) as { docs: { id: number; status: string; passages: number }[] };
      const d = j.docs.find((x) => x.id === id);
      return d ? { status: d.status, passages: d.passages } : null;
    } catch {
      return null;
    }
  }

  // ---- sampling
  // The hook's lines since the last sample (read from where the last read stopped; a week makes a big file).
  type StatLine = { at: number; rss: number; heapUsed: number; heapAfterGc?: number; external: number; resources: Record<string, number>; resourceCount: number; lagP50: number; lagP99: number; lagMax: number };
  const readFrom = new Map<number, number>();
  function newStatLines(): StatLine[] {
    const f = statsFile(segment);
    let fd: number | undefined;
    try {
      fd = openSync(f, 'r');
      const from = readFrom.get(segment) ?? 0;
      const size = fstatSync(fd).size;
      if (size <= from) return [];
      const buf = Buffer.alloc(size - from);
      readSync(fd, buf, 0, buf.length, from);
      const text = buf.toString('utf8');
      const end = text.lastIndexOf('\n') + 1;
      readFrom.set(segment, from + Buffer.byteLength(text.slice(0, end)));
      return text.slice(0, end).split('\n').filter(Boolean).map((l) => JSON.parse(l) as StatLine);
    } catch {
      return [];
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  async function sample(): Promise<void> {
    const s = server;
    const lines = newStatLines();
    const last = lines.at(-1);
    const mb = (n: unknown) => (typeof n === 'number' ? Math.round((n / 1048576) * 10) / 10 : null);
    const alive = s && s.child.exitCode === null && !s.expectExit;
    const row: Sample = {
      t: at(), segment, pid: s?.pid ?? 0,
      rssMb: mb(last?.rss), heapMb: mb(last?.heapUsed), liveHeapMb: mb([...lines].reverse().find((l) => l.heapAfterGc !== undefined)?.heapAfterGc), externalMb: mb(last?.external),
      resources: last?.resourceCount ?? null, resourceTypes: last?.resources ?? null,
      osHandles: null,
      // The hook resets its histogram each line: the worst line since the last sample.
      lagP50: last?.lagP50 ?? null, lagP99: lines.length ? Math.max(...lines.map((l) => l.lagP99)) : null, lagMax: lines.length ? Math.max(...lines.map((l) => l.lagMax)) : null,
      dbMb: mb(fileBytes(join(data, 'sara.db')))!, walMb: mb(fileBytes(join(data, 'sara.db-wal')))!, dataMb: mb(folderBytes(data))!,
    };
    result.samples.push(row);
    if (alive) row.osHandles = await osHandles(s.pid);
  }
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      await sample();
      const next = Math.ceil((at() + 1) / o.sampleMs) * o.sampleMs;
      while (sampling && at() < next) await delay(Math.min(250, next - at()));
    }
  })();

  // ---- the day
  const tmpFiles = join(work, 'files');
  mkdirSync(tmpFiles);
  const pdf = makeBigPdf(join(tmpFiles, 'manual.pdf'), { pages: o.pdfPages, seed: 189 });
  say(`made a ${pdf.pages}-page PDF (${(pdf.bytes / 1048576).toFixed(1)} MB)`);
  const note = (i: number) => {
    const f = join(tmpFiles, `notes-${i}.md`);
    writeFileSync(f, `# Notes ${i}\n\n${Array.from({ length: 400 }, (_, k) => `- Item ${k}: the garden hose is in shed ${k % 7}; the meeting on day ${i} went well.`).join('\n')}\n`);
    return f;
  };
  const failures = result.failures;

  try {
    server = await boot();
    say(`server up in ${server.listeningAt - server.startedAt} ms (pid ${server.pid})`);
    let conv = await newConversation();
    const convs = [conv];
    const dayMs = o.totalMs / o.days;
    let pdfWatch: Promise<void> | undefined;
    let bigDocId = 0;

    for (let day = 0; day < o.days; day++) {
      const d0 = day * dayMs;
      type Ev = { at: number; run: () => Promise<void> };
      const evs: Ev[] = [];
      for (let i = 0; i < o.turnsPerDay; i++) {
        const when = d0 + ((i + 0.5) / o.turnsPerDay) * dayMs * 0.97;
        evs.push({
          at: when, run: async () => {
            if (i > 0 && i % 8 === 0) {
              conv = await newConversation();
              convs.push(conv);
            }
            const kind = i % 6 === 2 ? 'remind' : i % 9 === 5 ? 'list' : '';
            const said = kind === 'remind' ? `[remind] Remind me in a minute to stretch (${day}.${i}).` : kind === 'list' ? `[list] Which reminders do I have? (${day}.${i})` : `How was your day? Tell me something about the garden. (${day}.${i})`;
            const r = await turn(conv, said, Boolean(kind));
            result.turns.push(r);
            if (!r.ok) say(`turn ${day}.${i} failed: ${r.error}`);
          },
        });
      }
      for (const [k, f] of [[0.15, 1], [0.45, 2], [0.85, 3]] as const) {
        evs.push({
          at: d0 + k * dayMs, run: async () => {
            const file = note(day * 10 + f);
            const u = await upload(`notes-${day}-${f}.md`, file);
            result.uploads.push({ name: `notes-${day}-${f}.md`, bytes: statSync(file).size, status: u.status, ms: u.ms, ...(u.error ? { error: u.error } : {}) });
          },
        });
      }
      if (day === 0) {
        evs.push({
          at: d0 + 0.3 * dayMs, run: async () => {
            const u = await upload('manual.pdf', pdf.path);
            const id = Number((u.body?.doc as { id?: number } | undefined)?.id ?? u.body?.id ?? 0);
            result.bigPdf = { pages: pdf.pages, bytes: pdf.bytes, uploadMs: u.ms, readyMs: null, status: u.status === 200 || u.status === 201 ? 'uploaded' : `HTTP ${u.status} ${u.error ?? ''}`, passages: 0 };
            if (!id) return;
            bigDocId = id;
            const started = Date.now();
            pdfWatch = (async () => {
              while (sampling) {
                const s = await docState(id);
                if (s) {
                  result.bigPdf!.status = s.status;
                  result.bigPdf!.passages = s.passages;
                  if (s.status === 'ready' || s.status === 'failed') {
                    result.bigPdf!.readyMs = Date.now() - started;
                    say(`big PDF ${s.status} after ${Date.now() - started} ms (${s.passages} passages)`);
                    return;
                  }
                }
                await delay(1000);
              }
            })();
          },
        });
      }
      if (o.restart) evs.push({ at: d0 + 0.5 * dayMs, run: async () => restart() });
      if (o.diskFull) evs.push({ at: d0 + 0.7 * dayMs, run: async () => diskFull() });
      evs.sort((a, b) => a.at - b.at);
      for (const ev of evs) {
        while (at() < ev.at) await delay(Math.min(500, ev.at - at()));
        if (server!.child.exitCode !== null && !server!.expectExit) {
          failures.push('the server stopped by itself; started it again');
          server = await boot();
        }
        await ev.run();
      }
    }

    async function restart(): Promise<void> {
      say('kill -9');
      const st = bigDocId ? await docState(bigDocId) : null;
      if (result.bigPdf && st) result.bigPdf.stateAtKill = st.status;
      const killAt = at();
      server!.expectExit = true;
      server!.child.kill('SIGKILL');
      await server!.exited;
      // The store right after the kill, before anything opens it again.
      let integrity = 'not checked';
      try {
        const db = new DatabaseSync(join(data, 'sara.db'), { readOnly: true });
        integrity = String((db.prepare('PRAGMA quick_check').get() as Record<string, unknown>)?.quick_check ?? '?');
        db.close();
      } catch (e) {
        integrity = `could not open: ${(e as Error).message}`;
      }
      const t1 = Date.now();
      server = await boot();
      const listeningMs = server.listeningAt - t1;
      let healthMs = -1;
      while (Date.now() - t1 < 120_000) {
        const ok = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
        if (ok) {
          healthMs = Date.now() - t1;
          break;
        }
        await delay(25);
      }
      let tries = 0;
      let turnMs = -1;
      while (tries < 6) {
        tries++;
        const r = await turn(conv, `Back again? (${tries})`);
        result.turns.push(r);
        if (r.ok) {
          turnMs = Date.now() - t1;
          break;
        }
      }
      result.restarts.push({ killAt, integrity, listeningMs, healthMs, turnMs, turnTries: tries });
      say(`restart: listening ${listeningMs} ms, health ${healthMs} ms, a turn ${turnMs} ms (${tries} tries), store ${integrity}`);
      if (integrity !== 'ok') failures.push(`store after kill: ${integrity}`);
      if (turnMs < 0) failures.push('no turn worked after the restart');
    }

    async function diskFull(): Promise<void> {
      say('disk full');
      const logFrom = server!.logs().length;
      writeFileSync(flag, '1');
      await delay(400);
      const t = await turn(conv, 'Are you there? The disk is nearly full.');
      result.turns.push(t);
      const file = note(999);
      const u = await upload('while-full.md', file);
      const sres = await call('/api/settings', { method: 'PUT', json: { ownerName: 'Alex' } }).then(async (r) => ({ status: r.status, error: r.ok ? undefined : (await r.text()).slice(0, 300) }), (e: Error) => ({ status: 0, error: e.message }));
      const end = Date.now() + Math.max(0, o.diskFullMs - 1500);
      let healthDuring = 0;
      while (Date.now() < end) {
        healthDuring = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.status, () => 0);
        await delay(Math.min(1000, Math.max(0, end - Date.now())));
      }
      const aliveAfter = server!.child.exitCode === null;
      rmSync(flag, { force: true });
      await delay(300);
      const t1 = Date.now();
      let ok = false;
      for (let i = 0; i < 4 && !ok && server!.child.exitCode === null; i++) {
        const r = await turn(conv, `Space is back. (${i})`);
        result.turns.push(r);
        ok = r.ok;
      }
      const logLines = server!.logs().slice(logFrom).split('\n').filter((l) => l.trim() && !l.startsWith('{"requestId"')).map(hidePaths).slice(0, 40);
      result.diskFull.push({ turn: { status: t.status, ok: t.ok, ...(t.error ? { error: t.error } : {}) }, upload: { status: u.status, ...(u.error ? { error: u.error } : {}) }, settingsSave: sres, healthDuring, aliveAfter, recoveredTurnOk: ok, recoveredMs: Date.now() - t1, logLines });
      say(`disk full: turn ${t.ok ? 'ok' : t.error}; upload ${u.status} ${u.error ?? ''}; settings ${sres.status}; alive ${aliveAfter}; recovered ${ok}`);
      if (!aliveAfter) failures.push('the server stopped while the disk was full');
      if (!ok) failures.push('no turn worked after the space came back');
    }

    while (at() < o.totalMs) await delay(Math.min(500, o.totalMs - at()));
    sampling = false;
    await sampler;
    await pdfWatch;
    await sample();
  } finally {
    sampling = false;
    await sampler.catch(() => undefined);
    say('stopping');
    if (server && server.child.exitCode === null) {
      server.expectExit = true;
      server.child.stdin!.end();
      const ok = await Promise.race([server.exited.then(() => true), delay(20_000).then(() => false)]);
      if (!ok) {
        failures.push('the server did not stop within 20 s of being asked');
        server.child.kill('SIGKILL');
        await server.exited;
      }
    }
    fake?.close();
  }

  say('stopped');
  // ---- the end state
  try {
    const db = new DatabaseSync(join(data, 'sara.db'), { readOnly: true });
    result.end.integrity = String((db.prepare('PRAGMA integrity_check').get() as Record<string, unknown>).integrity_check);
    const groups = (sql: string) => Object.fromEntries((db.prepare(sql).all() as { k: string; n: number }[]).map((r) => [String(r.k), Number(r.n)]));
    const one = (sql: string) => {
      try {
        return Number((db.prepare(sql).get() as { n: number }).n);
      } catch {
        return -1;
      }
    };
    try {
      result.end.memories = groups('SELECT kind AS k, COUNT(*) AS n FROM memories GROUP BY kind');
    } catch {
      /* no table */
    }
    try {
      result.end.reminders = groups('SELECT status AS k, COUNT(*) AS n FROM reminders GROUP BY status');
    } catch {
      /* no table */
    }
    result.end.summarized = one('SELECT COUNT(*) AS n FROM memory_state WHERE summarized_through > 0');
    result.end.conversations = one('SELECT COUNT(*) AS n FROM conversations');
    result.end.messages = one('SELECT COUNT(*) AS n FROM messages');
    try {
      result.end.libraryDocs = groups('SELECT status AS k, COUNT(*) AS n FROM library_docs GROUP BY status');
    } catch {
      /* no table */
    }
    db.close();
  } catch (e) {
    result.end.integrity = `could not open: ${(e as Error).message}`;
  }
  try {
    JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8'));
    result.end.settingsOk = true;
  } catch {
    result.end.settingsOk = false;
  }
  if (result.end.integrity !== 'ok') failures.push(`store at the end: ${result.end.integrity}`);
  if (!result.end.settingsOk) failures.push('settings.json is not valid JSON at the end');
  if (result.crashes.length) failures.push(`${result.crashes.length} unexpected server exit(s)`);
  const count = (re: RegExp) => allLogs.split('\n').filter((l) => re.test(l)).length;
  result.logCounts = {
    backgroundFailed: count(/Background task failed/),
    unexpected: count(/stopped because of an unexpected error/),
    diskFull: count(/ENOSPC|disk is full|no space left/i),
    warnings: count(/warn|failed/i),
  };
  say('checked the end state');
  result.durationMs = at();
  if (o.keep) say(`data kept in ${work}`);
  else {
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* a temp folder */
    }
  }
  return result;
}

// ------------------------------------------------------------------ report

const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] : NaN);
const r0 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : String(Math.round(n)));
const r1 = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : (Math.round(n * 10) / 10).toString());

/** Per server process: the median of the first and the last quarter of its samples (after its first 10%). */
export function trend(samples: Sample[], key: keyof Sample): { segment: number; first: number; last: number; n: number }[] {
  const out: { segment: number; first: number; last: number; n: number }[] = [];
  for (const seg of [...new Set(samples.map((s) => s.segment))]) {
    const xs = samples.filter((s) => s.segment === seg && typeof s[key] === 'number').map((s) => s[key] as number);
    if (xs.length < 4) continue;
    const body = xs.slice(Math.floor(xs.length * 0.1));
    const q = Math.max(1, Math.floor(body.length / 4));
    out.push({ segment: seg, first: pct(body.slice(0, q), 0.5), last: pct(body.slice(-q), 0.5), n: xs.length });
  }
  return out;
}

export function soakReport(r: SoakResult): string {
  const o = r.options;
  const ok = r.turns.filter((t) => t.ok);
  const errs = new Map<string, number>();
  for (const t of r.turns.filter((x) => !x.ok)) errs.set(t.error ?? '?', (errs.get(t.error ?? '?') ?? 0) + 1);
  const S = r.samples;
  const lines: string[] = [];
  const L = (s = '') => lines.push(s);
  L(`# Soak run (D10, scripts/soak.ts), ${r.startedAt.slice(0, 10)}`);
  L();
  L(`Version ${r.version}, ${process.platform} ${process.arch}, Node ${process.version}. ${r1(r.durationMs / 60000)} minutes for ${o.days} day(s) of use: ${o.turnsPerDay} turns a day, a ${o.pdfPages}-page PDF, a hard kill in the middle, ${r0(o.diskFullMs / 1000)} s of a full data disk.${o.modelUrl ? ` Real model: ${o.modelName}.` : ` Fake model: first token after ${o.model.delayMs} ms ±50%, ${o.model.tokenMs} ms between pieces; ${o.model.slowRate * 100}% slow (×6), ${o.model.rateLimitRate * 100}% 429, ${o.model.failRate * 100}% failed (half HTTP 500, half cut off mid-answer).`}`);
  L();
  L(`**Result: ${r.failures.length ? `${r.failures.length} problem(s)` : 'no problems found'}.**${r.failures.length ? ` ${r.failures.join('; ')}.` : ''}`);
  L();
  L('## Turns');
  L();
  L(`${r.turns.length} turns, ${ok.length} answered${r.model ? `; the model was called ${r.model.calls} times (${r.model.chat} chat, ${r.model.memory} memory, ${r.model.json} other background), ${r.model.toolCalls} tool calls; injected: ${r.model.rateLimited} × 429, ${r.model.failed} × 500, ${r.model.cut} cut off, ${r.model.slow} slow` : ''}.`);
  L(`First token: median ${r0(pct(ok.map((t) => t.ttftMs).filter(Boolean), 0.5))} ms, p95 ${r0(pct(ok.map((t) => t.ttftMs).filter(Boolean), 0.95))} ms. Whole turn: median ${r0(pct(ok.map((t) => t.totalMs), 0.5))} ms, p95 ${r0(pct(ok.map((t) => t.totalMs), 0.95))} ms.`);
  if (errs.size) {
    L();
    L('| Turns that ended in an error | Count |');
    L('|---|---|');
    for (const [e, n] of errs) L(`| ${e.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${n} |`);
  }
  L();
  L('## Memory, handles and the event loop over time');
  L();
  L('| Time (min) | Process | RSS MB | Heap MB | Heap after GC MB | External MB | Active handles | OS handles | Loop p99 ms | Loop max ms | DB MB | WAL MB | Data MB |');
  L('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const step = Math.max(1, Math.floor(S.length / 16));
  const shown = S.filter((_, i) => i % step === 0 || i === S.length - 1);
  for (const s of shown) L(`| ${r1(s.t / 60000)} | ${s.segment} | ${r1(s.rssMb)} | ${r1(s.heapMb)} | ${r1(s.liveHeapMb)} | ${r1(s.externalMb)} | ${r0(s.resources)} | ${r0(s.osHandles)} | ${r1(s.lagP99)} | ${r1(s.lagMax)} | ${r1(s.dbMb)} | ${r1(s.walMb)} | ${r1(s.dataMb)} |`);
  L();
  const tr = (k: keyof Sample, unit: string) => trend(S, k).map((x) => `process ${x.segment}: ${r1(x.first)} → ${r1(x.last)} ${unit}`).join('; ');
  L(`Trend (median of the first and last quarter of each process's samples): heap after a full collection ${tr('liveHeapMb', 'MB')}. Heap ${tr('heapMb', 'MB')}. RSS ${tr('rssMb', 'MB')}. Active handles ${tr('resources', '')}. OS handles ${tr('osHandles', '')}.`);
  const lags = S.map((s) => s.lagP99).filter((x): x is number => typeof x === 'number');
  const maxes = S.map((s) => s.lagMax).filter((x): x is number => typeof x === 'number');
  L(`Event-loop delay: p99 per interval median ${r1(pct(lags, 0.5))} ms, worst ${r1(Math.max(...lags, 0))} ms; longest single stall ${r1(Math.max(...maxes, 0))} ms.`);
  L(`Disk: database ${r1(S[0]?.dbMb)} → ${r1(S.at(-1)?.dbMb)} MB, WAL at most ${r1(Math.max(...S.map((s) => s.walMb), 0))} MB, data folder ${r1(S[0]?.dataMb)} → ${r1(S.at(-1)?.dataMb)} MB.`);
  const last = S.filter((s) => s.resourceTypes).at(-1);
  if (last?.resourceTypes) L(`Active handles at the end by type: ${Object.entries(last.resourceTypes).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  L();
  L('## Uploads and the large PDF');
  L();
  for (const u of r.uploads) L(`- ${u.name} (${r0(u.bytes / 1024)} KB): HTTP ${u.status} in ${u.ms} ms${u.error ? ` (${u.error})` : ''}`);
  if (r.bigPdf) L(`- manual.pdf, ${r.bigPdf.pages} pages, ${r1(r.bigPdf.bytes / 1048576)} MB: uploaded in ${r.bigPdf.uploadMs} ms; ${r.bigPdf.readyMs !== null ? `${r.bigPdf.status} after ${r1(r.bigPdf.readyMs / 1000)} s` : `still ${r.bigPdf.status} at the end`}, ${r.bigPdf.passages} passages${r.bigPdf.stateAtKill ? `; ${r.bigPdf.stateAtKill} when the server was killed` : ''}.`);
  L();
  L('## Hard kill and recovery');
  L();
  for (const x of r.restarts) L(`- Killed at ${r1(x.killAt / 60000)} min. Store right after the kill: ${x.integrity}. From the new start: listening after ${x.listeningMs} ms, /api/health after ${x.healthMs} ms, a turn answered after ${x.turnMs} ms (${x.turnTries} ${x.turnTries === 1 ? 'try' : 'tries'}).`);
  L();
  L('## Full disk');
  L();
  for (const d of r.diskFull) {
    L(`- A turn: ${d.turn?.ok ? 'answered (nothing had to be written?)' : `HTTP ${d.turn?.status}, "${d.turn?.error}"`}.`);
    L(`- An upload: HTTP ${d.upload?.status}${d.upload?.error ? `, "${d.upload.error}"` : ''}.`);
    L(`- Saving a setting: HTTP ${d.settingsSave?.status}${d.settingsSave?.error ? `, "${d.settingsSave.error}"` : ''}.`);
    L(`- /api/health while full: ${d.healthDuring}. Server still running: ${d.aliveAfter ? 'yes' : 'no'}. A turn once the space was back: ${d.recoveredTurnOk ? `yes (${d.recoveredMs} ms)` : 'no'}.`);
    if (d.logLines.length) L(`- Server log while full (first lines): ${d.logLines.slice(0, 8).map((l) => `\`${l.slice(0, 160).replace(/`/g, "'")}\``).join(' ')}`);
  }
  L();
  L('## At the end');
  L();
  L(`Store integrity ${r.end.integrity}; settings.json ${r.end.settingsOk ? 'valid' : 'NOT valid'}. ${r.end.conversations} chats, ${r.end.messages} messages, ${r.end.summarized} chats summarized by the memory worker; memories ${JSON.stringify(r.end.memories)}; reminders ${JSON.stringify(r.end.reminders)}; library ${JSON.stringify(r.end.libraryDocs)}. Server log: ${JSON.stringify(r.logCounts)}.`);
  if (r.crashes.length) {
    L();
    for (const c of r.crashes) L(`- ${c.replace(/\n/g, ' ').slice(0, 800)}`);
  }
  L();
  return lines.join('\n');
}

async function main(): Promise<void> {
  const o = parseSoakArgs(process.argv.slice(2));
  console.log(`soak: ${r1(o.totalMs / 60000)} min, ${o.days} day(s), port ${o.port}`);
  const r = await runSoak(o);
  mkdirSync(dirname(o.out), { recursive: true });
  writeFileSync(o.out, soakReport(r));
  if (o.json) writeFileSync(o.json, JSON.stringify(r, null, 2));
  console.log(`wrote ${o.out}`);
  console.log(r.failures.length ? `problems: ${r.failures.join('; ')}` : 'no problems found');
  // A grandchild of the server (Windows keeps its console's pipes a while) must not hold the run open.
  process.exit(r.failures.length ? 1 : 0);
}

if (import.meta.main) await main();
