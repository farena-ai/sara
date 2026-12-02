// T207 item 25: the to-do sync's Settings page (web/todo-sync.js) in a small fake document: what it
// draws, what it asks the server, and that nothing is started before the owner's OK. Also the page's
// markup, its place in Settings and the board's history words.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { el, hookWebIdentity, installFakeDom, settle, type FakeDocument, type FakeElement } from './helpers/fake-dom.ts';
import { ROOT } from './helpers.ts';

hookWebIdentity();
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

function page(doc: FakeDocument) {
  const sec = el(doc, 'section', { class: 'settings-page', 'data-page': 'co-todoist' },
    el(doc, 'details', { class: 'tsync-setup', open: true }),
    el(doc, 'input', { id: 'tsync-todoist-key' }),
    el(doc, 'input', { id: 'tsync-todoist-project' }),
    el(doc, 'select', { id: 'tsync-todoist-every' }),
    el(doc, 'div', { id: 'tsync-todoist' }),
    el(doc, 'datalist', { id: 'tsync-projects' }),
  );
  doc.body.append(sec);
  return sec;
}

test('T207f web: the page saves the key, shows the preview, starts only on OK, then offers Sync now and Stop syncing', async (t) => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const state = { connected: false, on: false, approved: false, account: '' };
  const view = () => ({ service: 'todoist', name: 'Todoist', connected: state.connected, on: state.on, approved: state.approved, account: state.account, project: 'Todoist', everyMin: 10, target: '', file: '', links: state.on ? 1 : 0, lastError: '', last: null });
  const plan = { bringIn: ['Buy milk'], sendOut: ['Book flights'], link: [], updateHere: [], updateThere: [], conflicts: [], unlink: [], failed: [] };
  const fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = url.replace(/^\/api/, '');
    const method = init.method ?? 'GET';
    calls.push({ path, method, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
    let out: unknown = {};
    if (path === '/todo-sync') out = { services: [view()], every: [5, 10, 30, 60], projects: ['Home', 'Todoist'] };
    else if (path === '/todo-sync/todoist' && method === 'PUT') {
      state.connected = true;
      state.account = 'Todoist';
      out = { service: view() };
    } else if (path.endsWith('/preview')) out = { plan, service: view() };
    else if (path.endsWith('/start')) {
      state.on = state.approved = true;
      out = { plan, service: view() };
    } else if (path.endsWith('/stop')) {
      state.on = state.approved = false;
      out = { service: view() };
    }
    return { ok: true, status: 200, json: async () => out };
  };
  const dom = installFakeDom({ fetch, confirm: () => true });
  t.after(() => dom.restore());
  const doc = dom.document;
  const sec = page(doc);
  // @ts-expect-error plain JS module shared with the browser
  const m = await import('../web/todo-sync.js');
  await m.renderTodoSync('co-todoist');
  const host = doc.querySelector('#tsync-todoist') as FakeElement;
  const buttons = () => host.querySelectorAll('button').map((b) => b.textContent);
  assert.match(host.textContent, /Not set up\./);
  assert.deepEqual(buttons(), ['Check and save'], 'nothing to preview before a key');
  assert.equal((doc.querySelector('#tsync-todoist-project') as FakeElement).value, 'Todoist');
  assert.equal(doc.querySelector('#tsync-projects')!.querySelectorAll('option').length, 2);
  // Paste a key and save: the key goes in the PUT, the field is emptied again.
  (doc.querySelector('#tsync-todoist-key') as FakeElement).value = 'tok-123';
  (doc.querySelector('#tsync-todoist-every') as FakeElement).value = '30';
  host.querySelectorAll('button')[0].click();
  await settle(10);
  const put = calls.find((c) => c.method === 'PUT')!;
  assert.deepEqual(put.body, { project: 'Todoist', everyMin: 30, key: 'tok-123' });
  assert.equal((doc.querySelector('#tsync-todoist-key') as FakeElement).value, '');
  assert.equal(sec.querySelector('.tsync-setup')!.hasAttribute('open'), false, 'the setup steps fold once connected');
  assert.match(host.textContent, /Connected: Todoist\. Not syncing yet\./);
  assert.deepEqual(buttons(), ['Check and save', 'Show what would change', 'Forget this connection']);
  // The preview: lists, and OK; nothing started yet.
  host.querySelectorAll('button')[1].click();
  await settle(10);
  assert.match(host.textContent, /Comes in from Todoist: 1/);
  assert.match(host.textContent, /Goes to Todoist: 1/);
  assert.match(host.textContent, /Nothing is written until you press OK\./);
  assert.ok(!calls.some((c) => c.path.endsWith('/start')), 'not started by the preview');
  const ok = host.querySelectorAll('button').find((b) => b.textContent === 'OK, start syncing')!;
  ok.click();
  await settle(10);
  assert.ok(calls.some((c) => c.path === '/todo-sync/todoist/start' && c.method === 'POST'));
  assert.match(host.textContent, /Syncing every 10 minutes with the Planner project Todoist\./);
  assert.deepEqual(buttons(), ['Check and save', 'Sync now', 'Stop syncing', 'Forget this connection']);
  host.querySelectorAll('button').find((b) => b.textContent === 'Stop syncing')!.click();
  await settle(10);
  assert.ok(calls.some((c) => c.path === '/todo-sync/todoist/stop'));
  assert.match(host.textContent, /Not syncing yet/);
  // Tiles: on while syncing, a warning when set up but not syncing, nothing when not set up.
  assert.deepEqual(m.todoSyncFacts({ services: [{ service: 'todoist', connected: true, on: true, approved: true, lastError: '' }, { service: 'notion', connected: true, on: false }, { service: 'linear', connected: false }] }), {
    'co-todoist': { state: 'on', line: 'Syncing' },
    'co-notion': { state: 'warn', line: 'Not syncing' },
    'co-linear': null,
  });
});

test('T207f web: four Settings pages with their fields and tips, after Tailscale in Settings, on the tiles and in Ctrl K', () => {
  const html = web('index.html');
  for (const s of ['todoist', 'notion', 'obsidian', 'linear']) {
    const sec = new RegExp(`<section class="settings-page" data-page="co-${s}" data-group="Connections"[^>]*data-tile="accounts" data-owner-only hidden>([\\s\\S]*?)</section>`).exec(html);
    assert.ok(sec, `co-${s} page`);
    assert.match(sec[1], /<ol class="small setup-steps">/, 'numbered setup steps');
    assert.match(sec[1], new RegExp(`id="tsync-${s}"`));
    assert.match(sec[1], new RegExp(`id="tsync-${s}-project"`));
    assert.match(sec[1], new RegExp(`id="tsync-${s}-every"`));
    assert.ok(!/ style=/.test(sec[1]), 'no inline style');
  }
  assert.match(web('settings-nav.js'), /'co-tailscale', 'co-todoist', 'co-notion', 'co-obsidian', 'co-linear'/);
  const features = web('features.js');
  for (const s of ['co-todoist', 'co-notion', 'co-obsidian', 'co-linear']) assert.ok(features.includes(s), `${s} in the generated feature list`);
  const howto = JSON.parse(web('howto.json')) as Record<string, unknown[]>;
  for (const s of ['co-todoist', 'co-notion', 'co-obsidian', 'co-linear']) assert.equal(howto[s].length, 3);
});
