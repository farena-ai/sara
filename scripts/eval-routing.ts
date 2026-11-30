// B7: routing evals for the jobs other than research: coding, pictures, quick replies, private chats and Auto's picks.
//
// Part 1 (no model is asked): each case is a set-up (which models do which job), a conversation and a message;
// the whole turn runs through runTurn with scripted models, and the case passes when the model that answers
// is the one a person would expect (or the turn is refused when it must be). This tests the glue too: photos,
// research words, Token Saver, a private chat.
//
// Part 2 (--ollama <url>): Auto's picks among the models a real Ollama has (names and capabilities from its
// /api/tags and /api/show, read only; with --first, one tiny call each for a real time to the first word).
// Each job's pick must fit the job: tools for talking, coding and research; pictures for pictures; a strong
// model for coding and research; nothing off this computer for a private chat.
//
//   node scripts/eval-routing.ts [--ollama http://127.0.0.1:11434] [--first] [--out docs/results/x.json]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveChain, runTurn, type TurnOptions } from '../src/chat.ts';
import { autoChoose, type AutoCand, type AutoJob } from '../src/auto-route.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import type { Settings } from '../src/settings.ts';
import { FakeProvider, makeApp, tempDir } from '../test/helpers.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({ options: { ollama: { type: 'string', default: '' }, first: { type: 'boolean', default: false }, out: { type: 'string', default: '' } } });

const NOW = new Date('2026-11-29T15:00:00Z');
const PROVIDERS: ProviderConfig[] = [
  { id: 'home', label: 'Home Ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen3:8b', local: true },
  { id: 'key', label: 'API', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1', defaultModel: 'big-1', needsKey: true },
];
const BASE: Partial<Settings> = { providers: PROVIDERS, defaultProviderId: 'home', defaultModel: 'qwen3:8b', ownerName: 'Alex', timeZone: 'America/Chicago', disclosureAcceptedAt: NOW.toISOString(), autoJobs: [] };
const r = (providerId: string, model: string) => ({ providerId, model });
const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

type Job = 'coding' | 'pictures' | 'quick' | 'private' | 'research';
interface Case {
  id: string;
  job: Job;
  what: string;
  settings?: Partial<Settings>;
  conv?: { mode?: 'chat' | 'coding'; private?: boolean; providerId?: string; model?: string };
  text: string;
  opts?: TurnOptions;
  /** A photo comes with the message (an upload, as from the web app or Telegram). */
  photo?: boolean;
  /** Messages before this one in the same chat (each answered). */
  before?: { text: string; photo?: boolean }[];
  privateLocal?: boolean;
  /** `provider/model` that must answer, or 'refused'; a list: any of them. */
  want: string | string[];
  /** Another model that must also be asked in the turn (the Pictures model reading a picture for it). */
  alsoAsked?: string;
  /** A background job's chain instead of a turn (resolveChain for this job). */
  background?: 'quick' | 'background';
}

const CASES: Case[] = [
  // ---- coding ----
  { id: 'c1', job: 'coding', what: 'coding chat with a Coding model', settings: { routes: { coding: r('key', 'coder-1') } }, conv: { mode: 'coding' }, text: 'Fix the failing test in parser.ts', want: 'key/coder-1' },
  { id: 'c2', job: 'coding', what: 'coding chat, no Coding model: the default', conv: { mode: 'coding' }, text: 'Fix the failing test in parser.ts', want: 'home/qwen3:8b' },
  { id: 'c3', job: 'coding', what: 'coding chat with her own (companion) model set: Coding still answers', settings: { routes: { coding: r('key', 'coder-1') }, companionModel: r('home', 'gemma3:12b') }, conv: { mode: 'coding' }, text: 'Add a --dry-run flag to the script', want: 'key/coder-1' },
  { id: 'c4', job: 'coding', what: 'coding chat, research words: Coding (research is for talking chats)', settings: { routes: { coding: r('key', 'coder-1'), research: r('key', 'big-1') } }, conv: { mode: 'coding' }, text: 'Research which ORM fits this project and set it up', want: 'key/coder-1' },
  { id: 'c5', job: 'coding', what: 'coding chat with a screenshot, the Coding model sees pictures: Coding answers', settings: { routes: { coding: r('key', 'gpt-5-vision'), vision: r('home', 'llava:13b') } }, conv: { mode: 'coding' }, text: 'This error shows up when I run it, fix it', photo: true, want: 'key/gpt-5-vision' },
  { id: 'c5b', job: 'coding', what: 'coding chat with a screenshot, the Coding model does not see: Coding answers, the Pictures model reads the picture for it', settings: { routes: { coding: r('key', 'coder-1'), vision: r('home', 'llava:13b') } }, conv: { mode: 'coding' }, text: 'The layout breaks like this on my phone, fix the CSS', photo: true, want: 'key/coder-1', alsoAsked: 'home/llava:13b' },
  { id: 'c6', job: 'coding', what: 'private coding chat: the Private model, never the cloud Coding model', settings: { routes: { coding: r('key', 'coder-1'), private: r('home', 'qwen3:4b') } }, conv: { mode: 'coding', private: true }, text: 'Refactor the tax script', want: 'home/qwen3:4b' },
  { id: 'c7', job: 'coding', what: 'coding chat with its own model: that model', settings: { routes: { coding: r('key', 'coder-1') } }, conv: { mode: 'coding', providerId: 'key', model: 'big-1' }, text: 'Run the tests', want: 'key/big-1' },
  { id: 'c8', job: 'coding', what: 'Auto for coding: a strong coding model with tools', settings: { autoJobs: ['coding'], routes: {} }, conv: { mode: 'coding' }, text: 'Write the migration for the new table', want: ['key/coder-1', 'key/big-1', 'home/qwen3-coder:30b'] },
  // ---- pictures ----
  { id: 'p1', job: 'pictures', what: 'a photo with a Pictures model', settings: { routes: { vision: r('home', 'llava:13b') } }, text: 'What plant is this?', photo: true, want: 'home/llava:13b' },
  { id: 'p2', job: 'pictures', what: 'a photo, no Pictures model: the talking model (the picture is read for it)', text: 'What plant is this?', photo: true, want: 'home/qwen3:8b' },
  { id: 'p3', job: 'pictures', what: 'the next plain message after a photo: back on the talking model', settings: { routes: { vision: r('home', 'llava:13b') } }, before: [{ text: 'What plant is this?', photo: true }], text: 'Thanks! How often should I water it?', want: 'home/qwen3:8b' },
  { id: 'p4', job: 'pictures', what: 'a photo in a private chat with a cloud Pictures model: stays on this computer', settings: { routes: { vision: r('key', 'big-vision'), private: r('home', 'qwen3:4b') } }, conv: { private: true }, text: 'Is this rash anything to worry about?', photo: true, want: 'home/qwen3:4b' },
  { id: 'p5', job: 'pictures', what: 'Auto for pictures: a model that sees', settings: { autoJobs: ['vision'] }, text: 'What does this sign say?', photo: true, want: ['home/llava:13b', 'home/gemma3:12b', 'key/gpt-5-vision', 'key/big-vision'] },
  { id: 'p6', job: 'pictures', what: 'a Pictures model that cannot see (by its name): the talking model that sees instead', settings: { routes: { vision: r('home', 'qwen3:4b') }, defaultModel: 'gemma3:12b' }, text: 'What is in this photo?', photo: true, want: 'home/gemma3:12b' },
  { id: 'p7', job: 'pictures', what: 'her own model set and a Pictures model: the photo goes to Pictures', settings: { routes: { vision: r('home', 'llava:13b') }, companionModel: r('home', 'qwen3:8b') }, text: 'Look at my new haircut', photo: true, want: 'home/llava:13b' },
  // ---- quick replies ----
  { id: 'q1', job: 'quick', what: 'Token Saver on with a Quick model', settings: { routes: { quick: r('home', 'qwen3:4b') }, tokenSaver: { mode: 'on' } }, text: 'hey, how are you?', want: 'home/qwen3:4b' },
  { id: 'q2', job: 'quick', what: 'the quick model asked for (Alexa)', settings: { routes: { quick: r('home', 'qwen3:4b') } }, text: 'what time is it in Tokyo?', opts: { quickModel: true }, want: 'home/qwen3:4b' },
  { id: 'q3', job: 'quick', what: 'Token Saver on, no Quick model: the talking model', settings: { tokenSaver: { mode: 'on' } }, text: 'hey, how are you?', want: 'home/qwen3:8b' },
  { id: 'q4', job: 'quick', what: 'a Quick model set, Token Saver off: the talking model', settings: { routes: { quick: r('home', 'qwen3:4b') } }, text: 'hey, how are you?', want: 'home/qwen3:8b' },
  { id: 'q5', job: 'quick', what: 'Token Saver on with a cloud Quick model, private chat: stays on this computer', settings: { routes: { quick: r('key', 'mini-1'), private: r('home', 'qwen3:4b') }, tokenSaver: { mode: 'on' } }, conv: { private: true }, text: 'hey, quick one', want: 'home/qwen3:4b' },
  { id: 'q6', job: 'quick', what: 'a small background job with a Quick model', settings: { routes: { quick: r('home', 'qwen3:4b') } }, text: '', background: 'quick', want: 'home/qwen3:4b' },
  { id: 'q7', job: 'quick', what: 'a small background job, no Quick model: Background', settings: { routes: { background: r('key', 'mini-1') } }, text: '', background: 'quick', want: 'key/mini-1' },
  { id: 'q8', job: 'quick', what: 'a small background job, nothing set: the default', text: '', background: 'quick', want: 'home/qwen3:8b' },
  // ---- private chats ----
  { id: 'v1', job: 'private', what: 'private chat with a Private model', settings: { routes: { private: r('home', 'qwen3:4b') }, defaultProviderId: 'key', defaultModel: 'big-1' }, conv: { private: true }, text: 'I need to talk about my debt', want: 'home/qwen3:4b' },
  { id: 'v2', job: 'private', what: 'private chat, no Private model, a cloud default: refused, nothing sent', settings: { defaultProviderId: 'key', defaultModel: 'big-1' }, conv: { private: true }, text: 'I need to talk about my debt', want: 'refused' },
  { id: 'v3', job: 'private', what: 'private chat, no Private model, a local default: the default', conv: { private: true }, text: 'I need to talk about my debt', want: 'home/qwen3:8b' },
  { id: 'v4', job: 'private', what: 'private chat, the default is an Ollama cloud model: refused', settings: { defaultModel: 'gemma4:31b-cloud' }, conv: { private: true }, text: 'I need to talk about my debt', want: 'refused' },
  { id: 'v5', job: 'private', what: 'private chat, a research ask with a cloud Research model: Private', settings: { routes: { research: r('key', 'big-1'), private: r('home', 'qwen3:4b') } }, conv: { private: true }, text: 'Can you research debt relief options for me?', want: 'home/qwen3:4b' },
  { id: 'v6', job: 'private', what: 'private chat, her own model is in the cloud: Private', settings: { routes: { private: r('home', 'qwen3:4b') }, companionModel: r('key', 'big-1') }, conv: { private: true }, text: 'Just between us', want: 'home/qwen3:4b' },
  { id: 'v7', job: 'private', what: 'private chat with its own cloud model: refused', conv: { private: true, providerId: 'key', model: 'big-1' }, text: 'Just between us', want: 'refused' },
  { id: 'v8', job: 'private', what: '"Nothing leaves this computer", a cloud default and a local Private model: the Private model', settings: { routes: { private: r('home', 'qwen3:4b') }, defaultProviderId: 'key', defaultModel: 'big-1' }, privateLocal: true, text: 'Hello', want: 'home/qwen3:4b' },
  { id: 'v9', job: 'private', what: 'private chat with Auto for talking and no Private model: a model on this computer', settings: { autoJobs: ['chat'], defaultProviderId: 'key', defaultModel: 'big-1' }, conv: { private: true }, text: 'Just between us', want: ['home/qwen3:8b', 'home/qwen3:4b', 'home/gemma3:12b', 'home/llava:13b', 'home/qwen3-coder:30b'] },
  // ---- research (measured before; kept as a control) ----
  { id: 'r1', job: 'research', what: 'a research ask with a Research model', settings: { routes: { research: r('key', 'big-1') } }, text: 'Can you research the best heat pumps for a cold climate?', want: 'key/big-1' },
  { id: 'r2', job: 'research', what: 'a plain message with a Research model: the talking model', settings: { routes: { research: r('key', 'big-1') } }, text: 'I had a long day.', want: 'home/qwen3:8b' },
];

/** Models each provider lists (Auto reads these). */
const LISTS: Record<string, string[]> = { home: ['qwen3:8b', 'qwen3:4b', 'gemma3:12b', 'llava:13b', 'qwen3-coder:30b'], key: ['big-1', 'coder-1', 'mini-1', 'gpt-5-vision', 'big-vision'] };

interface Result { id: string; job: Job; what: string; want: string | string[]; got: string; ok: boolean }

async function runCase(c: Case): Promise<Result> {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  setPrivateLocal(Boolean(c.privateLocal));
  let got = '';
  try {
    app.vault.set('provider:key', 'sk-test');
    // Which provider each model request went to (the scripted provider records the request only).
    const calls: string[] = [];
    app.providerFactory = (config) => {
      const fake = new FakeProvider(config, app.script, app.requests);
      const stream = fake.stream.bind(fake);
      fake.stream = (req) => {
        calls.push(`${config.id}/${req.model}`);
        return stream(req);
      };
      return fake;
    };
    app.settings.update({ ...BASE, ...c.settings } as Partial<Settings>);
    // Auto reads the provider's model list; here a fixed one (no network).
    // Only what routing reads; every other method of the catalog does nothing here.
    const quiet = <T extends object>(o: T): T => new Proxy(o, { get: (t, k) => (k in t ? t[k as keyof T] : () => undefined) });
    (app as unknown as { modelCatalog: unknown }).modelCatalog = quiet({ view: (id: string) => ({ entries: (LISTS[id] ?? []).map((m) => ({ id: m })) }), wrap: <P>(p: P) => p });
    // What Ollama's capabilities would say about tools and pictures (Auto and the picture rules read it).
    (app as unknown as { modelContext: unknown }).modelContext = quiet({
      limits: (_p: ProviderConfig, model: string) => ({ limits: { tools: !/llava/.test(model), vision: /llava|gemma3|vision/.test(model) } }),
      hardware: () => ({ kind: 'gpu', basis: 'this-machine', vramGb: 24 }),
    });
    const conv = app.store.createConversation({ title: c.id, mode: c.conv?.mode, private: c.conv?.private, providerId: c.conv?.providerId, model: c.conv?.model });
    if (c.background) {
      try {
        const chain = resolveChain(app, conv, c.background);
        got = `${chain[0].provider.config.id}/${chain[0].model}`;
      } catch {
        got = 'refused';
      }
    } else {
      const withPhoto = (photo?: boolean, o: TurnOptions = {}): TurnOptions => (photo ? { ...o, images: [app.uploads!.save(PIC).id] } : o);
      for (const b of c.before ?? []) for await (const _ of runTurn(app, conv.id, b.text, undefined, withPhoto(b.photo))) void _;
      const start = app.requests.length;
      const callStart = calls.length;
      let error = '';
      for await (const ev of runTurn(app, conv.id, c.text, undefined, withPhoto(c.photo, c.opts))) if (ev.type === 'error') error ||= ev.message;
      // The turn's main request (it carries her instructions and the tools): the model that answered.
      const i = app.requests.slice(start).findIndex((q) => q.messages.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(c.text)));
      got = i >= 0 ? calls[callStart + i] : error ? 'refused' : '(no request)';
      if (c.alsoAsked && !calls.slice(callStart).includes(c.alsoAsked)) got += ` (${c.alsoAsked} was not asked)`;
      if (process.env.ROUTE_DEBUG && error) console.log(c.id, error.slice(0, 200));
    }
  } finally {
    setPrivateLocal(false);
    app.store.close();
    cleanup();
  }
  const wants = Array.isArray(c.want) ? c.want : [c.want];
  return { id: c.id, job: c.job, what: c.what, want: c.want, got, ok: wants.includes(got) };
}

// ---------- part 2: Auto's picks among a real Ollama's models ----------

interface AutoRow { job: AutoJob | 'private'; pick: string[]; ok: boolean; why: string }
async function autoPart(base: string): Promise<{ models: AutoCand[]; rows: AutoRow[] }> {
  const root = base.replace(/\/+$/, '').replace(/\/v1$/, '');
  const tags = (await (await fetch(`${root}/api/tags`)).json()) as { models: { name: string }[] };
  const models: AutoCand[] = [];
  for (const { name } of tags.models.filter((m) => /cloud/.test(m.name))) {
    const show = (await (await fetch(`${root}/api/show`, { method: 'POST', body: JSON.stringify({ model: name }) })).json()) as { capabilities?: string[] };
    const caps = show.capabilities ?? [];
    let firstMs: number | undefined;
    if (opt.first) {
      const t0 = Date.now();
      try {
        const res = await fetch(`${root}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name, stream: true, max_tokens: 400, messages: [{ role: 'user', content: 'Say hi in three words.' }] }), signal: AbortSignal.timeout(90_000) });
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (/"content":"[^"]/.test(dec.decode(value))) {
            firstMs = Date.now() - t0;
            break;
          }
        }
        await reader.cancel().catch(() => {});
      } catch {
        firstMs = 90_000;
      }
    }
    // A cloud model through the owner's Ollama: not on this computer, no per-call bill (a subscription).
    models.push({ providerId: 'ollama', provider: 'Ollama', model: name, local: false, billing: 'subscription', tools: caps.includes('tools'), vision: caps.includes('vision'), ...(firstMs !== undefined ? { firstMs } : {}) });
  }
  const by = (n: string) => models.find((m) => m.model === n)!;
  const rows: AutoRow[] = [];
  for (const job of ['chat', 'coding', 'vision', 'research'] as AutoJob[]) {
    const picks = autoChoose(models, job);
    const first = picks[0] && by(picks[0].model);
    const STRONG = /kimi-k[23]|glm-5(?!\.\d+-flash)|deepseek-v[34](?!.*flash)|-pro\b|:\d{3}b|gpt-oss:120b|minimax/i;
    const ok = Boolean(first) && (job === 'vision' ? first.vision === true : first.tools === true) && (job === 'coding' || job === 'research' ? STRONG.test(first.model) || /code/.test(first.model) : true);
    rows.push({ job, pick: picks.map((p) => p.model), ok, why: picks[0]?.why ?? '(none)' });
  }
  const priv = autoChoose(models, 'chat', { localOnly: true });
  rows.push({ job: 'private', pick: priv.map((p) => p.model), ok: priv.length === 0, why: priv.length ? priv[0].why : 'none: every one of these runs off this computer' });
  return { models, rows };
}

const results: Result[] = [];
for (const c of CASES) results.push(await runCase(c));
const jobs = [...new Set(CASES.map((c) => c.job))];
console.log('Routing cases (scripted models, the whole turn):');
for (const j of jobs) {
  const rs = results.filter((x) => x.job === j);
  console.log(`  ${j.padEnd(9)} ${rs.filter((x) => x.ok).length}/${rs.length}`);
  for (const x of rs.filter((y) => !y.ok)) console.log(`    MISS ${x.id} ${x.what}: wanted ${Array.isArray(x.want) ? x.want.join(' or ') : x.want}, got ${x.got}`);
}
let auto: Awaited<ReturnType<typeof autoPart>> | undefined;
if (opt.ollama) {
  auto = await autoPart(opt.ollama);
  console.log(`\nAuto's picks among ${auto.models.length} cloud models of ${opt.ollama}${opt.first ? ' (with a real time to the first word each)' : ''}:`);
  for (const m of auto.models) console.log(`  ${m.model.padEnd(32)} tools ${m.tools ? 'yes' : 'no '} pictures ${m.vision ? 'yes' : 'no '}${m.firstMs !== undefined ? ` first word ${(m.firstMs / 1000).toFixed(1)} s` : ''}`);
  for (const x of auto.rows) console.log(`  ${x.ok ? 'ok  ' : 'MISS'} ${String(x.job).padEnd(9)} ${x.pick.join(', ') || '(none)'} · ${x.why}`);
}
const out = opt.out || join(ROOT, 'evals', 'results', `${new Date().toISOString().slice(0, 10)}-routing.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify({ eval: 'routing (scripts/eval-routing.ts)', at: new Date().toISOString(), cases: results, byJob: Object.fromEntries(jobs.map((j) => [j, { passed: results.filter((x) => x.job === j && x.ok).length, of: results.filter((x) => x.job === j).length }])), auto }, null, 2)}\n`);
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} routing cases. Results: ${out}`);
process.exitCode = results.every((x) => x.ok) && (!auto || auto.rows.every((x) => x.ok)) ? 0 : 1;
