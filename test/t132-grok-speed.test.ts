// T132 (owner: "why a turn is taking 6+ minutes to generate a word list"): on the owner's server a
// plain chat reply on the Grok subscription (grok-4.7) took 419 seconds in one Grok CLI call. Sara
// never told the Grok CLI how hard to think, so every call ran at the model's top level. Here:
// the thinking level reaches the Grok CLI as --reasoning-effort (a model that refuses it is asked
// again without it), Balanced in a chat is medium on Grok only, and coding keeps the user's level.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { homeChatThink, runTurn } from '../src/chat.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ChatRequest, StreamEvent } from '../src/providers/types.ts';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const FAKE = join(ROOT, 'test', 'fixtures', 'fake-grok.ts');
const HELP_1070 = 'Usage: grok [OPTIONS]\n  --tools <TOOLS>\n  --disallowed-tools <TOOLS>\n  --deny <RULE>\n  --max-turns <N>\n  --reasoning-effort <EFFORT>\n      Reasoning effort for reasoning models\n      [aliases: --effort]\n';

function grok(t: { after: (fn: () => void) => void }, env: Record<string, string> = {}) {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const log = join(dir, 'fake-grok-log.json');
  const rt = { kind: 'grok' as const, bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', FAKE], home: join(dir, 'agents', 'grok'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_GROK_LOG: log, FAKE_GROK_HELP: HELP_1070, ...env }), tools: true };
  const p = new CliAgentProvider({ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' }, rt);
  const runs: string[][] = [];
  const ask = async (reasoning?: ChatRequest['reasoning'], model = 'grok-4.7') => {
    const evs: StreamEvent[] = [];
    for await (const ev of p.stream({ model, messages: [{ role: 'system', content: 'You are Sara.' }, { role: 'user', content: 'a word list please' }], tools: [], ...(reasoning ? { reasoning } : {}) })) evs.push(ev);
    const args = (JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }).args;
    runs.push(args);
    return { evs, args, said: evs.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('') };
  };
  return { ask, runs };
}
const effort = (a: string[]): string | undefined => (a.includes('--reasoning-effort') ? a[a.indexOf('--reasoning-effort') + 1] : undefined);

test('T132: the thinking level reaches the Grok CLI as --reasoning-effort; no level asked, none sent', async (t) => {
  const g = grok(t);
  assert.equal(effort((await g.ask('low')).args), 'low');
  assert.equal(effort((await g.ask('medium')).args), 'medium');
  assert.equal(effort((await g.ask('high')).args), 'high');
  assert.equal(effort((await g.ask('none')).args), 'low', "no thinking asked: the Grok menus' lowest level");
  assert.equal(effort((await g.ask()).args), undefined, 'nothing asked: the CLI decides, as before');
  assert.ok(!g.runs.some((a) => a.includes('--max-turns')), 'no turn cap: Sara counts the steps herself');
});

test('T132: a Grok CLI without the flag (older than its effort option) is called as before', async (t) => {
  const g = grok(t, { FAKE_GROK_HELP: 'Usage: grok [OPTIONS]\n  --tools <TOOLS>\n  --disallowed-tools <TOOLS>\n  --deny <RULE>\n' });
  const r = await g.ask('medium');
  assert.equal(effort(r.args), undefined);
  assert.match(r.said, /echo:/);
});

test('T132: a model that refuses the level answers anyway: the same call runs again without it, later calls go without', async (t) => {
  // As an error result (the model said no) ...
  const g = grok(t, { FAKE_GROK_NO_EFFORT: 'result', FAKE_GROK_NO_EFFORT_MODEL: 'grok-4.7' });
  const first = await g.ask('medium');
  assert.match(first.said, /echo:/, 'the owner still gets the reply');
  assert.equal(effort(first.args), undefined, 'the run that answered went without the level');
  assert.equal(effort((await g.ask('high')).args), undefined, 'remembered for this model');
  assert.equal(effort((await g.ask('high', 'grok-4.6')).args), 'high', 'another model still gets it');
  // ... and as the CLI stopping on stderr before any result (an unknown value).
  const h = grok(t, { FAKE_GROK_NO_EFFORT: 'stderr' });
  const r = await h.ask('low');
  assert.match(r.said, /echo:/);
  assert.equal(effort(r.args), undefined);
});

test('T132: Balanced in a chat is medium on the Grok subscription only; coding and other providers keep what they had', () => {
  const grokSub = { kind: 'grok-cli' };
  assert.equal(homeChatThink(grokSub, 'grok-4.7', { mode: 'chat' }), 'medium');
  assert.equal(homeChatThink(grokSub, 'grok-4.7', { mode: 'chat', thinking: 'balanced' }), 'medium', 'Balanced picked for this chat: the same');
  assert.equal(homeChatThink(grokSub, 'grok-4.7', { mode: 'coding' }), undefined, 'coding keeps the model default');
  assert.equal(homeChatThink({ kind: 'claude-code' }, 'sonnet', { mode: 'chat' }), undefined);
  assert.equal(homeChatThink({ kind: 'chatgpt' }, 'gpt-6.2-sol', { mode: 'chat' }), undefined);
  assert.equal(homeChatThink({ kind: 'openai-compatible', local: false }, 'gemma4:31b-cloud', { mode: 'chat' }), undefined);
});

/** A turn on the Grok subscription (a scripted stand-in) with the given level settings: the reasoning it asked for. */
async function turnAsks(o: { mode: 'chat' | 'coding'; thinking?: 'quick' | 'balanced' | 'thorough'; convThinking?: 'quick' | 'balanced' | 'thorough'; kind?: string; text?: string }): Promise<ChatRequest['reasoning']> {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T15:00:00Z') });
  try {
    const kind = o.kind ?? 'grok-cli';
    app.settings.update({ providers: [{ id: 'p', label: 'P', kind, baseUrl: 'http://x', defaultModel: 'grok-4.7' }], defaultProviderId: 'p', defaultModel: 'grok-4.7', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-22T00:00:00Z', ...(o.thinking ? { thinking: o.thinking } : {}) } as never);
    const conv = app.store.createConversation({ mode: o.mode });
    if (o.convThinking) app.store.updateConversation(conv.id, { thinking: o.convThinking });
    app.script.push(text('ok'));
    for await (const _ of runTurn(app, conv.id, o.text ?? 'make me a word list of tech names', undefined)) void _;
    return app.requests.at(-1)!.reasoning;
  } finally {
    app.store.close();
    cleanup();
  }
}

test('T132: through a turn: chat Balanced asks Grok for medium; Quick and Thorough win; coding keeps Balanced as the default', async () => {
  assert.equal(await turnAsks({ mode: 'chat' }), 'medium', 'not set (reads as Balanced)');
  assert.equal(await turnAsks({ mode: 'chat', thinking: 'balanced' }), 'medium');
  assert.equal(await turnAsks({ mode: 'chat', thinking: 'quick' }), 'low');
  assert.equal(await turnAsks({ mode: 'chat', thinking: 'thorough' }), 'high');
  assert.equal(await turnAsks({ mode: 'chat', convThinking: 'thorough' }), 'high', "this chat's own level");
  assert.equal(await turnAsks({ mode: 'coding' }), undefined, 'coding: the CLI decides, as before');
  assert.equal(await turnAsks({ mode: 'coding', thinking: 'thorough' }), 'high');
  assert.equal(await turnAsks({ mode: 'chat', kind: 'openai-compatible' }), undefined, 'other providers: as before');
});

test("T132 routing: a chat's own model (ChatGPT) answers even when her own model, Auto and the Talking and Research routes are Grok; with none set, Grok does, at medium", async () => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T15:00:00Z') });
  try {
    const grokRoute = { providerId: 'grok-sub', model: 'grok-4.7' };
    app.settings.update({
      providers: [
        { id: 'chatgpt', label: 'ChatGPT', kind: 'chatgpt', baseUrl: 'http://x', defaultModel: 'gpt-6.2-sol' },
        { id: 'grok-sub', label: 'Grok (SuperGrok / X Premium+)', kind: 'grok-cli', baseUrl: 'http://x', defaultModel: 'grok-4.7' },
      ],
      defaultProviderId: 'grok-sub',
      defaultModel: 'grok-4.7',
      companionModel: grokRoute,
      routes: { chat: grokRoute, research: grokRoute },
      autoJobs: ['chat', 'research'],
      ownerName: 'Alex',
      disclosureAcceptedAt: '2026-11-22T00:00:00Z',
    } as never);
    const conv = app.store.createConversation({ providerId: 'chatgpt', model: 'gpt-6.2-sol' });
    const asked = async (words: string) => {
      app.script.push(text('ok'));
      for await (const _ of runTurn(app, conv.id, words, undefined)) void _;
      const r = app.requests.at(-1)!;
      return { model: r.model, reasoning: r.reasoning };
    };
    assert.deepEqual(await asked('Get more tech centered, AI centered'), { model: 'gpt-6.2-sol', reasoning: undefined });
    assert.deepEqual(await asked('look up names for an AI agent harness'), { model: 'gpt-6.2-sol', reasoning: undefined }, 'a research ask too');
    app.store.updateConversation(conv.id, { providerId: null, model: null });
    assert.deepEqual(await asked('Get more tech centered, AI centered'), { model: 'grok-4.7', reasoning: 'medium' });
  } finally {
    app.store.close();
    cleanup();
  }
});
