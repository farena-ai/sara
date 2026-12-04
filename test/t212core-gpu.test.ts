// T212 wave 0 (docs/GPU.md): the GPU host (settings.gpu, Test, gpuReady, the connect state, the old keys
// taken over), the one GPU queue (busy host, time limit with ComfyUI told to stop, daily cap, the queue
// cap, cancel, a restart leaves jobs for review), the routes (owner yes, members no), her tools, and
// the callers going through the gate. Every ComfyUI here is a fake HTTP server on 127.0.0.1.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { cleanGpuUrl, CONNECT_STEPS, gpuComfyBase, gpuComfyUrl, gpuConnectState, gpuHostView, gpuReady, migrateGpuHost, pickDevice, resetGpuHostCache, testGpuHost } from '../src/gpu-host.ts';
import { GpuQueue, GpuQueueError, gpuGate, setGpuQueue, type GpuJobView } from '../src/gpu-queue.ts';
import { memberRouteCheck, type MemberRecord } from '../src/household.ts';
import { HttpError } from '../src/http.ts';
import { comfyLookCheck } from '../src/look-comfy.ts';
import { MediaStudio } from '../src/media-studio.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createGpuRoutes, gpuPatch } from '../src/routes/gpu.ts';
import type { Settings } from '../src/settings.ts';
import { createGpuTools } from '../src/tools/gpu.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen, makeApp, readBody, ROOT, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const GB = 1024 ** 3;
const GPU_DEV = { name: 'cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync', type: 'cuda', index: 0, vram_total: 24 * GB, vram_free: 20 * GB };
const CPU_DEV = { name: 'cpu', type: 'cpu', index: null, vram_total: 0, vram_free: 0 };

/** A fake ComfyUI: /system_stats, /object_info, /queue (GET and POST delete), /interrupt. */
async function fakeComfy(t: { after: (fn: () => void) => void }, o: { devices?: object[]; running?: unknown[]; status?: number } = {}) {
  const state = { devices: o.devices ?? [GPU_DEV], running: o.running ?? ([] as unknown[]), pending: [] as unknown[], posts: [] as { path: string; body: Any }[], gets: [] as string[] };
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST') {
      const raw = await readBody(req);
      state.posts.push({ path, body: raw ? JSON.parse(raw) : {} });
      return send(200, {});
    }
    state.gets.push(path);
    if (o.status) return send(o.status, { error: 'nope' });
    if (path === '/system_stats') return send(200, { system: { comfyui_version: '0.3.60', os: 'nt' }, devices: state.devices });
    if (path === '/object_info') return send(200, { KSampler: {}, CheckpointLoaderSimple: {}, SaveImage: {} });
    if (path === '/queue') return send(200, { queue_running: state.running, queue_pending: state.pending });
    send(404, {});
  });
  t.after(() => server.close());
  return { url, state };
}

/** An address where nothing answers (a server that was closed). */
async function downUrl(): Promise<string> {
  const { server, url } = await listen((_req, res) => res.end());
  await new Promise<void>((r) => server.close(() => r()));
  return url;
}
const noFetch = (async () => {
  throw new Error('connect ECONNREFUSED');
}) as unknown as typeof fetch;

function setup(t: { after: (fn: () => void) => void }, now = '2026-12-04T10:00:00Z') {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(now) };
  const app: TestApp = makeApp(dir, clock);
  resetGpuHostCache();
  t.after(() => {
    setGpuQueue(undefined);
    resetGpuHostCache();
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}
const gpuOf = (app: TestApp) => (app.settings.get() as Any).gpu ?? {};
const setGpu = (app: TestApp, g: object) => app.settings.update({ gpu: { ...gpuOf(app), ...g } } as Partial<Settings>);
const advance = (clock: { now: Date }, ms: number) => (clock.now = new Date(clock.now.getTime() + ms));
const settle = () => new Promise((r) => setTimeout(r, 30));

// ---------- the host ----------

test('t212core Test: a ComfyUI with a graphics card is a GPU host (name, memory, nodes, queue), kept with its time', async (t) => {
  const { app } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url });
  const r = await testGpuHost(app.settings);
  assert.equal(r.code, 'ok');
  assert.equal(r.gpu, true);
  assert.equal(r.device?.type, 'cuda');
  assert.equal(r.device!.name, 'NVIDIA GeForce RTX 4090', 'the name without the torch device prefix and allocator');
  assert.equal(r.device?.vramTotalGb, 24);
  assert.equal(r.device?.vramFreeGb, 20);
  assert.equal(r.nodes, 3);
  assert.deepEqual(r.queue, { running: 0, pending: 0 });
  assert.equal(r.version, '0.3.60');
  assert.match(r.message, /A GPU answered: .*RTX 4090.*24 GB/);
  assert.equal(gpuOf(app).lastTest.code, 'ok', 'kept in settings');
  assert.ok(gpuOf(app).lastTest.at);
  const ready = await gpuReady(app.settings, 'video');
  assert.equal(ready.ok, true);
  assert.equal(ready.ok && ready.host.url, c.url);
  // Other GPU types count; a CPU never does.
  for (const type of ['rocm', 'mps', 'xpu']) assert.equal(pickDevice([CPU_DEV, { name: `${type}:0`, type }]).gpu, true, type);
  assert.equal(pickDevice([CPU_DEV]).gpu, false);
  assert.equal(pickDevice([]).gpu, false);
});

test('t212core Test: a ComfyUI that reports only a CPU is "no GPU", said plainly, and nothing is ready', async (t) => {
  const { app } = setup(t);
  const c = await fakeComfy(t, { devices: [CPU_DEV] });
  setGpu(app, { comfyUrl: c.url });
  const r = await testGpuHost(app.settings);
  assert.equal(r.code, 'cpu-only');
  assert.equal(r.gpu, false);
  assert.match(r.message, /only a CPU, no graphics card/);
  const ready = await gpuReady(app.settings, 'image');
  assert.equal(ready.ok, false);
  assert.equal(!ready.ok && ready.state.why, 'cpu-only');
  assert.equal(!ready.ok && ready.state.state, 'connect');
  assert.equal(!ready.ok && ready.state.url, c.url);
});

test('t212core Test: a host that is down, or is not ComfyUI, or a bad address', async (t) => {
  const { app } = setup(t);
  const down = await downUrl();
  setGpu(app, { comfyUrl: down });
  assert.equal((await testGpuHost(app.settings)).code, 'unreachable');
  const r = await gpuReady(app.settings, 'image');
  assert.equal(!r.ok && r.state.why, 'unreachable');
  const other = await fakeComfy(t, { status: 404 });
  assert.equal((await testGpuHost(app.settings, { url: other.url })).code, 'not-comfy');
  assert.equal((await testGpuHost(app.settings, { url: 'ftp://alex-pc:8188' })).code, 'bad-url');
  assert.equal(cleanGpuUrl('http://user:pw@alex-pc:8188'), undefined, 'no user name or password');
  assert.equal(cleanGpuUrl('alex-pc:8188/'), 'http://alex-pc:8188');
  assert.equal(cleanGpuUrl('https://100.64.0.12:8188/comfy/'), 'https://100.64.0.12:8188/comfy');
});

test('t212core nothing connected: the plain connect state with generic steps (this computer counts only with a GPU)', async (t) => {
  const { app } = setup(t);
  const r = await gpuReady(app.settings, 'music', { fetch: noFetch });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.state.why, 'none');
  assert.equal(r.state.title, 'Connect a GPU (remote ComfyUI)');
  assert.equal(r.state.kind, 'music');
  assert.equal(r.state.settingsPage, 'models-gpu');
  assert.deepEqual(r.state.steps.map((s) => s.id), ['listen', 'private', 'test', 'llm']);
  const all = CONNECT_STEPS.map((s) => s.text).join(' ');
  assert.match(all, /--listen/);
  assert.match(all, /Tailscale or your own private network, never the open internet/);
  assert.match(all, /Alex/);
  assert.doesNotMatch(all, /frank|gnome|stacy|\bali\b/i, 'nothing about the owner’s machines');
  assert.equal(gpuOf(app).lastTest, undefined, 'the default-port check is not saved');
  assert.equal(gpuComfyBase(app.settings.get()), 'http://127.0.0.1:8188');
  // Local models need a provider marked as on the GPU host.
  assert.equal((await gpuReady(app.settings, 'llm')).ok, false);
  app.settings.update({ providers: [{ id: 'ollama-pc', label: 'Ollama on the PC', kind: 'openai-compatible', baseUrl: 'http://alex-pc:11434/v1' }] } as Partial<Settings>);
  setGpu(app, { providerIds: ['ollama-pc'] });
  const llm = await gpuReady(app.settings, 'llm');
  assert.equal(llm.ok && llm.host.type, 'provider');
  assert.equal(gpuConnectState('voice').message.includes('Settings → Models & usage → GPU (remote ComfyUI)'), true);
});

test('t212core old keys: alive.comfyUrl and the comfyui tool server COMFYUI_URL are taken over once and kept', async (t) => {
  const { app } = setup(t);
  app.settings.update({ alive: { comfyUrl: 'http://alex-pc:8188/' } } as Partial<Settings>);
  assert.equal(gpuComfyUrl(app.settings.get()), 'http://alex-pc:8188', 'works before the move');
  assert.equal(migrateGpuHost(app.settings, app.vault), true);
  assert.equal(gpuOf(app).comfyUrl, 'http://alex-pc:8188');
  assert.equal(gpuOf(app).migrated, 'alive.comfyUrl');
  assert.equal((app.settings.get() as Any).alive.comfyUrl, 'http://alex-pc:8188/', 'the old key stays');
  assert.equal(migrateGpuHost(app.settings, app.vault), false, 'once');
  assert.equal(gpuHostView(app.settings.get(), app.vault).source, 'gpu');

  // The tool server's address in its saved secrets (how the store installs it).
  const b = setup(t);
  b.app.settings.update({ mcpServers: [{ name: 'comfyui', command: 'npx', args: ['comfyui-mcp'], enabled: true }], photos: { comfy: { server: 'comfyui' } } } as Partial<Settings>);
  b.app.vault.set('mcp:comfyui', JSON.stringify({ env: { COMFYUI_URL: 'http://100.64.0.12:8188' } }));
  assert.equal(gpuHostView(b.app.settings.get(), b.app.vault).source, 'COMFYUI_URL');
  migrateGpuHost(b.app.settings, b.app.vault);
  assert.equal(gpuOf(b.app).comfyUrl, 'http://100.64.0.12:8188');
  assert.equal(gpuOf(b.app).migrated, 'COMFYUI_URL');
  assert.match(b.app.vault.get('mcp:comfyui')!, /100\.64\.0\.12/, 'kept');

  // In the server's settings env; an address already set is never replaced.
  const c = setup(t);
  c.app.settings.update({ mcpServers: [{ name: 'my-comfy', command: 'node', args: [], env: { COMFYUI_URL: 'http://10.0.0.5:8188' } }] } as unknown as Partial<Settings>);
  assert.equal(gpuComfyUrl(c.app.settings.get()), 'http://10.0.0.5:8188');
  setGpu(c.app, { comfyUrl: 'http://alex-pc:8188' });
  migrateGpuHost(c.app.settings);
  assert.equal(gpuOf(c.app).comfyUrl, 'http://alex-pc:8188');
  assert.equal(gpuOf(c.app).migrated, undefined, 'nothing copied, nothing written');
  // Nothing anywhere: the settings stay byte for byte (an update keeps the file as it was).
  const d = setup(t);
  const before = JSON.stringify(d.app.settings.get());
  assert.equal(migrateGpuHost(d.app.settings), false);
  assert.equal(JSON.stringify(d.app.settings.get()), before);
  assert.equal(gpuOf(d.app).comfyUrl, undefined);
});

// ---------- the queue ----------

function queue(app: TestApp, clock: { now: Date }, events: GpuJobView[] = []) {
  const q = new GpuQueue({ settings: app.settings, db: app.store.db, vault: app.vault, now: () => clock.now, tickMs: 0, publish: (ev) => events.push(ev.job) });
  return q;
}

test('t212core queue: one at a time, in order, with a waiting place; jobs and events', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url });
  const events: GpuJobView[] = [];
  const q = queue(app, clock, events);
  const a = await q.acquire({ kind: 'image', label: 'A', source: 'test' });
  const bP = q.acquire({ kind: 'video', label: 'B', source: 'test' });
  await settle();
  assert.equal(q.get(a.id)!.state, 'running');
  assert.equal(a.host, c.url);
  const list = q.list();
  assert.equal(list[0].label, 'A');
  assert.equal(list[1].state, 'queued');
  assert.equal(list[1].position, 1);
  advance(clock, 90_000);
  q.release(a.id, { ok: true });
  const b = await bP;
  assert.equal(q.get(b.id)!.state, 'running');
  assert.equal(q.get(a.id)!.state, 'done');
  assert.equal(q.get(a.id)!.minutes, 1.5);
  assert.equal(q.status().usedMinutesToday, 1.5);
  assert.ok(events.some((e) => e.id === a.id && e.state === 'done'));
  // C waits for B, then runs and ends by itself.
  const cP = q.run({ kind: 'image', label: 'C', source: 'test' }, async (slot) => q.get(slot.id)!.state);
  await settle();
  assert.equal(q.list().find((j) => j.label === 'C')!.state, 'queued');
  q.release(b.id);
  assert.equal(await cP, 'running');
  assert.equal(q.list().find((j) => j.label === 'C')!.state, 'done');
  q.stop();
});

test('t212core queue: a busy host (work in ComfyUI, too little memory) holds the line until it is free', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t, { running: [[1, 'someone-elses-prompt']] });
  setGpu(app, { comfyUrl: c.url });
  const q = queue(app, clock);
  let got = false;
  const p = q.acquire({ kind: 'image', label: 'Wait', source: 'test' }).then((s) => ((got = true), s));
  await settle();
  const j = q.list()[0];
  assert.equal(j.state, 'waiting-host');
  assert.equal(j.why, 'queue');
  assert.equal(got, false);
  c.state.running = [];
  c.state.devices = [{ ...GPU_DEV, vram_free: 2 * GB }];
  setGpu(app, { minFreeVramGb: 8 });
  await q.tick();
  assert.equal(q.list()[0].why, 'vram');
  c.state.devices = [GPU_DEV];
  await q.tick();
  const slot = await p;
  assert.equal(q.get(slot.id)!.state, 'running');
  q.release(slot.id);
  // Off: no waiting for a busy host.
  c.state.running = [[1, 'x']];
  setGpu(app, { pauseWhenBusy: false });
  const s2 = await q.acquire({ kind: 'image', label: 'Now', source: 'test' });
  assert.equal(q.get(s2.id)!.state, 'running');
  q.release(s2.id);
  // A caller that will not wait forever gives up plainly.
  setGpu(app, { pauseWhenBusy: true });
  const p3 = q.acquire({ kind: 'image', label: 'Give up', source: 'test', maxWaitMs: 60_000 });
  await settle();
  advance(clock, 61_000);
  await q.tick();
  await assert.rejects(p3, (e: GpuQueueError) => e.code === 'busy');
  q.stop();
});

test('t212core queue: a job over its time limit is stopped in ComfyUI (/interrupt and taken off its queue)', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url, maxMinutes: 5 });
  const q = queue(app, clock);
  let seen: AbortSignal | undefined;
  const run = q.run({ kind: 'video', label: 'Long clip', source: 'test' }, (slot) => {
    slot.setPromptId('prompt-123');
    seen = slot.signal;
    return new Promise((_r, reject) => slot.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  const outcome = run.then(() => undefined, (e: unknown) => e);
  await settle();
  advance(clock, 4 * 60_000);
  await q.tick();
  assert.equal(c.state.posts.length, 0, 'not yet');
  advance(clock, 2 * 60_000);
  await q.tick();
  const err = (await outcome) as GpuQueueError;
  assert.equal(err?.code, 'timeout');
  assert.match(err.message, /5 minutes/);
  assert.equal(seen?.aborted, true);
  assert.deepEqual(c.state.posts.map((p) => p.path), ['/interrupt', '/queue']);
  assert.deepEqual(c.state.posts[0].body, { prompt_id: 'prompt-123' });
  assert.deepEqual(c.state.posts[1].body, { delete: ['prompt-123'] });
  const j = q.list()[0];
  assert.equal(j.state, 'timeout');
  assert.equal(j.minutes, 6);
  q.stop();
});

test('t212core queue: cancel a waiting job and a running one (ComfyUI told too); the caller’s own stop cancels', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url });
  const q = queue(app, clock);
  const a = await q.acquire({ kind: 'image', label: 'Running', source: 'test' });
  a.setPromptId('p-a');
  const bP = q.acquire({ kind: 'image', label: 'Waiting', source: 'test' });
  await settle();
  const bId = q.list().find((j) => j.label === 'Waiting')!.id;
  await q.cancel(bId);
  await assert.rejects(bP, (e: GpuQueueError) => e.code === 'cancelled');
  assert.equal(q.get(bId)!.state, 'cancelled');
  assert.equal(c.state.posts.length, 0, 'a waiting job never reached ComfyUI');
  await q.cancel(a.id);
  assert.equal(a.signal.aborted, true);
  assert.equal(q.get(a.id)!.state, 'cancelled');
  assert.deepEqual(c.state.posts.map((p) => p.path), ['/interrupt', '/queue']);
  const ctl = new AbortController();
  const p = q.run({ kind: 'image', label: 'Mine', source: 'test', signal: ctl.signal }, (slot) => new Promise((_r, reject) => slot.signal.addEventListener('abort', () => reject(new Error('stopped')))));
  await settle();
  ctl.abort();
  await assert.rejects(p);
  await settle(); // ComfyUI is told first, then the row ends
  assert.equal(q.list()[0].state, 'cancelled');
  q.stop();
});

test('t212core queue: the daily GPU minutes and the waiting cap refuse new work plainly', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url, dailyMinutes: 10, maxQueued: 1 });
  const q = queue(app, clock);
  const a = await q.acquire({ kind: 'image', label: 'First', source: 'test' });
  const bP = q.acquire({ kind: 'image', label: 'Second', source: 'test' });
  await assert.rejects(q.acquire({ kind: 'image', label: 'Third', source: 'test' }), (e: GpuQueueError) => e.code === 'full' && /queue is full/.test(e.message));
  advance(clock, 11 * 60_000);
  q.release(a.id);
  // The waiting one is refused when its turn comes: today's minutes are used up.
  await assert.rejects(bP, (e: GpuQueueError) => e.code === 'daily-cap');
  assert.equal(q.list().find((j) => j.label === 'Second')!.state, 'refused');
  await assert.rejects(q.acquire({ kind: 'image', label: 'Later', source: 'test' }), (e: GpuQueueError) => e.code === 'daily-cap' && /10 minutes/.test(e.message));
  assert.equal(q.status().usedMinutesToday, 11);
  // A new day starts again.
  advance(clock, 24 * 3600_000);
  const d = await q.acquire({ kind: 'image', label: 'Tomorrow', source: 'test' });
  q.release(d.id);
  q.stop();
});

test('t212core restart: waiting and running jobs wait for a review (never resumed blindly); Run again and Dismiss', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url });
  const q1 = queue(app, clock);
  void q1.acquire({ kind: 'video', label: 'Clip', source: 'media', payload: { kind: 'video', prompt: 'waves' } });
  void q1.acquire({ kind: 'image', label: 'Picture', source: 'photos' }).catch(() => undefined);
  await settle();
  q1.stop();
  // The server restarts: a new queue over the same database.
  const q2 = queue(app, clock);
  const reviews = q2.list().filter((j) => j.state === 'review');
  assert.equal(reviews.length, 2);
  assert.equal(q2.status().reviews, 2);
  assert.equal(q2.status().running, null, 'nothing started by itself');
  assert.equal(c.state.posts.length, 0);
  const clip = reviews.find((j) => j.label === 'Clip')!;
  assert.equal(clip.canRerun, false, 'no resumer yet');
  const ran: unknown[] = [];
  q2.registerResumer('media', (p) => ran.push(p));
  assert.equal(q2.get(clip.id)!.canRerun, true);
  await q2.rerun(clip.id);
  assert.deepEqual(ran, [{ kind: 'video', prompt: 'waves' }]);
  const pic = reviews.find((j) => j.label === 'Picture')!;
  assert.equal(pic.canRerun, false, 'no payload: only Dismiss');
  await assert.rejects(q2.rerun(pic.id), /cannot be started again from here/);
  q2.dismiss(pic.id);
  assert.equal(q2.list().some((j) => j.id === pic.id), false);
  q2.stop();
});

// ---------- routes and tools ----------

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: object = {}) {
  const ctx = { app, opts, active: new Map() } as unknown as RouteCtx;
  const handler = createGpuRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as Any };
  };
}

test('t212core routes: the owner sets the address, tests it, sets limits and works the queue; members and the demo are refused', async (t) => {
  const { app, clock } = setup(t);
  const c = await fakeComfy(t);
  app.settings.update({ alive: { comfyUrl: 'http://old-pc:8188' } } as Partial<Settings>);
  const q = queue(app, clock);
  setGpuQueue(q);
  const call = await serve(t, app);
  const v = await call('/gpu');
  assert.equal(v.status, 200);
  assert.equal(v.json.host.comfyUrl, 'http://old-pc:8188', 'taken over on first read');
  assert.equal(v.json.host.limits.maxQueued, 10);
  assert.equal(v.json.connect.state, 'connect');
  assert.equal((await call('/gpu', 'PUT', { comfyUrl: 'http://me:pw@x:1' })).status, 400);
  assert.equal((await call('/gpu', 'PUT', { maxMinutes: 0 })).status, 400);
  assert.match((await call('/gpu', 'PUT', { maxMinutes: 999 })).json.error, /from 1 to 240/);
  const put = await call('/gpu', 'PUT', { comfyUrl: c.url, maxMinutes: 20, dailyMinutes: 0, pauseWhenBusy: false });
  assert.equal(put.status, 200);
  assert.equal(put.json.host.comfyUrl, c.url);
  assert.equal(put.json.host.limits.maxMinutes, 20);
  assert.equal(put.json.host.limits.pauseWhenBusy, false);
  assert.equal((app.settings.get() as Any).alive.comfyUrl, c.url, 'the alive look follows the new address');
  const test1 = await call('/gpu/test', 'POST', {});
  assert.equal(test1.json.test.code, 'ok');
  assert.equal(test1.json.host.lastTest.code, 'ok');
  assert.equal((await call('/gpu/ready?kind=video')).json.ok, true);
  assert.equal((await call('/gpu/ready?kind=nope')).status, 404);
  // The queue: a running job cancelled from the page.
  const slot = await q.acquire({ kind: 'image', label: 'From a test', source: 'test' });
  const list = await call('/gpu/queue');
  assert.equal(list.json.jobs[0].state, 'running');
  const cancel = await call(`/gpu/queue/${slot.id}/cancel`, 'POST', {});
  assert.equal(cancel.json.jobs[0].state, 'cancelled');
  assert.equal((await call('/gpu/queue/999/cancel', 'POST', {})).status, 404);
  assert.equal((await call(`/gpu/queue/${slot.id}/rerun`, 'POST', {})).status, 400);
  // Members never reach these routes (src/household.ts); the demo has none.
  const member = { id: 'm1', name: 'Sam', status: 'active' } as unknown as MemberRecord;
  for (const [m, p] of [['GET', ['gpu']], ['PUT', ['gpu']], ['POST', ['gpu', 'test']], ['POST', ['gpu', 'queue', '1', 'cancel']]] as const) {
    const r = memberRouteCheck(member, m, [...p]);
    assert.equal(r?.status, 403, `${m} ${p.join('/')}`);
    assert.equal(r?.ownerOnly, true);
  }
  const demo = await serve(t, app, { demo: true });
  assert.equal((await demo('/gpu')).status, 404);
  q.stop();
});

test('t212core gpuPatch keeps only openai-compatible providers that exist', (t) => {
  const { app } = setup(t);
  app.settings.update({ providers: [{ id: 'pc', label: 'PC', kind: 'openai-compatible', baseUrl: 'http://alex-pc:11434/v1' }, { id: 'cloud', label: 'Cloud', kind: 'anthropic' }] } as unknown as Partial<Settings>);
  const { next } = gpuPatch({ providerIds: ['pc', 'cloud', 'gone'] }, app.settings.get());
  assert.deepEqual(next.providerIds, ['pc']);
  assert.throws(() => gpuPatch({ providerIds: 'pc' }, app.settings.get()), /Pick the providers/);
});

test('t212core her tools: gpu_status says what is connected or the steps; gpu_queue lists and cancels; members refused', async (t) => {
  const { app, clock } = setup(t);
  const q = queue(app, clock);
  setGpuQueue(q);
  const ctx = { conversationId: 'c1', workspaceDir: '', signal: new AbortController().signal, sandbox: app.sandbox } as unknown as ToolContext;
  const tools = createGpuTools(() => app);
  const status = tools.find((x) => x.spec.name === 'gpu_status')!;
  const qt = tools.find((x) => x.spec.name === 'gpu_queue')!;
  setGpu(app, { comfyUrl: await downUrl() });
  const off = String(await status.run({}, ctx));
  assert.match(off, /did not answer/);
  assert.match(off, /Setup steps:\n1\. On a computer with a graphics card/);
  assert.match(off, /Limits: one job at a time, 10 waiting at most, 30 minutes per job, 240 GPU minutes a day/);
  const c = await fakeComfy(t);
  setGpu(app, { comfyUrl: c.url, lastTest: undefined });
  resetGpuHostCache();
  const on = String(await status.run({}, ctx));
  assert.match(on, /GPU host: http:\/\/127\.0\.0\.1:\d+ · NVIDIA GeForce RTX 4090, 24 GB \(20 GB free\)\./);
  assert.match(on, /ComfyUI lists 3 node types/);
  assert.equal(String(await qt.run({ action: 'list' }, ctx)), 'The GPU queue is empty.');
  const slot = await q.acquire({ kind: 'video', label: 'A clip', source: 'test' });
  assert.match(String(await qt.run({ action: 'list' }, ctx)), new RegExp(`#${slot.id} video · A clip · running`));
  assert.equal(qt.asksFirst?.({ action: 'cancel', job: slot.id }), true);
  assert.equal(qt.asksFirst?.({ action: 'list' }), false);
  assert.match(String(await qt.run({ action: 'cancel', job: slot.id }, ctx)), /Cancelled GPU job .*ComfyUI was told to stop it/);
  await assert.rejects(qt.run({ action: 'cancel', job: 999 }, ctx), /There is no GPU job #999/);
  const member = createGpuTools(() => Object.assign(Object.create(app), { member: { id: 2, name: 'Sam' } }));
  await assert.rejects(member[0].run({}, ctx), /owner/);
  await assert.rejects(member[1].run({ action: 'list' }, ctx), /owner/);
  q.stop();
});

// ---------- the callers ----------

test('t212core callers: the media studio, her look check and ComfyUI pictures show the connect state without a GPU host', async (t) => {
  const { app, clock } = setup(t);
  const cpu = await fakeComfy(t, { devices: [CPU_DEV] });
  setGpu(app, { comfyUrl: cpu.url });
  const q = queue(app, clock);
  const gate = gpuGate(app.settings, { queue: q });
  const studio = new MediaStudio(app, app.store.db, { tools: { get: () => undefined, permission: () => 'ask' }, sleep: async () => {}, gpu: gate });
  const caps = await studio.caps(true);
  assert.equal(caps.connected, false);
  assert.equal(caps.gpu?.state, 'connect');
  assert.equal(caps.gpu?.why, 'cpu-only');
  const look = await comfyLookCheck({ base: () => cpu.url, gpu: gate });
  assert.equal(look.ok, false);
  assert.equal(look.gpu?.why, 'cpu-only');
  assert.deepEqual(cpu.state.posts, [], 'no work was sent to a CPU-only ComfyUI');
  assert.equal(new Set(cpu.state.gets).has('/prompt'), false);
  assert.equal(q.list().length, 0, 'no GPU job was queued');
  q.stop();
});

test('t212core wiring: main.ts, the feature, the page, the card and the strip', () => {
  const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
  const main = read('src/main.ts');
  assert.match(main, /migrateGpuHost\(settings, vault\)/);
  assert.match(main, /setGpuQueue\(new GpuQueue\(\{ settings: space\.settings, db: store\.db, vault, publish:/);
  assert.match(main, /registerResumer\('media'/);
  assert.match(main, /createGpuTools\(\(\) => app\)/);
  assert.match(main, /gpuQueueIfAny\(\)\?\.stop\(\)/);
  const html = read('web/index.html');
  assert.match(html, /data-page="models-gpu" data-group="Models & usage" data-title="GPU \(remote ComfyUI\)" data-owner-only/);
  assert.ok(html.indexOf('/gpu.css') < html.indexOf('/refresh.css') && html.indexOf('/refresh.css') < html.indexOf('/settings3.css'));
  const page = html.slice(html.indexOf('data-page="models-gpu"'), html.indexOf('</section>', html.indexOf('data-page="models-gpu"')));
  for (const id of ['gpu-url', 'gpu-save-test', 'gpu-test', 'gpu-maxQueued', 'gpu-maxMinutes', 'gpu-dailyMinutes', 'gpu-minFreeVramGb', 'gpu-pauseWhenBusy', 'gpu-queue']) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(page, /style=/);
  const card = read('web/gpu-connect.js');
  assert.match(card, /export async function renderGpuConnect\(box, kind = 'image', opts = \{\}\)/);
  assert.match(card, /t\('How'\)/);
  const app = read('web/app.js');
  assert.match(app, /es\.addEventListener\('gpu'/);
  assert.match(app, /\.\.\.gpuRows/);
  assert.match(read('web/settings-nav.js'), /'models-local', \/\* T212 \*\/ 'models-gpu'/);
  assert.match(read('web/media-studio.js'), /renderGpuConnect\(box, 'image'/);
  assert.match(read('docs/GPU.md'), /## For developers/);
});
