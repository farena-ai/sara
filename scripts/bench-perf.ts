// T166: a whole-server performance pass, runnable against any checkout (this one or an older release in
// its own folder) so two versions can be compared on the same PC:
//
//   node scripts/bench-perf.ts --root <checkout> [--out result.json] [--turns 20] [--idle 180] [--fixture <dir>]
//
// It starts <checkout>/src/main.ts as a real server on temp data (HOME too), private local mode on (nothing
// leaves the computer), with a fake OpenAI-compatible model on 127.0.0.1 that answers at once, and measures:
//   1. time to "is listening on": fresh data folder, and a large data folder (--fixture, made by --make-fixture)
//   2. per turn: request to first token, request to end, server CPU per turn, model calls per turn, and the
//      size of what is sent to the model (characters; tokens estimated as characters / 4) for a plain chat
//      turn and a coding turn
//   3. idle: server CPU and memory over --idle seconds with file watches, tickers and the quota meters on
//   4. web first load: bytes and requests for the main page and the modules it imports eagerly
// Server CPU and memory come from the OS (PowerShell on Windows, /proc on Linux).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({
  options: {
    root: { type: 'string' },
    out: { type: 'string' },
    turns: { type: 'string', default: '20' },
    idle: { type: 'string', default: '180' },
    boots: { type: 'string', default: '3' },
    fixture: { type: 'string' },
    'make-fixture': { type: 'string' },
    only: { type: 'string', default: 'boot,turn,idle,web' },
    prof: { type: 'string' },
  },
});
const ROOT = resolve(opt.root ?? '.');
const TURNS = Number(opt.turns);
const IDLE_S = Number(opt.idle);
const BOOTS = Number(opt.boots);
const ONLY = new Set(opt.only.split(','));

// ------------------------------------------------------------------ fake model

interface Captured { at: number; head: string; toolSizes: Record<string, number>; chars: number; systemChars: number; toolChars: number; tools: number; messages: number }
function fakeModel(): Promise<{ url: string; calls: Captured[]; close: () => void }> {
  const calls: Captured[] = [];
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ data: [{ id: 'bench-model' }] }));
      }
      if (req.method === 'POST' && req.url?.endsWith('/chat/completions')) {
        try {
          const j = JSON.parse(body) as { messages?: { role: string; content: unknown }[]; tools?: { function?: { name?: string } }[] };
          const sys = (j.messages ?? []).filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('');
          const toolChars = j.tools ? JSON.stringify(j.tools).length : 0;
          calls.push({ at: performance.now(), head: sys.slice(0, 50), toolSizes: Object.fromEntries((j.tools ?? []).map((t) => [t.function?.name ?? '?', JSON.stringify(t).length])), chars: JSON.stringify(j.messages ?? []).length + toolChars, systemChars: sys.length, toolChars, tools: j.tools?.length ?? 0, messages: j.messages?.length ?? 0 });
        } catch { /* not JSON: still answer */ }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
        chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Okay, ' } }] });
        chunk({ choices: [{ index: 0, delta: { content: 'done.' } }] });
        chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        chunk({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 3, total_tokens: 103 } });
        res.write('data: [DONE]\n\n');
        return void res.end();
      }
      res.writeHead(404);
      res.end();
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`, calls, close: () => srv.close() })));
}

// ------------------------------------------------------------------ process stats

interface ProcStat { cpuMs: number; rssMb: number; privateMb: number }
function procStat(pid: number): ProcStat {
  if (process.platform === 'win32') {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', `$p=Get-Process -Id ${pid}; "$($p.TotalProcessorTime.TotalMilliseconds) $($p.WorkingSet64) $($p.PrivateMemorySize64)"`], { encoding: 'utf8', windowsHide: true });
    const [cpu, ws, priv] = r.stdout.trim().split(/\s+/).map(Number);
    return { cpuMs: cpu, rssMb: ws / 1048576, privateMb: priv / 1048576 };
  }
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  const tick = 100;
  const status = readFileSync(`/proc/${pid}/status`, 'utf8');
  const kb = (k: string) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(status)?.[1] ?? 0);
  return { cpuMs: ((Number(stat[11]) + Number(stat[12])) * 1000) / tick, rssMb: kb('VmRSS') / 1024, privateMb: kb('RssAnon') / 1024 };
}

// ------------------------------------------------------------------ server

interface Server { child: ChildProcess; base: string; readyMs: number; token: string; logs: () => string; stop: () => Promise<void> }
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function boot(data: string, home: string, prof?: string): Promise<Server> {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'LD_LIBRARY_PATH']) if (process.env[k]) env[k] = process.env[k];
  const port = await freePort();
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, SARA_DATA: data, SARA_HOST: '127.0.0.1', SARA_PORT: String(port), SARA_PRIVATE_LOCAL: '1', SARA_SETUP: 'off', SARA_SANDBOX: 'none', SARA_STOP_ON_STDIN_END: '1' });
  const t0 = performance.now();
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ...(prof ? ['--cpu-prof', `--cpu-prof-dir=${prof}`] : []), join(ROOT, 'src/main.ts')], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = once(child, 'exit');
  let logs = '';
  child.stdout!.on('data', (b) => (logs = (logs + b.toString()).slice(-200000)));
  child.stderr!.on('data', (b) => (logs = (logs + b.toString()).slice(-200000)));
  const until = Date.now() + 120000;
  while (!/is listening on/.test(logs) && child.exitCode === null && Date.now() < until) await delay(5);
  const readyMs = performance.now() - t0;
  if (!/is listening on/.test(logs)) throw new Error(`no start: ${logs.slice(-3000)}`);
  const tokFile = join(data, 'first-token.txt');
  const token = existsSync(tokFile) ? readFileSync(tokFile, 'utf8').trim() : '';
  return {
    child, base: `http://127.0.0.1:${port}`, readyMs, token, logs: () => logs,
    stop: async () => {
      child.stdin!.end();
      const ok = await Promise.race([exited.then(() => true), delay(10000).then(() => false)]);
      if (!ok) { child.kill('SIGKILL'); await exited; }
    },
  };
}

function settingsFor(model: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ providers: [{ id: 'bench', label: 'Bench', kind: 'openai-compatible', baseUrl: model }], defaultProviderId: 'bench', defaultModel: 'bench-model', ownerName: 'Alex', timeZone: 'America/Chicago', setupDone: true, checklistHidden: true, modelAutoSwitch: false, disclosureAcceptedAt: '2026-01-01T00:00:00.000Z', ...extra }, null, 2);
}

function mergeSettings(data: string, model: string): void {
  const f = join(data, 'settings.json');
  const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  const want = JSON.parse(settingsFor(model));
  writeFileSync(f, JSON.stringify({ ...cur, providers: want.providers, defaultProviderId: 'bench', defaultModel: 'bench-model', modelAutoSwitch: false, setupDone: true, disclosureAcceptedAt: '2026-01-01T00:00:00.000Z' }, null, 2));
}

const api = (s: Server) => async (path: string, body?: unknown, method?: string): Promise<Response> =>
  fetch(s.base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
const p90 = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.9)] : NaN);
const r1 = (n: number) => Math.round(n * 10) / 10;

// ------------------------------------------------------------------ fixtures

function writeWorkspace(data: string): void {
  const ws = join(data, 'workspaces', 'main');
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(join(ws, 'test'), { recursive: true });
  mkdirSync(join(ws, 'docs'), { recursive: true });
  mkdirSync(join(ws, 'logs'), { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'calc', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
  writeFileSync(join(ws, 'README.md'), '# calc\n\nA tiny calculator. Run `npm test`.\n');
  writeFileSync(join(ws, 'src', 'add.ts'), 'export const add = (a: number, b: number) => a + b + 1;\n');
  writeFileSync(join(ws, 'test', 'add.test.ts'), "import { add } from '../src/add.ts';\nimport assert from 'node:assert';\nimport { test } from 'node:test';\ntest('add', () => assert.equal(add(2, 2), 4));\n");
  for (let i = 0; i < 40; i++) writeFileSync(join(ws, 'docs', `page-${i}.md`), `# Page ${i}\n\n${'Some words about the calculator. '.repeat(40)}\n`);
  for (let i = 0; i < 5; i++) writeFileSync(join(ws, 'logs', `build-${i}.log`), 'start\n');
}

/** A large data folder: a fresh start of the base, then 600 chats × 80 messages, 3,000 memory notes. */
async function makeFixture(dir: string, model: string): Promise<void> {
  rmSync(dir, { recursive: true, force: true });
  const data = join(dir, 'data');
  const home = join(dir, 'home');
  mkdirSync(data, { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(data, 'settings.json'), settingsFor(model));
  writeWorkspace(data);
  const s = await boot(data, home);
  await s.stop();
  const db = new DatabaseSync(join(data, 'sara.db'));
  const t = Date.parse('2026-06-01T12:00:00Z');
  const words = 'the a garden bike coffee meeting project budget trip mother music build server test deploy book river dinner plan week idea'.split(' ');
  const sentence = (i: number, n: number) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * 13) % words.length]).join(' ');
  db.exec('BEGIN');
  const conv = db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const msg = db.prepare('INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)');
  for (let c = 0; c < 600; c++) {
    const id = `fixture-${String(c).padStart(4, '0')}`;
    const at = new Date(t + c * 3600_000).toISOString();
    conv.run(id, `Chat ${c} about ${words[c % words.length]}`, at, at);
    for (let m = 0; m < 80; m++) msg.run(id, m % 2 ? 'assistant' : 'user', `${sentence(c * 80 + m, 30)}.`, new Date(t + c * 3600_000 + m * 30_000).toISOString());
  }
  const mem = db.prepare("INSERT INTO memories (kind, content, happened_on, created_at, updated_at) VALUES ('fact', ?, ?, ?, ?)");
  for (let i = 0; i < 3000; i++) {
    const at = new Date(t + i * 600_000).toISOString();
    mem.run(`Alex said ${sentence(i, 12)}.`, at.slice(0, 10), at, at);
  }
  db.exec('COMMIT');
  for (const r of db.prepare("SELECT name, sql FROM sqlite_master WHERE sql LIKE 'CREATE VIRTUAL TABLE%fts5%content=%'").all() as { name: string }[]) {
    db.exec(`INSERT INTO "${r.name}"("${r.name}") VALUES('rebuild')`);
  }
  db.close();
  console.log(`fixture made in ${dir}`);
}

// ------------------------------------------------------------------ measurements

async function measureBoot(model: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const fresh: number[] = [];
  for (let i = 0; i < BOOTS; i++) {
    const dir = mkdtempSync(join(tmpdir(), 't166-boot-'));
    try {
      mkdirSync(join(dir, 'data'));
      mkdirSync(join(dir, 'home'));
      writeFileSync(join(dir, 'data', 'settings.json'), settingsFor(model));
      const s = await boot(join(dir, 'data'), join(dir, 'home'));
      fresh.push(s.readyMs);
      await s.stop();
    } finally {
      clean(dir);
    }
  }
  out.freshReadyMs = fresh.map(Math.round);
  out.freshMedianMs = Math.round(median(fresh));
  if (opt.fixture) {
    const dir = mkdtempSync(join(tmpdir(), 't166-big-'));
    try {
      cpSync(opt.fixture, dir, { recursive: true });
      mergeSettings(join(dir, 'data'), model);
      const big: number[] = [];
      for (let i = 0; i < BOOTS + 1; i++) {
        const s = await boot(join(dir, 'data'), join(dir, 'home'));
        big.push(s.readyMs);
        await s.stop();
      }
      out.largeFirstMs = Math.round(big[0]);
      out.largeLaterMs = big.slice(1).map(Math.round);
      out.largeLaterMedianMs = Math.round(median(big.slice(1)));
    } finally {
      clean(dir);
    }
  }
  return out;
}

async function turnOnce(call: ReturnType<typeof api>, conv: string, content: string): Promise<{ ttft: number; total: number }> {
  const t0 = performance.now();
  const res = await call(`/api/conversations/${conv}/messages`, { content });
  if (!res.ok || !res.body) throw new Error(`turn: HTTP ${res.status} ${await res.text()}`);
  let ttft = 0;
  let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    if (!ttft && /event: token/.test(buf)) ttft = performance.now() - t0;
  }
  if (/event: error/.test(buf)) throw new Error(`turn error: ${buf.slice(-800)}`);
  return { ttft, total: performance.now() - t0 };
}

async function measureTurns(model: { url: string; calls: Captured[] }): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), 't166-turn-'));
  try {
    const data = join(dir, 'data');
    // A fresh folder: a large one's old chats keep the memory worker busy with model calls for a while,
    // which is real but not per-turn work.
    mkdirSync(data, { recursive: true });
    mkdirSync(join(dir, 'home'));
    writeFileSync(join(data, 'settings.json'), settingsFor(model.url));
    writeWorkspace(data);
    // A first start writes the token (and, on a fixture, runs this version's steps once).
    let s = await boot(data, join(dir, 'home'));
    if (!s.token) throw new Error('no owner token');
    const tok = s.token;
    await s.stop();
    s = await boot(data, join(dir, 'home'), opt.prof);
    s.token = tok;
    const call = api(s);
    const result: Record<string, unknown> = {};
    for (const kind of ['chat', 'coding'] as const) {
      const conv = (await (await call('/api/conversations', kind === 'coding' ? { mode: 'coding', workspace: 'main' } : {})).json()) as { id: string };
      const say = (i: number) => (kind === 'coding' ? `Fix the bug in src/add.ts: add(2, 2) returns 5 instead of 4. Then run the tests. (${i})` : `How was your day? Tell me something nice. (${i})`);
      for (let i = 0; i < 10; i++) await turnOnce(call, conv.id, say(i)); // warm-up + some history
      const before = procStat(s.child.pid!);
      const callsBefore = model.calls.length;
      const ttft: number[] = [];
      const total: number[] = [];
      for (let i = 0; i < TURNS; i++) {
        const r = await turnOnce(call, conv.id, say(100 + i));
        ttft.push(r.ttft);
        total.push(r.total);
      }
      await delay(1500); // let after-turn work (titles, notes) finish inside the CPU window
      const after = procStat(s.child.pid!);
      const mine = model.calls.slice(callsBefore);
      const first = mine.filter((c) => c.tools > 0 || c.systemChars > 2000);
      const last = first.at(-1) ?? mine.at(-1);
      result[kind] = {
        ttftMedianMs: r1(median(ttft)), ttftP90Ms: r1(p90(ttft)),
        totalMedianMs: r1(median(total)), totalP90Ms: r1(p90(total)),
        serverCpuMsPerTurn: r1((after.cpuMs - before.cpuMs) / TURNS),
        modelCallsPerTurn: r1(mine.length / TURNS),
        callHeads: Object.entries(mine.reduce<Record<string, number>>((m, c) => ((m[c.head] = (m[c.head] ?? 0) + 1), m), {})),
        prompt: last ? { chars: last.chars, estTokens: Math.round(last.chars / 4), systemChars: last.systemChars, toolChars: last.toolChars, tools: last.tools, messages: last.messages, toolSizes: last.toolSizes } : null,
      };
      console.log(kind, JSON.stringify(result[kind]));
    }
    await s.stop();
    return result;
  } finally {
    clean(dir);
  }
}

async function measureIdle(model: { url: string }): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), 't166-idle-'));
  try {
    const data = join(dir, 'data');
    mkdirSync(data, { recursive: true });
    mkdirSync(join(dir, 'home'));
    writeFileSync(join(data, 'settings.json'), settingsFor(model.url, { tickers: { news: { on: true }, stocks: { on: true }, sports: { on: true } } }));
    writeWorkspace(data);
    let s = await boot(data, join(dir, 'home'));
    const tok = s.token;
    await s.stop();
    s = await boot(data, join(dir, 'home'));
    s.token = tok;
    const call = api(s);
    const made: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await call('/api/watches', { root: 'workspace', workspace: 'main', path: `logs/build-${i}.log`, kind: 'lines', patterns: ['ERROR'], everyMin: 5 });
      made.push(`${r.status}`);
    }
    const r = await call('/api/watches', { root: 'workspace', workspace: 'main', path: 'docs', kind: 'folder', patterns: [], everyMin: 5 });
    made.push(`${r.status}`);
    await delay(5000);
    const samples: ProcStat[] = [procStat(s.child.pid!)];
    const t0 = Date.now();
    // "Page open": the meters and tickers ask as the page would (quota every 60 s, tickers every 90 s).
    let polls = 0;
    const poller = setInterval(() => {
      polls++;
      void call('/api/quota').then((x) => x.text()).catch(() => {});
      if (polls % 3 === 0) for (const k of ['news', 'stocks', 'sports']) void call(`/api/tickers/data/${k}`).then((x) => x.text()).catch(() => {});
    }, 30000);
    while (Date.now() - t0 < IDLE_S * 1000) {
      await delay(15000);
      samples.push(procStat(s.child.pid!));
    }
    clearInterval(poller);
    const cpu = samples.at(-1)!.cpuMs - samples[0].cpuMs;
    const out = {
      watchesMade: made.join(','), seconds: IDLE_S,
      cpuPercent: r1((cpu / (IDLE_S * 1000)) * 100), cpuMsPerMin: r1(cpu / (IDLE_S / 60)),
      rssStartMb: r1(samples[0].rssMb), rssEndMb: r1(samples.at(-1)!.rssMb), rssMaxMb: r1(Math.max(...samples.map((x) => x.rssMb))),
      privateStartMb: r1(samples[0].privateMb), privateEndMb: r1(samples.at(-1)!.privateMb),
    };
    await s.stop();
    return out;
  } finally {
    clean(dir);
  }
}

async function measureWeb(model: { url: string }): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), 't166-web-'));
  try {
    const data = join(dir, 'data');
    mkdirSync(data, { recursive: true });
    mkdirSync(join(dir, 'home'));
    writeFileSync(join(data, 'settings.json'), settingsFor(model.url));
    const s = await boot(data, join(dir, 'home'));
    const seen = new Map<string, { bytes: number; wire: number }>();
    const queue: string[] = ['/'];
    const get = async (p: string) => {
      const res = await fetch(s.base + p, { headers: { authorization: `Bearer ${s.token}`, 'accept-encoding': 'gzip, br' } });
      const buf = Buffer.from(await res.arrayBuffer());
      const wire = Number(res.headers.get('content-length') ?? buf.length);
      return { status: res.status, text: buf.toString('utf8'), bytes: buf.length, wire, type: res.headers.get('content-type') ?? '' };
    };
    while (queue.length) {
      const p = queue.shift()!;
      if (seen.has(p)) continue;
      const r = await get(p);
      seen.set(p, { bytes: r.bytes, wire: r.wire });
      if (r.status !== 200) continue;
      const refs: string[] = [];
      if (p === '/' || p.endsWith('.html')) {
        for (const m of r.text.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) refs.push(m[1]);
        for (const m of r.text.matchAll(/<link[^>]*rel="(?:stylesheet|modulepreload|preload|manifest|icon)"[^>]*href="([^"]+)"/g)) refs.push(m[1]);
        for (const m of r.text.matchAll(/<link[^>]*href="([^"]+)"[^>]*rel="(?:stylesheet|modulepreload|preload|manifest|icon)"/g)) refs.push(m[1]);
      } else if (p.endsWith('.js') || p.endsWith('.mjs')) {
        // Static imports only (eager): `import x from './a.js'`, `import './a.js'`, `export … from './a.js'`.
        for (const m of r.text.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s+(?:[^'"()]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) refs.push(m[1]);
      } else if (p.endsWith('.css')) {
        for (const m of r.text.matchAll(/@import\s+(?:url\()?['"]?([^'")\s]+)/g)) refs.push(m[1]);
      }
      for (const ref of refs) {
        if (/^(https?:|data:|\/\/)/.test(ref)) continue;
        const u = new URL(ref, s.base + p);
        queue.push(u.pathname);
      }
    }
    await s.stop();
    const list = [...seen.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
    return {
      requests: seen.size,
      bytes: list.reduce((n, [, v]) => n + v.bytes, 0),
      wireBytes: list.reduce((n, [, v]) => n + v.wire, 0),
      files: Object.fromEntries(list.map(([k, v]) => [k, v.bytes])),
    };
  } finally {
    clean(dir);
  }
}

// ------------------------------------------------------------------ main

const model = await fakeModel();
try {
  if (opt['make-fixture']) {
    await makeFixture(resolve(opt['make-fixture']), model.url);
  } else {
    const res: Record<string, unknown> = { root: ROOT, version: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version, at: new Date().toISOString() };
    if (ONLY.has('boot')) { res.boot = await measureBoot(model.url); console.log('boot', JSON.stringify(res.boot)); }
    if (ONLY.has('turn')) res.turn = await measureTurns(model);
    if (ONLY.has('web')) { res.web = await measureWeb(model); const w = res.web as { requests: number; bytes: number }; console.log('web', w.requests, w.bytes); }
    if (ONLY.has('idle')) { res.idle = await measureIdle(model); console.log('idle', JSON.stringify(res.idle)); }
    if (opt.out) writeFileSync(opt.out, JSON.stringify(res, null, 2));
  }
} finally {
  model.close();
}
function clean(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // Windows: a server that is still exiting can hold the folder a moment longer; it is a temp folder.
  }
}
