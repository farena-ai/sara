// T72 / F5 Easy start: from download to the first chat with no terminal. The guide sees the
// computer, sizes the talking model for it, shows sizes and downloads only after the button, picks
// up again after a stop, and says in plain words what went wrong. A fake Ollama and a fake
// ollama.com stand in for the real ones (nothing here touches the internet).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { diskFreeGb, EasyError, EasyStart, easyPlan, failureOf, FAIL_CODES, officialUrl, ollamaAppPath, STEP_IDS, type EasyDeps, type PlanInput } from '../src/easy-start.ts';
import type { Hardware, OllamaStatus } from '../src/local-models.ts';
import { easyStartDeps } from '../src/routes/easy-start.ts';
import { createSaraServer } from '../src/server.ts';
import { FAIL_CODES as WEB_FAILS, STEP_IDS as WEB_STEPS, easyWords, failWords, itemWords, machineWords, stepNow } from '../web/easy-start-words.js';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const hw = (o: Partial<Hardware> = {}): Hardware => ({ platform: 'win32', arch: 'x64', ramGb: 32, budgetGb: 32, basis: 'cpu', cpu: { name: 'Test CPU', cores: 8 }, ...o });
const gpu12 = (o: Partial<Hardware> = {}) => hw({ gpu: { name: 'NVIDIA RTX 4070', vramGb: 12 }, budgetGb: 12, basis: 'gpu', ...o });
const none: OllamaStatus = { found: false, url: 'http://127.0.0.1:11434', models: [] };
const plan = (o: Partial<PlanInput>) => easyPlan({ hw: gpu12(), ollama: none, installed: false, diskFreeGb: 500, ollamaSizeGb: 1.8, ...o });

// ---------------------------------------------------------------- detection and sizing

test('T72 detection: free disk, where Ollama is installed, the machine line', () => {
  const { dir, cleanup } = tempDir();
  try {
    const free = diskFreeGb(dir);
    assert.ok(typeof free === 'number' && free >= 0, 'free space of a real folder');
    assert.equal(diskFreeGb(join(dir, 'no', 'such', 'folder')), null, 'unreadable: null, never a throw');
  } finally {
    cleanup();
  }
  const seen = new Set(['C:\\Users\\x\\AppData\\Local\\Programs\\Ollama\\ollama app.exe', '/Users/x/Applications/Ollama.app']);
  const exists = (p: string) => seen.has(p) || seen.has(p.replace(/\//g, '\\'));
  assert.ok(ollamaAppPath('win32', { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, 'C:\\Users\\x', exists)?.endsWith('ollama app.exe'));
  assert.equal(ollamaAppPath('win32', {}, 'C:\\Users\\x', exists), null, 'no LOCALAPPDATA: not found');
  assert.equal(ollamaAppPath('darwin', {}, '/Users/x', (p) => p === '/Users/x/Applications/Ollama.app'), '/Users/x/Applications/Ollama.app', 'the home Applications folder too');
  assert.equal(ollamaAppPath('linux', {}, '/home/x', () => true), null, 'Linux: never installed for you');
  const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k]));
  assert.deepEqual(machineWords({ platform: 'win32', ramGb: 16, gpu: { name: 'RTX 4070', vramGb: 12 }, diskFreeGb: 220 }, t), ['Windows', '16 GB of memory', 'RTX 4070, 12 GB of graphics memory', '220 GB free on the disk']);
  assert.deepEqual(machineWords({ platform: 'darwin', ramGb: 16, appleSilicon: true, diskFreeGb: null }, t), ['macOS', '16 GB of memory', 'Apple silicon (shares its memory with the graphics)']);
});

test('T72 sizing: the talking model fits the graphics card, the memory and the disk', () => {
  // 12 GB graphics card, no Ollama, plenty of disk: everything, sized for the card.
  let p = plan({});
  assert.equal(p.way, 'local');
  assert.deepEqual(p.steps, ['download-ollama', 'install-ollama', 'start-ollama', 'embed', 'chat']);
  assert.equal(p.chat.model, 'gemma4:12b');
  assert.equal(p.embed.model, 'nomic-embed-text');
  assert.equal(p.totalGb, 9.8, 'Ollama 1.8 + embedding 0.3 + talking model 7.7');
  assert.ok(p.smaller.length > 0 && p.smaller.every((m) => m.sizeGb < 7.7), 'smaller sizes offered');
  // A 24 GB card gets the big one; a processor with 32 GB the processor table.
  assert.equal(plan({ hw: hw({ gpu: { name: 'RTX 4090', vramGb: 24 }, budgetGb: 24, basis: 'gpu' }) }).chat.model, 'qwen3.8:27b');
  assert.equal(plan({ hw: hw() }).chat.model, 'qwen3.5:4b');
  // A tight disk steps the model down; too tight and local is not offered.
  p = plan({ diskFreeGb: 14 });
  assert.ok(p.chat.sizeGb < 7.7 && p.localOk, `stepped down to ${p.chat.model}`);
  assert.ok(p.needGb <= 14);
  p = plan({ diskFreeGb: 3 });
  assert.equal(p.localOk, false);
  assert.equal(p.why, 'disk');
  assert.equal(p.way, 'cloud');
  assert.deepEqual(p.steps, [], 'nothing to download when it cannot fit');
  // A small computer: the cloud first, here still possible ("Set it up here anyway").
  p = plan({ hw: hw({ ramGb: 4, budgetGb: 4, cpu: { name: 'Small', cores: 2 } }) });
  assert.equal(p.way, 'cloud');
  assert.equal(p.why, 'weak');
  assert.equal(p.localOk, true);
  assert.equal(p.chat.model, 'qwen3.5:2b');
  // Linux without Ollama: not installed for you. Nothing leaves this computer: no download of Ollama.
  assert.equal(plan({ hw: gpu12({ platform: 'linux' }) }).why, 'platform');
  assert.equal(plan({ privateLocal: true }).why, 'private');
  // Ollama installed but not running: only start it. Running with the embedding model: only the talking model.
  assert.deepEqual(plan({ installed: true }).steps, ['start-ollama', 'embed', 'chat']);
  p = plan({ ollama: { ...none, found: true, models: [{ name: 'nomic-embed-text:latest', sizeGb: 0.3, cloud: false }] } });
  assert.deepEqual(p.steps, ['chat']);
  assert.equal(p.totalGb, 7.7);
  // The person may pick a smaller size, never a bigger one than the computer takes.
  assert.equal(plan({ chat: 'qwen3.5:4b' }).chat.model, 'qwen3.5:4b');
  assert.equal(plan({ chat: 'qwen3.8:27b' }).chat.model, 'gemma4:12b');
  assert.equal(plan({ chat: 'evil;rm -rf' }).chat.model, 'gemma4:12b');
});

test('T72 only the official source: ollama.com and Ollama\'s GitHub releases, over https', () => {
  assert.ok(officialUrl('https://ollama.com/download/OllamaSetup.exe'));
  assert.ok(officialUrl('https://github.com/ollama/ollama/releases/download/v0.40.19/OllamaSetup.exe'));
  assert.ok(officialUrl('https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sig=x'));
  assert.equal(officialUrl('http://ollama.com/download/OllamaSetup.exe'), false, 'not https');
  assert.equal(officialUrl('https://github.com/someone/ollama/releases/download/x.exe'), false, 'another repository');
  assert.equal(officialUrl('https://ollama.com.evil.example/download/OllamaSetup.exe'), false);
  assert.equal(officialUrl('https://user:pw@ollama.com/download/x'), false);
  assert.equal(officialUrl('not a url'), false);
});

// ---------------------------------------------------------------- a fake Ollama and a fake ollama.com

interface Fake {
  url: string;
  found: boolean;
  models: string[];
  pulls: string[];
  /** Per model: what /api/pull answers (default: success). */
  pull: Record<string, 'ok' | 'error-disk' | 'cut'>;
  installerHits: { range: string | undefined }[];
  /** The installer request that is cut in the middle (1-based), or 0. */
  cutInstaller: number;
}

const INSTALLER = Buffer.alloc(200_000, 7);

async function fakes(t: TestContext): Promise<Fake> {
  const f: Fake = { url: '', found: false, models: [], pulls: [], pull: {}, installerHits: [], cutInstaller: 0 };
  const srv: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const u = req.url ?? '';
    if (u === '/download/OllamaSetup.exe' || u === '/download/Ollama-darwin.zip') {
      const range = req.headers.range;
      f.installerHits.push({ range });
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'content-length': String(INSTALLER.length) });
        return res.end();
      }
      const from = range ? Number(/bytes=(\d+)-/.exec(range)?.[1] ?? 0) : 0;
      const body = INSTALLER.subarray(from);
      res.writeHead(range ? 206 : 200, { 'content-length': String(body.length) });
      if (f.installerHits.length === f.cutInstaller) {
        res.write(body.subarray(0, 50_000));
        setTimeout(() => res.socket?.destroy(), 30);
        return;
      }
      return res.end(body);
    }
    if (!f.found) {
      res.socket?.destroy();
      return;
    }
    if (u === '/api/version') return res.end(JSON.stringify({ version: '0.40.19' }));
    if (u === '/api/tags') return res.end(JSON.stringify({ models: f.models.map((name) => ({ name, size: 1e9 })) }));
    if (u === '/api/pull') {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const model = String(JSON.parse(raw).model);
        f.pulls.push(model);
        const how = f.pull[model] ?? 'ok';
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ status: 'pulling manifest' })}\n`);
        res.write(`${JSON.stringify({ status: 'pulling abc', digest: 'sha256:abc', total: 1000, completed: 400 })}\n`);
        if (how === 'error-disk') return res.end(`${JSON.stringify({ error: 'write /models/blobs: no space left on device' })}\n`);
        if (how === 'cut') return res.end();
        res.write(`${JSON.stringify({ status: 'pulling abc', digest: 'sha256:abc', total: 1000, completed: 1000 })}\n`);
        f.models.push(model);
        res.end(`${JSON.stringify({ status: 'success' })}\n`);
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  f.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  t.after(async () => {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  });
  return f;
}

interface Calls {
  run: { file: string; args: string[] }[];
  launched: string[];
}

/** Seams for a Windows PC with a 12 GB card, pointing at the fakes. `sig`: what the signature check prints. */
function deps(f: Fake, calls: Calls, o: { sig?: string; installCode?: number; startsOllama?: boolean; platform?: string; home?: string; gatekeeper?: number } = {}): EasyDeps {
  let installed = false;
  const plat = o.platform ?? 'win32';
  return {
    platform: plat,
    env: {},
    home: o.home ?? '/home/x',
    // ollama.com's address is the fake's (the path stays).
    fetch: (input, init) => fetch(String(input).replace('https://ollama.com', f.url), init),
    root: () => f.url,
    hardware: async () => gpu12({ platform: plat }),
    ollama: async () => (f.found ? { found: true, url: f.url, models: f.models.map((name) => ({ name, sizeGb: 1, cloud: false })) } : { ...none, url: f.url }),
    disk: () => 500,
    installedAt: () => (installed ? 'C:\\Ollama\\ollama app.exe' : null),
    run: async (file, args) => {
      calls.run.push({ file, args });
      if (file === 'powershell.exe') return { code: 0, out: o.sig ?? 'Valid|CN=Ollama Inc., O=Ollama Inc., L=Toronto, C=CA' };
      if (file === 'spctl') return { code: o.gatekeeper ?? 0, out: '' };
      if (file === 'open') {
        if (o.startsOllama !== false) f.found = true;
        return { code: 0, out: '' };
      }
      installed = (o.installCode ?? 0) === 0;
      return { code: o.installCode ?? 0, out: '' };
    },
    launch: (file) => {
      calls.launched.push(file);
      if (o.startsOllama !== false) f.found = true;
    },
    official: (u) => u.startsWith(f.url) || officialUrl(u),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    startWaitMs: 50,
    busy: () => false,
  };
}

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  return dir;
}

// ---------------------------------------------------------------- the job

test('T72 the whole way on a fresh Windows PC: download, check, install, start, both models', async (t) => {
  const f = await fakes(t);
  const calls: Calls = { run: [], launched: [] };
  const dir = rig(t);
  const es = new EasyStart(dir, deps(f, calls));
  let ready = '';
  es.onDone = (m) => (ready = m);
  const v = await es.view();
  assert.equal(v.machine.diskFreeGb, 500);
  assert.equal(v.machine.gpu?.vramGb, 12);
  assert.equal(v.plan.ollama.exact, true, 'the size was asked (HEAD), not guessed');
  assert.equal(f.installerHits.filter((h) => h).length, 1);
  assert.equal(f.pulls.length, 0, 'looking downloads nothing');
  es.start(v.plan);
  await es.settled();
  const j = es.job();
  assert.equal(j.state, 'done', JSON.stringify(j.failure));
  assert.deepEqual(j.done, ['download-ollama', 'install-ollama', 'start-ollama', 'embed', 'chat']);
  assert.equal(j.overall, 100);
  assert.deepEqual(f.pulls, ['nomic-embed-text', 'gemma4:12b']);
  assert.equal(calls.run[0].file, 'powershell.exe', 'the signature is checked before the installer runs');
  assert.ok(calls.run[1].file.endsWith('OllamaSetup.exe'));
  assert.ok(calls.run[1].args.includes('/VERYSILENT'));
  assert.equal(calls.launched.length, 1, 'Ollama was started');
  assert.equal(ready, 'gemma4:12b');
  assert.equal(existsSync(join(dir, 'easy-start')), false, 'the installer is cleaned up');
});

test('T72 a Mac: the zip is unpacked into Applications, Gatekeeper must accept it, then it is opened', async (t) => {
  const f = await fakes(t);
  const home = rig(t);
  let calls: Calls = { run: [], launched: [] };
  let es = new EasyStart(rig(t), deps(f, calls, { platform: 'darwin', home }));
  const v = await es.view();
  assert.equal(v.plan.steps[0], 'download-ollama');
  es.start(v.plan);
  await es.settled();
  assert.equal(es.job().state, 'done', JSON.stringify(es.job().failure));
  assert.deepEqual(calls.run.map((c) => c.file), ['ditto', 'spctl', 'open']);
  assert.ok(calls.run[0].args.at(-2)!.endsWith('Ollama-darwin.zip'));
  assert.equal(calls.run[2].args[0], '-a');
  // Gatekeeper says no: not opened, and the code says why.
  f.found = false;
  calls = { run: [], launched: [] };
  es = new EasyStart(rig(t), deps(f, calls, { platform: 'darwin', home, gatekeeper: 3 }));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'source');
  assert.equal(calls.run.some((c) => c.file === 'open'), false);
});

test('T72 resume: a cut download continues with a Range request; a closed app comes back as Continue', async (t) => {
  const f = await fakes(t);
  f.cutInstaller = 2; // hit 1 is the size (HEAD), hit 2 the download that breaks
  const calls: Calls = { run: [], launched: [] };
  const dir = rig(t);
  let es = new EasyStart(dir, deps(f, calls));
  const v = await es.view();
  es.start(v.plan);
  await es.settled();
  let j = es.job();
  assert.equal(j.state, 'failed');
  assert.equal(j.failure?.step, 'download-ollama');
  assert.equal(j.failure?.code, 'offline', 'a dropped connection is said as such');
  const part = join(dir, 'easy-start', 'OllamaSetup.exe.part');
  assert.ok(existsSync(part) && readFileSync(part).length > 0, 'what came is kept');
  // Continue: only the rest is asked for.
  es.start((await es.view()).plan);
  await es.settled();
  j = es.job();
  assert.equal(j.state, 'done', JSON.stringify(j.failure));
  const last = f.installerHits.at(-1)!;
  assert.match(String(last.range), /^bytes=\d+-$/);
  assert.ok(Number(/\d+/.exec(String(last.range))![0]) > 0);

  // The app closed during the talking model: on the next start it waits for Continue, and the
  // memory-search model (already done) is not downloaded again.
  const dir2 = rig(t);
  mkdirSync(dir2, { recursive: true });
  writeFileSync(join(dir2, 'easy-start.json'), JSON.stringify({ state: 'running', steps: ['embed', 'chat'], done: ['embed'], step: 'chat', chat: 'gemma4:12b', embed: 'nomic-embed-text', sizes: {}, percent: 40, overall: 50 }));
  f.found = true;
  f.models = ['nomic-embed-text'];
  f.pulls = [];
  es = new EasyStart(dir2, deps(f, calls));
  j = es.job();
  assert.equal(j.state, 'paused', 'nothing restarts by itself');
  assert.equal(j.failure?.code, 'interrupted');
  assert.equal(f.pulls.length, 0);
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().state, 'done');
  assert.deepEqual(f.pulls, ['gemma4:12b'], 'only what was left');
});

test('T72 cancel pauses; Continue goes on (Ollama keeps what it has)', async (t) => {
  const f = await fakes(t);
  f.found = true;
  const calls: Calls = { run: [], launched: [] };
  const es = new EasyStart(rig(t), deps(f, calls));
  const v = await es.view();
  assert.deepEqual(v.plan.steps, ['embed', 'chat']);
  es.start(v.plan);
  es.cancel();
  await es.settled();
  assert.equal(es.job().state, 'paused');
  assert.equal(es.job().cancelled, true);
  assert.equal(es.job().failure, undefined, 'a cancel is not a failure');
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().state, 'done');
});

test('T72 failures in plain codes: disk full, a wrong signature, the installer, Ollama not starting, another download', async (t) => {
  // Ollama says the disk is full.
  let f = await fakes(t);
  f.found = true;
  f.pull['gemma4:12b'] = 'error-disk';
  let es = new EasyStart(rig(t), deps(f, { run: [], launched: [] }));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'disk');
  assert.equal(es.job().failure?.step, 'chat');
  // The stream ends without "success".
  f.pull['gemma4:12b'] = 'cut';
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'offline');

  // Not signed by Ollama: never opened.
  f = await fakes(t);
  let calls: Calls = { run: [], launched: [] };
  es = new EasyStart(rig(t), deps(f, calls, { sig: 'NotSigned|' }));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'source');
  assert.equal(calls.run.filter((c) => c.file !== 'powershell.exe').length, 0, 'the installer was not run');

  // The installer fails.
  calls = { run: [], launched: [] };
  es = new EasyStart(rig(t), deps(f, calls, { installCode: 2 }));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'install');

  // Installed, but Ollama never answers.
  calls = { run: [], launched: [] };
  es = new EasyStart(rig(t), deps(f, calls, { startsOllama: false }));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'start');
  assert.equal(calls.launched.length, 1);

  // Another download (the Models page's) is running.
  f.found = true;
  es = new EasyStart(rig(t), { ...deps(f, { run: [], launched: [] }), busy: () => true });
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'busy');

  // A download sent somewhere else than ollama.com.
  f.found = false;
  es = new EasyStart(rig(t), { ...deps(f, { run: [], launched: [] }), official: () => false });
  const p = (await es.view()).plan;
  es.start(p);
  await es.settled();
  assert.equal(es.job().failure?.code, 'source');

  // The codes from other errors.
  assert.equal(failureOf(Object.assign(new Error('x'), { code: 'ENOSPC' }), 'download-ollama'), 'disk');
  assert.equal(failureOf(new TypeError('fetch failed'), 'download-ollama'), 'offline');
  assert.equal(failureOf(new Error('boom'), 'install-ollama'), 'install');
  assert.equal(failureOf(new Error('boom'), null), 'unknown');
  assert.equal(failureOf(new EasyError('busy', 'x'), 'chat'), 'busy');
});

test('T72 plain words for every failure and step, in the app\'s words', () => {
  const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k]));
  assert.deepEqual(WEB_FAILS, [...FAIL_CODES], 'the web knows every code');
  assert.deepEqual(WEB_STEPS, [...STEP_IDS], 'and every step');
  for (const c of FAIL_CODES) {
    const w = failWords(c, t);
    assert.ok(w.text.length > 20 && !/error|exception|HTTP|ENOSPC/i.test(w.text), `${c}: plain words`);
  }
  assert.equal(failWords('source', t).retry, false, 'a wrong download is not tried again by itself');
  assert.equal(failWords('source', t).link, true, 'it offers ollama.com instead');
  const p = plan({});
  for (const s of STEP_IDS) {
    assert.ok(stepNow(s, 40, t).length > 5);
    if (s !== 'install-ollama' && s !== 'start-ollama') assert.match(itemWords(s, p, t), /GB/, `${s} shows its size`);
  }
  assert.equal(easyWords(t).go(9.8), 'Download and set up (9.8 GB)', 'the button says the size');
});

// ---------------------------------------------------------------- over HTTP: consent gating

async function server(t: TestContext, f: Fake, member = false) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-29T15:00:00Z') });
  app.companionId = 'main';
  const auth = new OwnerAuth(dir);
  const calls: Calls = { run: [], launched: [] };
  easyStartDeps.override = deps(f, calls);
  const srv = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), ...(member ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Alex', status: 'active', limits: { voice: true, pictures: true } }), apps: () => [app], deleteSelf: async () => {} } } : {}) } as never);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  t.after(async () => {
    easyStartDeps.override = undefined;
    srv.closeAllConnections();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    app.store.close();
    cleanup();
  });
  const api = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { Origin: base, authorization: `Bearer ${auth.newToken}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  return { api, calls };
}

test('T72 routes: sizes first, nothing downloads without the button; owner only', async (t) => {
  const f = await fakes(t);
  f.found = true;
  const { api } = await server(t, f);
  let r = await api('/api/easy-start');
  assert.equal(r.status, 200);
  assert.equal(r.body.plan.chat.model, 'gemma4:12b');
  assert.equal(r.body.plan.totalGb, 8, 'the sizes are shown before anything');
  assert.equal(r.body.machine.platform, 'win32');
  assert.equal(r.body.job.state, 'idle');
  assert.match(r.body.download, /^https:\/\/ollama\.com\//);
  // A smaller size the guide offered.
  r = await api('/api/easy-start?chat=qwen3.5:4b');
  assert.equal(r.body.plan.chat.model, 'qwen3.5:4b');
  assert.equal(f.pulls.length, 0, 'looking twice downloaded nothing');
  // No button press: nothing.
  r = await api('/api/easy-start/start', 'POST', {});
  assert.equal(r.status, 400);
  r = await api('/api/easy-start/start', 'POST', { confirm: 'yes' });
  assert.equal(r.status, 400, 'only a real true');
  r = await api('/api/easy-start/start', 'POST', { confirm: true, chat: 'something-else:70b' });
  assert.equal(r.status, 400, 'only a model Sara offered');
  assert.equal(f.pulls.length, 0);
  // The button.
  r = await api('/api/easy-start/start', 'POST', { confirm: true, chat: 'qwen3.5:4b' });
  assert.equal(r.status, 202);
  assert.equal(r.body.job.state, 'running');
  for (let i = 0; i < 100 && (await api('/api/easy-start')).body.job.state === 'running'; i++) await new Promise((res) => setTimeout(res, 20));
  r = await api('/api/easy-start');
  assert.equal(r.body.job.state, 'done');
  assert.deepEqual(f.pulls, ['nomic-embed-text', 'qwen3.5:4b']);
  r = await api('/api/easy-start/reset', 'POST', {});
  assert.equal(r.body.job.state, 'idle');
  // A member's models are set up by the owner.
  const m = await server(t, f, true);
  assert.equal((await m.api('/api/easy-start')).status, 403);
  assert.equal((await m.api('/api/easy-start/start', 'POST', { confirm: true })).status, 403);
});

// ---------------------------------------------------------------- the guide's panel (web/easy-start.js)

/** A tiny DOM: elements with text, children, click listeners and attributes. */
function panel(answers: (url: string, opts?: any) => any) {
  const make = (tag: string, cls = '', text = ''): any => ({
    tag, className: cls, textContent: text, children: [] as any[], dataset: {}, attrs: {} as Record<string, string>, disabled: false, isConnected: true, value: '', listeners: {} as Record<string, Function[]>,
    append(...n: any[]) { this.children.push(...n.filter((x) => x !== '')); },
    prepend(...n: any[]) { this.children.unshift(...n); },
    replaceChildren(...n: any[]) { this.children = n; },
    remove() { this.textContent = ''; this.children = []; },
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    addEventListener(e: string, fn: Function) { (this.listeners[e] ??= []).push(fn); },
  });
  const all = (n: any): any[] => [n, ...(n.children ?? []).flatMap((c: any) => (typeof c === 'object' ? all(c) : []))];
  const text = (n: any) => all(n).map((x) => x.textContent).filter(Boolean).join(' | ');
  const button = (n: any, label: RegExp) => all(n).find((x) => x.tag === 'button' && label.test(x.textContent));
  const calls: { url: string; body?: unknown }[] = [];
  const box = make('div');
  const h = {
    el: make,
    api: async (url: string, opts?: any) => {
      calls.push({ url, ...(opts?.body ? { body: JSON.parse(JSON.stringify(opts.body)) } : {}) });
      return answers(url, opts);
    },
    onReady: async (m: string) => void (h.ready = m),
    onCloud: () => void (h.cloud = true),
    ready: '',
    cloud: false,
  };
  return { box, h, calls, text, button, make };
}

async function loadPanel() {
  const { runInNewContext } = await import('node:vm');
  const words = await import('../web/easy-start-words.js');
  const src = readFileSync(join(ROOT, 'web/easy-start.js'), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k]));
  const env: any = { ...words, t, setTimeout: () => 0, clearTimeout: () => undefined, Option: function (this: any, label: string, value: string) { this.label = label; this.value = value; }, encodeURIComponent, Promise };
  runInNewContext(`${src}\nglobalThis.out = { paintEasyStart, stopEasyStart };`, env);
  return env.out as { paintEasyStart: (box: unknown, h: unknown) => Promise<boolean>; stopEasyStart: () => void };
}

test('T72 the panel: sizes and the button first, nothing posted before the click; failures in plain words; the cloud way', async () => {
  const { paintEasyStart } = await loadPanel();
  const machine = { platform: 'win32', arch: 'x64', ramGb: 32, gpu: { name: 'RTX 4070', vramGb: 12 }, diskFreeGb: 500 };
  const p = plan({});
  let job: any = { state: 'idle', steps: [], done: [], step: null, chat: '', embed: '', sizes: {}, percent: null, overall: 0 };
  const ui = panel((url, opts) => {
    if (url.startsWith('/easy-start/start')) {
      job = { ...job, state: 'running', step: 'download-ollama', percent: 12, overall: 3, chat: opts.body.chat };
      return { job, plan: p };
    }
    return { machine, plan: p, job, download: 'https://ollama.com/download' };
  });
  assert.equal(await paintEasyStart(ui.box, ui.h), true);
  const shown = ui.text(ui.box);
  assert.match(shown, /Windows · 32 GB of memory · RTX 4070, 12 GB of graphics memory · 500 GB free on the disk/);
  assert.match(shown, /Ollama, the free program that runs models: 1\.8 GB/);
  assert.match(shown, /Talking model gemma4:12b: 7\.7 GB/);
  assert.match(shown, /About 9\.8 GB in all; 500 GB is free\./);
  assert.ok(ui.calls.every((c) => c.url === '/easy-start'), 'only looked');
  const go = ui.button(ui.box, /^Download and set up \(9\.8 GB\)$/);
  assert.ok(go, 'the button says the size');
  await go.listeners.click[0]();
  assert.deepEqual(ui.calls.at(-1), { url: '/easy-start/start', body: { confirm: true, chat: 'gemma4:12b' } });
  assert.match(ui.text(ui.box), /Downloading Ollama: 12%/);
  assert.ok(ui.button(ui.box, /^Cancel$/), 'Cancel while it runs');

  // Stopped on a full disk: plain words and Continue.
  job = { ...job, state: 'failed', step: 'chat', chat: 'gemma4:12b', failure: { code: 'disk', step: 'chat', detail: 'no space left on device' } };
  const ui2 = panel(() => ({ machine, plan: p, job, download: 'https://ollama.com/download' }));
  await paintEasyStart(ui2.box, ui2.h);
  assert.match(ui2.text(ui2.box), /There is not enough free space on this computer/);
  assert.doesNotMatch(ui2.text(ui2.box), /no space left on device/, 'no raw error text');
  assert.ok(ui2.button(ui2.box, /^Continue$/));

  // A small computer: the cloud first; pressing it hands over to the guide's cloud ways.
  const weak = plan({ hw: hw({ ramGb: 4, budgetGb: 4, cpu: { name: 'Small', cores: 2 } }) });
  const ui3 = panel(() => ({ machine: { ...machine, ramGb: 4, gpu: undefined }, plan: weak, job: { ...job, state: 'idle', failure: undefined }, download: 'https://ollama.com/download' }));
  await paintEasyStart(ui3.box, ui3.h);
  assert.match(ui3.text(ui3.box), /a bit small for a good model of its own/);
  assert.equal(ui3.button(ui3.box, /^Download and set up/), undefined, 'no download button first');
  await ui3.button(ui3.box, /^Use a free cloud model or my subscription$/).listeners.click[0]();
  assert.equal(ui3.h.cloud, true);
  await ui3.button(ui3.box, /^Set it up here anyway$/).listeners.click[0]();
  assert.ok(ui3.button(ui3.box, /^Download and set up/), 'still possible here');
});

// ---------------------------------------------------------------- T79: one flow for Getting started too

test('T79 "On the processor": sized from the processor table; over HTTP with ?path=cpu and in the start body', async (t) => {
  assert.equal(plan({ path: 'cpu' }).chat.model, 'qwen3.5:4b', 'a 12 GB card, but the person picked the processor');
  assert.equal(plan({ path: 'cpu' }).path, 'cpu');
  assert.equal(plan({ path: 'gpu' }).chat.model, 'gemma4:12b');
  const f = await fakes(t);
  f.found = true;
  const { api } = await server(t, f);
  let r = await api('/api/easy-start?path=cpu');
  assert.equal(r.body.plan.chat.model, 'qwen3.5:4b');
  r = await api('/api/easy-start?path=anything');
  assert.equal(r.body.plan.chat.model, 'gemma4:12b', 'only cpu changes it');
  r = await api('/api/easy-start/start', 'POST', { confirm: true, chat: 'qwen3.5:4b', path: 'cpu' });
  assert.equal(r.status, 202);
  assert.equal(r.body.job.chat, 'qwen3.5:4b');
  for (let i = 0; i < 100 && (await api('/api/easy-start')).body.job.state === 'running'; i++) await new Promise((res) => setTimeout(res, 20));
  assert.deepEqual(f.pulls, ['nomic-embed-text', 'qwen3.5:4b']);
});

test('T79 Continue after a wrong signature downloads the installer again (it was thrown away)', async (t) => {
  const f = await fakes(t);
  const calls: Calls = { run: [], launched: [] };
  const o: { sig?: string } = { sig: 'NotSigned|' };
  const es = new EasyStart(rig(t), deps(f, calls, o));
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().failure?.code, 'source');
  assert.equal(f.installerHits.filter((h) => h.range === undefined).length, 2, 'HEAD for the size, then the download');
  // The real one this time: Continue fetches it again instead of stopping on "the installer is missing".
  o.sig = undefined;
  es.start((await es.view()).plan);
  await es.settled();
  assert.equal(es.job().state, 'done', JSON.stringify(es.job().failure));
  assert.equal(f.installerHits.filter((h) => h.range === undefined).length, 3, 'downloaded again (the size is remembered)');
});

/** web/first-ten.js's model step with web/easy-start.js inside it (the same tiny DOM as the panel test). */
async function loadModelStep() {
  const { runInNewContext } = await import('node:vm');
  const words = await import('../web/easy-start-words.js');
  const gs = await import('../web/get-started-words.js');
  const { paintEasyStart, stopEasyStart } = await loadPanel();
  const src = readFileSync(join(ROOT, 'web/first-ten.js'), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k]));
  const opened: string[] = [];
  const env: any = { ...words, ...gs, t, paintEasyStart, stopEasyStart, setTimeout: () => 0, clearTimeout: () => undefined, sessionStorage: {}, window: { open: (u: string) => void opened.push(u) }, Promise, JSON };
  runInNewContext(`${src}\nglobalThis.out = { paintModel };`, env);
  return { paintModel: env.out.paintModel as (body: unknown, h: unknown) => Promise<any>, opened };
}

test("T79 Getting started's model step: no Ollama means Easy start's Set it up for me, not a link; done means she uses it", async () => {
  const { paintModel, opened } = await loadModelStep();
  const hardware = { platform: 'win32', ramGb: 32, cpu: { name: 'Test CPU', cores: 8 }, gpu: { name: 'AMD Radeon RX 7900 XTX', vramGb: 24, vendor: 'amd', runs: 'rocm' }, budgetGb: 24, basis: 'gpu' };
  const opts = { model: { model: 'qwen3.8:27b', sizeGb: 18 }, action: 'get-ollama' };
  const gsPlan = { path: 'gpu', paths: ['gpu', 'cpu', 'cloud'], model: opts.model, action: 'get-ollama', options: { gpu: opts, cpu: { model: { model: 'qwen3.5:4b', sizeGb: 3.4 }, action: 'get-ollama' }, cloud: { action: 'cloud' } } };
  const esPlan = (cpu: boolean) => plan({ hw: hw({ gpu: { name: 'AMD Radeon RX 7900 XTX', vramGb: 24 }, budgetGb: 24, basis: 'gpu' }), ...(cpu ? { path: 'cpu' } : {}) });
  let job: any = { state: 'idle', steps: [], done: [], step: null, chat: '', embed: '', sizes: {}, percent: null, overall: 0 };
  let after = 0;
  const ui = panel((url, o) => {
    if (url === '/get-started/model') return { hardware, plan: gsPlan, download: 'https://ollama.com/download' };
    if (url.startsWith('/easy-start/start')) {
      job = { ...job, state: 'done', chat: o.body.chat };
      return { job, plan: esPlan(o.body.path === 'cpu') };
    }
    if (url.startsWith('/easy-start')) return { machine: { platform: 'win32', ramGb: 32 }, plan: esPlan(url.includes('path=cpu')), job, download: 'https://ollama.com/download' };
    if (url === '/local-models/use') return { ok: true };
    throw new Error(`unexpected ${url}`);
  });
  const h = { ...ui.h, button: (label: string, cls: string, fn: Function) => { const b = ui.make('button', cls, label); b.listeners.click = [fn]; return b; }, openPage: async () => undefined, after: async () => void after++, repaint: () => undefined };
  const body = ui.make('div');
  const main = await paintModel(body, h);
  await new Promise((r) => setImmediate(r));
  const shown = ui.text(body);
  assert.match(shown, /AMD Radeon RX 7900 XTX, 24 GB of graphics memory/);
  assert.match(shown, /Ollama runs models on it through AMD ROCm/, 'how Ollama uses an AMD card, in plain words');
  assert.match(shown, /Set it up for me/);
  assert.match(shown, /Talking model qwen3\.8:27b: 18 GB/, 'the sizes before the button');
  assert.doesNotMatch(shown, /This computer: Windows/, 'the computer is shown once, by the step');
  assert.equal(main.hidden, true, 'no separate Get Ollama button');
  assert.ok(ui.calls.every((c) => !c.url.startsWith('/easy-start/start')), 'nothing started by looking');
  // The processor way: Easy start is asked for the processor's size.
  const cpuBtn = (function find(n: any): any { return n.dataset?.path === 'cpu' ? n : (n.children ?? []).map(find).find(Boolean); })(body);
  cpuBtn.listeners.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.ok(ui.calls.some((c) => c.url === '/easy-start?path=cpu'));
  assert.match(ui.text(body), /Talking model qwen3\.5:4b: 3\.4 GB/);
  await ui.button(body, /^Download and set up/).listeners.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ui.calls.find((c) => c.url === '/easy-start/start')?.body, { confirm: true, chat: 'qwen3.5:4b', path: 'cpu' });
  // Done: she uses the model (the Models page's own Use) and the guide goes on.
  assert.deepEqual(ui.calls.find((c) => c.url === '/local-models/use')?.body, { model: 'qwen3.5:4b' });
  assert.equal(after, 1);
  assert.deepEqual(opened, [], 'ollama.com was never opened');
});

test('T79 Getting started with Ollama there but no model: also Easy start, both models, same sizes and button', async () => {
  const { paintModel } = await loadModelStep();
  const hardware = { platform: 'win32', ramGb: 32, cpu: { name: 'Test CPU', cores: 8 }, gpu: { name: 'NVIDIA RTX 4070', vramGb: 12, vendor: 'nvidia', runs: 'cuda' }, budgetGb: 12, basis: 'gpu' };
  const opt = { model: { model: 'gemma4:12b', sizeGb: 7.7 }, action: 'download' };
  const gsPlan = { path: 'gpu', paths: ['gpu', 'cpu', 'cloud'], model: opt.model, action: 'download', options: { gpu: opt, cpu: { model: { model: 'qwen3.5:4b', sizeGb: 3.4 }, action: 'download' }, cloud: { action: 'cloud' } } };
  const esPlan = plan({ installed: true, ollama: { ...none, found: true } });
  let job: any = { state: 'idle', steps: [], done: [], step: null, chat: '', embed: '', sizes: {}, percent: null, overall: 0 };
  const ui = panel((url, o) => {
    if (url === '/get-started/model') return { hardware, plan: gsPlan, download: 'https://ollama.com/download' };
    if (url === '/easy-start/start') return { job: (job = { ...job, state: 'done', chat: o.body.chat }), plan: esPlan };
    if (url.startsWith('/easy-start')) return { machine: { platform: 'win32', ramGb: 32 }, plan: esPlan, job, download: 'https://ollama.com/download' };
    if (url === '/local-models/use') return { ok: true };
    throw new Error(`unexpected ${url}`);
  });
  let after = 0;
  const h = { ...ui.h, button: (label: string, cls: string, fn: Function) => { const b = ui.make('button', cls, label); b.listeners.click = [fn]; return b; }, openPage: async () => undefined, after: async () => void after++, repaint: () => undefined };
  const body = ui.make('div');
  const main = await paintModel(body, h);
  await new Promise((r) => setImmediate(r));
  const shown = ui.text(body);
  assert.deepEqual(esPlan.steps, ['embed', 'chat']);
  assert.match(shown, /Memory search model nomic-embed-text: 0\.3 GB/);
  assert.match(shown, /Talking model gemma4:12b: 7\.7 GB/);
  assert.match(shown, /About 8 GB in all/);
  assert.equal(main.hidden, true, 'no second Download button of its own');
  assert.ok(ui.calls.every((c) => c.url !== '/easy-start/start'), 'nothing started by looking');
  await ui.button(body, /^Download and set up \(8 GB\)$/).listeners.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ui.calls.find((c) => c.url === '/easy-start/start')?.body, { confirm: true, chat: 'gemma4:12b' });
  assert.deepEqual(ui.calls.find((c) => c.url === '/local-models/use')?.body, { model: 'gemma4:12b' });
  assert.ok(ui.calls.every((c) => !c.url.startsWith('/local-models/pull')), 'not the old single-model download');
  assert.equal(after, 1);
});
