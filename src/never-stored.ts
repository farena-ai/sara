// T101 (C5): chats that are never stored. Stricter than Off the record (src/server.ts, Phase 14):
// that one keeps the chat in memory but still runs in the owner's full context, so the after-turn
// jobs, plugins, the log, phone notifications and run records could each see it. A never-stored
// chat runs in a context built from an allowlist: only what a turn needs to talk (settings, her
// persona, the providers, the safety layer's reads) comes from the real app; everything that could
// write (memory, people, plans, skills, learning, the search index, run records, the log, plugins,
// uploads, the library, notifications) is simply not there. Its messages live in the in-memory
// store of off-the-record chats and are gone when it is closed or the server restarts.
// The safety layer is unchanged: crisis help, the minor block and the adult gate read settings and
// the message itself, and those reads are kept. Model costs are still counted (numbers only, with no
// link to the chat), so spend limits keep working.
import type { AppContext } from './chat.ts';
import type { UsageStore } from './usage.ts';

/**
 * What a never-stored chat may use from the real app. Anything not named here is undefined in its
 * context, so a new store or job added to AppContext later stays out of it until someone adds it
 * here on purpose (an allowlist, not a blocklist).
 */
export const NEVER_STORED_KEEP: readonly (keyof AppContext)[] = [
  'settings',
  'vault',
  'persona',
  'defaultPersonaPath',
  'now',
  'dataDir',
  'rootDir',
  'approvals',
  'sandbox',
  'redactor',
  'snapshots',
  'member',
  'demo',
  'companionId',
  'providerFactory',
  'subscriptions',
  'modelCatalog',
  // Only what a model can hold (its context window), shared by every chat: never about the chat.
  'modelContext',
  'privateLocal',
  'noToolModels',
  'isBusy',
  'stopTurn',
];

/** The cost of a call is counted for the spend limits, never linked to the chat or a run. */
export function unlinkedUsage(usage: UsageStore): UsageStore {
  return new Proxy(usage, {
    get(t, k) {
      if (k === 'record') return (config: never, model: string, u: never, where: { purpose: string }) => t.record(config, model, u, { purpose: where?.purpose ?? 'chat' } as never);
      if (k === 'recordTool') return (name: string, usd: number | null) => t.recordTool(name, usd, {});
      const v = Reflect.get(t, k, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

/**
 * The context a never-stored chat runs in: the allowlist above from `app`, then `own` (the
 * in-memory store, no tools, the in-memory queue), and nothing else.
 */
export function neverStoredContext(app: AppContext, own: Partial<AppContext>): AppContext {
  const kept = new Set<string>(NEVER_STORED_KEEP as readonly string[]);
  const usage = app.usage ? unlinkedUsage(app.usage) : undefined;
  const fixed: Partial<AppContext> = { ...own, offRecord: true, ...(usage ? { usage } : {}) };
  return new Proxy(app, {
    get: (t, k) => {
      if (typeof k !== 'string') return undefined;
      if (k in fixed) return fixed[k as keyof AppContext];
      return kept.has(k) ? t[k as keyof AppContext] : undefined;
    },
    has: (_t, k) => typeof k === 'string' && (k in fixed || kept.has(k)),
    // Something set on it (a lazily made queue) stays in it, never on the real app.
    set: (_t, k, v) => {
      if (typeof k === 'string') (fixed as Record<string, unknown>)[k] = v;
      return true;
    },
  }) as AppContext;
}

/** Which off-the-record chats are the never-stored kind (in memory, like the chats themselves). */
export class NeverStoredChats {
  readonly #ids = new Set<string>();
  add(id: string): void {
    this.#ids.add(id);
  }
  has(id: string): boolean {
    return this.#ids.has(id);
  }
  delete(id: string): void {
    this.#ids.delete(id);
  }
  /** What a conversation view gets: the mark, or nothing. */
  tag(id: string): { neverStored?: true } {
    return this.#ids.has(id) ? { neverStored: true } : {};
  }
}
