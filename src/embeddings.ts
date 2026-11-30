// Phase 38: meaning-based memory search. With the "Meaning search" job pointed at an embedding
// model (e.g. nomic-embed-text on Ollama), each memory note gets a vector, and recall also finds
// notes said in other words ("the lake cabin" ↔ "our Pine Lake trip"). Vectors live next to the
// notes in her own database, made in the background a few at a time. Anything failing (no job set,
// the model unreachable, slow) quietly falls back to word search, which always runs.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { vaultKeyFor } from './chat.ts';
import type { Memory, MemoryStore } from './memory.ts';
import { providerFetch, type ProviderConfig } from './providers/types.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { isOllamaDaemon } from './model-context.ts';
import { isCloudModelName } from './model-names.ts';
import type { Settings } from './settings.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_vectors (
  memory_id INTEGER PRIMARY KEY,
  model TEXT NOT NULL,
  sig TEXT NOT NULL DEFAULT '',
  vec BLOB NOT NULL
);
`;
/** How long a turn waits for the query's vector before going on with word search alone. */
export const QUERY_TIMEOUT_MS = 2500;
const BATCH = 32;
/**
 * Similarity floor and how close to the best match a note must be. Calibrated on nomic-embed-text
 * (scripts/check-modeljobs.ts): right notes score about 0.52 to 0.65, unrelated ones up to about 0.5.
 */
export const MIN_SCORE = 0.5;
const MARGIN = 0.06;
/** Kinds worth finding by meaning (dates and summaries have their own paths). */
const KINDS = new Set(['fact', 'self', 'decision', 'promise', 'milestone', 'reflection', 'summary', 'lesson']);

export interface EmbedTarget {
  config: ProviderConfig;
  key?: string;
  model: string;
  /** T139 (C8): ask the Ollama daemon to run it on the processor (`num_gpu: 0`), next to the chat model on the card. */
  cpu?: boolean;
}

/** T139 (C8): an Ollama daemon (not Ollama's cloud) with a model on it: the only place `num_gpu: 0` means anything. */
export const cpuCapable = (t: Pick<EmbedTarget, 'config' | 'model'>): boolean => isOllamaDaemon(t.config) && !isCloudModelName(t.model);

/** T139 (C8): the owner's choice; unset is 'auto' (the processor only after the model kept answering late). */
export const embedOnCpuMode = (s: Pick<Settings, 'embedOnCpu'>): 'auto' | 'on' | 'off' => (s.embedOnCpu === 'on' || s.embedOnCpu === 'off' ? s.embedOnCpu : 'auto');

/** Ollama's own embed call with `num_gpu: 0` (its OpenAI-style /v1/embeddings takes no options). */
async function embedOnCpu(t: EmbedTarget, texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
  const root = t.config.baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const res = await providerFetch(t.config, `${root}/api/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(t.key ? { authorization: `Bearer ${t.key}` } : {}) },
    body: JSON.stringify({ model: t.model, input: texts, options: { num_gpu: 0 } }),
    signal: signal ?? AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Embeddings failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { embeddings?: number[][] };
  const data = body.embeddings ?? [];
  if (data.length !== texts.length || data.some((d) => !Array.isArray(d) || !d.length)) throw new Error(`${t.model} didn't return embeddings. Is it an embedding model?`);
  return data.map((d) => normalize(Float32Array.from(d)));
}

/** Some embedding models want a task prefix (nomic: search_query / search_document). */
export function prefixed(model: string, kind: 'query' | 'doc', text: string): string {
  if (/nomic-embed/i.test(model)) return `${kind === 'query' ? 'search_query' : 'search_document'}: ${text}`;
  if (/mxbai-embed/i.test(model) && kind === 'query') return `Represent this sentence for searching relevant passages: ${text}`;
  return text;
}

/** Calls an OpenAI-compatible /embeddings endpoint (Ollama, LM Studio, OpenAI, …). */
export async function embedTexts(t: EmbedTarget, texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
  if (t.config.kind !== 'openai-compatible' || !t.config.baseUrl) throw new Error(`${t.config.label} can't make embeddings; pick an OpenAI-compatible provider such as Ollama.`);
  if (t.cpu && cpuCapable(t)) return embedOnCpu(t, texts, signal);
  const res = await providerFetch(t.config, `${t.config.baseUrl.replace(/\/+$/, '')}/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(t.key ? { authorization: `Bearer ${t.key}` } : {}) },
    body: JSON.stringify({ model: t.model, input: texts }),
    signal: signal ?? AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Embeddings failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { data?: { embedding?: number[]; index?: number }[] };
  const data = body.data ?? [];
  if (data.length !== texts.length || data.some((d) => !Array.isArray(d.embedding) || !d.embedding.length)) throw new Error(`${t.model} didn't return embeddings. Is it an embedding model?`);
  return data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => normalize(Float32Array.from(d.embedding!)));
}

/**
 * How many texts one background index call may carry for a model, learned from how it went. A model
 * too slow for the computer (bge-m3 on a busy server without a graphics card took over a minute for
 * a batch, every minute, for ever) gets smaller batches until one fits, and a rest when even one
 * text does not.
 */
export const PACE = { limitMs: 60_000, slowMs: 30_000, quickMs: 10_000, afterTimeout: 4, restMs: 10 * 60_000 };
const paces = new Map<string, { size: number; restUntil: number }>();
const paceKey = (t: EmbedTarget) => `${t.config.baseUrl ?? t.config.id}|${t.model}${t.cpu ? '|cpu' : ''}`;

/** Forgets what was learned (tests; a changed model starts fresh by its key anyway). */
export function resetEmbedPace(): void {
  paces.clear();
}

/** T139: a rest kept from before a restart (src/meaning-auto.ts): the index waits until then, one note a call after. */
export function restEmbedPace(t: EmbedTarget, until: number): void {
  paces.set(paceKey(t), { size: 1, restUntil: until });
}

export function embedPace(t: EmbedTarget): { size: number; resting: boolean } {
  const p = paces.get(paceKey(t));
  return { size: p?.size ?? Infinity, resting: !!p && p.restUntil > Date.now() };
}

/**
 * For the background indexes: vectors for the FIRST texts, as many as this model manages in one
 * call on this computer. The caller stores what came back and the rest waits for the next round.
 */
export async function embedPaced(t: EmbedTarget, texts: string[], signal?: AbortSignal, now: () => number = Date.now): Promise<Float32Array[]> {
  if (!texts.length) return [];
  const key = paceKey(t);
  const pace = paces.get(key) ?? { size: Infinity, restUntil: 0 };
  if (pace.restUntil > now()) throw new Error(`${t.model} is too slow on this computer for Meaning search: one note took over a minute. Pick a smaller embedding model (nomic-embed-text is a good one).`);
  const n = Math.min(texts.length, pace.size);
  const limit = AbortSignal.timeout(PACE.limitMs);
  const t0 = now();
  try {
    const vecs = await embedTexts(t, texts.slice(0, n), signal ? AbortSignal.any([signal, limit]) : limit);
    const ms = now() - t0;
    if (ms > PACE.slowMs) paces.set(key, { size: Math.max(1, Math.floor(n / 2)), restUntil: 0 });
    else if (ms < PACE.quickMs && Number.isFinite(pace.size)) paces.set(key, { size: pace.size * 2 >= 64 ? Infinity : pace.size * 2, restUntil: 0 });
    return vecs;
  } catch (err) {
    // Only our own time limit teaches anything: a caller who gave up or a refused call says nothing about speed.
    if (limit.aborted && !signal?.aborted) {
      if (n <= 1) paces.set(key, { size: 1, restUntil: now() + PACE.restMs });
      else paces.set(key, { size: Math.min(Math.floor(n / 2), Number.isFinite(pace.size) ? Math.floor(n / 2) : PACE.afterTimeout), restUntil: 0 });
    }
    throw err;
  }
}

function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** The embeddings job, if set and usable. */
export function embedTarget(app: AppContext): EmbedTarget | undefined {
  const s = app.settings.get();
  const r = s.routes?.embeddings;
  const config = r && s.providers.find((p) => p.id === r.providerId);
  if (!r || !config) return undefined;
  const t: EmbedTarget = { config, key: app.vault.get(vaultKeyFor(config.id)) ?? undefined, model: r.model };
  // T139 (C8): on the processor when the owner says so, or (Automatic) once meaning kept coming late next to the chat model.
  const mode = embedOnCpuMode(s);
  if (cpuCapable(t) && (mode === 'on' || (mode === 'auto' && app.toolMeaning?.cpuAuto === true))) t.cpu = true;
  return t;
}

/**
 * S6: the embedding model for something a turn is waiting on (memory's meaning search, the library,
 * recipes, skills, tools). The same as embedTarget, except while meaning rests: after several
 * messages in a row whose vector came late (src/tool-meaning.ts), every one of those would wait
 * for the same slow model, and on a computer that keeps one model loaded each would swap her chat
 * model out. They then use words alone until the rest is over. Indexing in the background and the
 * Settings page keep using embedTarget.
 */
export function turnEmbedTarget(app: AppContext): EmbedTarget | undefined {
  return app.toolMeaning?.resting ? undefined : embedTarget(app);
}

/** D1: memory vectors (versioned: src/db-schema.ts). */
export const MEMORY_VECTORS_SCHEMA = defineSchema('embeddings', 1, (db) => {
  db.exec(SCHEMA);
});

export class MemoryVectors {
  readonly #db: DatabaseSync;
  readonly #mem: MemoryStore;
  readonly #target: () => EmbedTarget | undefined;
  #cache: { model: string; rows: { id: number; vec: Float32Array }[] } | undefined;
  /** The last problem reaching the model (shown on the Models page), cleared on success. */
  lastError: string | undefined;

  constructor(db: DatabaseSync, mem: MemoryStore, target: () => EmbedTarget | undefined) {
    this.#db = db;
    this.#mem = mem;
    this.#target = target;
    ensureSchema(db, MEMORY_VECTORS_SCHEMA);
  }

  #candidates(): Memory[] {
    return this.#mem.listAll().filter((m) => KINDS.has(m.kind) && m.supersededBy === null);
  }

  status(): { model: string | null; indexed: number; total: number; error?: string } {
    const t = this.#target();
    const total = this.#candidates().length;
    if (!t) return { model: null, indexed: 0, total };
    const indexed = (this.#db.prepare('SELECT COUNT(*) AS n FROM memory_vectors WHERE model = ?').get(t.model) as { n: number }).n;
    return { model: t.model, indexed: Math.min(indexed, total), total, ...(this.lastError ? { error: this.lastError } : {}) };
  }

  /** Makes vectors for up to BATCH notes that don't have one for the current model. Returns how many. */
  async index(limit = BATCH): Promise<number> {
    const t = this.#target();
    if (!t) return 0;
    // A note's vector is redone when the model changes or the note was edited.
    const sig = (m: Memory) => `${t.model}:${createHash('sha1').update(m.content).digest('hex').slice(0, 12)}`;
    const have = new Map((this.#db.prepare('SELECT memory_id, sig FROM memory_vectors').all() as { memory_id: number; sig: string }[]).map((r) => [r.memory_id, r.sig]));
    const todo = this.#candidates().filter((m) => have.get(m.id) !== sig(m)).slice(0, limit);
    if (!todo.length) return 0;
    try {
      const vecs = await embedPaced(t, todo.map((m) => prefixed(t.model, 'doc', m.content)));
      todo.length = vecs.length;
      const put = this.#db.prepare('INSERT INTO memory_vectors (memory_id, model, sig, vec) VALUES (?, ?, ?, ?) ON CONFLICT(memory_id) DO UPDATE SET model = excluded.model, sig = excluded.sig, vec = excluded.vec');
      todo.forEach((m, i) => put.run(m.id, t.model, sig(m), new Uint8Array(vecs[i].buffer)));
      this.#cache = undefined;
      this.lastError = undefined;
      return todo.length;
    } catch (err) {
      this.lastError = (err as Error).message;
      throw err;
    }
  }

  /** Drops vectors of notes that are gone (edits change content, so their vector is redone). */
  forget(memoryId: number): void {
    this.#db.prepare('DELETE FROM memory_vectors WHERE memory_id = ?').run(memoryId);
    this.#cache = undefined;
  }

  #rows(model: string): { id: number; vec: Float32Array }[] {
    if (this.#cache?.model === model) return this.#cache.rows;
    const rows = (this.#db.prepare('SELECT memory_id, vec FROM memory_vectors WHERE model = ?').all(model) as { memory_id: number; vec: Uint8Array }[]).map((r) => ({
      id: r.memory_id,
      vec: new Float32Array(r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.vec.byteLength)),
    }));
    this.#cache = { model, rows };
    return rows;
  }

  /**
   * Notes closest in meaning to the text (best first), above a similarity floor. Empty when the
   * job isn't set or the model doesn't answer in time: word search covers it.
   */
  async related(text: string, k = 4, minScore = MIN_SCORE, timeoutMs = QUERY_TIMEOUT_MS): Promise<{ memory: Memory; score: number }[]> {
    const t = this.#target();
    if (!t || !text.trim()) return [];
    const rows = this.#rows(t.model);
    if (!rows.length) return [];
    let q: Float32Array;
    try {
      [q] = await embedTexts(t, [prefixed(t.model, 'query', text.slice(0, 2000))], AbortSignal.timeout(timeoutMs));
      this.lastError = undefined;
    } catch (err) {
      this.lastError = (err as Error).message;
      return [];
    }
    const all = rows.map((r) => ({ id: r.id, score: cosine(q, r.vec) })).sort((a, b) => b.score - a.score);
    // Above the floor and close to the best match (the rest is usually noise).
    const best = all[0]?.score ?? 0;
    const scored = all.filter((r) => r.score >= minScore && (minScore <= 0 || r.score >= best - MARGIN));
    const out: { memory: Memory; score: number }[] = [];
    for (const s of scored) {
      const m = this.#mem.get(s.id);
      if (m && m.supersededBy === null) out.push({ memory: m, score: s.score });
      if (out.length >= k) break;
    }
    return out;
  }
}
