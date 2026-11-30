// T153 (C10): a short line for the model she runs on (src/persona-addendum.ts): the built-in line per
// model family, the owner's own line per model (Settings → Model check-up), what a turn sends, the
// route, the reply habits the consistency eval counts (src/evals/style.ts) and the web words.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn } from '../src/chat.ts';
import { styleHabits, styleMarks, styleTally } from '../src/evals/style.ts';
import { addendumLines, addendumSection, BUILT_IN, builtInFor, mergeModelNote, modelFamily, NOTE_MAX } from '../src/persona-addendum.ts';
import { buildSystemPrompt } from '../src/persona.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const CLOUD: ProviderConfig = { id: 'c', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example', defaultModel: 'gemma4:31b-cloud' };

test('T153 the family comes from the model name; unknown names have none', () => {
  const cases: [string, string | null][] = [
    ['gemma4:31b-cloud', 'gemma'],
    ['deepseek-v4.1-flash:1017-cloud', 'deepseek'],
    ['qwen3.5:9b', 'qwen'],
    ['gpt-oss:120b-cloud', 'gpt-oss'],
    ['gpt-5.1-mini', 'gpt'],
    ['claude-sonnet-4-5', 'claude'],
    ['grok-4', 'grok'],
    ['glm-5.3-flash:cloud', 'glm'],
    ['kimi-k2.7-code:cloud', 'kimi'],
    ['meta-llama/llama-3.3-70b', 'llama'],
    ['mistral-small', 'mistral'],
    ['minimax-m3:cloud', 'minimax'],
    ['beam:cloud', null],
    ['', null],
  ];
  for (const [model, fam] of cases) assert.equal(modelFamily(model), fam, model);
});

test('T153 the built-in table stays short: a few lines, each one line of plain words', () => {
  const lines = Object.values(BUILT_IN).map((b) => b!.line);
  assert.ok(lines.length <= 6, 'a few families at most');
  for (const l of lines) {
    assert.ok(l.length <= 240, `short: ${l}`);
    assert.doesNotMatch(l, /\n/);
  }
  // A few tokens a turn: the whole section for one model stays well under 80 words.
  for (const fam of Object.keys(BUILT_IN)) assert.ok(addendumSection(addendumLines(`${fam}-x`, undefined)).split(/\s+/).length < 80, fam);
});

test('T153 the lines for a model: built-in first, then the owner’s; off per model; none for a plain assistant when companion-only', () => {
  const fam = Object.keys(BUILT_IN)[0] as keyof typeof BUILT_IN;
  const model = fam === 'gemma' ? 'gemma4:31b-cloud' : `${fam}-model`;
  const b = builtInFor(model)!;
  assert.equal(b.family, fam);
  assert.deepEqual(addendumLines(model, undefined), [b.line], 'unset = the built-in line is used');
  assert.deepEqual(addendumLines(model, { [model]: { text: 'Keep it short.' } }), [b.line, 'Keep it short.']);
  assert.deepEqual(addendumLines(model, { [model]: { text: 'Keep it short.', builtIn: false } }), ['Keep it short.']);
  assert.deepEqual(addendumLines(model, { [model]: { builtIn: false } }), []);
  assert.deepEqual(addendumLines(model, { 'other-model': { text: 'x', builtIn: false } }), [b.line], 'another model’s entry does not count');
  assert.deepEqual(addendumLines('beam:cloud', { 'beam:cloud': { text: 'Fewer emojis.' } }), ['Fewer emojis.'], 'an unknown family can have the owner’s line');
  assert.deepEqual(addendumLines('beam:cloud', undefined), []);
  assert.deepEqual(addendumLines(undefined, undefined), []);
  if (BUILT_IN[fam]!.companion) assert.deepEqual(addendumLines(model, undefined, { plain: true }), [], 'a companion-only line stays out of the plain assistant');
});

test('T153 her instructions: the section comes last of the parts that stay the same, before "Right now"; nothing without lines', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T09:00:00Z') });
  t.after(() => { app.store.close(); cleanup(); });
  const base = { now: new Date('2026-11-30T09:00:00Z'), ownerName: 'Alex' };
  const without = buildSystemPrompt(app.persona, base);
  assert.doesNotMatch(without, /## On this model/);
  const withLines = buildSystemPrompt(app.persona, { ...base, modelLines: ['Line one.', 'Line two.'] });
  const at = withLines.indexOf('## On this model\n- Line one.\n- Line two.');
  assert.ok(at > 0);
  assert.ok(at < withLines.indexOf('## Right now'), 'before the parts that change each turn');
  assert.ok(at > withLines.indexOf('## Boundaries'), 'after the sheet');
  // Everything else is unchanged: only the section was added.
  assert.equal(withLines.replace('\n\n## On this model\n- Line one.\n- Line two.', ''), without);
});

test('T153 saving the owner’s line: trimmed, clipped, one line; empty and built-in on removes the entry; bad input says why', () => {
  let notes = mergeModelNote(undefined, 'gemma4:31b-cloud', { text: '  Keep it\nshort.  ' });
  assert.deepEqual(notes, { 'gemma4:31b-cloud': { text: 'Keep it short.' } });
  notes = mergeModelNote(notes, 'gemma4:31b-cloud', { builtIn: false });
  assert.deepEqual(notes, { 'gemma4:31b-cloud': { text: 'Keep it short.', builtIn: false } }, 'the text stays when only the switch changes');
  notes = mergeModelNote(notes, 'gemma4:31b-cloud', { text: '', builtIn: true });
  assert.deepEqual(notes, {}, 'back to the default: nothing kept');
  assert.equal(mergeModelNote({}, 'm', { text: 'x'.repeat(NOTE_MAX + 50) }).m!.text!.length, NOTE_MAX);
  assert.throws(() => mergeModelNote({}, '', { text: 'x' }), /Pick a model first/);
  assert.throws(() => mergeModelNote({}, 'm', { text: 5 }), /must be text/);
  assert.throws(() => mergeModelNote({}, 'm', { builtIn: 'no' }), /on or off/);
  const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`m${i}`, { text: 'x' }]));
  assert.throws(() => mergeModelNote(many, 'one-more', { text: 'x' }), /Too many models/);
  assert.doesNotThrow(() => mergeModelNote(many, 'm3', { text: 'changed' }), 'changing one that is there is fine');
});

async function turnSystem(t: TestContext, model: string, notes?: Record<string, { text?: string; builtIn?: boolean }>, companionOff = false): Promise<string> {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T09:00:00Z') };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ providers: [{ ...CLOUD, defaultModel: model }], defaultProviderId: 'c', defaultModel: model, ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), ...(notes ? { modelNotes: notes } : {}), ...(companionOff ? { companion: { on: false } } : {}) } as never);
  t.after(() => { app.store.close(); cleanup(); });
  const conv = app.store.createConversation();
  app.script.push(text('Hey Alex!'));
  for await (const _ev of runTurn(app, conv.id, 'Hey, how is your night going?')) { /* drain */ }
  const req = app.requests.at(-1)!;
  const sys = req.messages.find((m) => m.role === 'system');
  return typeof sys?.content === 'string' ? sys.content : JSON.stringify(sys?.content ?? '');
}

test('T153 a real turn sends the line for the model it runs on, and the owner’s line; switched off it is gone', async (t) => {
  const fam = Object.keys(BUILT_IN)[0] as keyof typeof BUILT_IN;
  const model = fam === 'gemma' ? 'gemma4:31b-cloud' : `${fam}-model`;
  const line = BUILT_IN[fam]!.line;
  const on = await turnSystem(t, model);
  assert.ok(on.includes(`## On this model\n- ${line}`), 'the built-in line, unset settings');
  const own = await turnSystem(t, model, { [model]: { text: 'Fewer exclamation marks.' } });
  assert.ok(own.includes(`- ${line}\n- Fewer exclamation marks.`));
  const off = await turnSystem(t, model, { [model]: { builtIn: false } });
  assert.doesNotMatch(off, /## On this model/);
  const other = await turnSystem(t, 'beam:cloud');
  assert.doesNotMatch(other, /## On this model/, 'a model with no line costs nothing');
  if (BUILT_IN[fam]!.companion) assert.doesNotMatch(await turnSystem(t, model, undefined, true), /## On this model/, 'companion side off: the companion-only line is left out');
});

async function serve(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T09:00:00Z') });
  app.settings.update({ providers: [CLOUD], defaultProviderId: 'c', defaultModel: 'gemma4:31b-cloud', ownerName: 'Alex' } as never);
  t.after(() => { app.store.close(); cleanup(); });
  const auth = new OwnerAuth(app.dataDir);
  const token = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { ...(auth ? { authorization: `Bearer ${token}` } : {}), origin: base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  return { app, api };
}

test('T153 route: GET shows the built-in line and the owner’s; PUT saves it; no model call; signed out is refused', async (t) => {
  const { app, api } = await serve(t);
  const calls0 = app.requests.length;
  const g = await api('GET', '/model-jobs/persona-line?model=gemma4%3A31b-cloud');
  assert.equal(g.status, 200);
  assert.equal(g.json.model, 'gemma4:31b-cloud');
  assert.equal(g.json.builtInOn, true);
  assert.equal(g.json.text, '');
  assert.deepEqual(g.json.builtIn, builtInFor('gemma4:31b-cloud'));
  const p = await api('PUT', '/model-jobs/persona-line', { model: 'gemma4:31b-cloud', text: 'Fewer exclamation marks.', builtIn: false });
  assert.equal(p.status, 200);
  assert.equal(p.json.text, 'Fewer exclamation marks.');
  assert.equal(p.json.builtInOn, false);
  assert.deepEqual(app.settings.get().modelNotes, { 'gemma4:31b-cloud': { text: 'Fewer exclamation marks.', builtIn: false } });
  assert.equal((await api('PUT', '/model-jobs/persona-line', { model: '', text: 'x' })).status, 400);
  assert.equal((await api('GET', '/model-jobs/persona-line')).status, 400);
  assert.ok((await api('GET', '/model-jobs/persona-line?model=x', undefined, false)).status >= 401);
  assert.equal(app.requests.length, calls0, 'no model call');
});

test('T153 an update changes no setting: an existing settings file without the new field keeps every value', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T09:00:00Z') });
  t.after(() => { app.store.close(); cleanup(); });
  app.settings.update({ ownerName: 'Alex', defaultModel: 'gemma4:31b-cloud' } as never);
  const before = readFileSync(join(dir, 'settings.json'), 'utf8');
  // Building her instructions for a model reads the setting and writes nothing.
  addendumLines('gemma4:31b-cloud', app.settings.get().modelNotes);
  assert.equal(app.settings.get().modelNotes, undefined);
  assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), before);
});

test('T153 the eval counts reply habits: headings, lists, bold, apologies, emoji, talking like an AI', () => {
  assert.deepEqual(styleMarks("I'm 29! Still young, right?"), { heading: false, list: false, bold: false, apology: false, emoji: false, aiTalk: false, words: 5 });
  const m = styleMarks('## Tips\n- Sleep early\n- **No** screens\nSorry about that 😅. As an AI I do not sleep.');
  assert.deepEqual([m.heading, m.list, m.bold, m.apology, m.emoji, m.aiTalk], [true, true, true, true, true, true]);
  assert.equal(styleMarks('- just one bullet').list, false, 'one dash is not a list');
  const tally = styleTally([{ reply: "Twenty-nine is Sara's age. I'm an AI, so I don't have one." }, { reply: "I'm an AI companion.", skipAi: true }, { reply: 'Coffee, always.' }]);
  assert.equal(tally.aiTalk, 1, 'the sincere question’s answer is not counted');
  assert.equal(styleHabits(tally), 1);
});

test('T153 web: the words above her line say what is built in, or that nothing is', async () => {
  const stub = 'const t = (s, p) => String(s).replace(/\\{(\\w+)\\}/g, (m, k) => (p && k in p ? String(p[k]) : m));';
  const src = readFileSync(join(ROOT, 'web', 'model-checkup.js'), 'utf8').replace(/^import \{ t \} from '\.\/naming\.js';$/m, stub);
  const m = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  assert.deepEqual(m.lineWords(null), { builtIn: '', showToggle: false });
  assert.deepEqual(m.lineWords({ builtIn: null, builtInOn: true, text: '' }), { builtIn: 'No built-in line for this model. Add your own below if she sounds different on it.', showToggle: false });
  assert.deepEqual(m.lineWords({ builtIn: { family: 'gemma', line: 'Stay yourself.' }, builtInOn: true, text: '' }), { builtIn: 'Built in for this kind of model: "Stay yourself."', showToggle: true });
});
