// T208 F: the public project page (44), sign-off (45), the feedback form (43) and the site preview (42)
// through src/routes/project-public.ts. Security first: unguessable links with an expiry, the owner
// can stop them, rate limits, never a chat or private data, off until turned on, and every refusal
// path. Behaviour with fakes; the invented owner is Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setPrivateLocal } from '../src/net-guard.ts';
import { addBriefItem, updateBrief } from '../src/project-brief.ts';
import { addFeedback, DAILY_CAP, formState, listFeedback, turnOffForm, turnOnForm } from '../src/project-feedback.ts';
import { createProjectShare, createSignoff, openProjectShare, revokeProjectShare, signoffsOf } from '../src/project-share.ts';
import { buildSite, sitePreview } from '../src/project-site.ts';
import { createProjectPublic, formStamp } from '../src/routes/project-public.ts';
import type { ServerOptions } from '../src/server.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = new Date('2026-12-03T15:00:00.000Z');

function setup(t: { after: (fn: () => void) => void }, opts: Partial<ServerOptions> = {}) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  const pushes: string[] = [];
  (app as { push?: unknown }).push = { notifyOwner: async (title: string) => void pushes.push(title) };
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden site')!;
  updateBrief(app, pid, { goal: 'A small site for the garden club', audience: 'Club members' }, 'owner');
  // Private things that must never reach a public page.
  const chat = app.store.createConversation({ title: 'Secret plans', projectId: pid });
  app.store.addMessage(chat.id, 'user', 'PRIVATE-CHAT-LINE the alarm code is 4411');
  app.planner!.addTask({ title: 'Plant the roses', project: 'Garden site', notes: 'PRIVATE-NOTE do not show' });
  const done = app.planner!.addTask({ title: 'Pick the domain', project: 'Garden site' });
  app.planner!.updateTask(done.id, { status: 'done' } as never);
  const handler = createProjectPublic({ opts: opts as ServerOptions, app, ownerLang: () => 'en' });
  return { app, pid, clock, pushes, handler, dir };
}

async function serve(t: { after: (fn: () => void) => void }, handler: ReturnType<typeof createProjectPublic>) {
  const { server, url } = await listen(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (!(await handler(req, res, path))) {
      res.writeHead(418);
      res.end();
    }
  });
  t.after(() => server.close());
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${url}${path}`, { redirect: 'manual', ...init });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  const host = new URL(url).host;
  return { call, url, host };
}
const form = (o: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
const oldStamp = (scope: string) => formStamp(scope, Date.now() - 10_000);

test('T208F share page: unguessable link shown once, read-only, scrubbed: never chats, notes or costs', async (t) => {
  const { app, pid, handler } = setup(t);
  const made = createProjectShare(app, pid, { title: 'Garden progress', expires: '7d' });
  assert.match(made.token, /^[A-Za-z0-9_-]{43}$/, '32 random bytes');
  const stored = JSON.stringify(app.store.db.prepare('SELECT * FROM project_shares').all());
  assert.equal(stored.includes(made.token), false, 'only a hash of the token is kept');
  const { call } = await serve(t, handler);
  const r = await call(`/pp/${made.token}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /A small site for the garden club/);
  assert.match(r.text, /Pick the domain/, 'what is done');
  for (const secret of ['PRIVATE-CHAT-LINE', '4411', 'PRIVATE-NOTE', 'Secret plans', '$']) assert.equal(r.text.includes(secret), false, `never shows ${secret}`);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(r.headers.get('x-frame-options'), 'the page itself is not framed');
  assert.equal(openProjectShare(app, made.token, { count: false })!.views, 1, 'views are counted');
});

test('T208F share page refusals: wrong, expired, revoked, archived project, member and demo servers, sharing off, other methods', async (t) => {
  const { app, pid, clock, handler } = setup(t);
  const { call } = await serve(t, handler);
  assert.equal((await call('/pp/not-a-token')).status, 404);
  assert.equal((await call(`/pp/${'A'.repeat(43)}`)).status, 404);
  const short = createProjectShare(app, pid, { expires: '1h' });
  assert.equal((await call(`/pp/${short.token}`)).status, 200);
  clock.now = new Date(NOW.getTime() + 3600_001);
  assert.equal((await call(`/pp/${short.token}`)).status, 404, 'expired');
  clock.now = new Date(NOW);
  const gone = createProjectShare(app, pid, {});
  assert.equal(revokeProjectShare(app, pid, gone.id), true);
  assert.equal((await call(`/pp/${gone.token}`)).status, 404, 'revoked by the owner');
  const live = createProjectShare(app, pid, {});
  assert.equal((await call(`/pp/${live.token}/extra`)).status, 404);
  assert.equal((await call(`/pp/${live.token}`, { method: 'PUT' })).status, 405);
  app.planner!.updateProject(pid, { status: 'archived' });
  assert.equal((await call(`/pp/${live.token}`)).status, 404, 'an archived project shows nothing');
  app.planner!.updateProject(pid, { status: 'active' });
  setPrivateLocal(true);
  try {
    assert.equal((await call(`/pp/${live.token}`)).status, 404, 'private local mode: nothing leaves');
    assert.throws(() => createProjectShare(app, pid, {}), /Private local mode/);
  } finally {
    setPrivateLocal(false);
  }
  assert.throws(() => createProjectShare(app, pid, { expires: '1y' }), /Pick an expiry/);
  for (const opts of [{ member: true }, { demo: true }]) {
    const other = createProjectPublic({ opts: opts as never, app, ownerLang: () => 'en' });
    const s = await serve(t, other);
    assert.equal((await s.call(`/pp/${live.token}`)).status, 404, JSON.stringify(opts));
  }
});

test('T208F share page: wrong tokens from one address are rate limited', async (t) => {
  const { app, pid, handler } = setup(t);
  const live = createProjectShare(app, pid, {});
  const { call } = await serve(t, handler);
  for (let i = 0; i < 20; i++) assert.equal((await call(`/pp/wrong-${i}`)).status, 404);
  assert.equal((await call(`/pp/${live.token}`)).status, 429, 'even a right token waits after 20 wrong ones');
});

test('T208F sign-off: a reader approves or asks for changes; the comment becomes a card; cross-origin, too fast and the honeypot are refused', async (t) => {
  const { app, pid, handler, pushes } = setup(t);
  const live = createProjectShare(app, pid, {});
  assert.throws(() => createSignoff(app, pid, { shareId: 'nope', title: 'x', kind: 'text', body: 'y' }), /live links/);
  assert.throws(() => createSignoff(app, pid, { shareId: live.id, title: 'Home page', kind: 'link', url: 'javascript:alert(1)' }), /http/);
  assert.throws(() => createSignoff(app, pid, { shareId: live.id, title: 'Home page', kind: 'file', path: '../etc/passwd' }), /no workspace/);
  const so = createSignoff(app, pid, { shareId: live.id, title: 'The new home page', kind: 'link', url: 'https://example.com/preview' });
  const { call, host } = await serve(t, handler);
  const page = await call(`/pp/${live.token}`);
  assert.match(page.text, /The new home page/);
  assert.match(page.text, /Waiting for your sign-off/);
  const scope = `pp:${live.id}`;
  const post = (o: Record<string, string>, origin?: string) => call(`/pp/${live.token}`, { ...form(o), headers: { 'content-type': 'application/x-www-form-urlencoded', ...(origin ? { origin } : {}) } });
  assert.equal((await post({ a: 'comment', s: String(so.id), text: 'Hi', t: oldStamp(scope) }, 'https://evil.example')).status, 403, 'cross-origin');
  assert.equal((await post({ a: 'comment', s: String(so.id), text: 'Too fast', t: formStamp(scope) })).status, 303);
  assert.equal((await post({ a: 'comment', s: String(so.id), text: 'Bot', website: 'x', t: oldStamp(scope) })).status, 303);
  assert.equal((await post({ a: 'comment', s: String(so.id), text: 'Forged', t: '123.abc' })).status, 303);
  assert.equal(signoffsOf(app, pid)[0]!.comments.length, 0, 'none of those was kept');
  const ok = await post({ a: 'comment', s: String(so.id), name: 'Sam', text: 'Make the logo bigger', verdict: 'changes', t: oldStamp(scope) }, `http://${host}`);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), `/pp/${live.token}?sent=1`);
  const s = signoffsOf(app, pid)[0]!;
  assert.deepEqual([s.status, s.decidedBy, s.comments[0]!.text], ['changes', 'Sam', 'Make the logo bigger']);
  assert.ok(s.comments[0]!.cardId, 'a card on the board');
  assert.ok(pushes.includes('A sign-off was answered'));
  assert.equal((await post({ a: 'comment', s: '9999', text: 'x', t: oldStamp(scope) })).status, 404);
  assert.equal((await post({ a: 'other', t: oldStamp(scope) })).status, 400);
  // Revoking the link closes its sign-offs.
  revokeProjectShare(app, pid, live.id);
  assert.ok(signoffsOf(app, pid)[0]!.closedAt);
});

test('T208F share page: a visitor answers only the questions the owner picked; posts are rate limited', async (t) => {
  const { app, pid, handler } = setup(t);
  const q1 = addBriefItem(app, pid, 'questions', { text: 'Which colour for the header?' }, 'owner');
  const q2 = addBriefItem(app, pid, 'questions', { text: 'A private question' }, 'owner');
  const live = createProjectShare(app, pid, { options: { questions: [q1.id] } });
  const { call } = await serve(t, handler);
  const page = await call(`/pp/${live.token}`);
  assert.match(page.text, /Which colour for the header/);
  assert.equal(page.text.includes('A private question'), false);
  const scope = `pp:${live.id}`;
  assert.equal((await call(`/pp/${live.token}`, form({ a: 'answer', q: q2.id, text: 'Sneaky', t: oldStamp(scope) }))).status, 400, 'a question not on the page');
  assert.equal((await call(`/pp/${live.token}`, form({ a: 'answer', q: q1.id, name: 'Sam', text: 'Green', t: oldStamp(scope) }))).status, 303);
  const fb = listFeedback(app, pid);
  assert.equal(fb.length, 1);
  assert.equal(fb[0]!.source, 'page');
  assert.match(fb[0]!.text, /Green/);
  for (let i = 0; i < 6; i++) await call(`/pp/${live.token}`, form({ a: 'answer', q: q1.id, text: `x${i}`, t: oldStamp(scope) }));
  assert.equal((await call(`/pp/${live.token}`, form({ a: 'answer', q: q1.id, text: 'one more', t: oldStamp(scope) }))).status, 429, '8 posts in 10 minutes at most');
});

test('T208F feedback form: off until turned on, frameable, JSON with CORS, spam dropped, closed when off or expired, daily cap', async (t) => {
  const { app, pid, clock, handler } = setup(t);
  const { call } = await serve(t, handler);
  assert.equal(formState(app, pid).on, false, 'off until turned on');
  assert.equal((await call(`/fb/${'B'.repeat(43)}`)).status, 404);
  const on = turnOnForm(app, pid, { expires: '30d' });
  const page = await call(`/fb/${on.token}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors \*/);
  assert.equal(page.headers.get('x-frame-options'), null, 'it may sit inside the project site');
  assert.equal(page.text.includes('<script'), false);
  const pre = await call(`/fb/${on.token}`, { method: 'OPTIONS' });
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-origin')], [204, '*']);
  const scope = `fb:${pid}`;
  assert.equal((await call(`/fb/${on.token}`, form({ kind: 'bug', text: 'The menu is broken on my phone', contact: 'sam@example.test', t: oldStamp(scope) }))).status, 200);
  assert.equal((await call(`/fb/${on.token}`, form({ kind: 'bug', text: 'bot', website: 'spam', t: oldStamp(scope) }))).status, 200);
  assert.equal((await call(`/fb/${on.token}`, form({ kind: 'bug', text: 'too fast', t: formStamp(scope) }))).status, 200);
  assert.equal((await call(`/fb/${on.token}`, form({ text: 'buy http://a http://b http://c http://d', t: oldStamp(scope) }))).status, 200);
  const j = await call(`/fb/${on.token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://garden.example' }, body: JSON.stringify({ kind: 'request', text: 'Please add a calendar', page: '/events' }) });
  assert.deepEqual([j.status, j.headers.get('access-control-allow-origin')], [201, '*']);
  const items = listFeedback(app, pid);
  assert.deepEqual(items.map((x) => [x.source, x.kind]).sort(), [['api', 'request'], ['form', 'bug']], 'the bot, the hurried and the spam left nothing');
  assert.equal(items.find((x) => x.source === 'form')!.contact, 'sam@example.test');
  // A new link stops the old one; off is off; an expired form is closed.
  const again = turnOnForm(app, pid, {});
  assert.equal((await call(`/fb/${on.token}`)).status, 404);
  turnOffForm(app, pid);
  assert.match((await call(`/fb/${again.token}`)).text, /closed/);
  const third = turnOnForm(app, pid, { expires: '30d' });
  clock.now = new Date(NOW.getTime() + 31 * 86_400_000);
  assert.equal((await call(`/fb/${third.token}`)).status, 404);
  clock.now = new Date(NOW);
  // The day's cap.
  for (let i = listFeedback(app, pid).length; i < DAILY_CAP + 5; i++) {
    try {
      addFeedback(app, pid, { source: 'form', text: `report ${i}` });
    } catch (err) {
      assert.match((err as Error).message, /today/);
      assert.equal((err as { status?: number }).status, 429);
      return;
    }
  }
  assert.fail('the daily cap never stopped it');
});

test('T208F site preview: a short-lived token, no path escapes, refused on member servers', async (t) => {
  const { app, pid, handler } = setup(t);
  buildSite(app, pid);
  const pv = sitePreview(app, pid);
  const { call } = await serve(t, handler);
  const ok = await call(`/sp/${pv.token}/index.html`);
  assert.equal(ok.status, 200);
  assert.match(ok.text, /A small site for the garden club/);
  assert.equal(ok.text.includes('PRIVATE-CHAT-LINE'), false);
  assert.equal((await call(`/sp/${pv.token}/%2e%2e%2fproject-ease.json`)).status, 404, 'an escaped ../ stays inside');
  assert.equal((await call(`/sp/${pv.token}/..%5c..%5cproject-ease.json`)).status, 404);
  assert.equal((await call(`/sp/wrong/index.html`)).status, 404);
  assert.equal((await call(`/sp/${pv.token}/index.html`, { method: 'POST', body: 'x' })).status, 405);
  const member = createProjectPublic({ opts: { member: true } as never, app, ownerLang: () => 'en' });
  assert.equal((await (await serve(t, member)).call(`/sp/${pv.token}/index.html`)).status, 404);
});
