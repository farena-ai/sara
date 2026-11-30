// G2 (docs/ROADMAP_AFTER_3.42.md, Track G): coding turns that run until the job is done.
//
// New installs: coding replies on models with no per-use cost (on this computer, Ollama `:cloud`,
// a ChatGPT/Claude/Grok sign-in) may run 120 steps and 1,000,000 tokens; paid per-use models keep
// the coding budget (40 steps / 200k by default); and near a limit a coding reply no longer
// switches to the quick model (a weaker model doing the last steps made them the worst ones).
//
// Existing installs keep exactly what they had: `longRuns` is written once at start-up, off with a
// one-line offer in Settings → Budgets for an install that already had an owner, on for a first
// start. A missing `longRuns` (tests, an older settings file) reads as off: the old behaviour.
import type { Billing } from './usage.ts';
import { LADDER, turnBudgetFor, turnBudgetSettings, HARD_STEP_CAP, TOKEN_CHOICES, STEP_CHOICES, type Budget } from './budget.ts';

export interface LongRunsSettings {
  /** Longer coding replies on models with no per-use cost, and no quick-model rung in coding. */
  on: boolean;
  /** The limits for those replies. */
  tokens: number;
  steps: number;
  /** An existing install that hasn't answered the one-line offer yet. */
  offer: boolean;
}

export const LONG_RUNS = { tokens: 1_000_000, steps: 120 } as const;

const inList = (v: unknown, list: readonly number[], d: number, lo: number, hi: number): number => {
  const n = Number(v);
  if (v === undefined || v === null || v === '' || !Number.isFinite(n)) return d;
  return list.includes(n) ? n : Math.min(hi, Math.max(lo, Math.round(n)));
};

/**
 * The owner's long-run setting with defaults filled in. Missing = an install from before G2: off, as
 * before, with the one-line offer (nothing is written for it: an update never changes settings.json).
 */
export function longRunsSettings(s: { longRuns?: unknown } | undefined): LongRunsSettings {
  const v = (s?.longRuns ?? {}) as Record<string, unknown>;
  return {
    on: v.on === true,
    tokens: inList(v.tokens, TOKEN_CHOICES, LONG_RUNS.tokens, 1000, 50_000_000),
    steps: inList(v.steps, STEP_CHOICES, LONG_RUNS.steps, 2, HARD_STEP_CAP),
    offer: (s?.longRuns === undefined || v.offer === true) && v.on !== true,
  };
}

/** Written once at start-up when `longRuns` is missing: a first start gets it on, an existing install the offer. */
export function initialLongRuns(existingInstall: boolean): Partial<LongRunsSettings> {
  return existingInstall ? { on: false, offer: true } : { on: true, tokens: LONG_RUNS.tokens, steps: LONG_RUNS.steps };
}

/**
 * Start-up (src/main.ts): a first start writes `longRuns` on. An existing install gets nothing written
 * (missing reads as off with the offer), so its settings file stays byte for byte. True when written.
 */
export function migrateLongRuns(settings: { get(): { longRuns?: unknown }; update(patch: { longRuns: Partial<LongRunsSettings> }): unknown }, existingInstall: boolean): boolean {
  if (existingInstall || settings.get().longRuns !== undefined) return false;
  settings.update({ longRuns: initialLongRuns(existingInstall) });
  return true;
}

/** The Budgets page's change (PUT /api/budgets `long`): on/off, the two limits, "Not now" on the offer. */
export function mergeLongRuns(cur: LongRunsSettings, body: unknown): LongRunsSettings {
  const b = (body ?? {}) as Record<string, unknown>;
  const on = b.on === undefined ? cur.on : b.on === true;
  // Any answer (on, or "Not now") ends the offer; it never comes back by itself.
  const offer = b.on !== undefined || b.offer === false ? false : cur.offer;
  return longRunsSettings({ longRuns: { on, tokens: b.tokens ?? cur.tokens, steps: b.steps ?? cur.steps, offer } });
}

/** No per-use cost: on this computer, an Ollama cloud model, or a subscription sign-in. */
export const noPerUseCost = (billing: Billing | undefined): boolean => billing !== undefined && billing !== 'api';

/**
 * The budget of one turn with the long-run rule applied. `billing` is how the turn's model is paid
 * for (undefined: not known, treated as per-use). Only coding turns change, and only when it is on.
 */
export function turnBudgetWith(s: { turnBudgets?: unknown; longRuns?: unknown }, kind: 'coding' | 'chat', billing?: Billing, force = false): Budget | undefined {
  const set = turnBudgetSettings(s);
  const b = turnBudgetFor(force ? { ...set, [kind]: { ...set[kind], on: true } } : set, kind);
  const long = longRunsSettings(s);
  if (!b || kind !== 'coding' || !long.on) return b;
  const degrade = (b.degrade ?? [...LADDER]).filter((r) => r !== 'smaller-model');
  return noPerUseCost(billing) ? { ...b, tokens: long.tokens, steps: long.steps, degrade } : { ...b, degrade };
}

/** A coding turn with no step line in its budget (budgets off): the old 80-step stop, or the long-run steps. */
export function codingStepStop(s: { longRuns?: unknown }, billing: Billing | undefined, old: number): number {
  const long = longRunsSettings(s);
  return long.on && noPerUseCost(billing) ? Math.max(old, long.steps) : old;
}
