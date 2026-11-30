// T136: a check that fails 3 times in a row hands the next try to the Review model (src/escalate.ts).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { mergePrecise, preciseSettings } from '../src/diagnostics.ts';
import { BUILD_RUN, FailStreaks, migrateEscalate } from '../src/escalate.ts';
import type { ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import type { Receipt } from '../src/receipts.ts';
import { SettingsStore } from '../src/settings.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { call, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const R = (name: string, args: Record<string, unknown>, output = '', status: Receipt['status'] = 'ok'): Receipt => ({ name, status, args, output }) as Receipt;
const failRun = (cmd: string, err = 'AssertionError: expected 3, got 2') => R('shell', { command: cmd }, `[exit code 1, 0.4s]\n${err}`);
const passRun = (cmd: string) => R('shell', { command: cmd }, '[exit code 0, 0.4s]\n# pass 4');
const edit = (path: string) => R('edit_file', { path, old_string: 'a', new_string: 'b' }, `Edited ${path} (1 replacement).`);

test('T136: the same test command failing 3 times in a row is a streak; edits between do not reset it, a pass does', () => {
  const s = new FailStreaks();
  assert.equal(s.observe([failRun('npm test'), edit('a.js'), failRun('npm test')]), undefined, 'two failures: not yet');
  const hit = s.observe([failRun('npm test'), edit('a.js'), failRun('npm test'), edit('a.js'), failRun('npm  test')]);
  assert.equal(hit?.count, 3);
  assert.equal(hit?.what, 'npm test');
  assert.match(hit!.quote, /AssertionError/);

  const p = new FailStreaks();
  const rs = [failRun('npm test'), failRun('npm test'), passRun('npm test'), failRun('npm test'), failRun('npm test')];
  assert.equal(p.observe(rs), undefined, 'a pass starts it again');

  const d = new FailStreaks();
  assert.equal(d.observe([failRun('npm test'), failRun('npx tsc --noEmit'), failRun('npm test')]), undefined, 'different checks count apart');
  assert.equal(d.observe([failRun('npm test'), failRun('npx tsc --noEmit'), failRun('npm test'), failRun('npm test')])?.what, 'npm test');

  const o = new FailStreaks();
  const other = [1, 2, 3].map(() => R('shell', { command: 'ls missing' }, '[exit code 2]\nls: cannot access'));
  assert.equal(o.observe(other), undefined, 'a command that is not a check is left to the loop guard');
  const denied = new FailStreaks();
  assert.equal(denied.observe([1, 2, 3].map(() => R('shell', { command: 'npm test' }, 'The owner declined this action', 'denied'))), undefined);
});

test('T136: build and type-check commands count; the syntax check after a write counts per file', () => {
  for (const c of ['npx tsc --noEmit', 'npm run build', 'cargo check', 'go vet ./...', 'python -m py_compile a.py', 'make', 'cd app && npm run lint']) assert.ok(BUILD_RUN.test(c), c);
  for (const c of ['ls -la', 'git status', 'cat makefile', 'echo tsconfig']) assert.ok(!BUILD_RUN.test(c), c);
  const bad = (path: string) => R('write_file', { path, content: '{' }, `Wrote 1 bytes to ${path}.\nSYNTAX ERROR: the file as it is now does not parse: Unexpected end of JSON input. Fix this before anything else.`);
  const good = (path: string) => R('write_file', { path, content: '{}' }, `Wrote 2 bytes to ${path}.`);
  const s = new FailStreaks();
  assert.equal(s.observe([bad('a.json'), bad('b.json'), bad('a.json')]), undefined);
  const hit = s.observe([bad('a.json'), bad('b.json'), bad('a.json'), bad('a.json')]);
  assert.equal(hit?.what, 'the syntax check of a.json');
  assert.match(hit!.quote, /Unexpected end of JSON input/);
  const g = new FailStreaks();
  assert.equal(g.observe([bad('a.json'), bad('a.json'), good('a.json'), bad('a.json')]), undefined, 'a clean write starts it again');
});

// ------------------------------------------------------------------ in a real turn, with fake providers

const BAD = ['{"a": 1,', '{"a": 1,,}', '{a: 1}'];

function setup(t: { after: (f: () => void) => void }, precise: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' }], defaultProviderId: 'p', defaultModel: 'small', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z', routes: { review: { providerId: 'p', model: 'strong' } }, ...(precise ? { precise: { checks: precise } } : {}), ...extra } as never);
  const conv = app.store.createConversation({ title: 'x', mode: 'coding', workspace: 'proj' });
  mkdirSync(workspaceDir(dir, 'proj'), { recursive: true });
  return { app, conv, dir };
}

/** The small model writes broken JSON three times, then (if it still has the turn) a good file; the strong one fixes it at once. */
function scripted(app: TestApp, kind: 'syntax' | 'guard') {
  const by: string[] = [];
  const notes: string[] = [];
  let small = 0;
  let strong = 0;
  app.providerFactory = (config: ProviderConfig): Provider => ({
    config,
    listModels: async () => ['small', 'strong'],
    async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
      by.push(req.model);
      const all = req.messages.map((m) => m.content).join('\n');
      const m = /\[Note from the app, not from Alex: [^\]]*taking|\[Note from the app, not from Alex: [^\]]*take over from here[^\]]*\]/.exec(all);
      if (m && !notes.includes(m[0])) notes.push(m[0]);
      if (req.model === 'small') {
        small++;
        if (small <= 3) {
          if (kind === 'syntax') yield call(`s${small}`, 'write_file', { path: 'data.json', content: BAD[small - 1]! });
          else yield call(`s${small}`, 'edit_file', { path: 'data.json', old_string: 'not there', new_string: 'x' });
          return;
        }
        if (small === 4) {
          yield call('s4', 'write_file', { path: 'data.json', content: '{"a": 1}' });
          return;
        }
        yield* text('Done by the small model.');
        return;
      }
      strong++;
      if (strong === 1) {
        yield call('g1', 'write_file', { path: 'data.json', content: '{"a": 1}' });
        return;
      }
      yield* text('Fixed: the file parses now.');
    },
  });
  return { by, notes };
}

async function turn(app: TestApp, convId: string, words: string): Promise<ChatEvent[]> {
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, convId, words)) evs.push(ev);
  return evs;
}

test('T136: after 3 failed syntax checks the Review model takes the next try, with a note in the activity', async (t) => {
  const { app, conv, dir } = setup(t, { escalate: true });
  writeFileSync(join(workspaceDir(dir, 'proj'), 'data.json'), '{}');
  const { by, notes } = scripted(app, 'syntax');
  const evs = await turn(app, conv.id, 'Put a = 1 in data.json');
  assert.deepEqual(by, ['small', 'small', 'small', 'strong', 'strong'], 'three tries by the coder, then the Review model');
  const notice = evs.find((e) => e.type === 'notice' && /Handed to/.test(e.text));
  assert.ok(notice && notice.type === 'notice');
  assert.equal(notice.text, 'Handed to strong after 3 failed tries.');
  assert.equal(notes.length, 1, 'the strong model is told what failed');
  assert.match(notes[0]!, /the syntax check of data\.json failed 3 times in a row/);
  const stored = app.store.messages(conv.id).filter((m) => m.role === 'notice').map((m) => m.content);
  assert.ok(stored.includes('lookup:Handed to strong after 3 failed tries.'), 'the note stays in the chat');
  const last = app.store.messages(conv.id).filter((m) => m.role === 'assistant').at(-1)!;
  assert.equal(last.meta?.model, 'strong', 'the reply names the model that wrote it');
  assert.equal(readFileSync(join(workspaceDir(dir, 'proj'), 'data.json'), 'utf8'), '{"a": 1}');
});

test('T136: the loop guard stopping a call hands the turn over too', async (t) => {
  const { app, conv, dir } = setup(t, { escalate: true });
  writeFileSync(join(workspaceDir(dir, 'proj'), 'data.json'), '{}');
  const { by } = scripted(app, 'guard');
  const evs = await turn(app, conv.id, 'Put a = 1 in data.json');
  assert.deepEqual(by.slice(0, 4), ['small', 'small', 'small', 'strong']);
  assert.ok(evs.some((e) => e.type === 'notice' && e.text === 'Handed to strong after 3 failed tries.'));
});

test('T136: off (missing setting, as on an existing install), no Review model, or a private chat: the coder keeps the turn', async (t) => {
  for (const c of [
    { name: 'missing setting', precise: undefined, extra: {} },
    { name: 'switched off', precise: { escalate: false }, extra: {} },
    { name: 'no Review model', precise: { escalate: true }, extra: { routes: {} } },
    { name: 'Review model is the coder', precise: { escalate: true }, extra: { routes: { review: { providerId: 'p', model: 'small' } } } },
  ]) {
    const { app, conv, dir } = setup(t, c.precise, c.extra);
    writeFileSync(join(workspaceDir(dir, 'proj'), 'data.json'), '{}');
    const { by } = scripted(app, 'syntax');
    const evs = await turn(app, conv.id, 'Put a = 1 in data.json');
    assert.ok(!by.includes('strong'), `${c.name}: ${by.join(',')}`);
    assert.ok(!evs.some((e) => e.type === 'notice' && /Handed to/.test(e.text)), c.name);
  }
  // A private chat only uses models on this computer: a Review model elsewhere is not handed the turn.
  const { app, conv, dir } = setup(t, { escalate: true }, { providers: [{ id: 'p', label: 'P', kind: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }, { id: 'c', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:2/v1' }], routes: { review: { providerId: 'c', model: 'strong' } } });
  app.store.updateConversation(conv.id, { private: true });
  assert.equal(app.store.getConversation(conv.id)?.private, true);
  writeFileSync(join(workspaceDir(dir, 'proj'), 'data.json'), '{}');
  const { by } = scripted(app, 'syntax');
  await turn(app, conv.id, 'Put a = 1 in data.json');
  assert.ok(by.length >= 4 && !by.includes('strong'), `private: ${by.join(',')}`);
});

test('T136: with no failures nothing changes and no extra model call is made', async (t) => {
  const { app, conv } = setup(t, { escalate: true });
  const by: string[] = [];
  let n = 0;
  app.providerFactory = (config: ProviderConfig): Provider => ({
    config,
    listModels: async () => ['small', 'strong'],
    async *stream(req: ChatRequest): AsyncGenerator<StreamEvent> {
      by.push(req.model);
      n++;
      if (n === 1) yield call('w1', 'write_file', { path: 'ok.json', content: '{"a": 1}' });
      else yield* text('Wrote ok.json.');
    },
  });
  await turn(app, conv.id, 'Write ok.json');
  assert.deepEqual(by, ['small', 'small']);
});

// ------------------------------------------------------------------ the setting: new installs on, updates change nothing

test('T136: a first start writes the setting on; an existing install is left byte for byte', () => {
  const { dir, cleanup } = tempDir();
  try {
    // First start: nothing on disk yet.
    const fresh = join(dir, 'fresh');
    mkdirSync(fresh);
    const s1 = new SettingsStore(fresh);
    assert.equal(migrateEscalate(s1, false), true);
    assert.equal((s1.get().precise?.checks as { escalate?: boolean }).escalate, true);
    assert.equal(migrateEscalate(s1, false), false, 'written once');

    // Existing installs, three starting points: no precise at all, precise with other choices, the review switched off.
    for (const [i, start] of [{ providers: [] }, { providers: [], precise: { checks: { nudges: 3, strongReview: false } } }, { providers: [], precise: { checks: { review: true, reviewFinish: true }, refs: { urls: false } } }].entries()) {
      const d = join(dir, `old${i}`);
      mkdirSync(d);
      const file = join(d, 'settings.json');
      writeFileSync(file, JSON.stringify(start, null, 2) + '\n');
      const before = readFileSync(file);
      const s = new SettingsStore(d);
      assert.equal(migrateEscalate(s, true), false);
      assert.ok(readFileSync(file).equals(before), `settings file unchanged (${i})`);
      const app = { settings: s } as never;
      assert.equal(preciseSettings(app).checks.escalate, false, 'missing reads as off');
      assert.equal(preciseSettings(app).checks.strongReview, (start as { precise?: { checks?: { strongReview?: boolean } } }).precise?.checks?.strongReview ?? true, 'other choices as they were');
    }
    // A first start whose folder already has precise choices (the installer wrote some): they stay.
    const pre = join(dir, 'pre');
    mkdirSync(pre);
    const s2 = new SettingsStore(pre);
    s2.update({ precise: { checks: { nudges: 1 }, refs: { urls: false } } } as never);
    migrateEscalate(s2, false);
    assert.deepEqual(s2.get().precise, { checks: { nudges: 1, escalate: true }, refs: { urls: false } });
    assert.ok(existsSync(join(pre, 'settings.json')));
  } finally {
    cleanup();
  }
});

test('T136: the setting saves through PUT /api/precise and reads back', () => {
  const { dir, cleanup } = tempDir();
  try {
    const s = new SettingsStore(dir);
    const app = { settings: s } as never;
    assert.equal(mergePrecise(app, { checks: { escalate: true } }).checks.escalate, true);
    assert.equal(preciseSettings(app).checks.escalate, true);
    assert.equal(mergePrecise(app, { checks: { nudges: 1 } }).checks.escalate, true, 'another change keeps it');
    assert.equal(mergePrecise(app, { checks: { escalate: false } }).checks.escalate, false);
  } finally {
    cleanup();
  }
});
