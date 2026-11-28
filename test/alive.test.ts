// 3.52 "Alive look" P1: the job, the two engines (fakes only: no xAI, no ComfyUI, no network), resume
// without paying twice, spend limits, a look switched mid-job, adult and uploaded-photo rules, the GPU
// wait, the routes, and that no picture bytes can be handed to the job.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { AliveError, AliveRunner, type AliveDeps, aliveSpend, configureAlive, motionPrompt, MSG } from '../src/alive.ts';
import { comfyPreflight, fillAliveWorkflow, loadAliveTemplate, ALIVE_TITLES, wanFrames } from '../src/alive-comfy.ts';
import { estimateAlive, xaiClipUsd } from '../src/alive-estimate.ts';
import { readAliveManifest } from '../src/alive-manifest.ts';
import { FILTERED_MESSAGE, xaiVideoBody } from '../src/alive-xai.ts';
import { OwnerAuth } from '../src/auth.ts';
import { LOOK_PATHS, LookBuilder } from '../src/look.ts';
import { setNetTransport } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { HER_VIDEO_TOOL, spendCheck, spendSettings } from '../src/spend.ts';
import { UsageStore } from '../src/usage.ts';
import { listen, makeApp, readBody, ROOT, tempDir } from './helpers.ts';

const jpeg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);
const MP4 = Buffer.concat([Buffer.from('....ftypisom'), Buffer.alloc(400, 7)]);

/** Every network request in this file goes to a fake: anything else fails the test. */
const outside: string[] = [];
setNetTransport(async (input) => {
  const url = String(input instanceof Request ? input.url : input);
  outside.push(url);
  throw new Error(`network in a test: ${url}`);
});
test.after(() => {
  setNetTransport();
  assert.deepEqual(outside, [], 'no request left this computer');
});

/** A custom look on disk (all pictures present, so no frames to make). */
function lookOn(dir: string, tag = 'her', meta: Record<string, unknown> = { style: 'illustrated', place: 'room' }): LookBuilder {
  const look = join(dir, 'look');
  mkdirSync(join(look, 'sara', 'frames'), { recursive: true });
  for (const rel of LOOK_PATHS) writeFileSync(join(look, rel), jpeg(rel === 'sara-portrait.jpg' ? tag : `${tag}-${rel}`));
  writeFileSync(join(look, 'meta.json'), JSON.stringify(meta));
  return new LookBuilder({ dataDir: dir, key: async () => 'k' });
}

/** Grok Imagine video stand-in: create → pending (n polls) → done | failed | filtered. */
function fakeXai(o: { pending?: number; end?: 'done' | 'failed' | 'filtered'; refuseLastFrameFor?: string } = {}) {
  const creates: Record<string, unknown>[] = [];
  const polls: string[] = [];
  let n = 0;
  const fetch = async (url: string, init?: RequestInit) => {
    if (url.endsWith('/videos/generations')) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (o.refuseLastFrameFor && body.model === o.refuseLastFrameFor && body.last_frame) return Response.json({ error: 'last_frame is not supported for this model' }, { status: 400 });
      creates.push(body);
      return Response.json({ request_id: `req-${creates.length}` });
    }
    const m = /\/videos\/([\w-]+)$/.exec(url);
    if (m) {
      polls.push(m[1]);
      if (n++ < (o.pending ?? 1) && o.pending !== 0) return Response.json({ status: 'pending' });
      if (o.end === 'failed') return Response.json({ status: 'failed', error: 'internal' });
      return Response.json({ status: 'done', video: { url: 'https://vidgen.x.ai/tmp/clip.mp4', duration: 6, respect_moderation: o.end !== 'filtered' } });
    }
    if (url === 'https://vidgen.x.ai/tmp/clip.mp4') return new Response(MP4);
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, creates, polls, opts: o };
}

function fakeClock(start = Date.parse('2026-11-28T10:00:00Z')) {
  const c = { t: start };
  return { c, now: () => new Date(c.t), sleep: async (ms: number) => { c.t += ms; await new Promise((r) => setImmediate(r)); } };
}

interface Rec { spent: number[]; events: { type: string; [k: string]: unknown }[] }
function deps(look: LookBuilder, over: Partial<AliveDeps> = {}, rec: Rec = { spent: [], events: [] }): AliveDeps {
  const clock = fakeClock();
  return {
    look,
    publish: (ev) => rec.events.push(ev as never),
    now: clock.now,
    sleep: clock.sleep,
    xai: { key: async () => 'xai-test-key' },
    comfy: { base: () => 'http://127.0.0.1:1' },
    spend: { price: (u) => u, check: () => undefined, record: (u) => void rec.spent.push(u) },
    adultOk: () => false,
    postProcess: async () => undefined,
    intervals: { xaiPollMs: 10, comfyPollMs: 10, gpuRecheckMs: 30_000, gpuMaxWaitMs: 2 * 3600_000 },
    ...over,
  };
}

test('xAI: create → pending → done writes alive/<id>.mp4, the manifest, spends once per clip, publishes progress', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = lookOn(dir);
  const x = fakeXai({ pending: 2 });
  const rec: Rec = { spent: [], events: [] };
  const r = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }, rec));
  const job = await r.start({ engine: 'xai' });
  assert.deepEqual(job.items.map((i) => i.id), ['idle', 'listen', 'greet', 'laugh'], 'the base set, no moods unless asked');
  await r.idle();
  assert.equal(r.job!.state, 'done');
  assert.equal(x.creates.length, 4, 'one request per clip');
  const body = x.creates[0] as { model: string; image: { url: string }; last_frame: { url: string }; resolution: string; duration: number; generate_audio: boolean; prompt: string };
  assert.equal(body.model, 'grok-imagine-video-1.5-lite');
  assert.equal(body.resolution, '720p');
  assert.equal(body.duration, 6);
  assert.equal(body.generate_audio, false);
  assert.equal(body.image.url, body.last_frame.url, 'first frame = last frame = her portrait');
  assert.equal(Buffer.from(body.image.url.split(',')[1], 'base64').subarray(4).toString(), 'her');
  assert.match(body.prompt, /Keep everything else identical: the same person/);
  assert.match(body.prompt, /an adult\.$/);
  for (const id of ['idle', 'listen', 'greet', 'laugh']) assert.deepEqual(readFileSync(join(dir, 'look', 'alive', `${id}.mp4`)), MP4);
  const m = readAliveManifest(join(dir, 'look'));
  assert.deepEqual(Object.keys(m.loops).sort(), ['greet', 'idle', 'laugh', 'listen']);
  assert.equal(m.loops.idle!.engine, 'grok-imagine-video-1.5-lite');
  assert.equal(m.loops.idle!.usd, xaiClipUsd('grok-imagine-video-1.5-lite', 6));
  assert.deepEqual(rec.spent, [0.2, 0.14, 0.11, 0.11], 'priced per clip: seconds × $0.03 + two pictures');
  assert.ok(rec.events.some((e) => e.type === 'look-progress' && e.done === 4 && e.total === 4));
  assert.deepEqual(rec.events.filter((e) => e.type === 'look').map((e) => e.asset), ['idle', 'listen', 'greet', 'laugh'], 'a look event per finished clip');
  assert.ok(!JSON.stringify(rec.events).includes('vidgen'), 'xAI URLs never reach the browser');
  assert.ok(!readFileSync(join(dir, 'look', 'alive', 'job.json'), 'utf8').includes('vidgen'));
  // Only what's missing: a second start has nothing to do.
  await assert.rejects(r.start({ engine: 'xai' }), (e: AliveError) => e.status === 400 && e.message === MSG.nothing);
});

test('xAI: a failed or filtered clip fails with a plain message and is never retried silently', async (t) => {
  for (const end of ['failed', 'filtered'] as const) {
    const { dir, cleanup } = tempDir();
    t.after(cleanup);
    const x = fakeXai({ pending: 0, end });
    const r = new AliveRunner(deps(lookOn(dir), { xai: { key: async () => 'k', fetch: x.fetch as never } }));
    await r.start({ engine: 'xai' });
    await r.idle();
    const idle = r.job!.items.find((i) => i.id === 'idle')!;
    assert.equal(idle.state, 'failed');
    if (end === 'filtered') assert.equal(idle.error, FILTERED_MESSAGE);
    assert.equal(idle.error === "Grok's filter stopped this video", end === 'filtered');
    assert.equal(x.creates.filter((c) => (c.prompt as string).startsWith(motionPrompt('idle').slice(0, 30))).length, 1, 'asked once');
    assert.ok(!existsSync(join(dir, 'look', 'alive', 'idle.mp4')));
  }
});

test('xAI: lite refusing last_frame stays on lite without it (never a pricier model by itself)', async (t) => {
  // Owner, 2026-11-28: the first real test clip switched itself to 1.5 (4× the price) when lite refused
  // last_frame. Now the clips are made on lite with only the first frame pinned.
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const x = fakeXai({ pending: 0, refuseLastFrameFor: 'grok-imagine-video-1.5-lite' });
  const rec: Rec = { spent: [], events: [] };
  const r = new AliveRunner(deps(lookOn(dir), { xai: { key: async () => 'k', fetch: x.fetch as never } }, rec));
  await r.start({ engine: 'xai' });
  await r.idle();
  assert.ok(x.creates.length > 0);
  assert.ok(x.creates.every((c) => c.model === 'grok-imagine-video-1.5-lite'), 'never 1.5');
  assert.ok(x.creates.every((c) => !c.last_frame), 'made without last_frame');
  assert.equal(rec.spent[0], xaiClipUsd('grok-imagine-video-1.5-lite', 6));
  assert.equal(readAliveManifest(join(dir, 'look')).loops.idle!.engine, 'grok-imagine-video-1.5-lite');
});

test('resume after a restart mid-clip re-polls the request: no second create, no second charge', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = lookOn(dir);
  const x = fakeXai({ pending: 1000 });
  const rec: Rec = { spent: [], events: [] };
  const r1 = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }, rec));
  await r1.start({ engine: 'xai' });
  while (x.polls.length < 3) await new Promise((r) => setImmediate(r));
  r1.stop(); // the server stops
  await r1.idle();
  const saved = JSON.parse(readFileSync(join(dir, 'look', 'alive', 'job.json'), 'utf8'));
  assert.equal(saved.state, 'running');
  assert.equal(saved.items[0].requestId, 'req-1');
  assert.equal(x.creates.length, 1);
  // A new process: the same request finishes.
  const x2 = fakeXai({ pending: 0 });
  const r2 = new AliveRunner(deps(new LookBuilder({ dataDir: dir, key: async () => 'k' }), { xai: { key: async () => 'k', fetch: x2.fetch as never } }, rec));
  assert.equal(r2.resumeAfterRestart(), true);
  await r2.idle();
  assert.equal(x2.polls[0], 'req-1', 're-polled the saved request');
  assert.equal(x2.creates.length, 3, 'only the three clips not asked for yet');
  assert.equal(rec.spent.length, 4, 'idle charged once');
  assert.equal(r2.job!.state, 'done');
});

test('a request sent whose id was never saved is not sent again after a restart', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = lookOn(dir);
  mkdirSync(join(dir, 'look', 'alive'), { recursive: true });
  const { aliveFingerprint } = await import('../src/alive-manifest.ts');
  const at = '2026-11-28T10:00:00.000Z';
  writeFileSync(join(dir, 'look', 'alive', 'job.json'), JSON.stringify({ v: 1, lookFp: aliveFingerprint(join(dir, 'look')), engine: 'xai', use: 'xai', moods: false, auto: false, state: 'running', createdAt: at, updatedAt: at, items: [{ id: 'idle', state: 'running', engine: 'xai', sentAt: at }] }));
  const x = fakeXai({ pending: 0 });
  const r = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  assert.equal(r.resumeAfterRestart(), true);
  await r.idle();
  assert.equal(x.creates.length, 0);
  assert.equal(r.job!.items[0].state, 'failed');
  assert.equal(r.job!.items[0].error, MSG.neverTwice);
});

test('the spend limit pauses the job before a paid clip; her-video has $5 a month by default', async (t) => {
  // The default limit, and the owner's own (even "no limit") wins.
  const at = (toolMonth: number) => ({ day: 0, month: 0, toolDay: 0, toolMonth, dayTokens: 0 });
  const tag = { usd: 0.2, source: 'built-in' as const };
  assert.equal(spendCheck(spendSettings({}), at(4.9), tag, HER_VIDEO_TOOL)?.limit, 'tool-month');
  assert.equal(spendCheck(spendSettings({}), at(4.7), tag, HER_VIDEO_TOOL), undefined);
  assert.equal(spendCheck(spendSettings({ spend: { perTool: { [HER_VIDEO_TOOL]: { monthUsd: 20 } } } }), at(4.9), tag, HER_VIDEO_TOOL), undefined);
  assert.deepEqual(spendSettings({ spend: { perTool: { [HER_VIDEO_TOOL]: {} } } }).perTool, { [HER_VIDEO_TOOL]: {} }, 'the owner can say no limit');
  assert.equal(spendCheck(spendSettings({ spend: { perTool: { [HER_VIDEO_TOOL]: {} } } }), at(50), tag, HER_VIDEO_TOOL), undefined);

  // On the real ledger: $4.80 already spent this month → the first clip ($0.20) would pass $5.
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const app = makeApp(dir, { now: new Date('2026-11-28T10:00:00Z') });
  t.after(() => app.store.close());
  app.usage = new UsageStore(app.store.db, () => new Date('2026-11-28T10:00:00Z'));
  app.usage.recordTool(HER_VIDEO_TOOL, 4.85);
  const x = fakeXai({ pending: 0 });
  const r = new AliveRunner(deps(lookOn(dir), { xai: { key: async () => 'k', fetch: x.fetch as never }, spend: aliveSpend(app as never) }));
  await r.start({ engine: 'xai' });
  await r.idle();
  assert.equal(r.job!.state, 'paused');
  assert.match(r.job!.reason!, /monthly limit for her-video \(\$5\.00\)/);
  assert.equal(r.job!.reasonKey, 'The monthly limit for {tool} ({usd}) is reached.');
  assert.equal(x.creates.length, 0, 'nothing asked for, nothing spent');
  // Raised limit: resume goes on, and the clips land on the ledger.
  app.settings.update({ spend: { dayUsd: 0, monthUsd: 0, perTool: { [HER_VIDEO_TOOL]: { monthUsd: 10 } }, prices: {} } } as never);
  r.resume();
  await r.idle();
  assert.equal(r.job!.state, 'done');
  assert.equal(app.usage.spentSince('2026-11-01T00:00:00Z', HER_VIDEO_TOOL).toolUsd, 4.85 + 0.56);
});

test('her look switched mid-job: the clip in progress goes to that look (in the closet) and the job stops', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = lookOn(dir, 'first');
  look.keepInCloset(new Date('2026-11-28T10:00:00Z'));
  const firstId = look.currentSavedId()!;
  const x = fakeXai({ pending: 1000 });
  const r = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  await r.start({ engine: 'xai' });
  while (x.polls.length < 2) await new Promise((res) => setImmediate(res));
  // Another look comes in while idle is being made (like the closet or the wardrobe switching her).
  const other = join(dir, 'other');
  lookOn(other, 'second');
  look.importFiles(Object.fromEntries(LOOK_PATHS.map((rel) => [rel, readFileSync(join(other, 'look', rel))])));
  // xAI finishes now.
  x.opts.pending = 0;
  await r.idle();
  assert.equal(r.job ?? null, null, 'the new look has no job');
  const closet = join(dir, 'looks', firstId);
  assert.deepEqual(readFileSync(join(closet, 'alive', 'idle.mp4')), MP4, 'finished into the old look\'s own folder');
  const old = JSON.parse(readFileSync(join(closet, 'alive', 'job.json'), 'utf8'));
  assert.equal(old.state, 'stopped');
  assert.equal(old.reason, MSG.lookChanged);
  assert.ok(!existsSync(join(dir, 'look', 'alive', 'idle.mp4')), 'nothing written into the new look');
  assert.equal(x.creates.length, 1, 'no further clips asked for');
});

test('adults-only looks need Adult mode; a look described with minor words is refused before any call', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const x = fakeXai();
  const look = lookOn(dir, 'a', { style: 'photo', adult: true, wear: 'lingerie' });
  const r = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  await assert.rejects(r.start({ engine: 'xai' }), (e: AliveError) => e.status === 403 && e.message === MSG.adultOff);
  const r2 = new AliveRunner(deps(look, { adultOk: () => true, xai: { key: async () => 'k', fetch: x.fetch as never } }));
  await assert.rejects(r2.start({ engine: 'xai' }), (e: AliveError) => e.message === MSG.xaiOff, 'adult looks use his PC, not Grok');
  const { dir: d2, cleanup: c2 } = tempDir();
  t.after(c2);
  const kid = lookOn(d2, 'k', { style: 'anime', wear: 'a school girl uniform' });
  await assert.rejects(new AliveRunner(deps(kid, { xai: { key: async () => 'k', fetch: x.fetch as never } })).start({ engine: 'xai' }), (e: AliveError) => e.message === MSG.adultLook);
  assert.equal(x.creates.length, 0);
});

test('an uploaded-photo look is animated only after the one-time confirmation, kept in its meta', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = lookOn(dir, 'photo', { place: 'room', source: 'upload' });
  look.keepInCloset(new Date('2026-11-28T10:00:00Z'));
  const x = fakeXai({ pending: 0 });
  const r = new AliveRunner(deps(look, { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  await assert.rejects(r.start({ engine: 'xai' }), (e: AliveError) => e.status === 400 && e.extra?.needsConfirm === true && e.message === MSG.confirm);
  assert.equal(x.creates.length, 0);
  await r.start({ engine: 'xai', confirm: true });
  await r.idle();
  const meta = JSON.parse(readFileSync(join(dir, 'look', 'meta.json'), 'utf8'));
  assert.equal(meta.source, 'upload');
  assert.ok(Date.parse(meta.animateOk));
  assert.ok(look.saved()[0].animateOk, 'the closet copy keeps the OK too');
  assert.equal((await r.view()).needsConfirm, false);
});

test('no picture bytes can be handed to the job (camera isolation)', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const x = fakeXai();
  const r = new AliveRunner(deps(lookOn(dir), { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  for (const k of ['image', 'frame', 'bytes', 'camera']) await assert.rejects(r.start({ engine: 'xai', [k]: Buffer.from('camera frame') } as never), (e: AliveError) => e.status === 400 && /Unknown field/.test(e.message));
  assert.equal(x.creates.length, 0);
});

// ------------------------------------------------------------------------------------------------
// ComfyUI: a fake HTTP server on this computer
// ------------------------------------------------------------------------------------------------

function fakeComfy(o: { missingNode?: string; missingModel?: string; busyChecks?: number; vramGb?: number } = {}) {
  const calls: string[] = [];
  const prompts: Record<string, unknown>[] = [];
  const uploads: string[] = [];
  let busy = o.busyChecks ?? 0;
  let historyPolls = 0;
  const template = loadAliveTemplate(ROOT);
  const info: Record<string, unknown> = {};
  for (const n of Object.values(template)) {
    if (n.class_type === o.missingNode) continue;
    const node = (info[n.class_type!] ??= { input: { required: {} } }) as { input: { required: Record<string, [string[]]> } };
    for (const [k, v] of Object.entries(n.inputs ?? {})) if (typeof v === 'string' && /_name$/.test(k) && v !== o.missingModel) (node.input.required[k] ??= [[]])[0].push(v);
  }
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url!, 'http://x');
    calls.push(`${req.method} ${url.pathname}`);
    const json = (v: unknown) => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(v)));
    if (url.pathname === '/system_stats') return json({ system: { comfyui_version: '0.3.60' }, devices: [{ name: 'cuda:0 NVIDIA GeForce RTX 5090', vram_total: 32 * 1024 ** 3, vram_free: (o.vramGb ?? 30) * 1024 ** 3 }] });
    if (url.pathname === '/object_info') return json(info);
    if (url.pathname === '/queue') return json(busy-- > 0 ? { queue_running: [[0, 'his-own', {}, {}, []]], queue_pending: [] } : { queue_running: [], queue_pending: [] });
    if (url.pathname === '/upload/image') {
      const body = await readBody(req);
      uploads.push(/filename="([^"]+)"/.exec(body)?.[1] ?? '');
      return json({ name: /filename="([^"]+)"/.exec(body)?.[1], subfolder: 'sara-alive', type: 'input' });
    }
    if (url.pathname === '/prompt') {
      prompts.push(JSON.parse(await readBody(req)));
      return json({ prompt_id: `p-${prompts.length}`, number: prompts.length, node_errors: {} });
    }
    const h = /^\/history\/(.+)$/.exec(url.pathname);
    if (h) {
      if (historyPolls++ % 2 === 0) return json({});
      return json({ [h[1]]: { status: { status_str: 'success', completed: true }, outputs: { '20': { gifs: [{ filename: `${h[1]}.mp4`, subfolder: 'sara-alive', type: 'output', format: 'video/h264-mp4' }] } } } });
    }
    if (url.pathname === '/view') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return void res.end(MP4);
    }
    if (url.pathname === '/free') {
      await readBody(req);
      return json({});
    }
    res.writeHead(404);
    res.end();
  };
  return { handler, calls, prompts, uploads };
}

async function comfyServer(t: TestContext, o?: Parameters<typeof fakeComfy>[0]) {
  const f = fakeComfy(o);
  const { server, url } = await listen((req, res) => void f.handler(req, res));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  // The fake's port is on this computer; the net guard's transport would refuse it, so the job gets real fetch for it.
  const fetchLocal = (u: string, init?: RequestInit) => (u.startsWith(url) ? fetch(u, init) : Promise.reject(new Error(`not the fake: ${u}`)));
  return { ...f, url, fetchLocal };
}

test('ComfyUI: pre-flight, upload, prompt filled by title, history, view, then /free after the batch', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const c = await comfyServer(t);
  const rec: Rec = { spent: [], events: [] };
  const r = new AliveRunner(deps(lookOn(dir), { comfy: { base: () => c.url, fetch: c.fetchLocal } }, rec));
  const job = await r.start({ engine: 'auto', moods: true });
  assert.equal(job.use, 'comfyui', 'his PC first');
  assert.equal(job.items.length, 9, 'base set and the five mood idles');
  await r.idle();
  assert.equal(r.job!.state, 'done');
  assert.deepEqual(c.calls.slice(0, 2), ['GET /system_stats', 'GET /object_info']);
  assert.equal(c.prompts.length, 9);
  const wf = (c.prompts[0] as { prompt: Record<string, { _meta?: { title?: string }; inputs: Record<string, unknown> }> }).prompt;
  const byTitle = (title: string) => Object.values(wf).find((n) => n._meta?.title === title)!.inputs;
  assert.match(String(byTitle('SARA_FIRST').image), /^sara-alive\/[0-9a-f]{12}-sara-portrait\.jpg$/);
  assert.equal(byTitle('SARA_FIRST').image, byTitle('SARA_LAST').image, 'first = last frame');
  assert.equal(byTitle('SARA_FRAMES').value, wanFrames(6));
  assert.equal(byTitle('SARA_SIZE').value, 640);
  assert.equal(byTitle('SARA_OUT').filename_prefix, 'sara-alive/idle');
  assert.match(String(byTitle('SARA_PROMPT').text), /an adult\.$/);
  assert.ok(c.uploads.some((u) => u.endsWith('portrait-happy.jpg')), 'a mood idle starts on its mood portrait');
  assert.equal(c.calls.filter((x) => x === 'POST /free').length, 1, 'models unloaded once, after the batch');
  assert.equal(c.calls.at(-1), 'POST /free');
  assert.equal(rec.spent.length, 0, 'free on his PC');
  const m = readAliveManifest(join(dir, 'look'));
  assert.ok(r.job!.items.every((i) => i.state === 'done'));
  assert.equal(m.loops['idle-sleepy']!.engine, 'comfyui');
  assert.equal(m.loops.idle!.fps, 16);
});

test('ComfyUI pre-flight names missing nodes and models in plain words', async (t) => {
  const c1 = await comfyServer(t, { missingNode: 'VHS_VideoCombine' });
  const p1 = await comfyPreflight({ base: c1.url, fetch: c1.fetchLocal }, loadAliveTemplate(ROOT));
  assert.equal(p1.ok, false);
  assert.match(p1.message!, /missing these nodes: VHS_VideoCombine/);
  const c2 = await comfyServer(t, { missingModel: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors' });
  const p2 = await comfyPreflight({ base: c2.url, fetch: c2.fetchLocal }, loadAliveTemplate(ROOT));
  assert.match(p2.message!, /missing these models: wan2\.2_i2v_lightx2v_4steps_lora_v1_high_noise\.safetensors/);
  const off = await comfyPreflight({ base: 'http://127.0.0.1:1', fetch: async () => Promise.reject(new Error('ECONNREFUSED')) }, loadAliveTemplate(ROOT));
  assert.deepEqual([off.ok, off.reachable], [false, false]);
  // Explicitly his PC while it's off: a plain message; auto with an xAI key falls back to Grok lite.
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const offPc = { base: () => 'http://127.0.0.1:1', fetch: async () => Promise.reject(new Error('ECONNREFUSED')) };
  const x = fakeXai({ pending: 0 });
  await assert.rejects(new AliveRunner(deps(lookOn(dir), { comfy: offPc })).start({ engine: 'comfyui' }), (e: AliveError) => e.status === 409 && e.message === MSG.unreachable);
  const job = await new AliveRunner(deps(lookOn(dir), { comfy: offPc, xai: { key: async () => 'k', fetch: x.fetch as never } })).start({ engine: 'auto' });
  assert.equal(job.use, 'xai');
});

test('ComfyUI busy: waits (re-checking every 30 s) while his own work runs, then goes on; after 2 h it waits for his PC', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const c = await comfyServer(t, { busyChecks: 3 });
  const clock = fakeClock();
  const r = new AliveRunner(deps(lookOn(dir), { now: clock.now, sleep: clock.sleep, comfy: { base: () => c.url, fetch: c.fetchLocal } }));
  const t0 = clock.c.t;
  await r.start({ engine: 'comfyui' });
  await r.idle();
  assert.equal(r.job!.state, 'done');
  assert.ok(clock.c.t - t0 >= 90_000, 'three re-checks 30 s apart');
  // Graphics memory in use for over two hours: the job waits for his PC.
  const { dir: d2, cleanup: c2 } = tempDir();
  t.after(c2);
  const low = await comfyServer(t, { vramGb: 8 });
  const clock2 = fakeClock();
  const r2 = new AliveRunner(deps(lookOn(d2), { now: clock2.now, sleep: clock2.sleep, comfy: { base: () => low.url, fetch: low.fetchLocal }, intervals: { gpuRecheckMs: 20 * 60_000, gpuMaxWaitMs: 2 * 3600_000 } }));
  await r2.start({ engine: 'comfyui' });
  await r2.idle();
  assert.equal(r2.job!.state, 'waiting-pc');
  assert.equal(r2.job!.reason, MSG.waitingPc);
  assert.equal(low.prompts.length, 0, 'nothing queued on a busy PC');
  assert.ok(!low.calls.includes('POST /free'), 'his models are not unloaded while he uses them');
  assert.ok(clock2.c.t - Date.parse('2026-11-28T10:00:00Z') >= 2 * 3600_000);
});

test('pause and cancel stop at once; resume carries on', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const x = fakeXai({ pending: 3 });
  const r = new AliveRunner(deps(lookOn(dir), { xai: { key: async () => 'k', fetch: x.fetch as never } }));
  await r.start({ engine: 'xai' });
  while (!x.polls.length) await new Promise((res) => setImmediate(res));
  r.pause();
  await r.idle();
  assert.equal(r.job!.state, 'paused');
  const polled = x.polls.length;
  r.resume();
  await r.idle();
  assert.equal(r.job!.state, 'done');
  assert.ok(x.polls.length > polled);
  assert.equal(x.creates.length, 4, 'the paused clip was not asked for again');
});

test('the estimate: dated prices, the owner\'s per-clip price wins, ComfyUI is free', () => {
  const base = { clips: ['idle', 'listen', 'greet', 'laugh'] as const };
  const lite = estimateAlive({ clips: [...base.clips] }, 'xai-lite');
  assert.equal(lite.usd, 0.56);
  assert.equal(lite.usdHigh, 0.728);
  assert.equal(lite.pricesDate, '2026-11-28');
  assert.equal(estimateAlive({ clips: [...base.clips] }, 'xai-1.5').usd, 2.32);
  assert.equal(estimateAlive({ clips: [...base.clips] }, 'xai-1.5', { resolution: '480p' }).usd, 1.36);
  assert.equal(estimateAlive({ clips: [...base.clips] }, 'xai-lite', { herVideo: 0.1 }).usd, 0.4);
  const pc = estimateAlive({ clips: [...base.clips] }, 'comfyui');
  assert.equal(pc.usd, 0);
  assert.deepEqual(pc.minutes, [5, 14]);
});

test('the workflow template has every SARA_ title and is filled by title', () => {
  const wf = loadAliveTemplate(ROOT);
  assert.ok(!Object.keys(wf).some((k) => k.startsWith('_')), 'notes are not sent as nodes');
  for (const title of ALIVE_TITLES) assert.ok(Object.values(wf).some((n) => n._meta?.title === title), title);
  const filled = fillAliveWorkflow(wf, { first: 'a.jpg', last: 'b.jpg', prompt: 'p', negative: 'n', seed: 7, frames: 49, size: 512, prefix: 'sara-alive/laugh' });
  const t = (x: string) => Object.values(filled).find((n) => n._meta?.title === x)!.inputs!;
  assert.deepEqual([t('SARA_FIRST').image, t('SARA_LAST').image, t('SARA_PROMPT').text, t('SARA_NEG').text, t('SARA_SEED').value, t('SARA_FRAMES').value, t('SARA_SIZE').value, t('SARA_OUT').filename_prefix], ['a.jpg', 'b.jpg', 'p', 'n', 7, 49, 512, 'sara-alive/laugh']);
  assert.equal(wanFrames(3), 49);
  assert.equal(wanFrames(4), 65);
});

test('the xAI request body: data URLs, last_frame, 720p, no audio, duration clamped', () => {
  const b = xaiVideoBody({ model: 'grok-imagine-video-1.5-lite', prompt: 'x', first: jpeg('a'), last: jpeg('a'), seconds: 40 });
  assert.equal(b.duration, 15);
  assert.equal(b.resolution, '720p');
  assert.match((b.image as { url: string }).url, /^data:image\/jpeg;base64,/);
  assert.ok(b.last_frame);
});

// ------------------------------------------------------------------------------------------------
// the routes (design §7, frozen)
// ------------------------------------------------------------------------------------------------

async function rig(t: TestContext, mode: 'owner' | 'member' | 'demo' = 'owner') {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-28T10:00:00Z') });
  app.look = lookOn(dir) as never;
  const x = fakeXai({ pending: 0 });
  configureAlive(app, { xai: { key: async () => 'k', fetch: x.fetch as never }, comfy: { base: () => 'http://127.0.0.1:1', fetch: async () => Promise.reject(new Error('off')) }, sleep: async () => {}, intervals: { xaiPollMs: 1, autoDelayMs: 1 }, postProcess: async () => undefined });
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), ...(mode === 'demo' ? { demo: true } : {}), ...(mode === 'member' ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Alex', status: 'active', limits: { voice: true, pictures: true } }), apps: () => [app], deleteSelf: async () => {} } } : {}) } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const api = async (path: string, body?: unknown) => {
    const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: base, authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { app, dir, x, api };
}

// The routes talk to the test server on this computer (real fetch), the job to the fakes.
async function withLocalNet<T>(fn: () => Promise<T>): Promise<T> {
  setNetTransport(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('http://127.0.0.1:') && !url.startsWith('http://127.0.0.1:1/')) return fetch(input, init);
    outside.push(url);
    throw new Error(`network in a test: ${url}`);
  });
  try {
    return await fn();
  } finally {
    setNetTransport(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      outside.push(url);
      throw new Error(`network in a test: ${url}`);
    });
  }
}

test('routes: GET status, POST {engine, moods} starts, pause/resume/cancel; unknown fields (pictures) refused', async (t) => {
  await withLocalNet(async () => {
    const { api, x, dir } = await rig(t);
    const v = await api('/api/look/alive');
    assert.equal(v.status, 200);
    assert.equal(v.body.job, null);
    assert.deepEqual(v.body.missing.base, ['idle', 'listen', 'greet', 'laugh']);
    assert.equal(v.body.estimate.base['xai-lite'].usd, 0.56);
    const bad = await api('/api/look/alive', { engine: 'xai', image: 'data:image/jpeg;base64,AAAA' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Unknown field image/);
    const go = await api('/api/look/alive', { engine: 'xai', moods: false });
    assert.equal(go.status, 202);
    assert.equal(go.body.job.engine, 'xai');
    assert.ok(go.body.job.items.every((i: Record<string, unknown>) => !('requestId' in i)), 'request ids stay on the server');
    for (let i = 0; i < 200 && (await api('/api/look/alive')).body.job.state === 'running'; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal((await api('/api/look/alive')).body.job.state, 'done');
    assert.equal(x.creates.length, 4);
    assert.ok(existsSync(join(dir, 'look', 'alive', 'laugh.mp4')));
    for (const c of ['pause', 'resume', 'cancel']) assert.equal((await api(`/api/look/alive/${c}`, {})).status, 200, c);
    assert.equal((await api('/api/look/alive', { engine: 'xai' })).status, 400, 'nothing left to make');
  });
});

test('routes: refused on the demo and for household members; adults-only looks need Adult mode', async (t) => {
  await withLocalNet(async () => {
    for (const mode of ['demo', 'member'] as const) {
      const { api, x } = await rig(t, mode);
      assert.equal((await api('/api/look/alive', { engine: 'xai' })).status, 403, mode);
      assert.equal((await api('/api/look/alive')).status, 403, mode);
      assert.equal(x.creates.length, 0);
    }
    const { api, dir, x } = await rig(t);
    writeFileSync(join(dir, 'look', 'meta.json'), JSON.stringify({ style: 'photo', adult: true }));
    const r = await api('/api/look/alive', { engine: 'comfyui' });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /adults-only/);
    assert.equal(x.creates.length, 0);
    // An uploaded-photo look: the page is told to ask first.
    writeFileSync(join(dir, 'look', 'meta.json'), JSON.stringify({ place: 'room', source: 'upload' }));
    const ask = await api('/api/look/alive', { engine: 'xai' });
    assert.equal(ask.status, 400);
    assert.equal(ask.body.needsConfirm, true);
    assert.equal((await api('/api/look/alive')).body.needsConfirm, true);
  });
});

test('after a new look she is brought to life on her own only on his PC, never paid', async (t) => {
  await withLocalNet(async () => {
    const { app, x } = await rig(t);
    const { aliveFor } = await import('../src/alive.ts');
    const runner = aliveFor(app as never)!;
    // No ComfyUI set up: nothing happens (and nothing paid) on a look change.
    app.events!.publish({ type: 'look' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(runner.job ?? null, null);
    assert.equal(x.creates.length, 0, 'never Grok on its own');
    // ComfyUI set up but the PC is off, "Only on my PC": still nothing.
    app.settings.update({ alive: { auto: 'pc', comfyUrl: 'http://127.0.0.1:1' } } as never);
    app.events!.publish({ type: 'look' });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(runner.job ?? null, null);
    // "Always": a job on his PC that waits for it.
    app.settings.update({ alive: { auto: 'always', comfyUrl: 'http://127.0.0.1:1' } } as never);
    app.events!.publish({ type: 'look' });
    for (let i = 0; i < 50 && !runner.job; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(runner.job!.use, 'comfyui');
    assert.equal(runner.job!.state, 'waiting-pc');
    assert.equal(runner.job!.auto, true);
    assert.equal(x.creates.length, 0);
  });
});
