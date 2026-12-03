// T209 B: the weekly report in the owner's language (src/project-report.ts). Settings → Projects has
// a Report language (English unless picked, so installs from before keep English); a project can
// pick its own; headings and fixed words are translated, what people wrote stays as written.
// Behaviour with fakes; the invented owner is Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { LANGUAGES } from '../src/i18n.ts';
import { addBriefItem, updateBrief } from '../src/project-brief.ts';
import { easeDefaults, saveEaseDefaults } from '../src/project-ease.ts';
import { makeReport, reportLangOf, reportsOf, reportText, setReportLang, weekFacts } from '../src/project-report.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createProjectEaseRoutes } from '../src/routes/project-ease.ts';
import { createProjectEaseTools } from '../src/tools/project-ease.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const git = async () => ({ branch: 'main', branches: [], commits: [{ sha: 'abc1234', subject: 'Add the header', at: '2026-12-02T10:00:00Z' }], dirty: 0 }) as never;

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00.000Z') });
  app.settings.update({ timeZone: 'UTC', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden site')!;
  updateBrief(app, pid, { goal: 'A site for the garden club' }, 'owner');
  addBriefItem(app, pid, 'questions', { text: 'Which host?' }, 'her');
  addBriefItem(app, pid, 'decisions', { what: 'Static pages only', why: 'Cheap to host' }, 'owner');
  const done = app.planner!.addTask({ title: 'Make the home page', project: 'Garden site' });
  app.planner!.updateTask(done.id, { status: 'done' } as never);
  return { app, pid };
}

test('T209B report language: headings and fixed words in the language; to-dos and decisions stay as written; English unchanged', async (t) => {
  const { app, pid } = setup(t);
  const f = await weekFacts(app, pid, undefined, { git });
  const enMe = reportText(f, 'me', 'Alex');
  assert.equal(reportText(f, 'me', 'Alex', 'en'), enMe, 'English is the default');
  assert.match(enMe, /Done \(1\):/);
  const de = reportText(f, 'me', 'Alex', 'de');
  assert.match(de, /Erledigt \(1\):/);
  assert.match(de, /Offene Fragen:/);
  assert.match(de, /Make the home page/, 'a to-do title stays as written');
  assert.match(de, /Which host\?/);
  assert.equal(/Done \(1\)|Open questions:/.test(de), false, 'no English headings left');
  const boss = reportText(f, 'boss', 'Alex', 'fr');
  assert.match(boss, /Fait :\n- Make the home page/);
  assert.match(boss, /Décisions :/);
  assert.match(boss, /Static pages only/);
  const client = reportText(f, 'client', 'Alex', 'es');
  assert.match(client, /Saludos cordiales,\nAlex/);
  assert.equal(client.includes('abc1234'), false, 'a client still never sees commits');
  for (const lang of ['pt-BR', 'it'] as const) assert.notEqual(reportText(f, 'boss', 'Alex', lang), reportText(f, 'boss', 'Alex'), lang);
});

test('T209B report language: Settings default (English for existing installs), a project override, and a one-off language', async (t) => {
  const { app, pid } = setup(t);
  assert.equal(easeDefaults(app).reportLang, 'en', 'an install from before keeps English');
  assert.deepEqual(reportLangOf(app, pid), { lang: 'en', own: false, fallback: 'en' });
  assert.throws(() => saveEaseDefaults(app, { reportLang: 'xx' }), /Pick one of the app’s languages/);
  saveEaseDefaults(app, { reportLang: 'it' });
  assert.equal(reportLangOf(app, pid).lang, 'it');
  const a = await makeReport(app, pid, { reader: 'me' }, { git });
  assert.equal(a.lang, 'it');
  assert.match(a.text, /Fatto \(1\):/);
  setReportLang(app, pid, 'de');
  assert.deepEqual(reportLangOf(app, pid), { lang: 'de', own: true, fallback: 'it' });
  const b = await makeReport(app, pid, { reader: 'me' }, { git });
  assert.match(b.text, /Erledigt \(1\):/);
  const c = await makeReport(app, pid, { reader: 'me', lang: 'pt-BR' }, { git });
  assert.equal(c.lang, 'pt-BR', 'a one-off language for this report');
  await assert.rejects(makeReport(app, pid, { reader: 'me', lang: 'klingon' }, { git }), /Pick one of the app’s languages/);
  assert.deepEqual(reportsOf(app, pid).map((r) => r.lang), ['pt-BR'], 'the week’s report, made again, remembers its language');
  assert.throws(() => setReportLang(app, pid, 'xx'), /Pick one of the app’s languages/);
  setReportLang(app, pid, null);
  assert.deepEqual(reportLangOf(app, pid), { lang: 'it', own: false, fallback: 'it' });
});

test('T209B report language: the owner’s routes and her tool', async (t) => {
  const { app, pid } = setup(t);
  const handler = createProjectEaseRoutes({ app, opts: {}, active: new Map(), requestApproval: () => {} } as unknown as RouteCtx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json()) as any };
  };
  assert.equal((await call('/project-ease/settings')).json.reportLang, 'en');
  assert.equal((await call('/project-ease/settings', 'PUT', { reportLang: 'fr' })).json.reportLang, 'fr');
  const got = await call(`/project-ease/${pid}/reports`);
  assert.deepEqual(got.json.lang, { lang: 'fr', own: false, fallback: 'fr' });
  assert.deepEqual(got.json.langs, [...LANGUAGES]);
  assert.equal((await call(`/project-ease/${pid}/reports/lang`, 'PUT', { lang: 'es' })).json.lang.lang, 'es');
  assert.equal((await call(`/project-ease/${pid}/reports/lang`, 'PUT', { lang: 'zz' })).status, 400);
  assert.equal((await call(`/project-ease/${pid}/reports/lang`, 'PUT', { lang: null })).json.lang.own, false);
  const tool = createProjectEaseTools(() => app).find((x) => x.spec.name === 'project_report')!;
  const ctx = { workspaceDir: app.dataDir, signal: new AbortController().signal } as never;
  assert.match(String(await tool.run({ project: 'Garden site', action: 'language', language: 'de' }, ctx)), /written in de\./);
  assert.match(String(await tool.run({ project: 'Garden site', action: 'language', language: 'default' }, ctx)), /written in fr \(the language in Settings\)/);
});
