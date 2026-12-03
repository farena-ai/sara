// T208 F: the owner's routes (src/routes/project-ease.ts: owner allowed, household members and the demo
// refused), the feedback inbox and its sorting (43), the weekly report and sending it only after the
// owner's OK (46), the project website (42), the Waiting on you rows (52) and her tools.
// Behaviour with fakes; the invented owner is Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { addBriefItem, updateBrief } from '../src/project-brief.ts';
import { addFeedback, importGithubIssues, listFeedback, triage } from '../src/project-feedback.ts';
import { reportText, weekFacts } from '../src/project-report.ts';
import { buildSite, markdownHtml } from '../src/project-site.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createProjectEaseRoutes } from '../src/routes/project-ease.ts';
import { createProjectEaseTools, PROJECT_EASE_TOOLS } from '../src/tools/project-ease.ts';
import { waitingList } from '../src/waiting.ts';
import { listProjectShares } from '../src/project-share.ts';
import { listAsks } from '../src/project-asks.ts';
import type { AddressInfo } from 'node:net';
import { OwnerAuth } from '../src/auth.ts';
import { createSaraServer } from '../src/server.ts';
import { createProjectShare } from '../src/project-share.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  (app as { push?: unknown }).push = { notifyOwner: async () => {} };
  const stops: AbortController[] = [];
  t.after(() => {
    for (const s of stops) s.abort();
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden site')!;
  return { app, pid, dir, stops };
}

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, stops: AbortController[], opts: { member?: boolean; demo?: boolean } = {}) {
  const asked: { name: string; summary: string; run: () => Promise<string> }[] = [];
  const requestApproval = (convId: string, name: string, summary: string, _args: unknown, run: () => Promise<string>) => {
    const c = new AbortController();
    stops.push(c);
    app.approvals.request(convId, c.signal);
    asked.push({ name, summary, run });
  };
  const handler = createProjectEaseRoutes({ app, opts, active: new Map(), requestApproval } as unknown as RouteCtx);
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
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  return { call, asked };
}

test('T208F routes: household members and the demo are refused everything; unknown ids are 404/400', async (t) => {
  const { app, pid, stops } = setup(t);
  for (const opts of [{ member: true }, { demo: true }]) {
    const { call } = await serve(t, app, stops, opts);
    for (const [path, method, body] of [[`/project-ease/${pid}`, 'GET'], ['/project-ease/health', 'GET'], [`/project-ease/${pid}/shares`, 'POST', {}], [`/project-ease/${pid}/feedback/form`, 'POST', {}], ['/asks', 'GET'], [`/project-ease/${pid}/budget`, 'PUT', { tokens: 5 }]] as const) {
      const r = await call(path, method, body);
      assert.equal(r.status, 403, `${JSON.stringify(opts)} ${method} ${path}`);
      assert.equal(r.json.ownerOnly, true);
    }
  }
  const { call } = await serve(t, app, stops);
  assert.equal((await call('/project-ease/999')).status, 404);
  assert.equal((await call('/project-ease/abc')).status, 400);
  assert.equal((await call(`/project-ease/${pid}/nothing`)).status, 404);
});

test('T208F routes: the owner sees the home part, sets view and budget, makes and stops a share link, sign-off, feedback form', async (t) => {
  const { app, pid, stops } = setup(t);
  const { call } = await serve(t, app, stops);
  const home = await call(`/project-ease/${pid}`);
  assert.equal(home.status, 200);
  assert.deepEqual([home.json.view, home.json.budget.level, home.json.health.level, home.json.now.working, home.json.feedback.form.on], ['expert', 'none', 'new', false, false]);
  assert.deepEqual((await call(`/project-ease/${pid}/view`, 'PUT', { view: 'simple' })).json, { view: 'simple', own: true });
  assert.equal((await call(`/project-ease/${pid}/view`)).json.view, 'simple');
  assert.equal((await call(`/project-ease/${pid}/view`, 'PUT', { view: 'odd' })).status, 400);
  assert.equal((await call(`/project-ease/${pid}/budget`, 'PUT', { hours: 10, period: 'week' })).json.budget.hours, 10);
  assert.equal((await call(`/project-ease/${pid}/budget/more`, 'POST', {})).json.extra, 25);
  assert.equal((await call(`/project-ease/${pid}/budget`, 'DELETE')).json.budget, null);
  assert.equal((await call(`/project-ease/${pid}/budget/more`, 'POST', {})).status, 400, 'no budget, nothing to add');
  // Defaults.
  assert.deepEqual((await call('/project-ease/settings', 'PUT', { atLimit: 'stop' })).json, { view: 'expert', atLimit: 'stop', reportLang: 'en', followsApp: true }); // T209 D: projects follow the app-wide level
  assert.equal((await call('/project-ease/settings', 'PUT', { view: 'x' })).status, 400);
  // Share link: shown once, then only its id.
  const q = addBriefItem(app, pid, 'questions', { text: 'Which colour?' }, 'owner');
  const pv = await call(`/project-ease/${pid}/shares/preview`, 'POST', { title: 'Progress', options: { questions: [q.id, 'q99'] } });
  assert.deepEqual(pv.json.page.questions.map((x: { id: string }) => x.id), [q.id]);
  const made = await call(`/project-ease/${pid}/shares`, 'POST', { title: 'Progress', expires: '1d' });
  assert.equal(made.status, 201);
  assert.match(made.json.link, /\/pp\/[A-Za-z0-9_-]{43}$/);
  assert.equal(made.json.share.token, undefined);
  const list = await call(`/project-ease/${pid}/shares`);
  assert.equal(JSON.stringify(list.json).includes(made.json.link.split('/pp/')[1]), false, 'the token is never listed');
  assert.deepEqual(list.json.questions.map((x: { id: string }) => x.id), [q.id]);
  const so = await call(`/project-ease/${pid}/signoffs`, 'POST', { shareId: made.json.share.id, title: 'Home page', kind: 'text', body: 'The new home page text' });
  assert.equal(so.status, 201);
  assert.equal((await call(`/project-ease/${pid}/signoffs/${so.json.signoff.id}`, 'PATCH', { close: true })).json.signoff.closedAt, NOW);
  assert.equal((await call(`/project-ease/${pid}/shares/${made.json.share.id}`, 'DELETE')).status, 200);
  assert.equal((await call(`/project-ease/${pid}/shares/${made.json.share.id}`, 'DELETE')).status, 404);
  assert.equal(listProjectShares(app, pid).length, 0);
  // Feedback form: on (link once), auto cards, off.
  const on = await call(`/project-ease/${pid}/feedback/form`, 'POST', { expires: '90d' });
  assert.equal(on.status, 201);
  assert.match(on.json.link, /\/fb\/[A-Za-z0-9_-]{43}$/);
  assert.equal((await call(`/project-ease/${pid}/feedback/form`, 'PUT', { autoCards: true })).json.form.autoCards, true);
  assert.equal((await call(`/project-ease/${pid}/feedback/form`, 'DELETE')).json.form.on, false);
  assert.equal((await call(`/project-ease/${pid}/feedback/form`, 'POST', { expires: '5y' })).status, 400);
});

test('T208F feedback: sorted against the brief (not doing, duplicates, urgency), to the board on the owner’s word, GitHub issues once', async (t) => {
  const { app, pid, stops } = setup(t);
  updateBrief(app, pid, { goal: 'A site for the garden club', notDoing: ['An online shop for seeds'], mustHave: ['An events calendar'] }, 'owner');
  const shop = triage(app, pid, 'Please add an online shop to buy seeds');
  assert.equal(shop.suggest, 'decline');
  assert.ok(shop.matches.some((m) => m.list === 'notDoing'));
  const crash = triage(app, pid, 'The page crashes and nothing works, urgent');
  assert.deepEqual([crash.kind, crash.urgency, crash.suggest], ['bug', 'high', 'card']);
  const first = addFeedback(app, pid, { source: 'form', text: 'The events calendar does not show March' });
  const dup = addFeedback(app, pid, { source: 'form', text: 'Events calendar does not show March!' });
  assert.equal(dup.triage.duplicateOf, first.id);
  assert.equal(dup.triage.suggest, 'merge');
  assert.throws(() => addFeedback(app, pid, { source: 'form', text: '   ' }), /Write/);
  // A secret pasted by a visitor is scrubbed before it is kept.
  const leak = addFeedback(app, pid, { source: 'form', text: 'my key is sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijkl' });
  assert.equal(leak.text.includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'), false);
  const { call } = await serve(t, app, stops);
  const carded = await call(`/project-ease/${pid}/feedback/${first.id}/card`, 'POST', {});
  assert.equal(carded.json.item.status, 'carded');
  assert.ok(carded.json.item.cardId);
  assert.equal((await call(`/project-ease/${pid}/feedback/${first.id}/card`, 'POST', {})).json.item.cardId, carded.json.item.cardId, 'one card, however often');
  assert.equal((await call(`/project-ease/${pid}/feedback/${dup.id}/dismiss`, 'POST', {})).json.item.status, 'dismissed');
  assert.equal((await call(`/project-ease/${pid}/feedback?status=new`)).json.items.length, 1, 'the pasted key one');
  // GitHub issues she already read (planner tasks of the GitHub project).
  assert.throws(() => importGithubIssues(app, pid), /GitHub repository/);
  app.planner!.addTask({ title: 'GitHub alex/garden#12: Menu broken on phones', project: 'GitHub' });
  app.planner!.addTask({ title: 'GitHub other/repo#3: Not ours', project: 'GitHub' });
  assert.deepEqual(importGithubIssues(app, pid, 'alex/garden'), { added: 1, repo: 'alex/garden' });
  assert.deepEqual(importGithubIssues(app, pid, 'alex/garden'), { added: 0, repo: 'alex/garden' }, 'once each');
  assert.equal(listFeedback(app, pid).find((x) => x.source === 'github')!.ref, 'gh:alex/garden#12');
});

test('T208F weekly report: from what happened; a client never sees commits, costs or open questions; sent only after the owner’s OK', async (t) => {
  const { app, pid, stops } = setup(t);
  updateBrief(app, pid, { goal: 'A site for the garden club' }, 'owner');
  addBriefItem(app, pid, 'questions', { text: 'Which host?' }, 'her');
  addBriefItem(app, pid, 'decisions', { what: 'Static pages only', why: 'Cheap to host' }, 'owner');
  const done = app.planner!.addTask({ title: 'Make the home page', project: 'Garden site' });
  app.planner!.updateTask(done.id, { status: 'done' } as never);
  const git = async () => ({ branch: 'main', branches: [], commits: [{ sha: 'abc1234', subject: 'Add the header', at: '2026-12-02T10:00:00Z' }], dirty: 0 }) as never;
  const f = await weekFacts(app, pid, undefined, { git });
  assert.deepEqual(f.done, ['Make the home page']);
  const me = reportText(f, 'me', 'Alex');
  const client = reportText({ ...f, commits: ['abc1234 Add the header'], budget: '$40 of $100' }, 'client', 'Alex');
  assert.match(me, /Which host/);
  assert.match(client, /Make the home page/);
  assert.match(client, /Static pages only/);
  for (const hidden of ['abc1234', '$40', 'Which host']) assert.equal(client.includes(hidden), false, `a client never sees ${hidden}`);
  assert.match(client, /Best regards,\nAlex/);
  const { call, asked } = await serve(t, app, stops);
  const made = await call(`/project-ease/${pid}/reports`, 'POST', { reader: 'boss' });
  assert.equal(made.status, 200);
  const rid = made.json.report.id;
  assert.equal((await call(`/project-ease/${pid}/reports`, 'POST', { reader: 'king' })).status, 400);
  assert.equal((await call(`/project-ease/${pid}/reports/${rid}`, 'PUT', { text: 'Edited by Alex' })).json.report.text, 'Edited by Alex');
  assert.equal((await call(`/project-ease/${pid}/reports/${rid}/send`, 'POST', { via: 'email', to: 'not-an-email' })).status, 400);
  assert.equal((await call(`/project-ease/${pid}/reports/${rid}/send`, 'POST', { via: 'telegram' })).status, 409, 'Telegram not connected');
  // Email: an approval card in the project's updates chat; nothing leaves before the OK.
  const sent: unknown[] = [];
  app.tools.add({ spec: { name: 'mail_send', description: 'x', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', run: async (args: unknown) => (sent.push(args), 'sent') } as never);
  const r = await call(`/project-ease/${pid}/reports/${rid}/send`, 'POST', { via: 'email', to: 'boss@example.com' });
  assert.equal(r.status, 200);
  assert.ok(r.json.approvalId);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.summary, /SEND the boss report/);
  assert.equal(sent.length, 0, 'nothing sent before the OK');
  assert.match(await asked[0]!.run(), /Sent the report/);
  assert.deepEqual(sent, [{ to: 'boss@example.com', subject: 'Garden site: status, week of 2026-11-30', body: 'Edited by Alex' }]);
  assert.equal((await call(`/project-ease/${pid}/reports/${rid}`, 'PUT', { text: 'Later' })).status, 409, 'a sent report stays as sent');
});

test('T208F website: made from the brief and README, never over a site folder she did not make; Markdown is escaped', async (t) => {
  const { app, pid, dir, stops } = setup(t);
  updateBrief(app, pid, { goal: 'A site for the <b>garden</b> club', mustHave: ['Events'] }, 'owner');
  const noWs = buildSite(app, pid);
  assert.equal(noWs.inWorkspace, false);
  assert.ok(noWs.files.includes('index.html'));
  const html = readFileSync(join(noWs.dir, 'index.html'), 'utf8');
  assert.match(html, /A site for the &lt;b&gt;garden&lt;\/b&gt; club/);
  assert.equal(/<script/i.test(html), false);
  assert.equal(/style=/.test(html), false);
  assert.equal(markdownHtml('[x](javascript:alert(1)) <img src=x onerror=1>').includes('javascript:'), false);
  assert.equal(markdownHtml('<img src=x onerror=1>').includes('<img'), false);
  // With a workspace: its site/ folder, but not over one of the owner's own.
  const ws = join(dir, 'workspaces', 'garden');
  mkdirSync(join(ws, 'docs'), { recursive: true });
  writeFileSync(join(ws, 'README.md'), '# Garden\n\nThe garden club site.\n');
  writeFileSync(join(ws, 'docs', 'setup.md'), '# Setup\n\nRun it.\n');
  app.planner!.updateProject(pid, { workspace: 'garden' });
  const made = buildSite(app, pid);
  assert.equal(made.inWorkspace, true);
  assert.ok(made.files.some((f) => f.startsWith('docs/')));
  assert.ok(existsSync(join(ws, 'site', 'index.html')));
  buildSite(app, pid); // hers: made again
  const other = app.planner!.projectId('Other site')!;
  mkdirSync(join(dir, 'workspaces', 'other', 'site'), { recursive: true });
  writeFileSync(join(dir, 'workspaces', 'other', 'site', 'index.html'), 'mine');
  app.planner!.updateProject(other, { workspace: 'other' });
  assert.throws(() => buildSite(app, other), /did not make/);
  assert.equal(readFileSync(join(dir, 'workspaces', 'other', 'site', 'index.html'), 'utf8'), 'mine');
  const { call } = await serve(t, app, stops);
  const pv = await call(`/project-ease/${pid}/site/preview`, 'POST', {});
  assert.match(pv.json.url, /^\/sp\/[A-Za-z0-9_-]+\/index\.html$/);
  assert.equal((await call(`/project-ease/${other}/site`, 'POST', {})).status, 409);
});

test('T208F Waiting on you: a project’s ask is a row answered on the row; /api/asks answers it', async (t) => {
  const { app, pid, stops } = setup(t);
  const q = addBriefItem(app, pid, 'questions', { text: 'Which colour for the header?', blocking: true }, 'her');
  const rows = (await waitingList(app, { asks: () => listAsks(app) })).filter((x) => x.source === 'project');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]!.urgent, rows[0]!.oneTap, rows[0]!.open.kind], [true, false, 'project']);
  assert.equal((await waitingList(app, { member: true, asks: () => listAsks(app) })).some((x) => x.source === 'project'), false, 'never in a member’s queue');
  const { call } = await serve(t, app, stops);
  const all = await call('/asks');
  assert.equal(all.json.items[0].id, `${pid}:${q.id}`);
  assert.equal((await call(`/asks/brief-question/${pid}:${q.id}`, 'POST', { action: 'answer', text: '' })).status, 400);
  const done = await call(`/asks/brief-question/${pid}:${q.id}`, 'POST', { action: 'answer', text: 'Green' });
  assert.equal(done.status, 200);
  assert.equal(done.json.items.length, 0);
  assert.equal((await call(`/asks/brief-question/${pid}:${q.id}`, 'POST', { action: 'answer', text: 'Again' })).status, 404);
});

test('T208F her tools: registered by the feature, owner only in main.ts; status, share and report through chat', async (t) => {
  const { app, pid } = setup(t);
  const feature = FEATURES.find((f) => f.id === 'project-ease')!;
  assert.deepEqual(feature.tools, [...PROJECT_EASE_TOOLS]);
  for (const name of PROJECT_EASE_TOOLS) assert.ok(featureTools().includes(name));
  const main = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
  assert.match(main, /if \(!isMember && !isDemo\) for \(const t of createProjectEaseTools\(\(\) => app\)\) tools\.add\(t\);/);
  const tools = new Map(createProjectEaseTools(() => app).map((x) => [x.spec.name, x]));
  assert.deepEqual([...tools.keys()].sort(), [...PROJECT_EASE_TOOLS].sort());
  assert.equal(tools.get('project_share_make')!.defaultPermission, 'ask', 'a public link waits for the owner’s OK');
  assert.equal(tools.get('project_report_send')!.defaultPermission, 'ask');
  assert.equal(tools.get('project_budget')!.defaultPermission, 'ask', 'she never raises her own budget');
  const ctx = { workspaceDir: app.dataDir, signal: new AbortController().signal } as never;
  const status = await tools.get('project_status')!.run({ what: 'health', project: 'Garden site' }, ctx);
  assert.match(String(status), /Garden site \[new\]/);
  const link = await tools.get('project_share_make')!.run({ action: 'link', project: 'Garden site' }, ctx);
  assert.match(String(link), /\/pp\/[A-Za-z0-9_-]{43}/);
  assert.equal(listProjectShares(app, pid).length, 1);
  const rep = await tools.get('project_report')!.run({ action: 'make', reader: 'me', project: 'Garden site' }, ctx);
  assert.match(String(rep), /Garden site: my week/);
});

test('T208F through the real server: /api/project-ease needs sign-in; /pp/ answers without one, scrubbed; the web parts are wired', async (t) => {
  const { app, pid, dir } = setup(t);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.77.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${auth.newToken}` };
  assert.equal((await fetch(`${base}/api/project-ease/${pid}`)).status, 401, 'signed out: refused');
  assert.equal((await fetch(`${base}/api/project-ease/${pid}`, { headers: h })).status, 200);
  assert.equal((await fetch(`${base}/api/asks`, { headers: h })).status, 200);
  updateBrief(app, pid, { goal: 'A site for the garden club' }, 'owner');
  const live = createProjectShare(app, pid, {});
  const page = await fetch(`${base}/pp/${live.token}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /A site for the garden club/);
  const wrong = await fetch(`${base}/pp/${'C'.repeat(43)}`);
  assert.equal(wrong.status, 404);
  assert.match(wrong.headers.get('content-type') ?? '', /text\/html/);
  assert.equal((await fetch(`${base}/project-public.css`)).status, 200);
  // The web half: the containers, the settings, the event forwarding and the sidebar dots.
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  for (const id of ['pe-top', 'pe-more', 'pe-settings', 'pe-default-view', 'pe-at-limit']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /href="\/project-ease\.css"/);
  const appJs = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  assert.match(appJs, /for \(const ty of \['project', 'brief', 'board', 'job', 'turn', 'team-run'\]\) es\.addEventListener\(ty, \(e\) => peEvent\(ty, e\.data\)\);/);
  assert.match(appJs, /buttons: \[peHealthDot\(p\.id\), /);
  assert.match(appJs, /void peChatView\(conv\);/);
  assert.match(readFileSync(join(ROOT, 'web', 'project-home.js'), 'utf8'), /import\('\.\/project-ease\.js'\)\.then\(\(m\) => m\.mountProjectEase\(p\)\)/);
  assert.equal(/style=/.test(readFileSync(join(ROOT, 'web', 'project-ease.js'), 'utf8')), false, 'no inline styles');
});
