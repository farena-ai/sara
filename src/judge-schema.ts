// T188: structured answers for the judges. A judge that asks for JSON in its prompt can also send the
// shape (ChatRequest.json) where the service really holds the model to it:
// - Claude on a key (Messages API `output_config.format`, the models that take it: claude-traits.ts);
// - a model an Ollama daemon runs itself (`format` on /api/chat, `response_format` on /v1);
// - T194: the Claude CLI on a subscription (`--json-schema`, src/providers/cli-agent.ts).
// Ollama's `:cloud` models take the field without error but do not hold the answer to it (T146), so
// they get the prompt alone, as every other service does. The prompt still asks for the same JSON and
// the judge's own free-text parser reads the answer either way, so a shaped answer and a loose one
// give the same verdict. A service that refuses the shape gets the same question once more without
// it, and that model is not sent the shape again this session: no answer is lost.
import type { ChatRequest, Provider, ProviderConfig } from './providers/types.ts';
import { claudeTraits } from './providers/claude-traits.ts';
import { isOllamaDaemon } from './model-context.ts';
import { isCloudModelName } from './model-names.ts';
import { CLAIM_VERDICT_SCHEMA } from './receipts.ts';

/**
 * The claim judge's question asker (src/receipts.ts confirmClaims): one short answer, shaped where
 * held. Reasoning 'none' and a small reply limit, as before T188.
 */
export function claimAsker(provider: Pick<Provider, 'config' | 'stream'>, model: string): (system: string, user: string, signal: AbortSignal) => Promise<string> {
  return async (system, user, signal) => (await askShaped(provider, { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0, maxTokens: 160, reasoning: 'none', signal }, CLAIM_VERDICT_SCHEMA)).text;
}

/** Does this service hold this model's answer to a JSON Schema? */
export function schemaHeld(config: Pick<ProviderConfig, 'kind' | 'baseUrl'>, model: string): boolean {
  if (config.kind === 'anthropic') return claudeTraits(model).jsonSchema;
  // T194: the Claude CLI on a subscription holds the answer with --json-schema (its --help documents
  // it); the provider sends it only where its --help shows the flag, and a refusal is asked without.
  if (config.kind === 'claude-code') return true;
  if (config.kind === 'openai-compatible') return isOllamaDaemon(config) && !isCloudModelName(model);
  return false;
}

const refused = new Set<string>();
const key = (providerId: string, model: string) => `${providerId}\u0000${model}`;
/** Tests. */
export function resetSchemaRefusals(): void {
  refused.clear();
}
/** This model refused a shape earlier this session. */
export function schemaRefusedBefore(providerId: string, model: string): boolean {
  return refused.has(key(providerId, model));
}

/** Does this error look like the service refusing the shape (a bad request, or its words say so)? */
export function schemaRefusal(err: unknown): boolean {
  const status = (err as { status?: unknown } | undefined)?.status;
  const said = err instanceof Error ? err.message : String(err ?? '');
  return status === 400 || status === 422 || /json.?schema|structured.?output|output_config|response_format|\bformat\b|schema/i.test(said);
}

/** Notes a refusal: this model goes without the shape for the rest of the session. */
export function noteSchemaRefused(providerId: string, model: string, err: unknown): void {
  if (refused.has(key(providerId, model))) return;
  refused.add(key(providerId, model));
  console.warn(`judge: ${model} would not take an answer shape (${(err instanceof Error ? err.message : String(err)).slice(0, 160)}); it gets the prompt alone from now on`);
}

/**
 * One judge answer as text: with the shape where it is held (and not refused before), else the
 * prompt alone. A refusal before any text is asked once more without the shape. `limit` stops
 * reading a runaway answer (characters).
 */
export async function askShaped(provider: Pick<Provider, 'config' | 'stream'>, req: ChatRequest, schema: Record<string, unknown>, limit = 4000): Promise<{ text: string; shaped: boolean }> {
  const read = async (r: ChatRequest): Promise<string> => {
    let out = '';
    for await (const ev of provider.stream(r)) {
      if (ev.type === 'text') out += ev.text;
      if (out.length > limit) break;
    }
    return out;
  };
  const shaped = schemaHeld(provider.config, req.model) && !schemaRefusedBefore(provider.config.id, req.model);
  if (!shaped) return { text: await read(req), shaped: false };
  try {
    return { text: await read({ ...req, json: { schema } }), shaped: true };
  } catch (err) {
    if (req.signal?.aborted || !schemaRefusal(err)) throw err;
    noteSchemaRefused(provider.config.id, req.model, err);
    return { text: await read(req), shaped: false };
  }
}

/**
 * T194: one model call that sends the shape where it is held. `run` gets the `json` field to send
 * (or nothing) and does its own reading; a refusal before it has any words (`said()` false) runs it
 * once more without the shape, and that model is not sent the shape again this session. The
 * background calls (src/life.ts complete, src/cheap.ts cheapCall) and the label judge use it.
 */
export async function withShape<T>(
  config: Pick<ProviderConfig, 'id' | 'kind' | 'baseUrl'>,
  model: string,
  schema: Record<string, unknown> | undefined,
  run: (json: { schema: Record<string, unknown> } | undefined) => Promise<T>,
  o: { said?: () => boolean; signal?: AbortSignal } = {},
): Promise<T> {
  if (!schema || !schemaHeld(config, model) || schemaRefusedBefore(config.id, model)) return run(undefined);
  try {
    return await run({ schema });
  } catch (err) {
    if (o.signal?.aborted || o.said?.() || !schemaRefusal(err)) throw err;
    noteSchemaRefused(config.id, model, err);
    return run(undefined);
  }
}

/** T194: the label judge's answer as a JSON Schema (the prompt asks for "2 FILE" or "NONE"; labelIn reads both). */
export const LABEL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    sentence: { type: 'integer' },
    label: { type: 'string', enum: ['FILE', 'RUN', 'COMMIT', 'WEB', 'REMINDER', 'LIST', 'NONE'] },
  },
  required: ['sentence', 'label'],
  additionalProperties: false,
};

/**
 * T194: the label judge's answer as "<number> <LABEL>": its words ("2 FILE", "NONE") or the shaped
 * answer ({"sentence": 2, "label": "FILE"}), so both read the same. NONE or no label: undefined.
 */
export function labelIn(text: string): { n: number; label: string } | undefined {
  const t = text.trim();
  if (t.startsWith('{')) {
    try {
      const j = JSON.parse(t) as { sentence?: unknown; label?: unknown };
      const n = Number(j.sentence);
      const label = String(j.label ?? '').toUpperCase();
      return Number.isInteger(n) && n > 0 && n < 100 && /^(FILE|RUN|COMMIT|WEB|REMINDER|LIST)$/.test(label) ? { n, label } : undefined;
    } catch {
      /* the words below */
    }
  }
  const m = /^\s*(\d{1,2})\s*[.:)-]?\s*(FILE|RUN|COMMIT|WEB|REMINDER|LIST)\b/i.exec(text);
  return m ? { n: Number(m[1]), label: m[2].toUpperCase() } : undefined;
}

/** T194: room for the shaped label answer ({"sentence": 12, "label": "REMINDER"}); the words need 8. */
export const LABEL_SHAPED_TOKENS = 24;

/** T194: the label judge's one short answer (src/chat.ts judgeClaims), shaped where held. */
export async function askLabel(provider: Pick<Provider, 'config' | 'stream'>, model: string, messages: ChatRequest['messages'], ms = 15_000): Promise<string> {
  return withShape(provider.config, model, LABEL_SCHEMA, async (json) => {
    let out = '';
    for await (const ev of provider.stream({ model, messages, temperature: 0, maxTokens: json ? LABEL_SHAPED_TOKENS : 8, reasoning: 'none', signal: AbortSignal.timeout(ms), ...(json ? { json } : {}) })) if (ev.type === 'text') out += ev.text;
    return out;
  });
}
