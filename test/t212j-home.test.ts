// T212 J (W12): scenes and routines by chat, and the household dashboard, against a stand-in Home
// Assistant. Saving changes nothing at home; running a scene, a dashboard change and writing a routine
// into Home Assistant each wait for the owner's OK on a card (Deny: no call). Owner only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { automationOf, cleanSteps, cleanTrigger, dashboardOf, homeDeps, homeScenesFor } from '../src/home-scenes.ts';
import { createHomeTools, HOME_VAULT, type HaState } from '../src/tools/home.ts';
import { routeServer } from './helpers/route.ts';
import type { TestApp } from './helpers.ts';

const STATES: HaState[] = [
  { entity_id: 'person.alex', state: 'home', attributes: { friendly_name: 'Alex' } },
  { entity_id: 'light.living_room', state: 'on', attributes: { friendly_name: 'Living room', brightness: 128 } },
  { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front door' } },
  { entity_id: 'climate.hall', state: 'heat', attributes: { friendly_name: 'Hall', current_temperature: 19.5, temperature: 21 } },
  { entity_id: 'sensor.outside', state: '7', attributes: { friendly_name: 'Outside', device_class: 'temperature', unit_of_measurement: '°C' } },
  { entity_id: 'sensor.uptime', state: '123', attributes: { friendly_name: 'Uptime' } },
  { entity_id: 'cover.blinds', state: 'open', attributes: { friendly_name: 'Blinds', current_position: 100 } },
  { entity_id: 'light.broken', state: 'unavailable', attributes: {} },
];

function fakeHa() {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path === '/api/states') return new Response(JSON.stringify(STATES));
    if (path.startsWith('/api/states/')) return new Response(JSON.stringify(STATES.find((s) => `/api/states/${s.entity_id}` === path) ?? {}));
    return new Response(JSON.stringify({ result: 'ok' }));
  };
  return { calls, fetch };
}
const connect = (app: TestApp) => {
  app.settings.update({ home: { url: 'http://ha.example:8123' } } as never);
  app.vault.set(HOME_VAULT, 'token-alex');
};
const until = async <T>(f: () => T | undefined | Promise<T | undefined>, ms = 4000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('timed out');
};

test('steps, triggers and the automation a routine becomes', () => {
  assert.throws(() => cleanSteps([{ entity: 'kitchen', action: 'turn_on' }]), /not an entity id/);
  assert.throws(() => cleanSteps([{ entity: 'lock.front_door', action: 'turn_on' }]), /doesn't apply/);
  assert.deepEqual(cleanSteps([{ entity: 'light.living_room', action: 'set_brightness', brightness: 250 }]), [{ entity: 'light.living_room', action: 'set_brightness', brightness: 100 }]);
  assert.throws(() => cleanTrigger({ kind: 'time', at: '7am' }), /HH:MM/);
  assert.deepEqual(cleanTrigger({ kind: 'sun', event: 'sunset', offsetMin: -30 }), { kind: 'sun', event: 'sunset', offsetMin: -30 });
  const auto = automationOf({ id: 4, name: 'Evening', trigger: { kind: 'sun', event: 'sunset', offsetMin: -30 }, days: ['mon', 'fri'], sceneId: null, steps: [{ entity: 'light.living_room', action: 'set_brightness', brightness: 40 }, { entity: 'cover.blinds', action: 'close' }], haId: null, pushedAt: null, createdAt: '' }, undefined);
  assert.deepEqual(auto.trigger, [{ platform: 'sun', event: 'sunset', offset: '-00:30:00' }]);
  assert.deepEqual(auto.condition, [{ condition: 'time', weekday: ['mon', 'fri'] }]);
  assert.deepEqual(auto.action, [{ service: 'light.turn_on', target: { entity_id: 'light.living_room' }, data: { brightness_pct: 40 } }, { service: 'cover.close_cover', target: { entity_id: 'cover.blinds' } }]);
  assert.equal(auto.id, 'noetrel_routine_4');
});

test('the dashboard groups the household; unavailable and noisy sensors are left out', () => {
  const d = dashboardOf(STATES);
  assert.deepEqual(d.people.map((x) => [x.name, x.state]), [['Alex', 'home']]);
  assert.deepEqual(d.lights.map((x) => [x.id, x.extra, x.actions]), [['light.living_room', '50%', ['toggle', 'set_brightness']]]);
  assert.deepEqual(d.sensors.map((x) => x.id), ['sensor.outside']);
  assert.deepEqual(d.climate[0].extra, '19.5° → 21°');
  assert.deepEqual(d.locks[0].actions, ['lock', 'unlock']);
});

test('routes: owner only; not connected shows the connect state; changes wait for the card', async (t) => {
  for (const mode of ['member', 'demo'] as const) {
    const s = await routeServer(t, { mode });
    assert.equal((await s.call('/home-dash')).status, 403, mode);
  }
  const ha = fakeHa();
  const before = homeDeps.fetch;
  homeDeps.fetch = ha.fetch;
  t.after(() => {
    homeDeps.fetch = before;
  });
  const s = await routeServer(t);
  const off = await s.call('/home-dash');
  assert.equal(off.json.connected, false);
  assert.equal((await s.call('/home-dash/control', { method: 'POST', body: { entity: 'light.living_room', action: 'toggle' } })).status, 409);
  connect(s.app);
  const on = await s.call('/home-dash');
  assert.equal(on.json.connected, true);
  assert.equal((on.json.lights as unknown[]).length, 1);
  // A dashboard change: Deny calls nothing, Allow calls the service.
  const ask = await s.call('/home-dash/control', { method: 'POST', body: { entity: 'light.living_room', action: 'toggle' } });
  assert.ok(ask.json.approvalId);
  assert.equal(s.app.store.getConversation(String(ask.json.conversationId))?.title, 'Home');
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: false } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(ha.calls.filter((c) => c.method === 'POST').length, 0);
  const ask2 = await s.call('/home-dash/control', { method: 'POST', body: { entity: 'light.living_room', action: 'toggle' } });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => ha.calls.find((c) => c.path === '/api/services/light/toggle'));
  // A scene: saving calls nothing; running waits for the OK.
  const sc = await s.call('/home-dash/scenes', { method: 'POST', body: { name: 'Movie night', steps: [{ entity: 'light.living_room', action: 'set_brightness', brightness: 20 }, { entity: 'cover.blinds', action: 'close' }] } });
  assert.equal(sc.status, 201);
  const sceneId = (sc.json.scene as { id: number }).id;
  const posts = () => ha.calls.filter((c) => c.method === 'POST').length;
  const n0 = posts();
  const run = await s.call(`/home-dash/scenes/${sceneId}/run`, { method: 'POST', body: {} });
  assert.equal(posts(), n0, 'nothing before the OK');
  await s.call(`/approvals/${run.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => ha.calls.find((c) => c.path === '/api/services/cover/close_cover'));
  assert.deepEqual(ha.calls.find((c) => c.path === '/api/services/light/turn_on')?.body, { entity_id: 'light.living_room', brightness_pct: 20 });
  // A routine: written into Home Assistant only after the OK; it can not be removed while it is there.
  const rt = await s.call('/home-dash/routines', { method: 'POST', body: { name: 'Weeknight movie', trigger: { kind: 'time', at: '20:30' }, days: ['mon', 'tue'], sceneId } });
  const rid = (rt.json.routine as { id: number }).id;
  const push = await s.call(`/home-dash/routines/${rid}/push`, { method: 'POST', body: {} });
  assert.equal(ha.calls.filter((c) => c.path.startsWith('/api/config/')).length, 0);
  await s.call(`/approvals/${push.json.approvalId}`, { method: 'POST', body: { approved: true } });
  const cfg = await until(() => ha.calls.find((c) => c.path === `/api/config/automation/config/noetrel_routine_${rid}`));
  assert.equal((cfg.body as { alias: string }).alias, 'Weeknight movie');
  assert.equal(((cfg.body as { action: unknown[] }).action).length, 2, 'the scene is written out');
  await until(() => homeScenesFor(s.app).routine(rid).haId);
  assert.equal((await s.call(`/home-dash/routines/${rid}`, { method: 'DELETE' })).status, 409);
  assert.equal((await s.call(`/home-dash/scenes/${sceneId}`, { method: 'DELETE' })).status, 409, 'a routine uses it');
  const out = await s.call(`/home-dash/routines/${rid}/unpush`, { method: 'POST', body: {} });
  await s.call(`/approvals/${out.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => ha.calls.find((c) => c.method === 'DELETE'));
  await until(() => !homeScenesFor(s.app).routine(rid).haId || undefined);
  assert.equal((await s.call(`/home-dash/routines/${rid}`, { method: 'DELETE' })).status, 200);
});

test('her tools: scenes and routines saved by chat; running and pushing ask', async (t) => {
  const s = await routeServer(t);
  const ha = fakeHa();
  const tools = new Map(createHomeTools(s.app, ha.fetch).map((x) => [x.spec.name, x]));
  assert.equal(tools.get('home_scene_run')!.defaultPermission, 'ask');
  assert.equal(tools.get('home_routine_push')!.defaultPermission, 'ask');
  assert.equal(tools.get('home_scene')!.isAvailable!(), false, 'off until connected');
  connect(s.app);
  assert.equal(tools.get('home_scene')!.isAvailable!(), true);
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(await tools.get('home_scene')!.run({ action: 'save', name: 'Bedtime', steps: [{ entity: 'lock.front_door', action: 'lock' }] }, ctx), /Saved scene #1 “Bedtime”: lock lock.front_door/);
  assert.equal(ha.calls.length, 0, 'saving calls nothing');
  assert.match(tools.get('home_scene_run')!.summarize({ id: 1 }), /HOME: run the scene “Bedtime”/);
  assert.match(await tools.get('home_scene_run')!.run({ id: 1 }, ctx), /lock\.lock for lock.front_door/);
  assert.match(await tools.get('home_routine')!.run({ action: 'save', name: 'Lock up', trigger: { kind: 'time', at: '23:00' }, sceneId: 1 }, ctx), /not in Home Assistant yet/);
  assert.match(await tools.get('home_routine_push')!.run({ id: 1 }, ctx), /in Home Assistant now/);
  assert.ok(ha.calls.find((c) => c.path === '/api/services/automation/reload'));
  // The old tools still work the same way.
  assert.match(await tools.get('home_control')!.run({ entity_id: 'light.living_room', action: 'set_brightness', brightness: 30 }, ctx), /Done: light.turn_on for light.living_room/);
});
