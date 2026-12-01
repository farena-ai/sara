// T196 (D7): time to first chat paint and Settings open time, headless Chromium over CDP, against a
// local server on a fresh data folder with one 300-message chat opened by its link (/#c=<id>).
//   node scripts/bench-settings-start.ts --root <checkout> [--runs 5] [--out file.json] [--chrome <chrome.exe>]
// Chromium: --chrome, else the newest Playwright Chromium in the user's ms-playwright folder (Windows).
// Also measures what Settings' markup costs the page at start (an upper bound on what building each
// page on first open could save): parse + DOM build of #settings' markup, its share of all elements.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({ options: { root: { type: 'string' }, runs: { type: 'string', default: '5' }, out: { type: 'string' }, chrome: { type: 'string' } } });
const ROOT = resolve(opt.root ?? '.');
const RUNS = Number(opt.runs);

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

interface Server { child: ChildProcess; base: string; stop: () => Promise<void> }
async function boot(data: string, home: string): Promise<Server> {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'PATHEXT']) if (process.env[k]) env[k] = process.env[k];
  const port = await freePort();
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, SARA_DATA: data, SARA_HOST: '127.0.0.1', SARA_PORT: String(port), SARA_PRIVATE_LOCAL: '1', SARA_SETUP: 'off', SARA_SANDBOX: 'none', SARA_STOP_ON_STDIN_END: '1' });
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'src/main.ts')], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = once(child, 'exit');
  let logs = '';
  child.stdout!.on('data', (b) => (logs = (logs + b.toString()).slice(-100000)));
  child.stderr!.on('data', (b) => (logs = (logs + b.toString()).slice(-100000)));
  const until = Date.now() + 120000;
  while (!/is listening on/.test(logs) && child.exitCode === null && Date.now() < until) await delay(10);
  if (!/is listening on/.test(logs)) throw new Error(`no start: ${logs.slice(-3000)}`);
  return {
    child, base: `http://127.0.0.1:${port}`,
    stop: async () => {
      child.stdin!.end();
      const ok = await Promise.race([exited.then(() => true), delay(10000).then(() => false)]);
      if (!ok) { child.kill('SIGKILL'); await exited; }
    },
  };
}

function reply(i: number): string {
  const rows = Array.from({ length: 3 }, (_, k) => `| item ${k} | ${i * k} | ok |`).join('\n');
  return `Here is what I found for step ${i}.\n\n- the first point about the garden plan\n- a second point with **bold** words\n- a third point with \`inline code\`\n\n${i % 3 === 0 ? '```ts\nexport const add = (a: number, b: number) => a + b;\n```\n\n' : ''}${i % 5 === 0 ? `| name | value | state |\n|---|---|---|\n${rows}\n\n` : ''}That should cover it. Tell me if you want more detail on any of these.`;
}

function findChrome(): string {
  if (opt.chrome) return opt.chrome;
  const base = join(homedir(), 'AppData', 'Local', 'ms-playwright');
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    const p = join(base, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(p)) return p;
    const q = join(base, d, 'chrome-win', 'chrome.exe');
    if (existsSync(q)) return q;
  }
  throw new Error('no chromium');
}

class Cdp {
  #ws: WebSocket;
  #id = 0;
  #wait = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (m.id && this.#wait.has(m.id)) {
        const w = this.#wait.get(m.id)!;
        this.#wait.delete(m.id);
        if (m.error) w.no(new Error(m.error.message));
        else w.ok(m.result);
      }
    });
  }
  static async open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((r, j) => { ws.addEventListener('open', () => r()); ws.addEventListener('error', () => j(new Error('ws'))); });
    return new Cdp(ws);
  }
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.#id;
    this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise<T>((ok, no) => this.#wait.set(id, { ok: ok as (v: unknown) => void, no }));
  }
  close() { this.#ws.close(); }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// Runs in the page before its own scripts: when the chat shows 50+ messages, and the long tasks.
const PROBE = `(() => {
  window.__d7 = { chat: 0, longEnd: 0, longMax: 0 };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__d7.longEnd = Math.max(window.__d7.longEnd, e.startTime + e.duration); window.__d7.longMax = Math.max(window.__d7.longMax, e.duration); } }).observe({ type: 'longtask', buffered: true }); } catch {}
  const tick = () => {
    const m = document.getElementById('messages');
    if (m && m.children.length >= 50 && m.offsetParent !== null) { requestAnimationFrame(() => { window.__d7.chat = performance.now(); }); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'd7-T196-'));
  const data = join(work, 'data');
  const home = join(work, 'home');
  mkdirSync(data);
  mkdirSync(home);
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ providers: [{ id: 'bench', label: 'Bench', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' }], defaultProviderId: 'bench', defaultModel: 'bench-model', ownerName: 'Alex', timeZone: 'America/Chicago', setupDone: true, checklistHidden: true, modelAutoSwitch: false, disclosureAcceptedAt: '2026-01-01T00:00:00.000Z' }, null, 2));
  let s = await boot(data, home);
  await s.stop();
  const token = readFileSync(join(data, 'first-token.txt'), 'utf8').trim();
  const db = new DatabaseSync(join(data, 'sara.db'));
  const conv = 'd7-long-chat';
  const t0 = Date.parse('2026-11-01T12:00:00Z');
  db.exec('BEGIN');
  db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(conv, 'A long chat', new Date(t0).toISOString(), new Date(t0).toISOString());
  const msg = db.prepare('INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 300; i++) msg.run(conv, i % 2 ? 'assistant' : 'user', i % 2 ? reply(i) : `Question ${i}: how should the plan for week ${i} look?`, new Date(t0 + i * 60_000).toISOString());
  db.exec('COMMIT');
  db.close();
  s = await boot(data, home);
  const login = await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: s.base }, body: JSON.stringify({ token }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  if (!login.ok || !cookie) throw new Error(`login ${login.status}`);
  const [cname, ...cval] = cookie.split('=');

  const prof = join(work, 'chrome');
  mkdirSync(prof);
  const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let port = '';
  for (let i = 0; i < 300 && !port; i++) {
    await delay(100);
    const f = join(prof, 'DevToolsActivePort');
    if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0].trim();
  }
  const ver = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string; Browser: string };
  const cdp = await Cdp.open(ver.webSocketDebuggerUrl);
  const results: Record<string, unknown> = { browser: ver.Browser, root: ROOT, runs: RUNS };

  const profiles = [
    { name: 'desktop', w: 1440, h: 900, dpr: 1, mobile: false, cpu: 1 },
    { name: 'phone', w: 390, h: 844, dpr: 3, mobile: true, cpu: 1 },
    { name: 'phone-cpu4x', w: 390, h: 844, dpr: 3, mobile: true, cpu: 4 },
  ];
  for (const p of profiles) {
    const rows: Record<string, number>[] = [];
    for (let run = 0; run <= RUNS; run++) {
      const { browserContextId } = await cdp.send<{ browserContextId: string }>('Target.createBrowserContext');
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
      const S = (m: string, params: Record<string, unknown> = {}) => cdp.send(m, params, sessionId);
      await S('Network.enable');
      await S('Network.setCookie', { name: cname, value: cval.join('='), url: s.base });
      await S('Emulation.setDeviceMetricsOverride', { width: p.w, height: p.h, deviceScaleFactor: p.dpr, mobile: p.mobile });
      await S('Emulation.setCPUThrottlingRate', { rate: p.cpu });
      await S('Page.enable');
      await S('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
      await S('Page.navigate', { url: `${s.base}/#c=${conv}` });
      const ev = async <T>(expr: string): Promise<T> => ((await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })) as { result: { value: T } }).result.value;
      const until = Date.now() + 60000;
      let chat = 0;
      while (!chat && Date.now() < until) {
        await delay(50);
        chat = (await ev<number>('window.__d7?.chat ?? 0').catch(() => 0)) || 0;
      }
      await delay(1500 * p.cpu);
      const start = await ev<Record<string, number>>(`(() => ({ chat: __d7.chat, usable: Math.max(__d7.chat, __d7.longEnd), longMax: __d7.longMax, all: document.getElementsByTagName('*').length, settings: document.querySelectorAll('#settings *').length }))()`);
      // Settings' markup: parse + DOM build of a copy (an upper bound on what building pages on open saves at start).
      const parse = await ev<Record<string, number>>(`(() => {
        const html = document.getElementById('settings').outerHTML;
        const pages = [...document.querySelectorAll('#settings .settings-page')].map((x) => x.outerHTML).join('');
        const time = (h) => { const xs = []; for (let i = 0; i < 5; i++) { const t = performance.now(); const tpl = document.createElement('template'); tpl.innerHTML = h; xs.push(performance.now() - t); } return xs.sort((a, b) => a - b)[2]; };
        return { settingsParseMs: time(html), pagesParseMs: time(pages), settingsKB: html.length / 1024, pageKB: document.documentElement.outerHTML.length / 1024 };
      })()`);
      // Settings open: the click to the first frame with the dialog showing, and to every page filled.
      const open = await ev<Record<string, number>>(`new Promise((done) => {
        const d = document.getElementById('settings');
        const t = performance.now();
        let shown = 0;
        document.getElementById('open-settings').click();
        requestAnimationFrame(() => requestAnimationFrame(() => { shown = performance.now() - t; }));
        const tick = () => (d.open && d.getAttribute('aria-busy') === 'false' && shown ? requestAnimationFrame(() => done({ openShown: shown, openFilled: performance.now() - t })) : setTimeout(tick, 5));
        tick();
      })`);
      // Second open (pages already named and wired).
      await ev(`document.getElementById('settings').close()`);
      await delay(300);
      const again = await ev<Record<string, number>>(`new Promise((done) => {
        const d = document.getElementById('settings');
        const t = performance.now();
        document.getElementById('open-settings').click();
        requestAnimationFrame(() => requestAnimationFrame(() => done({ reopenShown: performance.now() - t })));
      })`);
      if (run > 0) rows.push({ ...start, ...parse, ...open, ...again });
      await cdp.send('Target.closeTarget', { targetId });
      await cdp.send('Target.disposeBrowserContext', { browserContextId });
    }
    const keys = Object.keys(rows[0] ?? {});
    results[p.name] = Object.fromEntries(keys.map((k) => [k, Math.round(median(rows.map((r) => r[k])) * 10) / 10]));
    console.log(p.name, JSON.stringify(results[p.name]));
  }
  cdp.close();
  chrome.kill();
  await s.stop();
  if (opt.out) writeFileSync(opt.out, JSON.stringify(results, null, 2));
  await delay(500);
  try { rmSync(work, { recursive: true, force: true }); } catch { /* chrome may still hold files */ }
}

await main();
