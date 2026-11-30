// T133 (owner, 2026-11-30): "a thinking switch next to the model selector ... coded correctly to have the
// desired effect depending on selection". This file is the one place that knows, per service and model,
// which thinking levels a model really takes and the word each service wants for them. The providers
// (src/providers/*.ts) send the level through `wireEffort`; the message box's switch (web/chat-think.js)
// offers only the levels `thinkingLevels` returns, through GET /api/conversations/:id/model.
//
// Sources (checked 2026-11-30): Anthropic "Effort" (output_config.effort: low, medium, high, xhigh, max per
// model; older models take a thinking budget instead), OpenAI model pages (reasoning.effort /
// reasoning_effort: none, minimal, low, medium, high, xhigh, max per model), xAI "Reasoning"
// (reasoning_effort per Grok model; grok-4 and the fast models take none), Ollama "Thinking" (think:
// true/false, or a level for gpt-oss), OpenRouter (reasoning.effort, up to xhigh).
//
// A model this file does not know gets a short, safe list (or none), and a level a model refuses is
// remembered for the rest of the session: the next call goes without it and the switch stops offering it.
import type { ChatRequest, ProviderConfig } from './providers/types.ts';
import { claudeModel, claudeTraits } from './providers/claude-traits.ts';
import { billingOf } from './usage.ts';
import { isOllamaDaemon } from './model-context.ts';
import { netFetch } from './net-guard.ts';

/** The app's own levels (a chat's `thinking`, Settings → thinking). */
export type ThinkLevel = 'quick' | 'balanced' | 'thorough' | 'max';
export const THINK_LEVELS: readonly ThinkLevel[] = ['quick', 'balanced', 'thorough', 'max'];
/** The words services use, least to most. */
export type Effort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const ORDER: readonly Effort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const rank = (e: Effort): number => ORDER.indexOf(e);

/** How a service is told: the request field it takes. */
export type ThinkWire =
  | 'openai-responses' // ChatGPT plan / Responses API: reasoning.effort
  | 'openai-chat' // OpenAI-style Chat Completions (OpenAI, xAI, Gemini): reasoning_effort
  | 'openrouter' // reasoning: { effort }
  | 'ollama' // think: false/true or a level (gpt-oss); /v1: reasoning_effort
  | 'claude-effort' // output_config.effort
  | 'claude-budget' // thinking: { type: 'enabled', budget_tokens }
  | 'claude-cli' // claude --effort
  | 'grok-cli'; // grok --reasoning-effort

export interface ThinkingControl {
  /** The efforts this model takes, least to most (refused ones left out). */
  efforts: Effort[];
  /** The model's own level when nothing is sent. */
  default: Effort;
  wire: ThinkWire;
  /** The app levels the switch offers (always with 'balanced'); empty means no switch. */
  levels: ThinkLevel[];
  /** What deeper thinking costs: per token ('api'), the plan's quota ('subscription'), nothing ('local'). */
  cost: 'api' | 'subscription' | 'local';
}

interface Known {
  efforts: Effort[];
  default: Effort;
}
const E = (efforts: Effort[], def: Effort): Known => ({ efforts, default: def });

// ---------- per family ----------

/** OpenAI models (API key, ChatGPT plan, OpenRouter "openai/…"). Undefined: not an OpenAI name. Null: no control. */
export function openAiKnown(model: string): Known | null | undefined {
  const m = model.toLowerCase().replace(/^openai\//, '');
  if (/^(gpt-3|gpt-4|chatgpt-4o|gpt-4o|davinci|babbage)/.test(m)) return null;
  if (/chat-latest|-chat\b|search-preview|audio|realtime|transcribe|tts|image|embedding/.test(m)) return null;
  if (/^o1-mini/.test(m)) return null;
  if (/^o\d/.test(m)) return E(['low', 'medium', 'high'], 'medium');
  if (/^gpt-oss/.test(m)) return E(['low', 'medium', 'high'], 'medium');
  const g6 = /^gpt-6(?:\.(\d+))?(?:-([a-z]+))?/.exec(m);
  if (g6) {
    const minor = Number(g6[1] ?? 0);
    const kind = g6[2] ?? '';
    // GPT-6 Sol and Luna take none; 6.1 Sol and later, and Astra, start at low.
    if (minor === 0 && (kind === 'sol' || kind === 'luna')) return E(['none', 'low', 'medium', 'high', 'xhigh', 'max'], 'medium');
    return E(['low', 'medium', 'high', 'xhigh', 'max'], 'medium');
  }
  const g5 = /^gpt-5(?:\.(\d+))?(-[a-z0-9.-]+)?/.exec(m);
  if (g5) {
    const minor = Number(g5[1] ?? 0);
    const rest = g5[2] ?? '';
    if (/-pro\b/.test(rest)) return null; // high only
    const codex = /codex/.test(rest);
    if (minor === 0) return codex ? E(['low', 'medium', 'high'], 'medium') : E(['minimal', 'low', 'medium', 'high'], 'medium');
    if (minor === 1) return /codex-max/.test(rest) ? E(['low', 'medium', 'high', 'xhigh'], 'medium') : codex ? E(['low', 'medium', 'high'], 'medium') : E(['none', 'low', 'medium', 'high'], 'medium');
    return codex ? E(['low', 'medium', 'high', 'xhigh'], 'medium') : E(['none', 'low', 'medium', 'high', 'xhigh'], 'medium');
  }
  if (/^gpt-\d/.test(m)) return E(['low', 'medium', 'high'], 'medium'); // a newer name: the levels all of them take
  return undefined;
}

/** Grok models (API, CLI, OpenRouter "x-ai/…"). */
export function grokKnown(model: string): Known | null | undefined {
  const m = model.toLowerCase().replace(/^x-ai\//, '');
  if (!/^grok/.test(m)) return undefined;
  if (/^grok-3-mini/.test(m)) return E(['low', 'high'], 'low');
  if (/^grok-(2|3)\b|^grok-code|^grok-4(-\d{4}|-fast|-latest)?$|^grok-4-fast|^grok-4\.1-fast|non-reasoning|^grok-beta|^grok-vision/.test(m)) return null;
  const v = /^grok-(\d+)(?:\.(\d+))?/.exec(m);
  if (!v) return E(['low', 'medium', 'high'], 'high');
  const major = Number(v[1]);
  const minor = Number(v[2] ?? 0);
  if (major === 4 && minor === 3) return E(['none', 'low', 'medium'], 'low');
  if (major === 4 && minor === 20) return E(['low', 'medium', 'high', 'xhigh'], 'high');
  if (major === 4 && minor === 5) return E(['low', 'medium', 'high'], 'high');
  if (major === 4 && minor >= 6) return E(['low', 'medium', 'high', 'xhigh'], 'high');
  if (major === 4) return null;
  return E(['low', 'medium', 'high'], 'high');
}

/** Claude on the Messages API (or OpenRouter "anthropic/…"): effort where taken, else a thinking budget. */
export function claudeKnown(model: string): (Known & { budget?: boolean }) | null | undefined {
  const name = model.replace(/^anthropic\//i, '');
  const c = claudeModel(name);
  if (!c) return undefined;
  const t = claudeTraits(name);
  if (t.effort) {
    const v = c.version;
    const preview = /preview/i.test(name);
    const xhigh = c.family === 'fable' || (c.family === 'mythos' && !preview) || (c.family === 'opus' && v >= 4.7) || (c.family === 'sonnet' && v >= 5) || (c.family === 'haiku' && v >= 5.5);
    const def: Effort = (c.family === 'opus' && v >= 5.5) || (c.family === 'haiku' && v >= 5.5) ? 'medium' : 'high';
    return E(['low', 'medium', 'high', ...(xhigh ? (['xhigh'] as Effort[]) : []), 'max'], def);
  }
  // Extended thinking with a budget: Claude 3.7 Sonnet, the 4.x models before effort. Off by default.
  const v = c.version;
  const budget = (c.family === 'sonnet' && v >= 3.7) || (c.family === 'opus' && v >= 4) || (c.family === 'haiku' && v >= 4.5);
  return budget ? { ...E(['none', 'high', 'max'], 'none'), budget: true } : null;
}

/** Gemini through its OpenAI-compatible address (reasoning_effort). */
function geminiKnown(model: string): Known | null | undefined {
  const m = model.toLowerCase().replace(/^(google\/|models\/)/, '');
  if (!/^gemini/.test(m)) return undefined;
  if (/^gemini-[3-9]/.test(m)) return E(['low', 'high'], 'high');
  if (/^gemini-2\.5-flash/.test(m)) return E(['none', 'low', 'medium', 'high'], 'medium');
  if (/^gemini-2\.5/.test(m)) return E(['low', 'medium', 'high'], 'medium');
  return null;
}

/**
 * Ollama (on your hardware or Ollama Cloud): gpt-oss takes a level and can't be switched off; the
 * thinking models below take on or off (shown as none / high); every other model has no switch.
 */
export function ollamaKnown(model: string): Known | undefined {
  const m = model.toLowerCase();
  if (/gpt-oss/.test(m)) return E(['low', 'medium', 'high'], 'medium');
  if (/qwen3(?!-?coder)(?![^:]*instruct)|qwq|deepseek-(r1|v3\.[1-9]|v4)|magistral|kimi-k2[^:]*thinking|kimi-k2\.[5-9]|glm-(4\.[6-9]|[5-9])|minimax-m2|phi4-reasoning|cogito|nemotron[^:]*(nano|super)/.test(m)) return E(['none', 'high'], 'high');
  return undefined;
}

// ---------- Ollama's own answer (T138) ----------

/**
 * T138: what an Ollama daemon says a model can do (POST /api/show "capabilities", which lists
 * "thinking" for a thinking model), asked once per daemon and model and kept for the session. Its
 * answer beats the name rules above; a model it has not answered for (not asked yet, an older
 * Ollama without the list, Ollama's cloud API) falls back to them. A failed ask is tried again after
 * a while, never on every message.
 */
const showCaps = new Map<string, { thinking: boolean | undefined; at: number; failed?: boolean }>();
const showInflight = new Map<string, Promise<void>>();
const SHOW_RETRY_MS = 10 * 60_000;
const daemonRoot = (baseUrl: string) => baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
const capKey = (baseUrl: string, model: string) => `${daemonRoot(baseUrl)} ${model}`;
async function askShow(root: string, model: string): Promise<unknown> {
  const r = await netFetch(`${root}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) });
  if (!r.ok) {
    await r.body?.cancel().catch(() => undefined);
    throw new Error(`answered ${r.status}`);
  }
  return r.json();
}
let showModel: (root: string, model: string) => Promise<unknown> = askShow;
/** Tests: how /api/show is asked (default: POST through the network guard). */
export function setOllamaShow(fn?: (root: string, model: string) => Promise<unknown>): void {
  showModel = fn ?? askShow;
}
/** Tests. */
export function resetOllamaCaps(): void {
  showCaps.clear();
  showInflight.clear();
}
/** /api/show's capabilities: does the list name "thinking" (undefined when the answer has no list). */
export function thinkingFromShow(body: unknown): boolean | undefined {
  const c = (body as { capabilities?: unknown } | undefined)?.capabilities;
  return Array.isArray(c) ? c.includes('thinking') : undefined;
}
/** What the daemon said about this model's thinking (undefined: not known). */
export function ollamaThinkingCap(config: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string): boolean | undefined {
  if (!isOllamaDaemon(config)) return undefined;
  return showCaps.get(capKey(config.baseUrl, model))?.thinking;
}
/**
 * Asks the daemon once for this model (at most `waitMs` waited; the answer is kept when it comes
 * later). Does nothing for anything but an Ollama daemon, for a model already answered, or for one
 * whose ask failed a short while ago. Never throws.
 */
export async function learnOllamaThinking(config: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string, waitMs = 1500, now: () => number = Date.now): Promise<void> {
  if (!model || !isOllamaDaemon(config)) return;
  const k = capKey(config.baseUrl, model);
  const had = showCaps.get(k);
  if (had && (!had.failed || now() - had.at < SHOW_RETRY_MS)) return;
  let p = showInflight.get(k);
  if (!p) {
    p = showModel(daemonRoot(config.baseUrl), model)
      .then((body) => void showCaps.set(k, { thinking: thinkingFromShow(body), at: now() }))
      .catch(() => void showCaps.set(k, { thinking: undefined, at: now(), failed: true }))
      .finally(() => showInflight.delete(k));
    showInflight.set(k, p);
  }
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([p, new Promise<void>((r) => (timer = setTimeout(r, waitMs)).unref?.())]);
  clearTimeout(timer);
}

/** An Ollama model's efforts: the daemon's answer first (no thinking: no control), else the name rules. */
function ollamaModel(config: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string): Known | null | undefined {
  const cap = ollamaThinkingCap(config, model);
  if (cap === false) return null;
  const byName = ollamaKnown(model);
  if (cap === true) return byName ?? E(['none', 'high'], 'high');
  return byName;
}

// ---------- refusals (this session) ----------

const refused = new Map<string, Set<Effort>>();
const rkey = (providerId: string, model: string) => `${providerId}\u0000${model}`;
/** A model refused this effort: it is not sent again this session, and the switch stops offering it. */
export function refuseEffort(providerId: string, model: string, effort: Effort): void {
  const k = rkey(providerId, model);
  const s = refused.get(k) ?? new Set<Effort>();
  s.add(effort);
  refused.set(k, s);
  console.warn(`thinking: ${model} refused the level "${effort}"; it goes without it from now on`);
}
export function refusedEfforts(providerId: string, model: string): ReadonlySet<Effort> {
  return refused.get(rkey(providerId, model)) ?? new Set();
}
/**
 * A refusal in the service's words: when they name the level sent ("does not support 'none'"), only
 * that level is left out; otherwise ("does not support thinking") every level is, for that model.
 */
export function refuseFrom(providerId: string, model: string, effort: Effort, said: string): void {
  const q = '[\'"\\u0060]';
  if (new RegExp(q + effort + q).test(said)) return refuseEffort(providerId, model, effort);
  for (const e of ORDER) refused.set(rkey(providerId, model), (refused.get(rkey(providerId, model)) ?? new Set<Effort>()).add(e));
  console.warn(`thinking: ${model} took no thinking level; it goes without one from now on`);
}
/** Tests. */
export function resetRefusals(): void {
  refused.clear();
}
/** Does this error from a service say the thinking level was refused? */
export function refusedThinking(message: string): boolean {
  return /reasoning|effort|think|budget_tokens/i.test(message);
}

// ---------- the one capability function ----------

const isOllamaUrl = (baseUrl: string) => /:11434\b|ollama\.com/i.test(baseUrl);
const host = (baseUrl: string): string => {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** The first answer that is not "unknown" (null = known to have no control). */
const orElse = <T,>(v: T | null | undefined, fb: T | null): T | null => (v === undefined ? fb : v);

/** `k`: the model's efforts; null = known to have no control; undefined = not known (a provider's own fallback may apply). */
function known(config: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string): { k: Known | null | undefined; wire: ThinkWire } {
  switch (config.kind) {
    case 'chatgpt':
      return { k: orElse(openAiKnown(model), E(['low', 'medium', 'high'], 'medium')), wire: 'openai-responses' };
    case 'anthropic': {
      const c = claudeKnown(model);
      return { k: c, wire: c && 'budget' in c && c.budget ? 'claude-budget' : 'claude-effort' };
    }
    case 'claude-code': {
      // The CLI's model aliases: opus and sonnet take effort; a bare "haiku" may be a model that does not.
      if (/^(opus|sonnet)(\[1m\])?$/i.test(model)) return { k: E(['low', 'medium', 'high', 'max'], 'high'), wire: 'claude-cli' };
      const c = claudeKnown(model);
      return { k: c && !('budget' in c && c.budget) ? c : null, wire: 'claude-cli' };
    }
    case 'grok-cli':
      // The CLI takes --reasoning-effort for the Grok 4.x menu levels (T132).
      return { k: orElse(grokKnown(model), E(['low', 'medium', 'high'], 'high')), wire: 'grok-cli' };
    case 'openai-compatible': {
      if (isOllamaUrl(config.baseUrl) || isOllamaDaemon(config)) return { k: ollamaModel(config, model), wire: 'ollama' };
      const h = host(config.baseUrl);
      if (h.endsWith('openrouter.ai')) {
        const c = claudeKnown(model);
        const k = orElse(openAiKnown(model), orElse(grokKnown(model), orElse(c && 'budget' in c && c.budget ? E(['low', 'medium', 'high'], 'none') : c, orElse(geminiKnown(model), /deepseek-r1|qwen3|gpt-oss/i.test(model) ? E(['low', 'medium', 'high'], 'medium') : null))));
        // OpenRouter's scale stops at xhigh.
        return { k: k ? { efforts: k.efforts.filter((e) => e !== 'max'), default: k.default } : null, wire: 'openrouter' };
      }
      if (h === 'api.openai.com') return { k: openAiKnown(model) ?? null, wire: 'openai-chat' };
      if (h === 'api.x.ai') return { k: grokKnown(model) ?? null, wire: 'openai-chat' };
      if (h === 'generativelanguage.googleapis.com') return { k: geminiKnown(model) ?? null, wire: 'openai-chat' };
      return { k: null, wire: 'openai-chat' };
    }
  }
  return { k: null, wire: 'openai-chat' };
}

/**
 * The app levels an effort list offers, each only where it changes something: Quick (low, or the
 * least there is) when it is below the model's own level, Thorough (high) when high is above it, Max
 * (the top) when the list goes past high and past Thorough.
 */
function levelsOf(efforts: Effort[], def: Effort): ThinkLevel[] {
  if (!efforts.length) return [];
  const out: ThinkLevel[] = [];
  const quick = pick(efforts, 'low');
  const deep = pick(efforts, 'high');
  const top = efforts.at(-1)!;
  if (quick && rank(quick) < rank(def)) out.push('quick');
  out.push('balanced');
  if (deep && rank(deep) > rank(def)) out.push('thorough');
  if (rank(top) > rank('high') && rank(top) > rank(def) && top !== (out.includes('thorough') ? deep : undefined)) out.push('max');
  return out.length > 1 ? out : [];
}

/**
 * The levels this model takes on this service: null when it has no thinking control there (the switch
 * is hidden). Refused efforts are left out, and a level whose effort was refused is not offered.
 */
export function thinkingLevels(config: Pick<ProviderConfig, 'id' | 'kind' | 'baseUrl' | 'local'>, model: string): ThinkingControl | null {
  const { k, wire } = known(config, model);
  if (!k) return null;
  const no = refusedEfforts(config.id, model);
  const all = levelsOf(k.efforts, k.default);
  if (!all.length) return null;
  const efforts = k.efforts.filter((e) => !no.has(e));
  const base: ThinkingControl = { efforts, default: k.default, wire, levels: [], cost: billingOf(config as ProviderConfig, model) };
  const levels = all.filter((l) => {
    if (l === 'balanced') return true;
    const want = LEVEL_REASONING[l];
    if (!want) return true;
    const e = pick(k.efforts, want);
    return e !== undefined && !no.has(e);
  });
  return levels.length > 1 ? { ...base, levels } : null;
}

/** The app level as the turn asks for it (ChatRequest.reasoning); Balanced asks for nothing. */
export const LEVEL_REASONING: Record<ThinkLevel, ChatRequest['reasoning']> = { quick: 'low', balanced: undefined, thorough: 'high', max: 'max' };

/**
 * The effort from a list that best matches what was asked: the same word, else the nearest below
 * (thinking off only when little was asked), else the nearest above; 'max' is the top.
 */
function pick(efforts: readonly Effort[], asked: NonNullable<ChatRequest['reasoning']>): Effort | undefined {
  if (!efforts.length) return undefined;
  if (asked === 'max') return efforts.at(-1);
  if (efforts.includes(asked)) return asked;
  if (asked === 'none') return efforts[0];
  const r = rank(asked);
  const below = efforts.filter((e) => rank(e) < r && (e !== 'none' || r <= rank('low'))).at(-1);
  return below ?? efforts.find((e) => rank(e) > r) ?? efforts[0];
}

/**
 * What a provider sends for `reasoning` on this model: the effort word, or undefined to send nothing
 * (nothing asked, a model with no control, or a level it refused this session). `fallback` is the
 * list for a model this file does not know (the provider's behaviour before T133).
 */
export function wireEffort(config: Pick<ProviderConfig, 'id' | 'kind' | 'baseUrl'>, model: string, asked: ChatRequest['reasoning'], fallback?: readonly Effort[]): Effort | undefined {
  if (!asked) return undefined;
  const { k } = known(config, model);
  const list = k === null ? undefined : (k?.efforts ?? fallback);
  if (!list) return undefined;
  const e = pick(list, asked);
  if (!e || refusedEfforts(config.id, model).has(e)) return undefined;
  return e;
}

/** Thinking budget (tokens) for Claude models that take a budget instead of effort. */
export const CLAUDE_BUDGET: Partial<Record<Effort, number>> = { high: 8_192, max: 24_576 };
