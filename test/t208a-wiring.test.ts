// T208 A: the intent helpers' routes (owner allowed; household members and the demo refused), the same
// routes through the real server, a real chat turn (restate before big work keeps her to read-only tools
// and posts the card; a request against the brief's "Not doing" puts the drift note in her prompt), the
// feature and settings, her tools in main.ts and the web wiring. Invented owner: Alex.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { FEATURES, featureSettingsPatch, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { addBriefItem, getBrief, updateBrief } from '../src/project-brief.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createIntentRoutes } from '../src/routes/intent.ts';
import { createSaraServer } from '../src/server.ts';
import { createIntentTools } from '../src/tools/intent.ts';
import { addOffer } from '../src/intent/offers.ts';
import { postIntentNotice } from '../src/intent/core.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { call as toolCall, listen, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';
const CLOUD: ProviderConfig = { id: 'c', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example', defaultModel: 'cloud-m' };

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ providers: [CLOUD], defaultProviderId: CLOUD.id, defaultModel: CLOUD.defaultModel, timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden planner')!;
  return { app, dir, pid };
}

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createIntentRoutes({ app, opts, active: new Map() } as unknown as RouteCtx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, type, csp: r.headers.get('content-security-policy'), json: (type.includes('json') ? await r.json().catch(() => null) : await r.text()) as any };
  };
}

async function drain(gen: AsyncGenerator<ChatEvent>, app: TestApp): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const ev of gen) {
    out.push(ev);
    if (ev.type === 'approval') app.approvals.decide(ev.approvalId, true);
  }
  return out;
}

test('T208a routes: start a project, the page panels, Shape it, cards, the check-in, suggestions, the one-page brief, the queue; bad input 400, unknown 404', async (t) => {
  const { app } = setup(t);
  const call = await serve(t, app);
  const made = await call('/intent/start', 'POST', { name: 'Seed swap', kind: 'web', idea: 'A page where neighbours swap seeds' });
  assert.equal(made.status, 201);
  const pid = made.json.projectId as number;
  assert.equal(made.json.firstStep, 'build');
  assert.equal(made.json.shape.status, 'active');
  assert.equal(app.store.getConversation(made.json.conversationId)?.projectId, pid, 'the chat is in the new project');
  assert.deepEqual([getBrief(app, pid).kind, getBrief(app, pid).goal], ['web', 'A page where neighbours swap seeds']);
  assert.equal((await call('/intent/start', 'POST', { name: 'Seed swap', kind: 'web' })).status, 400, 'the same name twice');
  assert.equal((await call('/intent/start', 'POST', { name: 'X', kind: 'novel' })).status, 400);

  const page = await call(`/intent/${pid}`);
  assert.equal(page.status, 200);
  assert.deepEqual([page.json.shape.status, page.json.firstStep, page.json.checkin.due, page.json.formats], ['active', 'build', false, ['md', 'html', 'docx', 'pdf']]);
  assert.equal(page.json.settings.restateWords, 60);

  // Shape it: start again resumes the same chat; stop; a bad action.
  const again = await call(`/intent/${pid}/shape`, 'POST', { action: 'start' });
  assert.deepEqual([again.json.conversationId, again.json.resumed], [made.json.conversationId, true]);
  assert.equal((await call(`/intent/${pid}/shape`, 'POST', { action: 'stop' })).json.shape.status, 'stopped');
  assert.equal((await call(`/intent/${pid}/shape`, 'POST', { action: 'dance' })).status, 400);

  // A card's answer is kept on the card; the check-in card records the check-in.
  const conv = made.json.conversationId as string;
  const cardId = postIntentNotice(app, conv, 'restate', { kind: 'restate', projectId: pid, understood: 'A swap page', will: ['Sign-up form'], wont: [] });
  assert.equal((await call(`/intent/cards/${cardId}`, 'POST', { answer: 'maybe' })).status, 400);
  assert.equal((await call(`/intent/cards/${cardId}`, 'POST', { answer: 'ok' })).json.status, 'ok');
  assert.equal((app.store.messageById(cardId)?.meta?.intent as { status: string }).status, 'ok');
  const qcardId = postIntentNotice(app, conv, 'q', { kind: 'questions', projectId: pid, ids: [] });
  assert.equal((await call(`/intent/cards/${qcardId}`, 'POST', { answer: 'ok' })).status, 400, 'a questions card takes no answer');
  assert.equal((await call('/intent/cards/999999', 'POST', { answer: 'ok' })).status, 404);

  // The check-in: asked, then kept.
  assert.equal((await call(`/intent/${pid}/checkin`, 'POST', { outcome: 'ask' })).json.due, true);
  const q = await call('/intent/queue');
  assert.deepEqual(q.json.checkins.map((c: { projectId: number; reason: string }) => [c.projectId, c.reason]), [[pid, 'asked']]);
  assert.equal((await call(`/intent/${pid}/checkin`, 'POST', { outcome: 'keep' })).json.due, false);
  assert.equal((await call(`/intent/${pid}/checkin`, 'POST', { outcome: 'later' })).status, 400);

  // Suggestions: take and dismiss; a word without meaning is refused.
  const dec = addOffer(app, pid, conv, 'decision', { what: 'Use SQLite', why: 'small' })!;
  const word = addOffer(app, pid, conv, 'glossary', { term: 'Seed card', meaning: '' })!;
  assert.deepEqual((await call(`/intent/offers?ids=${dec.id},${word.id}`)).json.offers.map((o: { id: number }) => o.id), [dec.id, word.id]);
  assert.equal((await call(`/intent/offers/${word.id}/take`, 'POST', {})).status, 400);
  assert.equal((await call(`/intent/offers/${word.id}/take`, 'POST', { meaning: 'One listing of seeds' })).json.offer.status, 'taken');
  assert.equal((await call(`/intent/offers/${dec.id}/dismiss`, 'POST', {})).json.offer.status, 'dismissed');
  assert.deepEqual(getBrief(app, pid).glossary.map((g) => [g.term, g.meaning]), [['Seed card', 'One listing of seeds']]);
  assert.equal(getBrief(app, pid).decisions.length, 0);

  // Open questions across projects, blocking first.
  addBriefItem(app, pid, 'questions', { text: 'Which city?' }, 'her');
  addBriefItem(app, pid, 'questions', { text: 'Free or paid?', blocking: true }, 'her');
  assert.deepEqual((await call('/intent/queue')).json.questions.map((x: { text: string }) => x.text), ['Free or paid?', 'Which city?']);

  // The one-page brief: HTML inline with its own CSP, the others as files.
  const html = await call(`/intent/${pid}/brief.html`);
  assert.equal(html.status, 200);
  assert.match(html.type, /text\/html/);
  assert.match(html.csp ?? '', /style-src 'sha256-/);
  assert.match(html.json, /Seed swap/);
  const md = await call(`/intent/${pid}/brief.md`);
  assert.match(md.json, /A page where neighbours swap seeds/);
  assert.equal((await call(`/intent/${pid}/brief.exe`)).status, 404);
  assert.equal((await call('/intent/99999')).status, 404);
  assert.equal((await call('/intent/x1')).status, 400);
  // "Plan it" with no planner hooked in: open the brief.
  assert.deepEqual((await call(`/intent/${pid}/plan`, 'POST', {})).json, { planned: false, open: 'brief' });
  // Brainstorm: a chat of another project is refused; too little talk says so.
  const other = app.store.createConversation({ title: 'Other' });
  assert.equal((await call(`/intent/${pid}/brainstorm`, 'POST', { conversationId: other.id })).status, 404);
  assert.match((await call(`/intent/${pid}/brainstorm`, 'POST', { conversationId: conv })).json.reason, /too little talk/);
  assert.equal((await call('/elsewhere')).json.error, 'next');
});

test('T208a routes: a household member and the demo are refused (ownerOnly) on every route, and nothing changes', async (t) => {
  const { app, pid } = setup(t);
  updateBrief(app, pid, { goal: 'Plan the beds' }, 'owner');
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, o);
    for (const [path, method, body] of [
      ['/intent/queue', 'GET'],
      ['/intent/start', 'POST', { name: 'Theirs', kind: 'web' }],
      ['/intent/offers?ids=1', 'GET'],
      ['/intent/offers/1/take', 'POST', {}],
      ['/intent/cards/1', 'POST', { answer: 'ok' }],
      [`/intent/${pid}`, 'GET'],
      [`/intent/${pid}/brief.html`, 'GET'],
      [`/intent/${pid}/shape`, 'POST', { action: 'start' }],
      [`/intent/${pid}/plan`, 'POST', {}],
      [`/intent/${pid}/checkin`, 'POST', { outcome: 'ask' }],
      [`/intent/${pid}/brainstorm`, 'POST', { conversationId: 'x' }],
    ] as const) {
      const r = await other(path, method, body);
      assert.equal(r.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(r.json.ownerOnly, true);
    }
  }
  assert.equal(app.planner!.projects().filter((p) => p.name === 'Theirs').length, 0);
  assert.equal(getBrief(app, pid).goal, 'Plan the beds');
});

test('T208a through the real server: /api/intent answers the owner; signed out refused; settings through /api/settings', async (t) => {
  const { app, dir, pid } = setup(t);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.77.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  assert.equal((await fetch(`${base}/api/intent/${pid}`, { headers: h })).status, 200);
  assert.equal((await fetch(`${base}/api/intent/${pid}`)).status, 401);
  const put = await fetch(`${base}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ intent: { restateWords: 25, drift: false } }) });
  assert.equal(put.status, 200);
  const s = (await (await fetch(`${base}/api/settings`, { headers: h })).json()) as { intent: Record<string, unknown> };
  assert.deepEqual(s.intent, { restateWords: 25, checkinDays: 14, drift: false, decisions: true, brainstorm: true });
  assert.equal((await fetch(`${base}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ intent: { restateWords: 33 } }) })).status, 400);
});

test('T208a in a real turn: a big request restates first (read-only tools, the card under the reply); a request against "Not doing" brings the drift note', async (t) => {
  const { app, pid } = setup(t);
  for (const x of createIntentTools(() => app)) app.tools.add(x);
  updateBrief(app, pid, { kind: 'web', goal: 'Plan garden beds', notDoing: ['No user logins'] }, 'owner');
  const conv = app.store.createConversation({ title: 'Garden', projectId: pid });

  const big = 'Please build the whole planner now: a bed editor, a plant list, a watering calendar, a frost date lookup, and a printable plan for each bed, plus a page for seed orders and a simple export, so I can use it this spring.';
  app.script.push([toolCall('r1', 'restate', { understood: 'A garden planner with beds, plants and watering', will: ['Bed editor', 'Plant list'], wont: ['Logins'] })], text('Does that match what you want?'));
  await drain(runTurn(app, conv.id, big), app);
  const first = app.requests.at(-2)!;
  const names = (first.tools ?? []).map((x) => x.name);
  assert.ok(names.includes('restate'), 'restate is offered');
  for (const n of ['shape_it', 'check_in', 'brainstorm_to_brief']) assert.ok(!names.includes(n), `${n} changes things: not offered while restating`);
  const sys = JSON.stringify(first.messages.filter((m) => m.role === 'system'));
  assert.match(sys, /restate/i);
  const notices = app.store.messages(conv.id).filter((m) => m.role === 'notice' && m.content.startsWith('intent:'));
  assert.equal(notices.length, 1);
  assert.equal((notices[0]!.meta?.intent as { kind: string }).kind, 'restate');

  // A short request against "Not doing": the drift note (the model's check or the words alone).
  app.script.push(text('{"conflict": true, "field": "notDoing", "line": "No user logins", "why": "Logins were left out."}'), text('That goes against the brief. Change it?'));
  await drain(runTurn(app, conv.id, 'Can you add user logins with Google?'), app);
  const all = JSON.stringify(app.requests.slice(-2).map((r) => r.messages));
  assert.match(all, /against the brief's \\?"Not doing\\?"/);
  assert.match(all, /No user logins/);
});

test('T208a wiring: the feature, her tools (owner only), the turn hooks, the call hook, the routes hand-over and the web', () => {
  const f = FEATURES.find((x) => x.id === 'intent')!;
  assert.equal(f.task, 'T208');
  assert.deepEqual(f.routes?.families, ['intent']);
  assert.deepEqual(f.ownerSettings, ['intent']);
  for (const n of ['shape_it', 'restate', 'check_in', 'brainstorm_to_brief', 'brief_page']) assert.ok(featureTools().includes(n), n);
  assert.deepEqual(featureSettingsPatch({ intent: { checkinDays: 7 } }, { providers: [] }), { intent: { restateWords: 60, checkinDays: 7, drift: true, decisions: true, brainstorm: true } });
  assert.throws(() => featureSettingsPatch({ intent: { checkinDays: 3 } }, { providers: [] }), (e: unknown) => e instanceof HttpError && e.status === 400);
  const src = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src('src/main.ts'), /if \(!isMember && !isDemo\) for \(const t of createIntentTools\(\(\) => app\)\) tools\.add\(t\);/);
  assert.match(src('src/main.ts'), /if \(!isMember && !isDemo\) startIntent\(app\);/);
  assert.match(src('src/chat.ts'), /const intent = intentTurn\(app, conv, opts, text\);/);
  assert.match(src('src/chat.ts'), /intentAfterTurn\(app, conversationId, \{ userText, replyId \}\)/);
  assert.match(src('src/turn-sections.ts'), /\.\.\.intentPins\(app, conv, opts, text\)/);
  assert.match(src('src/routes/live.ts'), /afterProjectCall\(app, conv\.id, callFrom\)/);
  assert.match(src('src/routes/planner.ts'), /dropIntent\(app, id\);/);
  const html = src('web/index.html');
  for (const id of ['td-intent', 'intent-settings', 'intent-restate', 'intent-checkin', 'intent-drift', 'intent-decisions', 'intent-brainstorm']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<link rel="stylesheet" href="\/intent\.css">/);
  const app = src('web/app.js');
  assert.match(app, /m\.kind === 'intent'\) \{\n\s+\/\/[^\n]*\n\s+els\.push\(intentNoticeCard\(m\)\);/);
  assert.match(app, /content\.startsWith\('intent:'\)\) append\(intentNoticeCard\(/);
  assert.match(app, /renderIntent: \(head\) => void intentRenderTile\(head\),/);
  assert.match(app, /\$\('#new-project'\)\.addEventListener\('click', \(\) => \(isMember\(\) \|\| document\.body\.classList\.contains\('demo'\) \? openProjectDialog\(null\) : intentOpenStart\(\)\)\);/);
  assert.match(src('web/project-home.js'), /void mountIntentPanels\(box, p\);/);
  assert.match(src('web/today.js'), /\{ id: 'td-intent', section: 'work', sizes: \['S', 'M'\], size: 'M', ownerOnly: true \}/);
  assert.match(src('src/today-layout.ts'), /\{ id: 'td-intent', section: 'work', sizes: \['S', 'M'\], size: 'M', ownerOnly: true \}/);
  const js = src('web/intent.js');
  for (const fn of ['intentNotice', 'mountIntentPanels', 'openStartProject', 'renderIntentTile', 'loadIntentSettings', 'initIntent']) assert.match(js, new RegExp(`^export (?:async )?function ${fn}\\(`, 'm'), fn);
  assert.doesNotMatch(js, /style="|setAttribute\('style'|\.style\.(?:display|color|width|height|margin|padding|cssText)/, 'no inline style');
  assert.doesNotMatch(js, /innerHTML/, 'text only');
  // Group B hooks in here (src/intent/start.ts).
  assert.match(src('src/intent/start.ts'), /export const startProjectFlow = \{/);
});
