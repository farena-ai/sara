// T207 item 25: the to-do sync's routes and her tool. Owner only; a member is refused, the demo has none.
// Fake local Todoist (test/t207f-fakes.ts); never the real service.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FEATURES } from '../src/features/index.ts';
import { setTodoSyncTransport, todoSyncFor } from '../src/todo-sync.ts';
import { createTodoSyncTool } from '../src/tools/todo-sync.ts';
import { routeServer } from './helpers/route.ts';
import { fakeTodoist } from './t207f-fakes.ts';

test('T207f routes: the owner sets up Todoist, previews (nothing written), OKs, syncs and stops', async (t) => {
  const rs = await routeServer(t);
  t.after(() => setTodoSyncTransport());
  const td = await fakeTodoist(t, { token: 'tok-1', clock: () => new Date().toISOString(), tasks: [{ id: 'a', content: 'Buy milk' }] });
  setTodoSyncTransport({ bases: { todoist: td.base } });
  const list = await rs.call('/todo-sync');
  assert.equal(list.status, 200);
  assert.deepEqual((list.json.services as { service: string }[]).map((s) => s.service), ['todoist', 'notion', 'obsidian', 'linear']);
  assert.deepEqual(list.json.every, [5, 10, 30, 60]);
  assert.equal((await rs.call('/todo-sync/todoist', { method: 'PUT', body: { key: 'wrong' } })).status, 400);
  assert.equal((await rs.call('/todo-sync/todoist/preview', { method: 'POST' })).status, 400, 'no key yet');
  const put = await rs.call('/todo-sync/todoist', { method: 'PUT', body: { key: 'tok-1', project: 'Shopping', everyMin: 5 } });
  assert.equal(put.status, 200);
  const sv = put.json.service as Record<string, unknown>;
  assert.equal(sv.connected, true);
  assert.equal(sv.project, 'Shopping');
  assert.ok(!JSON.stringify(put.json).includes('tok-1'), 'the key is never sent back');
  const pre = await rs.call('/todo-sync/todoist/preview', { method: 'POST' });
  assert.equal(pre.status, 200);
  assert.deepEqual((pre.json.plan as { bringIn: string[] }).bringIn, ['Buy milk']);
  assert.match(String(pre.json.line), /1 to-do to bring in from Todoist/);
  assert.equal(td.writes, 0);
  assert.equal(rs.app.planner!.tasks({ status: 'all' }).length, 0);
  assert.equal((await rs.call('/todo-sync/todoist/sync', { method: 'POST' })).status, 409, 'no sync before the OK');
  const start = await rs.call('/todo-sync/todoist/start', { method: 'POST' });
  assert.equal(start.status, 200);
  assert.equal(rs.app.planner!.tasks({ status: 'all' })[0].project, 'Shopping');
  assert.equal(((await rs.call('/todo-sync')).json.services as { on: boolean }[])[0].on, true);
  assert.equal((await rs.call('/todo-sync/todoist/sync', { method: 'POST' })).status, 200);
  const stop = await rs.call('/todo-sync/todoist/stop', { method: 'POST' });
  assert.equal((stop.json.service as { on: boolean }).on, false);
  assert.equal((await rs.call('/todo-sync/nothing')).status, 404);
  const del = await rs.call('/todo-sync/todoist', { method: 'DELETE' });
  assert.equal((del.json.service as { connected: boolean }).connected, false);
  assert.equal(rs.app.planner!.tasks({ status: 'all' }).length, 1, 'forgetting leaves the to-dos');
  assert.equal((await rs.call('/todo-sync', { token: false })).status, 401);
});

test('T207f routes: a household member and the demo are refused', async (t) => {
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/todo-sync')).status, 403);
  assert.equal((await member.call('/todo-sync/todoist', { method: 'PUT', body: { key: 'x' } })).status, 403);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.equal((await demo.call('/todo-sync')).status, 403, 'the demo refuses it before the route');
});

test('T207f her tool: status, the first sync asks with the preview on the card, after that it syncs on its own; stop', async (t) => {
  const rs = await routeServer(t);
  t.after(() => setTodoSyncTransport());
  const td = await fakeTodoist(t, { token: 'tok', clock: () => new Date().toISOString(), tasks: [{ content: 'One' }, { content: 'Two' }] });
  setTodoSyncTransport({ bases: { todoist: td.base } });
  const tool = createTodoSyncTool(() => rs.app);
  assert.equal(tool.spec.name, 'todo_sync');
  assert.ok(FEATURES.some((f) => f.tools?.includes('todo_sync')));
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(await tool.run({ action: 'status' }, ctx), /Todoist: not set up/);
  assert.match(String((await tool.prepare!({ action: 'sync', service: 'todoist' }, ctx)).refuse), /isn’t set up yet/);
  await todoSyncFor(rs.app)!.configure('todoist', { key: 'tok' });
  assert.equal(tool.asksFirst!({ action: 'sync', service: 'todoist' }), true, 'the first sync asks');
  assert.equal(tool.asksFirst!({ action: 'status' }), false);
  const prep = await tool.prepare!({ action: 'sync', service: 'todoist' }, ctx);
  assert.equal(prep.ask, true);
  assert.match(String(prep.summary), /First sync with Todoist .*2 to-dos to bring in.*Nothing is written before you allow it/);
  assert.equal(td.writes, 0);
  assert.equal(rs.app.planner!.tasks({ status: 'all' }).length, 0, 'preparing the card wrote nothing');
  // The owner allowed the card: the run starts the sync.
  assert.match(await tool.run({ action: 'sync', service: 'todoist' }, ctx), /2 to-dos brought in from Todoist/);
  assert.equal(tool.asksFirst!({ action: 'sync', service: 'todoist' }), false, 'after the OK it syncs on its own');
  assert.deepEqual(await tool.prepare!({ action: 'sync', service: 'todoist' }, ctx), {});
  assert.match(await tool.run({ action: 'status' }, ctx), /Todoist: syncing every 10 min/);
  assert.match(await tool.run({ action: 'stop', service: 'todoist' }, ctx), /Stopped syncing with Todoist/);
  assert.equal(tool.asksFirst!({ action: 'sync', service: 'todoist' }), true, 'after a stop it asks again');
  await assert.rejects(tool.run({ action: 'sync', service: 'asana' }, ctx), /service is one of/);
});
