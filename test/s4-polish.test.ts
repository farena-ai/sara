// S4, the polish pass after 3.40.0: the Meaning search row lists embedding models (not chat models)
// and says Off; a new install is not told its backups are old; "Usage and costs" names each part
// once in "On this page"; and the Meaning search row says when she has stopped asking a slow model.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ModelCatalog } from '../src/model-catalog.ts';
import type { ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import { SettingsStore } from '../src/settings.ts';
import { runSafetyCheck } from '../src/safety-check.ts';
import { makeApp, tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

const ROOT = join(import.meta.dirname, '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');

test('S4 models: a provider\'s list names its embedding models apart from the ones to chat with', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sara-s4-'));
  const settings = new SettingsStore(dir);
  const config: ProviderConfig = { id: 'p', label: 'Prov', kind: 'openai-compatible', baseUrl: 'http://p/v1' };
  settings.update({ providers: [config] });
  const provider = {
    config,
    listModels: async () => ['qwen3:8b', 'nomic-embed-text:latest', 'bge-m3:latest', 'gemma4:12b'],
    async *stream(_req: ChatRequest): AsyncGenerator<StreamEvent> {},
  } as unknown as Provider;
  const catalog = new ModelCatalog(dir, { settings, providerFor: () => provider, now: () => new Date('2026-11-24T12:00:00Z'), fetch: async () => new Response('no', { status: 404 }) });
  const v = await catalog.refresh('p');
  assert.deepEqual(v.embedding, ['bge-m3:latest', 'nomic-embed-text:latest']);
  assert.deepEqual([...v.models].sort(), ['gemma4:12b', 'qwen3:8b'], 'and they are not offered for chatting');
  assert.equal(v.hidden, 2);
  assert.deepEqual([...catalog.present('p')].sort(), ['bge-m3:latest', 'gemma4:12b', 'nomic-embed-text:latest', 'qwen3:8b']);
});

test('S4 page: the Meaning search row asks for embedding models and its empty choice is Off', async (t) => {
  const js = read('web', 'app.js');
  assert.match(js, /j\.id === 'embeddings' \? \{ kind: 'embedding', blank: t\('Off'\) \} : \{\}/);
  assert.match(js, /kind === 'embedding' \? \{ \.\.\.all, models: all\.embedding \?\? \[\]/);
  assert.match(js, /info\?\.meaningResting \? t\('This model has been answering slowly/);
  // T183: the route asked (not models.ts's text): the row hears when she stopped asking a slow model.
  const srv = await routeServer(t);
  assert.equal((await srv.call('/model-jobs')).json.meaningResting, false);
  srv.app.toolMeaning = { resting: true } as never;
  assert.equal((await srv.call('/model-jobs')).json.meaningResting, true);
});

test('S4 words: no backup yet is not "more than 2 days old"; every new string is in all five languages', async (t) => {
  // T183: the check-up run on a new install (not doctor.ts's text): the health row's words are the ones the
  // check looks for, so a new install hears "not made yet", never "more than 2 days old".
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const now = new Date('2026-11-30T12:00:00Z');
  const app = makeApp(dir, { now });
  t.after(() => app.store.close());
  app.settings.update({ backup: { auto: true } } as never);
  const report = await runSafetyCheck({ app, dataDir: dir, sandbox: { mode: 'none', network: true, detail: 'tests' }, env: {}, platform: 'linux', updateStatus: () => ({ state: 'current' }) as never, version: '9.9.9', now: () => now }, 'cli', { log: false });
  const backups = report.checks.find((c) => c.id === 'backups')!;
  assert.equal(backups.line, 'Automatic backups are on; the first one has not been made yet.');
  assert.equal(backups.status, 'amber');
  for (const lang of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    const d = JSON.parse(read('web', 'i18n', `${lang}.json`)) as Record<string, string>;
    for (const key of ['Automatic backups are on; the first one has not been made yet.', 'A limit for each reply']) assert.ok(d[key] && d[key] !== key, `${lang}: ${key}`);
  }
});

test('S4 page: "Usage and costs" has one part called Budgets, and its limits are in "On this page"', () => {
  const html = read('web', 'index.html');
  const titles = [...html.matchAll(/class="settings-page" data-page="([^"]+)"[^>]*data-title="([^"]+)"[^>]*>/g)].filter((m) => m[1] === 'dh-usage' || /data-host="dh-usage"/.test(m[0])).map((m) => m[2]);
  assert.ok(titles.includes('A limit for each reply'));
  assert.ok(!titles.includes('Budgets'), 'the part that sets a ceiling per reply is not a second "Budgets"');
  assert.match(read('web', 'settings-look.js'), /:scope > \.s3-card > \.sp-box > h3/);
});
