// T124 (G19, owner request 2026-11-30): a skill can name the model it runs on. The name matcher, the
// owner's plain words (six ways of saying it, and going back), the stored field (existing skills keep
// no model; a change keeps everything else), the tools, and a scripted chat: the skill's steps go to
// its model and the next reply to the chat's; a missing model, a private chat, "Nothing leaves this
// computer", the spend limit and a never-stored chat each keep the chat's model, with one line.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { neverStoredContext } from '../src/never-stored.ts';
import { matchModelName, type NamedModel } from '../src/route-resolve.ts';
import { RunStore, runSettings } from '../src/runs.ts';
import { applyTopicModel, parseSkillModelAsk, rememberTopicModel, skillModelStep, skillModelTurn, splitLearnModel, useSkillModel } from '../src/skill-model.ts';
import { SkillStore } from '../src/skill-store.ts';
import { createSkillTools } from '../src/skill-tools.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const NOW = new Date('2026-11-30T12:00:00Z');

function setup(t: { after: (fn: () => void) => void }, o: { local?: boolean } = {}): { app: TestApp; skills: SkillStore; dir: string } {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  const skills = new SkillStore(app.store.db, { companionDir: join(dir, 'skills'), sharedDir: join(dir, 'skills-shared'), builtinDir: join(ROOT, 'skills'), workspacesRoot: join(dir, 'workspaces'), trustFile: join(dir, 'skills-trust.json'), scratchDir: join(dir, 'cache'), now: () => NOW });
  app.skills = skills;
  for (const tl of createSkillTools(() => app)) app.tools.add(tl);
  app.settings.update({
    providers: [
      { id: 'p', label: 'Home', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'gemma4', ...(o.local ? { local: true } : {}) },
      { id: 'q', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example', defaultModel: 'qwen3-coder:480b' },
    ],
    defaultProviderId: 'p',
    defaultModel: 'gemma4',
    ownerName: 'Alex',
    timeZone: 'UTC',
    disclosureAcceptedAt: NOW.toISOString(),
  });
  skills.save('companion', { name: 'deploy-site', description: 'Deploy the site. Use when shipping.', body: '# Deploy\n1. build\n2. ship\n' }, { create: true });
  t.after(() => {
    setPrivateLocal(false);
    app.store.close();
    cleanup();
  });
  return { app, skills, dir };
}
const ctxOf = (app: TestApp, conversationId?: string): ToolContext => ({ workspaceDir: app.dataDir, sandbox: app.sandbox, conversationId, signal: new AbortController().signal }) as unknown as ToolContext;
const tool = (app: TestApp, name: string) => app.tools.get(name)!;

test('matchModelName: exact, without the tag, a provider word, loose words; nothing for an unknown name', () => {
  const c: NamedModel[] = [
    { providerId: 'cc', label: 'Claude (subscription)', kind: 'claude-code', model: 'claude-sonnet-5', isDefault: true },
    { providerId: 'cc', label: 'Claude (subscription)', kind: 'claude-code', model: 'claude-opus-5' },
    { providerId: 'ol', label: 'Ollama', kind: 'openai-compatible', model: 'qwen3-coder:480b-cloud' },
    { providerId: 'ol', label: 'Ollama', kind: 'openai-compatible', model: 'qwen3:8b' },
    { providerId: 'oa', label: 'OpenAI', kind: 'openai-compatible', model: 'gpt-5.1' },
    { providerId: 'oa', label: 'OpenAI', kind: 'openai-compatible', model: 'gpt-5-mini' },
  ];
  assert.equal(matchModelName(c, 'qwen3-coder:480b-cloud')?.model, 'qwen3-coder:480b-cloud');
  assert.equal(matchModelName(c, 'the qwen3-coder model')?.model, 'qwen3-coder:480b-cloud');
  assert.equal(matchModelName(c, 'qwen coder')?.model, 'qwen3-coder:480b-cloud');
  assert.equal(matchModelName(c, 'Claude')?.model, 'claude-sonnet-5', 'a provider word: its default model');
  assert.equal(matchModelName(c, 'claude opus')?.model, 'claude-opus-5');
  assert.equal(matchModelName(c, 'gpt-5')?.model, 'gpt-5.1', 'the shortest that fits');
  assert.equal(matchModelName(c, 'ollama/qwen3:8b')?.model, 'qwen3:8b');
  assert.equal(matchModelName(c, 'llama-4-maverick'), undefined);
  assert.equal(matchModelName([], 'Claude'), undefined);
});

test('plain words: four phrasings from the roadmap and two more set or clear the model; /learn keeps its topic', () => {
  const names = ['deploy-site', 'my-review', 'deploy'];
  assert.deepEqual(parseSkillModelAsk('update deploy-site so that when it runs it uses the qwen3-coder model', names), { skill: 'deploy-site', model: 'qwen3-coder' });
  assert.deepEqual(parseSkillModelAsk('make my-review skill run on Claude', names), { skill: 'my-review', model: 'Claude' });
  assert.deepEqual(parseSkillModelAsk('stop using a special model for deploy-site', names), { skill: 'deploy-site', model: null });
  assert.deepEqual(parseSkillModelAsk('Set the model for deploy-site to gemma4, please', names), { skill: 'deploy-site', model: 'gemma4' });
  assert.deepEqual(parseSkillModelAsk('have deploy-site use grok when it runs', names), { skill: 'deploy-site', model: 'grok' });
  assert.deepEqual(parseSkillModelAsk('Use deepseek for the deploy-site skill.', names), { skill: 'deploy-site', model: 'deepseek' });
  assert.deepEqual(parseSkillModelAsk('deploy-site should use the same model as the chat again', names), { skill: 'deploy-site', model: null });
  // Not an ask: no skill named, or nothing about a model.
  assert.equal(parseSkillModelAsk('make it run on Claude', names), undefined);
  assert.equal(parseSkillModelAsk('deploy-site failed yesterday', names), undefined);
  // The roadmap's /learn phrasing.
  assert.deepEqual(splitLearnModel('rust async runtimes and use gpt-5 for it'), { args: 'rust async runtimes', model: 'gpt-5' });
  assert.deepEqual(splitLearnModel('https://example.com deep, use the qwen3-coder model'), { args: 'https://example.com deep', model: 'qwen3-coder' });
  assert.deepEqual(splitLearnModel('rust with tokio'), { args: 'rust with tokio' });
});

test('stored on the skill: existing skills have none; setting it keeps the text, versions and switches; a save keeps it', (t) => {
  const { skills } = setup(t);
  const before = skills.get('companion', 'deploy-site')!;
  assert.equal(before.model, null, 'an existing skill has no model');
  assert.ok(skills.list().every((v) => v.model === null), 'built-ins too');
  skills.setSwitches('companion', 'deploy-site', { pinned: true });
  const v = skills.setModel('companion', 'deploy-site', { providerId: 'q', model: 'qwen3-coder:480b' });
  assert.deepEqual(v.model, { providerId: 'q', model: 'qwen3-coder:480b' });
  assert.equal(v.sha, before.sha);
  assert.equal(v.description, before.description);
  assert.equal(v.pinned, true);
  assert.equal(skills.detail('companion', 'deploy-site')!.versions.length, 0, 'no new version for a model');
  // Changing the text later keeps the model.
  skills.save('companion', { name: 'deploy-site', description: 'Deploy the site. Use when shipping.', body: '# Deploy\n1. build\n2. test\n3. ship\n', metadata: {} }, { why: 'test' });
  assert.deepEqual(skills.get('companion', 'deploy-site')!.model, { providerId: 'q', model: 'qwen3-coder:480b' });
  assert.equal(skills.setModel('companion', 'deploy-site', null).model, null);
});

test('schema step: an update adds no table; the first skill model makes it, and its skills keep everything', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const file = join(dir, 'old.db');
  const opts = { companionDir: join(dir, 'skills'), now: () => NOW };
  let db = new DatabaseSync(file);
  new SkillStore(db, opts).save('companion', { name: 'deploy-site', description: 'Deploy the site. Use when shipping.', body: '# Deploy\n' }, { create: true });
  const old = new SkillStore(db, opts).get('companion', 'deploy-site')!;
  db.close();
  db = new DatabaseSync(file);
  t.after(() => db.close());
  const store = new SkillStore(db, opts);
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'skill_models'").get()?.n;
  assert.equal(count(), 0, 'no table until a skill gets a model');
  const v = store.get('companion', 'deploy-site')!;
  assert.equal(v.model, null);
  assert.equal(v.sha, old.sha);
  assert.equal(v.enabled, old.enabled);
  store.setModel('companion', 'deploy-site', null);
  assert.equal(count(), 0, 'clearing a model that was never set makes nothing');
  store.setModel('companion', 'deploy-site', { model: 'qwen3-coder:480b' });
  assert.equal(count(), 1);
  const w = new SkillStore(db, opts).get('companion', 'deploy-site')!;
  assert.deepEqual(w.model, { model: 'qwen3-coder:480b' });
  assert.equal(w.sha, old.sha);
});

test('tools: skill_update with a model sets it (a fuzzy name), "same" clears it, a built-in can get one; the owner\'s words are a backup', async (t) => {
  const { app, skills } = setup(t);
  const conv = app.store.createConversation();
  const out = String(await tool(app, 'skill_update').run({ name: 'deploy-site', model: 'qwen coder', why: 'owner asked' }, ctxOf(app, conv.id)));
  assert.match(out, /now runs on Cloud \(qwen3-coder:480b\)/);
  assert.deepEqual(skills.get('companion', 'deploy-site')!.model, { providerId: 'q', model: 'qwen3-coder:480b' });
  assert.equal(skills.detail('companion', 'deploy-site')!.versions.length, 0, 'a model alone writes no new version');
  assert.match(String(await tool(app, 'skill_update').run({ name: 'deploy-site', model: 'same', why: 'back' }, ctxOf(app, conv.id))), /chat's model again/);
  assert.equal(skills.get('companion', 'deploy-site')!.model, null);
  // A name nothing matches is kept (used once it is connected).
  assert.match(String(await tool(app, 'skill_update').run({ name: 'deploy-site', model: 'llama-9', why: 'x' }, ctxOf(app, conv.id))), /no connected model matches/);
  assert.deepEqual(skills.get('companion', 'deploy-site')!.model, { model: 'llama-9' });
  // A built-in skill (read only text): its model can still be set.
  const builtin = skills.list().find((v) => v.scope === 'builtin')!;
  assert.ok(!('refuse' in ((await tool(app, 'skill_update').prepare!({ name: builtin.name, model: 'gemma4', why: 'x' }, ctxOf(app, conv.id))) ?? {})));
  await tool(app, 'skill_update').run({ name: builtin.name, model: 'gemma4', why: 'x' }, ctxOf(app, conv.id));
  assert.deepEqual(skills.get('builtin', builtin.name)!.model, { providerId: 'p', model: 'gemma4' });
  // The backup: the model changed the steps but left `model` out; the owner's message asked for one.
  app.store.addMessage(conv.id, 'user', 'update deploy-site so that when it runs it uses the qwen3-coder model, and add a test step');
  await tool(app, 'skill_update').run({ name: 'deploy-site', body: '# Deploy\n1. build\n2. test\n3. ship\n', why: 'owner asked' }, ctxOf(app, conv.id));
  assert.deepEqual(skills.get('companion', 'deploy-site')!.model, { providerId: 'q', model: 'qwen3-coder:480b' });
  // Plain words that name no connected model change nothing ("…that uses rsync").
  skills.setModel('companion', 'deploy-site', null);
  app.store.addMessage(conv.id, 'user', 'change deploy-site so it uses rsync');
  await tool(app, 'skill_update').run({ name: 'deploy-site', body: '# Deploy\n1. rsync\n', why: 'rsync' }, ctxOf(app, conv.id));
  assert.equal(skills.get('companion', 'deploy-site')!.model, null);
  // skill_save takes one too.
  await tool(app, 'skill_save').run({ name: 'tidy-csv', description: 'Tidy a CSV. Use for CSV files.', body: '# CSV\n', model: 'gemma4' }, ctxOf(app, conv.id));
  assert.deepEqual(skills.get('companion', 'tidy-csv')!.model, { providerId: 'p', model: 'gemma4' });
});

test('/learn … and use X: the model waits for the topic\'s skill and goes on it once', (t) => {
  const { app, skills } = setup(t);
  rememberTopicModel(app, 7, 'qwen coder');
  applyTopicModel(app, 7, 'deploy-site');
  assert.deepEqual(skills.get('companion', 'deploy-site')!.model, { providerId: 'q', model: 'qwen3-coder:480b' });
  skills.setModel('companion', 'deploy-site', null);
  applyTopicModel(app, 7, 'deploy-site');
  assert.equal(skills.get('companion', 'deploy-site')!.model, null, 'once only');
});

test('turn: on model A, a skill set to model B gets its steps on B; the next reply is A again (the run says so)', async (t) => {
  const { app, skills } = setup(t);
  const runs = new RunStore(app.store.db, () => NOW);
  runs.settings = () => runSettings(app.settings.get());
  app.runs = runs;
  skills.setModel('companion', 'deploy-site', { providerId: 'q', model: 'qwen3-coder:480b' });
  const conv = app.store.createConversation();
  app.script.push([call('k1', 'skill_use', { name: 'deploy-site' })], text('Built and shipped.'));
  const events: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'ship the site')) events.push(ev);
  assert.deepEqual(app.requests.map((r) => r.model), ['gemma4', 'qwen3-coder:480b']);
  assert.ok(!events.some((e) => e.type === 'error'), JSON.stringify(events.filter((e) => e.type === 'error')));
  const [run] = runs.list({ conversationId: conv.id });
  assert.deepEqual(runs.steps(run.id).map((s) => s.model), ['gemma4', 'qwen3-coder:480b'], 'the run timeline names the model of each step');
  // The reply after it, in the next turn, is on the chat's model again.
  app.script.push(text('You are welcome.'));
  for await (const ev of runTurn(app, conv.id, 'thanks')) void ev;
  assert.equal(app.requests.at(-1)!.model, 'gemma4');
});

test('turn: a skill used again in a later turn ("already loaded") gets its model again; the turns between stay on the chat\'s', async (t) => {
  const { app, skills } = setup(t);
  skills.setModel('companion', 'deploy-site', { providerId: 'q', model: 'qwen3-coder:480b' });
  const conv = app.store.createConversation();
  const turn = async (msg: string) => {
    const from = app.requests.length;
    for await (const ev of runTurn(app, conv.id, msg)) void ev;
    return app.requests.slice(from).map((r) => r.model);
  };
  app.script.push([call('k1', 'skill_use', { name: 'deploy-site' })], text('Shipped.'));
  assert.deepEqual(await turn('ship the site'), ['gemma4', 'qwen3-coder:480b'], 'turn 1: the skill\'s steps on B');
  app.script.push(text('Glad it worked.'));
  assert.deepEqual(await turn('nice'), ['gemma4'], 'turn 2: plain, on A');
  app.script.push([call('k2', 'skill_use', { name: 'deploy-site' })], text('Shipped again.'));
  assert.deepEqual(await turn('ship it again'), ['gemma4', 'qwen3-coder:480b'], 'turn 3: the same skill again, on B');
  const again = app.store.messages(conv.id).filter((m) => m.role === 'tool').at(-1)!;
  assert.match(again.content, /already loaded/, 'the second use answered "already loaded"');
  // A chat with its own picked model still switches for the skill (the owner's skill choice wins).
  const own = app.store.createConversation({ providerId: 'p', model: 'gemma4' });
  app.script.push([call('k3', 'skill_use', { name: 'deploy-site' })], text('Done.'));
  const from = app.requests.length;
  for await (const ev of runTurn(app, own.id, 'ship the site')) void ev;
  assert.deepEqual(app.requests.slice(from).map((r) => r.model), ['gemma4', 'qwen3-coder:480b']);
});

test('turn: a skill whose model is not connected says so in one line and runs on the chat\'s model', async (t) => {
  const { app, skills } = setup(t);
  skills.setModel('companion', 'deploy-site', { model: 'llama-9' });
  const conv = app.store.createConversation();
  app.script.push([call('k1', 'skill_use', { name: 'deploy-site' })], text('Shipped.'));
  const events: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'ship the site')) events.push(ev);
  assert.deepEqual(app.requests.map((r) => r.model), ['gemma4', 'gemma4']);
  const notes = events.filter((e) => e.type === 'notice' && e.kind === 'fallback');
  assert.equal(notes.length, 1);
  assert.match((notes[0] as { text: string }).text, /deploy-site is set to run on llama-9, which isn't connected now/);
  assert.ok(!events.some((e) => e.type === 'error'));
});

test('private chat, Nothing leaves this computer, the spend limit, never stored: the chat\'s model keeps the steps', (t) => {
  const { app, skills } = setup(t, { local: true });
  const v = skills.setModel('companion', 'deploy-site', { providerId: 'q', model: 'qwen3-coder:480b' });
  const conv = app.store.createConversation();
  // An ordinary chat may use it.
  assert.ok(useSkillModel(app, conv, v) && 'choice' in useSkillModel(app, conv, v)!);
  // A private chat: never a model outside this computer.
  const priv = { ...conv, private: true };
  const r1 = useSkillModel(app, priv, v)!;
  assert.ok('note' in r1 && /This chat is private/.test(r1.note));
  // Nothing leaves this computer.
  setPrivateLocal(true);
  const r2 = useSkillModel(app, conv, v)!;
  assert.ok('note' in r2 && /Nothing leaves this computer/.test(r2.note));
  setPrivateLocal(false);
  // A paid-by-use model past the spend limit.
  app.settings.update({ spend: { dayUsd: 1, monthUsd: 0, perTool: {}, prices: {} } } as never);
  const usage = app.usage;
  app.usage = { spentSince: () => ({ usd: 5, toolUsd: 0, tokens: 0 }) } as never;
  const r3 = useSkillModel(app, conv, v)!;
  app.usage = usage;
  assert.ok('note' in r3 && /spend limit is reached/.test(r3.note));
  // Never stored: there are no skills in its context, so nothing switches.
  const never = neverStoredContext(app, { store: app.store });
  const st = skillModelTurn(new Set(), undefined);
  const gen = skillModelStep(never, conv, st, new Set(['deploy-site']), { provider: { config: app.settings.get().providers[0]! } as never, model: 'gemma4', chain: [], ci: 0 });
  assert.equal(gen.next().value, undefined);
});
