// T188: structured answers for the judges. A judge that asks for JSON in its prompt can also send the
// shape (ChatRequest.json) where the service really holds the model to it:
// - Claude on a key (Messages API `output_config.format`, the models that take it: claude-traits.ts);
// - a model an Ollama daemon runs itself (`format` on /api/chat, `response_format` on /v1).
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
