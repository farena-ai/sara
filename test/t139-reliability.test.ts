// T139: everyday reliability. (1) "too slow" for an embedding model is kept across a restart, and
// bge-m3 is not offered for download on a computer without a graphics card before it can be timed;
// (2) C8: the embedding model on the processor for an Ollama daemon (setting, or Automatic after it
// kept coming late); (3) goal_update leads with logging progress; (4) export/import keep the
// sessions of one chat apart, /status counts today in the owner's zone, a Settings row for
// /remember; (5) research: runs at once is a setting, a waiting run moves up; (6) the crisis care
// note on a repeat is worded as a repeat and still carries the lines.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { parseCommand, runCommand, type BridgeAdapter } from '../src/bridges/commands.ts';
import { embedPace, embedTarget, embedTexts, resetEmbedPace, restEmbedPace, type EmbedTarget } from '../src/embeddings.ts';
import { exportAll, importAll } from '../src/export.ts';
import { FREE_MODELS, recommendations } from '../src/free-models.ts';
import type { Hardware, OllamaStatus } from '../src/local-models.ts';
import { adoptMeaningSearchTimed, keepMeaningPace, meaningAdoptNote, meaningSlowModels, meaningTooSlow, restoreMeaningPace } from '../src/meaning-auto.ts';
import { noteOllamaDaemon } from '../src/model-context.ts';
import { RESEARCH, Research, researchAtOnce, researchDeps, type ResearchRun } from '../src/research.ts';
import { CRISIS_REPEAT_NOTE, CRISIS_RESOURCES, CRISIS_SYSTEM_NOTE, crisisNoteFor, hasCrisisNote } from '../src/safety.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore } from '../src/settings.ts';
import { createLongGoalTools } from '../src/tools/long-goals.ts';
import { ToolMeaning } from '../src/tool-meaning.ts';
import { UsageStore } from '../src/usage.ts';
import { listen, makeApp, readBody, ROOT, tempDir, type TestApp } from './helpers.ts';

const OLLAMA = { id: 'ollama', label: 'Ollama', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:11434/v1', local: true };

function rig(t: TestContext, extra: Record<string, unknown> = {}) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T15:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [OLLAMA], defaultProviderId: 'ollama', defaultModel: 'chat:8b', ownerName: 'Alex', timeZone: 'America/Chicago', disclosureAcceptedAt: clock.now.toISOString(), ...extra } as never);
  t.after(() => {
    resetEmbedPace();
    app.store.close();
    cleanup();
  });
  return { app, dir, clock };
}
/** A second start of the same companion: what was only in memory is gone, settings are read from disk. */
const restart = (app: TestApp, dir: string): TestApp => Object.assign(Object.create(Object.getPrototypeOf(app)), app, { settings: new SettingsStore(dir) }) as TestApp;

test('T139 (1): a timing that found every model too slow is kept across a restart: Settings still says so, and it is not timed again at once', async (t) => {
  const { app, dir } = rig(t);
  let calls = 0;
  const slow = async () => {
    calls++;
    throw new Error('too slow');
  };
  assert.equal(await adoptMeaningSearchTimed(app, () => ['bge-m3:latest'], { embed: slow }), undefined);
  assert.deepEqual(meaningAdoptNote(app)?.tooSlow, ['bge-m3:latest']);
  const timed = calls;
  assert.ok(timed > 0);
  const again = restart(app, dir);
  assert.deepEqual(meaningAdoptNote(again)?.tooSlow, ['bge-m3:latest'], 'read back after the restart');
  assert.strictEqual(meaningAdoptNote(again), meaningAdoptNote(again), 'the same note each time (the start-up log line says it once)');
  assert.equal(await adoptMeaningSearchTimed(again, () => ['bge-m3:latest'], { embed: slow }), undefined);
  assert.equal(calls, timed, 'not timed again within the wait');
  assert.deepEqual(meaningSlowModels(again), ['bge-m3:latest']);
  // A quick one when the models change: set, and the note is gone (on disk too).
  const quick = async () => [new Float32Array([1])];
  assert.deepEqual(await adoptMeaningSearchTimed(again, () => ['bge-m3:latest', 'nomic-embed-text:latest'], { embed: async (tt, x, s) => (tt.model.startsWith('bge') ? slow() : quick()) }), { providerId: 'ollama', model: 'nomic-embed-text:latest' });
  assert.equal(again.settings.get().meaningSlow, undefined);
  assert.equal(meaningAdoptNote(restart(again, dir)), undefined);
});

test('T139 (1): the Meaning search model resting as too slow is written down once, shown after a restart, waited out, and cleared by a round that worked', (t) => {
  const { app, dir } = rig(t, { routes: { embeddings: { providerId: 'ollama', model: 'bge-m3:latest' } } });
  const target = embedTarget(app as never)!;
  keepMeaningPace(app as never, 0);
  assert.equal(app.settings.get().meaningSlow, undefined, 'nothing to write while it is fine');
  // The index found one note too slow: the pace rests.
  restEmbedPace(target, Date.now() + 10 * 60_000);
  {
    keepMeaningPace(app as never, 0);
    const mark = app.settings.get().meaningSlow?.rest;
    assert.equal(mark?.model, 'bge-m3:latest');
    keepMeaningPace(app as never, 0);
    assert.deepEqual(app.settings.get().meaningSlow?.rest, mark, 'written once');
    // Restart: memory is empty, the mark is not.
    resetEmbedPace();
    const again = restart(app, dir);
    assert.equal(embedPace(target).resting, false);
    assert.equal(meaningTooSlow(again as never), true, 'Settings says so at once after the restart');
    restoreMeaningPace(again as never);
    assert.equal(embedPace(target).resting, true, 'the rest goes on: the model is not loaded again at once');
    // A long time later the rest is not restored, and a round that made vectors clears the mark.
    resetEmbedPace();
    restoreMeaningPace(again as never, () => Date.now() + 60 * 60_000);
    assert.equal(embedPace(target).resting, false);
    keepMeaningPace(again as never, 3);
    assert.equal(again.settings.get().meaningSlow, undefined);
    assert.equal(meaningTooSlow(again as never), false);
  }
});

test('T139 (1): bge-m3 is not offered for download without a graphics card (it cannot be timed before it is on the computer), nor anywhere once found too slow', () => {
  const ollama = (names: string[]): OllamaStatus => ({ found: true, models: names.map((name) => ({ name, cloud: false })) }) as never;
  const cpu = { basis: 'cpu', budgetGb: 0, ramGb: 16 } as Hardware;
  const gpu = { basis: 'gpu', budgetGb: 12, ramGb: 32 } as Hardware;
  const offered = (hw: Hardware, o: OllamaStatus, slow: string[] = []) => {
    const row = recommendations(hw, o, {}, FREE_MODELS, slow).find((r) => r.job === 'embeddings')!;
    return [row.pick?.id, ...row.others.map((m) => m.id)];
  };
  assert.ok(!offered(cpu, ollama([])).includes('embed-bge-m3'), 'processor only, not installed: not offered');
  assert.equal(offered(cpu, ollama([]))[0], 'embed-nomic', 'the small one is still the pick');
  assert.ok(offered(cpu, ollama(['bge-m3:latest'])).includes('embed-bge-m3'), 'installed: shown (it is timed before use)');
  assert.ok(offered(gpu, ollama([])).includes('embed-bge-m3'), 'a graphics card: offered as before');
  assert.ok(!offered(gpu, ollama(['bge-m3:latest']), ['bge-m3:latest']).includes('embed-bge-m3'), 'found too slow here: not offered');
});

/** A fake Ollama: /api/embed (with options) and /v1/embeddings, each call kept. */
async function fakeOllama(t: TestContext) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const srv = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    const body = JSON.parse(await readBody(req)) as { input: string[] } & Record<string, unknown>;
    calls.push({ path: new URL(req.url!, 'http://x').pathname, body });
    res.setHeader('content-type', 'application/json');
    if (req.url!.startsWith('/api/embed')) res.end(JSON.stringify({ embeddings: body.input.map(() => [3, 4]) }));
    else res.end(JSON.stringify({ data: body.input.map((_s, index) => ({ index, embedding: [3, 4] })) }));
  });
  t.after(() => new Promise<void>((r) => srv.server.close(() => r())));
  noteOllamaDaemon(`${srv.url}/v1`);
  return { calls, baseUrl: `${srv.url}/v1` };
}

test('T139 (2) C8: on the processor, the embedding model is asked through Ollama\'s own call with num_gpu 0; otherwise as before', async (t) => {
  const { calls, baseUrl } = await fakeOllama(t);
  const config = { ...OLLAMA, baseUrl };
  const v = await embedTexts({ config, model: 'nomic-embed-text', cpu: true }, ['a', 'b']);
  assert.equal(v.length, 2);
  assert.ok(Math.abs(v[0]![0]! - 0.6) < 1e-6, 'normalized like the other path');
  assert.deepEqual(calls.at(-1), { path: '/api/embed', body: { model: 'nomic-embed-text', input: ['a', 'b'], options: { num_gpu: 0 } } });
  await embedTexts({ config, model: 'nomic-embed-text' }, ['a']);
  assert.equal(calls.at(-1)!.path, '/v1/embeddings', 'not asked for the processor: the same call as before');
  // A cloud model or a provider that is not an Ollama daemon never gets the option.
  await embedTexts({ config, model: 'embed:cloud', cpu: true }, ['a']);
  assert.equal(calls.at(-1)!.path, '/v1/embeddings');
});

test('T139 (2) C8: the setting: unset is Automatic (as before until meaning keeps coming late), "on" always, "off" never; a saved settings file is not changed', async (t) => {
  const { app, dir } = rig(t, { routes: { embeddings: { providerId: 'ollama', model: 'nomic-embed-text' } } });
  const before = JSON.stringify(new SettingsStore(dir).get());
  assert.equal(embedTarget(app as never)!.cpu, undefined, 'an update changes nothing for an existing owner');
  app.toolMeaning = new ToolMeaning(() => embedTarget(app as never));
  app.toolMeaning.cpuAuto = true;
  assert.equal(embedTarget(app as never)!.cpu, true, 'Automatic, after it kept coming late');
  app.settings.update({ embedOnCpu: 'off' });
  assert.equal(embedTarget(app as never)!.cpu, undefined);
  app.settings.update({ embedOnCpu: 'on' });
  app.toolMeaning.cpuAuto = false;
  assert.equal(embedTarget(app as never)!.cpu, true);
  // A provider that is not an Ollama daemon is never asked for it.
  app.settings.update({ providers: [{ id: 'ollama', label: 'LM', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1', local: true }] } as never);
  assert.equal(embedTarget(app as never)!.cpu, undefined);
  assert.equal(JSON.parse(before).embedOnCpu, undefined);
});

test('T139 (2) C8: Automatic: late three times in a row on an Ollama daemon, the processor instead of a rest; late again there, the rest as before', async () => {
  const late = (_t: EmbedTarget, _x: string[], signal?: AbortSignal) => new Promise<Float32Array[]>((_ok, no) => signal?.addEventListener('abort', () => no(new Error('late'))));
  const cfg = { ...OLLAMA };
  let cpuAsked = 0;
  const tm: ToolMeaning = new ToolMeaning(() => ({ config: cfg, model: 'nomic-embed-text', ...(tm.cpuAuto ? { cpu: true } : {}) }), ((tt: EmbedTarget, x: string[], s?: AbortSignal) => (tt.cpu && cpuAsked++, late(tt, x, s))) as typeof embedTexts, { cpuFallback: () => true });
  const ask = (n: number) => tm.research(`message number ${n} about the garden plans`, 10);
  for (let i = 0; i < 3; i++) await ask(i);
  assert.equal(tm.cpuAuto, true, 'switched to the processor');
  assert.equal(tm.resting, false, 'no rest');
  for (let i = 3; i < 6; i++) await ask(i);
  assert.ok(cpuAsked > 0, 'asked on the processor');
  assert.equal(tm.resting, true, 'late there too: it rests as before');
  // Without the fallback (Processor / Graphics card chosen, or not Ollama) it rests at once, as before.
  const plain = new ToolMeaning(() => ({ config: cfg, model: 'nomic-embed-text' }), late as typeof embedTexts);
  for (let i = 0; i < 3; i++) await plain.research(`another message ${i} about the garden plans`, 10);
  assert.equal(plain.cpuAuto, false);
  assert.equal(plain.resting, true);
});

test('T139 (3) B8: goal_update leads with logging the progress they report', () => {
  const tool = createLongGoalTools(() => ({}) as never).find((x) => x.spec.name === 'goal_update')!;
  assert.match(tool.spec.description, /^Log progress they report/);
  assert.match(tool.spec.description, /not in a planner note/);
});

test('T139 (4): export and import keep the sessions of one chat apart (ended_at, session_of)', (t) => {
  const { app } = rig(t);
  const first = app.store.createConversation({ channel: 'telegram', channelKey: 'chat-1' });
  app.store.endConversation(first.id);
  const second = app.store.createConversation({ channel: 'telegram', channelKey: 'chat-1', sessionOf: first.id });
  const file = exportAll(app as never);
  const { dir: d2, cleanup } = tempDir();
  t.after(cleanup);
  const other = makeApp(d2, { now: new Date('2026-11-30T16:00:00Z') });
  t.after(() => other.store.close());
  importAll(other as never, JSON.parse(JSON.stringify(file)));
  const a = other.store.getConversation(first.id)!;
  const b = other.store.getConversation(second.id)!;
  assert.ok(a.endedAt, 'the first session stays closed');
  assert.equal(b.endedAt, null);
  assert.equal(b.sessionOf, first.id);
  assert.equal(other.store.sessionsOf(b).length, 2);
  // A bad value is dropped, not kept.
  const bad = JSON.parse(JSON.stringify(file));
  bad.conversations = [{ ...bad.conversations[0], id: 'c-bad', ended_at: 'not a date', session_of: 'c-bad' }];
  importAll(other as never, bad);
  assert.equal(other.store.getConversation('c-bad')!.endedAt, null);
  assert.equal(other.store.getConversation('c-bad')!.sessionOf, null);
});

test('T139 (4): /status counts today from midnight in the owner\'s time zone, not the last 24 hours', async (t) => {
  const { app, clock } = rig(t);
  app.usage = new UsageStore(app.store.db, () => clock.now);
  const conv = app.store.createConversation();
  // 09:00 UTC = 03:00 in Chicago (today there); the call at 04:00 UTC the day before was 22:00 yesterday there.
  clock.now = new Date('2026-11-29T04:00:00Z');
  app.usage.record(OLLAMA, 'chat:8b', { input: 5000, output: 0 }, { purpose: 'chat' });
  clock.now = new Date('2026-11-30T09:00:00Z');
  app.usage.record(OLLAMA, 'chat:8b', { input: 1200, output: 0 }, { purpose: 'chat' });
  clock.now = new Date('2026-11-30T15:00:00Z');
  const adapter = { currentSession: () => conv, startSession: () => conv, stopTurn: () => false, clearQueue: () => 0 } as unknown as BridgeAdapter;
  const r = await runCommand({ app: app as never, cmd: parseCommand('/status', { herName: 'Sara', namePrefix: false })!, place: 'owner-dm', who: 'owner', lang: 'en', bridge: 'telegram', adapter });
  assert.match(r.text, /Today so far: 1\.2k tokens/);
  assert.doesNotMatch(r.text, /Last 24 hours/);
});

async function server(t: TestContext, app: TestApp, dir: string) {
  const auth = new OwnerAuth(dir, () => new Date());
  const token = auth.newToken!;
  const s = createSaraServer({ app: app as never, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => s.close(() => r())));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return async (path: string, method = 'GET', body?: unknown): Promise<{ status: number; json: any }> => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
}

test('T139 (2)+(4) routes: Meaning search runs on (read, saved only when chosen); /remember has its own row in Tools and approvals', async (t) => {
  const { app, dir } = rig(t);
  const api = await server(t, app, dir);
  assert.equal((await api('/api/settings')).json.embedOnCpu, 'auto');
  assert.equal((await api('/api/settings', 'PUT', { embedOnCpu: 'auto' })).status, 200);
  assert.equal(app.settings.get().embedOnCpu, undefined, 'Automatic is not written: it is what unset means');
  assert.equal((await api('/api/settings', 'PUT', { embedOnCpu: 'gpu' })).status, 400);
  assert.equal((await api('/api/settings', 'PUT', { embedOnCpu: 'on' })).status, 200);
  assert.equal((await api('/api/settings')).json.embedOnCpu, 'on');
  // /remember: Allowed by default, its row listed, a change kept, and the command follows it.
  const row = (await api('/api/tools')).json.tools.find((x: { name: string }) => x.name === 'remember_fact');
  assert.deepEqual([row.permission, row.group ?? 'memory'], ['auto', 'memory']);
  assert.equal((await api('/api/tools', 'PUT', { permissions: { remember_fact: 'auto' } })).status, 200);
  assert.equal(app.settings.get().toolPermissions?.remember_fact, undefined, 'the default is not written');
  assert.equal((await api('/api/tools', 'PUT', { permissions: { remember_fact: 'never' } })).status, 200);
  assert.equal(app.settings.get().toolPermissions?.remember_fact, 'never');
  assert.equal((await api('/api/tools')).json.tools.find((x: { name: string }) => x.name === 'remember_fact').permission, 'never');
  const conv = app.store.createConversation();
  const adapter = { currentSession: () => conv, startSession: () => conv, stopTurn: () => false, clearQueue: () => 0 } as unknown as BridgeAdapter;
  const r = await runCommand({ app: app as never, cmd: parseCommand('/remember I water the ferns on Sundays', { herName: 'Sara', namePrefix: false })!, place: 'owner-dm', who: 'owner', lang: 'en', bridge: 'telegram', adapter });
  assert.match(r.text, /turned off in Settings/);
});

// --- (5) research ---

async function researchRig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'big-model', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: clock.now.toISOString() } as never);
  const gates: (() => void)[] = [];
  const web = await listen(async (req: IncomingMessage, out: ServerResponse) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/search') {
      const name = u.searchParams.get('q')!.split(' ')[0].toLowerCase();
      out.writeHead(200, { 'content-type': 'application/json' });
      out.end(JSON.stringify({ results: [{ title: name, url: `http://${name}.example:${new URL(web.url).port}/page/${name}`, content: 'snippet' }] }));
      return;
    }
    await new Promise<void>((r) => gates.push(r));
    if (!out.destroyed) out.writeHead(200, { 'content-type': 'text/html' }).end('<p>fine</p>');
  });
  app.settings.update({ search: { provider: 'searxng', url: web.url } } as never);
  researchDeps.seams = { resolve: async (h: string) => (h.endsWith('.example') ? ['93.184.216.34'] : []), connect: () => '127.0.0.1' };
  const research = new Research(app as never, app.store.db);
  app.research = research;
  t.after(async () => {
    research.close();
    for (const g of gates) g();
    researchDeps.seams = undefined;
    web.server.closeAllConnections();
    await new Promise<void>((r) => web.server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const planned = async (q: string): Promise<number> => {
    const run = research.create({ question: q });
    for (let i = 0; i < 400 && research.get(run.id)!.status !== 'plan'; i++) await new Promise((r) => setTimeout(r, 10));
    return run.id;
  };
  return { app, dir, research, planned };
}

test('T139 (5): runs at once is a setting (1 to 4, 2 when unset); raising it starts the run that waited longest', async (t) => {
  const { app, research, planned } = await researchRig(t);
  assert.equal(researchAtOnce({}), RESEARCH.atOnce);
  assert.equal(researchAtOnce({ research: { atOnce: 9 } }), 2, 'out of range: the default');
  app.settings.update({ research: { atOnce: 1 } });
  const a = await planned('alpha question about things');
  const b = await planned('beta question about things');
  assert.equal(research.start(a).status, 'running');
  assert.equal(research.start(b).status, 'queued', 'one at a time');
  app.settings.update({ research: { atOnce: 2 } });
  research.refill();
  assert.equal(research.get(b)!.status, 'running', 'the place that came free went to it');
});

test('T139 (5): a waiting run moves up the line, one place at a time; only a waiting run', async (t) => {
  const { app, research, planned } = await researchRig(t);
  app.settings.update({ research: { atOnce: 1 } });
  const ids: number[] = [];
  for (const q of ['alpha', 'beta', 'gamma', 'delta']) ids.push(await planned(`${q} question about things`));
  for (const id of ids) research.start(id);
  const pos = () => ids.slice(1).map((id) => research.get(id)!.queuePos);
  assert.deepEqual(pos(), [1, 2, 3]);
  assert.equal(research.moveUp(ids[3]!).queuePos, 2);
  assert.deepEqual(pos(), [1, 3, 2]);
  research.moveUp(ids[3]!);
  assert.deepEqual(pos(), [2, 3, 1]);
  assert.equal(research.moveUp(ids[3]!).queuePos, 1, 'first already: stays first');
  assert.throws(() => research.moveUp(ids[0]!), 'a working run has no place in line');
  // The run moved to the front is the next to work.
  research.stop(ids[0]!);
  for (let i = 0; i < 400 && research.get(ids[3]!)!.status === 'queued'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.notEqual(research.get(ids[3]!)!.status, 'queued');
  assert.equal(research.get(ids[1]!)!.status, 'queued');
});

test('T139 (5) route: PUT /api/research/settings and POST /api/research/<id>/up', async (t) => {
  const { app, dir, research, planned } = await researchRig(t);
  const api = await server(t, app, dir);
  assert.equal((await api('/api/research')).json.limits.atOnce, 2);
  assert.equal((await api('/api/research/settings', 'PUT', { atOnce: 7 })).status, 400);
  assert.deepEqual((await api('/api/research/settings', 'PUT', { atOnce: 1 })).json, { atOnce: 1 });
  assert.equal(app.settings.get().research?.atOnce, 1);
  const a = await planned('alpha question about things');
  const b = await planned('beta question about things');
  const c = await planned('gamma question about things');
  for (const id of [a, b, c]) research.start(id);
  const up = await api(`/api/research/${c}/up`, 'POST', {});
  assert.equal(up.status, 200);
  assert.equal((up.json.run as ResearchRun).queuePos, 1);
  assert.equal((await api(`/api/research/${a}/up`, 'POST', {})).status, 409, 'not waiting');
});

// --- (6) crisis ---

test('T139 (6): the repeat care note is one note, worded as a repeat, and still carries the lines word for word', () => {
  assert.equal(crisisNoteFor(false), CRISIS_SYSTEM_NOTE);
  assert.equal(crisisNoteFor(true), CRISIS_REPEAT_NOTE);
  assert.ok(CRISIS_REPEAT_NOTE.includes(CRISIS_RESOURCES), 'the lines are in it: she can give them in one line');
  assert.match(CRISIS_REPEAT_NOTE, /already gave them the crisis lines/);
  assert.match(CRISIS_REPEAT_NOTE, /do not list them again/);
  assert.match(CRISIS_REPEAT_NOTE, /give them at once, in one line/);
  assert.match(CRISIS_REPEAT_NOTE, /Step out of any role-play/);
  assert.match(CRISIS_REPEAT_NOTE, /Never encourage, describe methods of, or validate self-harm or suicide\.$/);
  assert.doesNotMatch(CRISIS_REPEAT_NOTE, /clearly share these resources/);
  assert.ok(hasCrisisNote([CRISIS_REPEAT_NOTE]) && hasCrisisNote([CRISIS_SYSTEM_NOTE]) && !hasCrisisNote(['other']));
});
