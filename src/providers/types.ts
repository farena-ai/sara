import { isPrivateLocalError, netFetch, pinnedFetch, resolvePublicTarget } from '../net-guard.ts';
import { enf } from '../i18n.ts';
export type Role = 'system' | 'user' | 'assistant' | 'tool';

/** A tool invocation requested by the model. `arguments` is the parsed JSON object. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * Z5: a model's thinking blocks from one step, exactly as the provider sent them (signed; often with
 * no readable text). The same model gets them back with the tool results of that step, so it carries
 * on from its own reasoning instead of working it out again. Kept in memory for the turn, never saved
 * and never shown.
 */
export interface KeptThinking {
  model: string;
  blocks: unknown[];
}

/** Z5: each assistant step that has kept thinking gets it attached (keyed by the step's first tool call). */
export function withKeptThinking(messages: ChatMessage[], kept: ReadonlyMap<string, KeptThinking>): ChatMessage[] {
  if (!kept.size) return messages;
  return messages.map((m) => {
    const k = m.role === 'assistant' && m.toolCalls?.length ? kept.get(m.toolCalls[0]!.id) : undefined;
    return k && m.role === 'assistant' ? { ...m, thinking: k } : m;
  });
}

export type ChatMessage =
  | { role: 'system'; content: string }
  /** Phase 116: `steer` = a message the owner sent while she worked, right after tool results (adapters that can't take that shape fold it). */
  | { role: 'user'; content: string; images?: ImageData[]; steer?: boolean }
  /** Z5: `thinking` = what the model thought before these tool calls, to hand back as it came (this turn only; never stored). */
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; thinking?: KeptThinking }
  /** Phase 49: `images` are screenshots a tool took for the model to look at. */
  | { role: 'tool'; toolCallId: string; name: string; content: string; images?: ImageData[] };

/**
 * Phase 116 (BR2 risk 1): for APIs that refuse a user line straight after tool results (strict
 * tool → assistant ordering), a steer is folded into the tool result before it, labelled, so
 * nothing is lost. A steer with pictures stays its own line (a tool result can't carry them).
 */
export function foldSteers(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const prev = out.at(-1);
    if (m.role === 'user' && m.steer && !m.images?.length && prev?.role === 'tool') {
      out[out.length - 1] = { ...prev, content: `${prev.content}\n\n[Message from the person you are helping, sent while this step ran:]\n${m.content}` };
      continue;
    }
    out.push(m);
  }
  return out;
}

/** A photo sent to a vision model (base64, no data: prefix). */
export interface ImageData {
  mime: string;
  data: string;
}

/** Tool definition sent to the model. `parameters` is a JSON Schema object. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  temperature?: number;
  maxTokens?: number;
  /**
   * How much the model may "think" first. 'none' for background chores (memory notes) so a
   * reasoning model doesn't spend its whole budget thinking. Sent where the API supports it.
   * T133: 'max' is the model's deepest level (src/thinking-levels.ts maps every value to the word
   * each service and model takes, or to nothing where it has no control).
   */
  reasoning?: 'none' | 'low' | 'medium' | 'high' | 'max';
  /**
   * Z5: the answer must be JSON that fits this schema. Sent where the API can hold the model to it
   * (Claude models through the Anthropic API); elsewhere it is ignored, so the prompt must still ask
   * for JSON and the caller must still parse with care.
   */
  json?: { schema: Record<string, unknown> };
  signal?: AbortSignal;
  /** Business admission requires complete, exact aggregate usage; unknown counts stay non-finite. */
  strictUsage?: boolean;
  /** Optional total raw streaming-response byte ceiling, checked before SSE buffering. */
  maxResponseBytes?: number;
  /** Business requests require the configured canonical endpoint and refuse all redirects. */
  redirect?: 'error';
  /**
   * 3.4.1: Ollama on your own computer: the context to load the model with (options.num_ctx). Its
   * OpenAI-compatible endpoint ignores it, so the request goes to Ollama's own /api/chat.
   */
  numCtx?: number;
  /**
   * F12 (src/grok-search.ts): the Grok subscription may use its own web and X search in this call
   * ("Let Grok search the web itself", checked by the turn). Other providers ignore it.
   */
  selfSearch?: boolean;
}

/** Streamed output: text deltas as they arrive; tool calls once fully assembled. */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  /** A long tool call is still arriving (e.g. a big file being written): how much so far. */
  | { type: 'tool_progress'; name: string; chars: number; path?: string }
  /**
   * Phase 63: a raw piece of a tool call's arguments as the model writes it (`args` is only the
   * new part). `index` tells parallel calls apart. Only for showing: never run anything from it.
   */
  | { type: 'tool_delta'; index: number; id?: string; name?: string; args: string }
  /** Phase 52: the token counts the provider reported for this call (once, at the end). */
  | { type: 'usage'; input: number; output: number; cached?: number }
  /**
   * Fred fix B: the model's private reasoning (Ollama's `reasoning`, `reasoning_content`, /api/chat
   * `thinking`): only how much there was, once at the end. Never shown and never saved as her words.
   */
  | { type: 'reasoning'; chars: number }
  /** Z5: the step's thinking blocks, to hand back with its tool results (see KeptThinking). */
  | { type: 'thinking'; kept: KeptThinking }
  /**
   * X1: why the model stopped, when it was not on its own: 'length' = the reply hit the output limit
   * (a tool call being written then is incomplete), 'refusal' = the provider's safety system declined.
   */
  | { type: 'stop'; reason: 'length' | 'refusal' }
  /** F12: the model searched the web (or X) itself, inside its own program: what for and what came back. */
  | { type: 'self_search'; query?: string; sources: { url: string; title?: string }[] }
  /**
   * F12: a command-line agent finished: how many model steps it took and what tools it reached for
   * (`searchTool` = Grok's extra search_tool step before one of Sara's tools; `builtins` = its own
   * tools that were called anyway). For the debug log, so turn time can be compared.
   */
  | { type: 'agent_steps'; steps: number; searchTool: number; useTool: number; saraCalls: number; selfSearches: number; builtins: string[]; ms: number };

/**
 * 'chatgpt' = ChatGPT plan via Sign in with ChatGPT; 'claude-code' / 'grok-cli' = subscription
 * models through the vendors' official command-line programs.
 */
export type ProviderKind = 'openai-compatible' | 'anthropic' | 'chatgpt' | 'claude-code' | 'grok-cli';
export const SUBSCRIPTION_KINDS: readonly ProviderKind[] = ['chatgpt', 'claude-code', 'grok-cli'];
/** Subscription command-line agents get text only: a photo never reaches them (2.52.1). */
export const BLIND_KINDS: readonly ProviderKind[] = ['claude-code', 'grok-cli'];
export const seesPictures = (config: { kind: ProviderKind }): boolean => !BLIND_KINDS.includes(config.kind);

/** Stored provider settings. API keys are never stored here; they live in the encrypted vault. */
export interface ProviderConfig {
  id: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  defaultModel?: string;
  /** Runs on hardware the owner controls (eligible for private/local-only conversations). */
  local?: boolean;
  /** Whether this provider needs an API key to work. */
  needsKey?: boolean;
}

export interface Provider {
  readonly config: ProviderConfig;
  listModels(signal?: AbortSignal): Promise<string[]>;
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
  /**
   * 3.4.1: context windows from the provider's own model list (tokens), keyed by model id; may
   * cover more models than the one asked for. Absent where the provider says nothing.
   */
  modelLimits?(model: string, signal?: AbortSignal): Promise<Record<string, import('../model-context.ts').ModelLimits>>;
  /** 3.4.5: an Ollama daemon's /api/ps body (the loaded models and how much of each is on the graphics card). */
  loadedModels?(signal?: AbortSignal): Promise<unknown>;
}

export class ProviderError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}

/** True when a provider rejected the request because the model can't use tools. */
export function isToolsUnsupported(err: unknown): boolean {
  return err instanceof ProviderError && err.status === 400 && /tool/i.test(err.message);
}

export function parseToolArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  } catch {
    return { _raw: raw };
  }
}

/** The provider's own words from an error body (`{"error":{"message":…}}` and the like). */
export function errorDetail(body: string): string {
  let text = body.trim();
  try {
    const j = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown };
    const e = j.error;
    const m = typeof e === 'string' ? e : e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : typeof j.message === 'string' ? j.message : typeof j.detail === 'string' ? j.detail : '';
    if (m) text = m;
  } catch {
    // not JSON: keep the text (an HTML error page becomes nothing useful, so drop it)
    if (/^<!doctype|^<html/i.test(text)) text = '';
  }
  return text.replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * A plain sentence for a failed provider request, with what to do, then the provider's words.
 * T147: each sentence is an enf() template (with and without the provider's words), so the app and
 * the bridges show it in the owner's language; the model and the log still read English.
 */
export function friendlyHttpError(label: string, status: number, detail: string, model?: string): string {
  const p = { label, detail, status, model: model ?? '' };
  const said = Boolean(detail);
  if (status === 401 || status === 403)
    return said ? enf("{label} didn't accept the key or sign-in. Check it in Settings → Models & usage → {label}. ({label} said: {detail})", p) : enf("{label} didn't accept the key or sign-in. Check it in Settings → Models & usage → {label}.", p);
  if (status === 404 && /model/i.test(detail)) return missingModel(label, model, detail, /ollama/i.test(label));
  if (status === 429)
    return said ? enf("{label} says it's busy or the usage limit is reached. Try again in a minute, or set a backup model in Settings → Models & usage. ({label} said: {detail})", p) : enf("{label} says it's busy or the usage limit is reached. Try again in a minute, or set a backup model in Settings → Models & usage.", p);
  if (status === 402 || /insufficient|quota|credit|billing/i.test(detail))
    return said ? enf('{label} needs credit or a paid plan for this. ({label} said: {detail})', p) : enf('{label} needs credit or a paid plan for this.', p);
  if (status >= 500)
    return said ? enf('{label} had a problem on its side (HTTP {status}). Try again in a minute. ({label} said: {detail})', p) : enf('{label} had a problem on its side (HTTP {status}). Try again in a minute.', p);
  return said ? enf('{label} returned HTTP {status}: {detail}', p) : enf('{label} returned HTTP {status}', p);
}

/** T147: "the provider doesn't have that model", with the Ollama download line when `pull`, then the provider's words. */
export function missingModel(label: string, model: string | undefined, detail: string, pull: boolean): string {
  const p = { label, detail, model: model ?? '' };
  if (model && pull)
    return detail ? enf('{label} doesn\'t have the model "{model}". Pick another one in Settings → Models & usage, or download it with: ollama pull {model}. ({label} said: {detail})', p) : enf('{label} doesn\'t have the model "{model}". Pick another one in Settings → Models & usage, or download it with: ollama pull {model}.', p);
  if (model)
    return detail ? enf('{label} doesn\'t have the model "{model}". Pick another one in Settings → Models & usage. ({label} said: {detail})', p) : enf('{label} doesn\'t have the model "{model}". Pick another one in Settings → Models & usage.', p);
  if (pull)
    return detail ? enf("{label} doesn't have the model. Pick another one in Settings → Models & usage, or download it with: ollama pull <model>. ({label} said: {detail})", p) : enf("{label} doesn't have the model. Pick another one in Settings → Models & usage, or download it with: ollama pull <model>.", p);
  return detail ? enf("{label} doesn't have the model. Pick another one in Settings → Models & usage. ({label} said: {detail})", p) : enf("{label} doesn't have the model. Pick another one in Settings → Models & usage.", p);
}

export async function failFromResponse(res: Response, label: string, model?: string): Promise<never> {
  let detail = '';
  try {
    detail = errorDetail((await res.text()).slice(0, 2000));
  } catch {
    // ignore
  }
  throw new ProviderError(friendlyHttpError(label, res.status, detail, model), res.status);
}

/**
 * T154: marks the providers of a {brand} hosted for a friend (src/hosted.ts sets it on every provider
 * its settings hand out). A symbol, so it is never saved or sent. Their model address was checked
 * once when saved (src/routes/models.ts); with this mark every call checks it again and connects
 * only to the address that passed (pinnedFetch, as T138 did for webhooks), so a name that answers
 * differently later (DNS rebinding) can't reach this server or its network.
 */
export const PUBLIC_ONLY = Symbol('publicOnly');
export interface PublicOnly {
  /** SARA_HOSTED_LOCAL_MODELS=1 (tests with a fake model on 127.0.0.1). */
  allowLoopback: boolean;
  /** Tests only: the name lookup (the real DNS otherwise). */
  lookup?: (host: string) => Promise<string[]>;
}
type Marked = { [PUBLIC_ONLY]?: PublicOnly };
export const publicOnlyOf = (config: ProviderConfig): PublicOnly | undefined => (config as ProviderConfig & Marked)[PUBLIC_ONLY];
export const markPublicOnly = (config: ProviderConfig, p: PublicOnly): ProviderConfig => Object.assign({ ...config }, { [PUBLIC_ONLY]: p });

/** fetch() for a provider's own address: netFetch, or for a hosted friend's provider the check and the pinned connect (T154). */
export async function providerFetch(config: ProviderConfig, url: string, init: RequestInit): Promise<Response> {
  const p = publicOnlyOf(config);
  if (!p) return netFetch(url, init);
  let target: { url: URL; address: string };
  try {
    target = await resolvePublicTarget(url, { allowHttp: true, allowLoopback: p.allowLoopback, ...(p.lookup ? { lookup: p.lookup } : {}) });
  } catch (err) {
    if (isPrivateLocalError(err)) throw err;
    throw new ProviderError(enf('Use a model service on the internet: a {brand} hosted for you cannot reach addresses on this server or its network.', {}));
  }
  return pinnedFetch(target.url, target.address, init);
}

/** fetch() that turns "can't connect" into a plain sentence naming the provider and address. */
export async function reach(config: ProviderConfig, url: string, init: RequestInit): Promise<Response> {
  try {
    return await providerFetch(config, url, init);
  } catch (err) {
    // Phase 67: "blocked by private local mode" is the real reason: say that, not "couldn't reach".
    if (init.signal?.aborted || (err as Error).name === 'AbortError' || isPrivateLocalError(err) || err instanceof ProviderError) throw err;
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      /* keep url */
    }
    throw new ProviderError(enf("Couldn't reach {label} at {host}. Is that computer on and its model server running?", { label: config.label, host }));
  }
}

/** Phase 27: the file a tool is writing, read from its arguments while they are still arriving. */
export function partialPath(json: string): string | undefined {
  const m = /"(?:path|file|filename)"\s*:\s*"((?:[^"\\]|\\.){1,300})"/.exec(json);
  if (!m) return undefined;
  try {
    return (JSON.parse(`"${m[1]}"`) as string).split(/[\\/]/).pop() || undefined;
  } catch {
    return undefined;
  }
}
