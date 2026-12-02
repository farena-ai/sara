// T207 C: Your day's routes through a real server: the owner may use them, a household member gets
// their own in their own space, no sign-in and the demo get nothing; Google Calendar only after an
// approval card is allowed. The web half reads the right routes and the header has its controls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DayStore, personDir } from '../src/day-flow/store.ts';
import { planView } from '../src/day-flow/plan.ts';
import { ownChat } from '../src/home-chat.ts';
import type { Tool } from '../src/tools/types.ts';
import { ROOT } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

async function server(t: { after: (fn: () => void) => void }, mode?: 'member' | 'demo', at = '2026-12-02T08:00:00Z') {
  const srv = await routeServer(t, { now: new Date(at), mode });
  t.after(() => DayStore.closeFor(personDir(srv.app)));
  const home = srv.app.store.createConversation({ title: 'Chat' });
  srv.app.store.addMessage(home.id, 'user', 'hi');
  return srv;
}

test('T207c routes: the owner captures, focuses, turns do not disturb on and off, and reads it all in one answer', async (t) => {
  const { call } = await server(t);
  const first = await call('/day');
  assert.equal(first.status, 200);
  assert.equal((first.json.dnd as { on: boolean }).on, false);
  assert.equal((first.json.captures as { count: number }).count, 0);
  const cap = await call('/day/captures', { method: 'POST', body: { text: 'buy stamps', source: 'app' } });
  assert.equal(cap.status, 201);
  assert.equal((await call('/day/captures', { method: 'POST', body: { text: '' } })).status, 400);
  const id = (cap.json.capture as { id: number }).id;
  const filed = await call(`/day/captures/${id}/file`, { method: 'POST', body: { kind: 'todo', title: 'Buy stamps' } });
  assert.equal(filed.status, 200);
  assert.match(String(filed.json.made), /^todo:/);
  assert.equal((await call(`/day/captures/${id}/file`, { method: 'POST', body: {} })).status, 409);
  const f = await call('/day/focus', { method: 'POST', body: { what: 'slides', minutes: 25 } });
  assert.equal(f.status, 201);
  assert.equal((f.json.dnd as { reason: string }).reason, 'focus');
  assert.equal((await call('/day/focus', { method: 'POST', body: { minutes: 500 } })).status, 400);
  const stop = await call('/day/focus/stop', { method: 'POST', body: {} });
  const fid = (stop.json.focus as { id: number }).id;
  assert.equal((await call(`/day/focus/${fid}/done`, { method: 'POST', body: { outcome: 'outline done' } })).status, 200);
  const on = await call('/day/dnd', { method: 'PUT', body: { length: 120 } });
  assert.equal((on.json.dnd as { until: string }).until, '2026-12-02T10:00:00.000Z');
  assert.equal((await call('/day/dnd', { method: 'PUT', body: { length: 'soon' } })).status, 400);
  assert.equal(((await call('/day/dnd', { method: 'PUT', body: { on: false } })).json.dnd as { on: boolean }).on, false);
  const set = await call('/day/settings', { method: 'PUT', body: { wrap: { on: true, at: '21:30' }, plan: { estimate: 45 } } });
  assert.equal(set.status, 200);
  assert.deepEqual((set.json.settings as { wrap: unknown }).wrap, { on: true, at: '21:30', apps: true });
  assert.equal((await call('/day/settings', { method: 'PUT', body: { wrap: { at: 'nine' } } })).status, 400);
  // Read back as saved (settings.json `dayFlow`).
  assert.equal(((await call('/day/settings')).json.settings as { plan: { estimate: number } }).plan.estimate, 45);
});

test('T207c routes: plan my day, drag a block by its wall time, accept, Google only through an approval card', async (t) => {
  const srv = await server(t);
  const { app, call } = srv;
  const added: Record<string, unknown>[] = [];
  const fakeAdd: Tool = { defaultPermission: 'ask', spec: { name: 'calendar_add', description: 'x', parameters: { type: 'object', properties: {} } }, summarize: () => 'add', run: async (a) => (added.push(a), `Added “${String(a.title)}” (event ev${added.length}).`) };
  app.planner!.addTask({ title: 'Write the brief', dueAt: '2026-12-02T15:00:00.000Z' });
  const p = await call('/day/plan', { method: 'POST', body: {} });
  assert.equal(p.status, 200);
  const blocks = (p.json.plan as { blocks: { id: number; start: string }[] }).blocks;
  assert.equal(blocks.length, 1);
  assert.equal(p.json.google, false, 'no Google Calendar: no offer');
  const moved = await call(`/day/plan/blocks/${blocks[0].id}`, { method: 'PATCH', body: { start: '2026-12-02T13:00' } });
  assert.equal((moved.json.block as { start: string }).start, '2026-12-02T13:00:00.000Z');
  assert.equal((await call('/day/plan/accept', { method: 'POST', body: { google: true } })).status, 400, 'not connected');
  app.tools.add(fakeAdd);
  let approvalId = '';
  const orig = app.approvals.request.bind(app.approvals);
  app.approvals.request = (c, s) => {
    const r = orig(c, s);
    approvalId = r.id;
    return r;
  };
  const acc = await call('/day/plan/accept', { method: 'POST', body: { google: true } });
  assert.deepEqual(acc.json.google, { asked: 1 });
  assert.equal(added.length, 0, 'nothing written before the OK');
  assert.equal(ownChat(app)?.id !== undefined, true);
  app.approvals.decide(approvalId, true);
  for (let i = 0; i < 50 && !added.length; i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(added.length, 1);
  assert.deepEqual(added[0], { title: 'Write the brief', start: '2026-12-02T13:00', end: '2026-12-02T14:00', notes: 'Planned with Plan my day.' });
  assert.equal(planView(app).blocks[0].googleId, 'ev1');
  assert.equal((await call(`/day/plan/blocks/${blocks[0].id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await call(`/day/plan/blocks/${blocks[0].id}`, { method: 'DELETE' })).status, 404);
  // The wrap-up routes.
  const w = await call('/day/wrap');
  assert.equal(w.status, 200);
  assert.equal((await call('/day/wrap/line', { method: 'POST', body: { text: 'Good day.' } })).status, 200);
});

test('T207c routes: no sign-in gets 401, the demo 404; a household member has their own day', async (t) => {
  const owner = await server(t);
  assert.equal((await owner.call('/day', { token: false })).status, 401);
  assert.equal((await owner.call('/day/captures', { method: 'POST', body: { text: 'x' }, token: false })).status, 401);
  const demo = await server(t, 'demo');
  assert.ok([403, 404].includes((await demo.call('/day')).status), 'the demo has no day');
  const member = await server(t, 'member');
  const c = await member.call('/day/captures', { method: 'POST', body: { text: 'my own thought' } });
  assert.equal(c.status, 201);
  assert.equal(((await member.call('/day')).json.captures as { count: number }).count, 1);
});

test('T207c web: the header controls, the Today tile, the Calendar blocks and the settings page are wired', () => {
  const html = web('index.html');
  for (const id of ['day-capture-btn', 'day-focus-chip', 'day-dnd-btn', 'day-capture-dlg', 'day-focus-dlg', 'day-dnd-dlg', 'day-wrap-dlg', 'td-dayflow', 'cal-plan-day']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /data-page="you-day"/);
  const js = web('day-flow.js');
  for (const route of ["'/day'", "'/day/captures'", "'/day/focus'", "'/day/dnd'", "'/day/plan'", "'/day/wrap'", "'/day/settings'"]) assert.ok(js.includes(route), route);
  assert.match(js, /e\.altKey && !e\.ctrlKey && !e\.metaKey && e\.code === 'KeyQ'/);
  const app = web('app.js');
  assert.match(app, /es\.addEventListener\('day', \(e\) => dayFlowEvent\(JSON\.parse\(e\.data\)\)\)/);
  assert.match(app, /if \(dayFlowQuiet\(\)\) return;/, 'in-page notifications wait too');
  assert.match(web('calendar.js'), /x\.kind === 'block'/);
  assert.match(web('sw.js'), /data\.silent \? \{ silent: true \}/);
  assert.match(readFileSync(join(ROOT, 'desktop', 'shared', 'quick-ask.html'), 'utf8'), /\/day\/captures/);
});
