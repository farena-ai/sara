// T180 (C29 left 2): a progress line for long tool steps. A tool reports through ctx.progress; the
// turn sends step_progress events while the tool runs (paced, the newest kept); chat apps' progress
// message shows the line on the running step. Real runTurn with the scripted model, no network.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { ProgressMessage } from '../src/bridges/progress.ts';
import { SendQueue } from '../src/bridges/sendq.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { cleanProgress, progressText, withProgress } from '../src/tool-progress.ts';
import type { Tool } from '../src/tools/types.ts';
import { call, makeApp, tempDir, text } from './helpers.ts';

const MB = 1024 * 1024;
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('progress words: bytes with a total and percent, without a total, items; translated', () => {
  assert.equal(progressText({ done: 45 * MB, total: 120 * MB, unit: 'bytes' }), '45 MB of 120 MB (37%)');
  assert.equal(progressText({ done: 3 * MB, unit: 'bytes' }), '3 MB so far');
  assert.equal(progressText({ done: 2.5 * 1024 * MB, total: 4 * 1024 * MB }), '2.5 GB of 4.0 GB (62%)');
  assert.equal(progressText({ done: 3, total: 10, unit: 'items' }), '3 of 10');
  assert.equal(progressText({ done: 7, unit: 'items' }), '7 done');
  assert.equal(progressText({ done: 45 * MB, total: 120 * MB }, 'fr'), '45 Mo sur 120 Mo (37 %)');
  assert.equal(progressText({ done: 4, total: 9, unit: 'items' }, 'de'), '4 von 9');
});

test('a report is cleaned: whole numbers, never past the total, nonsense dropped', () => {
  assert.deepEqual(cleanProgress({ done: 12.7, total: 10 }), { done: 10, total: 10, unit: 'bytes' });
  assert.deepEqual(cleanProgress({ done: 5, total: 0, unit: 'items' }), { done: 5, unit: 'items' });
  for (const bad of [null, 'x', {}, { done: -1 }, { done: Number.NaN }, { done: Infinity }]) assert.equal(cleanProgress(bad), undefined);
});

test('withProgress: paced (the newest kept), the value and the error come through, nothing after the end', async () => {
  const events: { done: number; total?: number }[] = [];
  let report!: (p: { done: number; total?: number }) => void;
  const gen = withProgress('c1', 'ssh_download', async (r) => {
    report = r;
    for (let i = 1; i <= 20; i++) { r({ done: i * 10, total: 200 }); await tick(2); }
    return 'copied';
  }, { everyMs: 15 });
  let out: IteratorResult<unknown, string>;
  while (!(out = await gen.next()).done) events.push(out.value as { done: number });
  assert.equal(out.value, 'copied');
  assert.ok(events.length >= 1 && events.length < 20, `paced: ${events.length} events for 20 reports`);
  assert.ok(events.every((e, i) => i === 0 || e.done > events[i - 1].done));
  report({ done: 999 });
  const failing = withProgress('c2', 'x', async (r) => { r({ done: 1 }); await tick(5); throw new Error('scp broke'); });
  await assert.rejects(async () => { for await (const _ of failing) { /* drain */ } }, /scp broke/);
  // A tool that reports nothing: no events, its answer as it was.
  const quiet = withProgress('c3', 'x', async () => 'plain');
  const first = await quiet.next();
  assert.deepEqual(first, { done: true, value: 'plain' });
});

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T10:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: clock.now.toISOString() } as never);
  const copy: Tool = {
    spec: { name: 'slow_copy', description: 'Copy a big file', parameters: { type: 'object', properties: {} } },
    defaultPermission: 'auto',
    summarize: () => 'Copy a big file',
    run: async (_args, ctx) => {
      for (let i = 1; i <= 4; i++) { ctx.progress?.({ done: i * 30 * MB, total: 120 * MB, unit: 'bytes' }); await tick(400); }
      return 'Copied 120 MB.';
    },
  };
  app.tools.add(copy);
  t.after(() => { app.store.close(); cleanup(); });
  return app;
}

test('a turn: step_progress events come between the step starting and its result, never stored', async (t) => {
  const app = rig(t);
  const conv = app.store.createConversation({});
  app.script.push([call('k1', 'slow_copy', {})], text('Done, it is there.'));
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, conv.id, 'Copy the backup up.')) evs.push(e);
  const kinds = evs.map((e) => e.type);
  const prog = evs.filter((e): e is Extract<ChatEvent, { type: 'step_progress' }> => e.type === 'step_progress');
  assert.ok(prog.length >= 2, `live progress (${prog.length})`);
  assert.ok(prog.every((p) => p.id === 'k1' && p.name === 'slow_copy' && p.total === 120 * MB && p.unit === 'bytes'));
  const first = kinds.indexOf('step_progress');
  assert.ok(first > kinds.indexOf('tool_call') && kinds.lastIndexOf('step_progress') < kinds.indexOf('tool_result'));
  const stored = JSON.stringify(app.store.messages(conv.id));
  assert.ok(!stored.includes('step_progress'), 'live only');
  assert.match(stored, /Copied 120 MB\./);
});

test('chat apps: the progress message shows the line on the running step, and drops it when the step ends', () => {
  const clock = { now: () => 0, setTimeout: () => 0, clearTimeout: () => undefined } as never;
  const pm = new ProgressMessage({ port: { create: async () => 'r', edit: async () => undefined }, queue: new SendQueue({ clock }), key: 'k', clock, afterMs: 0, intervalMs: 0, final: 'summary', lang: 'en', owner: true, scrub: (x) => x });
  pm.event({ type: 'tool_call', id: 'a', name: 'ssh_upload', summary: '', args: {} });
  pm.event({ type: 'tool_running', id: 'a', name: 'ssh_upload', summary: '' });
  pm.event({ type: 'step_progress', id: 'a', name: 'ssh_upload', done: 45 * MB, total: 120 * MB, unit: 'bytes' });
  assert.match(pm.render(), /▸ .+ · 45 MB of 120 MB \(37%\)/);
  pm.event({ type: 'tool_result', id: 'a', name: 'ssh_upload', status: 'ok', output: 'x', ms: 1 });
  assert.doesNotMatch(pm.render(), /MB of/);
  const de = new ProgressMessage({ port: { create: async () => 'r', edit: async () => undefined }, queue: new SendQueue({ clock }), key: 'k2', clock, afterMs: 0, intervalMs: 0, final: 'summary', lang: 'de', owner: false, scrub: (x) => x });
  de.event({ type: 'tool_call', id: 'b', name: 'ssh_download', summary: '', args: {} });
  de.event({ type: 'step_progress', id: 'b', name: 'ssh_download', done: 3, total: 9, unit: 'items' });
  assert.match(de.render(), /· 3 von 9/);
});
