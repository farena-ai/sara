// T97 (C2, one route resolver): the turn (resolveChain, which makes the providers) and the witness a
// waiting reply is checked against (modelAuthorityOf, settings and the vault only) decide through one
// function (resolveRoute in src/route-resolve.ts, T51). test/t51-route-resolver.test.ts pins the rules
// row by row; this sweeps many generated route set-ups (a fixed seed, so a failure repeats) and asks
// that both name the same models for every one of them, and the same job.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelAuthorityOf, resolveChain, type TurnOptions } from '../src/chat.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { turnJob } from '../src/route-resolve.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { adultModeOn, type ModelRoute, type RoutePurpose, type Settings } from '../src/settings.ts';
import { makeApp, tempDir } from './helpers.ts';

const NOW = new Date('2026-11-29T12:00:00Z');
const PROVIDERS: ProviderConfig[] = [
  { id: 'loc', label: 'Home', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'llama3:8b', local: true },
  { id: 'loc2', label: 'Home two', kind: 'openai-compatible', baseUrl: 'http://localhost:8080/v1', defaultModel: 'qwen3:4b', local: true },
  { id: 'lan', label: 'Desk PC', kind: 'openai-compatible', baseUrl: 'http://192.168.1.5:11434/v1', defaultModel: 'gemma4:12b', local: true },
  { id: 'cloud', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1', defaultModel: 'big-1', needsKey: true },
  { id: 'nokey', label: 'No key', kind: 'openai-compatible', baseUrl: 'https://api.nokey.example/v1', defaultModel: 'nk-1', needsKey: true },
  { id: 'sub', label: 'Grok (subscription)', kind: 'grok-cli', baseUrl: 'https://cli-chat-proxy.grok.com', defaultModel: 'grok-4.7' },
];
const MODELS = ['llama3:8b', 'qwen3:4b', 'gemma4:12b', 'big-1', 'nk-1', 'grok-4.7', 'gpt-oss:120b-cloud', 'eyes', 'coder'];
const JOBS: RoutePurpose[] = ['chat', 'coding', 'background', 'private', 'adult', 'vision', 'planning', 'writing', 'research', 'quick', 'review', 'screen'];
// 'gone' is a provider that is not configured (a route left behind after it was removed).
const IDS = [...PROVIDERS.map((p) => p.id), 'gone'];

/** mulberry32: a small seeded generator, so every run sweeps the same set-ups. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Case {
  settings: Partial<Settings>;
  conv: { providerId?: string; model?: string | null; mode?: 'chat' | 'coding'; private?: boolean; channel?: string };
  input: { photos: boolean; explicit: boolean; research: boolean; quick: boolean };
  privateLocal: boolean;
}

function makeCase(r: () => number): Case {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const chance = (p: number) => r() < p;
  const ref = () => ({ providerId: pick(IDS), model: pick(MODELS) });
  const route = (): ModelRoute => ({ ...ref(), ...(chance(0.5) ? { fallbacks: Array.from({ length: 1 + Math.floor(r() * 3) }, ref) } : {}) });
  const routes: Partial<Record<RoutePurpose, ModelRoute>> = {};
  for (const j of JOBS) if (chance(0.3)) routes[j] = route();
  const def = pick(PROVIDERS);
  const settings: Partial<Settings> = {
    providers: PROVIDERS,
    defaultProviderId: chance(0.05) ? 'gone' : def.id,
    defaultModel: chance(0.7) ? def.defaultModel : pick(MODELS),
    routes,
    autoJobs: [],
    // Every key is set each time (one app runs the whole sweep; a key left out would keep the last value).
    defaultFallbacks: chance(0.3) ? Array.from({ length: 1 + Math.floor(r() * 3) }, ref) : undefined,
    companionModel: chance(0.25) ? ref() : undefined,
    adultMode: chance(0.4) ? { on: true, confirmedAt: NOW.toISOString() } : undefined,
  } as Partial<Settings>;
  const own = chance(0.15);
  return {
    settings,
    conv: {
      ...(own ? { providerId: pick(IDS.filter((x) => x !== 'gone')), model: chance(0.3) ? null : pick(MODELS) } : {}),
      mode: chance(0.3) ? 'coding' : 'chat',
      private: chance(0.25),
      ...(chance(0.1) ? { channel: 'group' } : {}),
    },
    input: { photos: chance(0.25), explicit: chance(0.3), research: chance(0.2), quick: chance(0.15) },
    privateLocal: chance(0.12),
  };
}

const N = 600;

test(`route sweep: the turn and the witness name the same models (${N} generated set-ups)`, (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    setPrivateLocal(false);
    app.store.close();
    cleanup();
  });
  app.vault.set('provider:cloud', 'sk-test-cloud');
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString() });
  const r = rng(0x5a7a97);
  const seen = { refused: 0, answered: 0, fallbacks: 0, jobs: new Set<string>() };
  for (let i = 0; i < N; i++) {
    const c = makeCase(r);
    app.settings.update(c.settings);
    const conv = app.store.createConversation(c.conv);
    setPrivateLocal(c.privateLocal);
    try {
      const s = app.settings.get();
      const adult = adultModeOn(s) && c.input.explicit;
      const { job } = turnJob(s, conv, { photos: c.input.photos, adult, research: c.input.research, quick: c.input.quick });
      let turn: string[];
      try {
        turn = resolveChain(app, conv, job, adult).map((x) => `${x.provider.config.id}/${x.model}`);
      } catch {
        turn = []; // refused: the witness is empty too
      }
      const raw = JSON.parse(modelAuthorityOf(app, s, conv, c.input, {} as TurnOptions));
      const witness = (raw.selected as { provider: { id: string }; model: string }[]).map((x) => `${x.provider.id}/${x.model}`);
      const where = `set-up ${i}: ${JSON.stringify({ ...c, settings: { ...c.settings, providers: undefined } })}`;
      assert.equal(raw.job, job, `the same job (${where})`);
      assert.deepEqual(witness, turn, `the same models (${where})`);
      assert.equal(raw.auto, undefined, where);
      if (turn.length) seen.answered++;
      else seen.refused++;
      if (turn.length > 1) seen.fallbacks++;
      seen.jobs.add(job);
    } finally {
      setPrivateLocal(false);
    }
  }
  // The sweep reaches the interesting places: refusals, chains with fallbacks, the picture and research jobs.
  assert.ok(seen.refused > 20 && seen.answered > 200 && seen.fallbacks > 50, JSON.stringify({ ...seen, jobs: [...seen.jobs] }));
  for (const j of ['turn', 'vision', 'research', 'quick']) assert.ok(seen.jobs.has(j), `job ${j} was swept`);
});

test('route sweep: with Auto on for the job, the witness records that Auto decides', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: PROVIDERS, defaultProviderId: 'loc', defaultModel: 'llama3:8b', ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString(), autoJobs: ['chat', 'coding', 'vision', 'research'] });
  const r = rng(97);
  for (let i = 0; i < 60; i++) {
    const mode = r() < 0.5 ? 'coding' : 'chat';
    const conv = app.store.createConversation({ mode });
    const input = { photos: r() < 0.3, explicit: false, research: r() < 0.3, quick: false };
    const s = app.settings.get();
    const { job } = turnJob(s, conv, { ...input, adult: false });
    const raw = JSON.parse(modelAuthorityOf(app, s, conv, input, {} as TurnOptions));
    assert.equal(raw.job, job);
    const autoJob = job === 'turn' ? mode : job;
    assert.equal(raw.auto, autoJob, `Auto decides the ${autoJob} job`);
    // The turn runs Auto's picks.
    assert.ok(resolveChain(app, conv, job).every((x) => x.from === 'auto'));
  }
});
