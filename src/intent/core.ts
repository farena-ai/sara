// T208 A (owner, 2026-12-03): "helping to clarify the user's intentions and vision". The shared parts of
// the intent helpers (src/intent/*): their settings, their small tables and who they are for.
// Everything the owner wants lives in the project brief (src/project-brief.ts); these tables only keep
// the helpers' own bookkeeping: the shape-it interview's progress, offers waiting for an OK (a new
// glossary word, a decision heard in chat, brainstorm suggestions), the last vision check-in, and the
// brief version each chat last saw (so a correction reaches her next reply). The owner's own space's
// database (app.store.db), like the brief itself; owner only (members and the demo have none).
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import type { Project } from '../planner.ts';
import type { Conversation } from '../store.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T208 A: the intent helpers (src/intent/core.ts intentSettings). */
    intent?: Partial<IntentSettings>;
  }
}

export interface IntentSettings {
  /** Restate before big work: a request of at least this many words (or a big build ask) gets "what I understood" first. 0 = off. */
  restateWords: number;
  /** Vision check-in every this many days (0 = only at milestones and releases). */
  checkinDays: number;
  /** Check requests against "not doing", the constraints and the goal (one small model call when words match). */
  drift: boolean;
  /** Catch decisions said in chat ("let's use Postgres") for the brief. */
  decisions: boolean;
  /** After a call in a project, turn the talk into brief suggestions. */
  brainstorm: boolean;
}

export const INTENT_DEFAULTS: IntentSettings = { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true };
export const RESTATE_CHOICES = [0, 25, 60, 120] as const;
export const CHECKIN_CHOICES = [0, 7, 14, 30] as const;

/** The settings with their defaults (anything odd falls back to the default). */
export function intentSettings(app: Pick<AppContext, 'settings'>): IntentSettings {
  const s = app.settings.get().intent ?? {};
  const num = (v: unknown, allowed: readonly number[], d: number) => (typeof v === 'number' && allowed.includes(v) ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    restateWords: num(s.restateWords, RESTATE_CHOICES, INTENT_DEFAULTS.restateWords),
    checkinDays: num(s.checkinDays, CHECKIN_CHOICES, INTENT_DEFAULTS.checkinDays),
    drift: bool(s.drift, INTENT_DEFAULTS.drift),
    decisions: bool(s.decisions, INTENT_DEFAULTS.decisions),
    brainstorm: bool(s.brainstorm, INTENT_DEFAULTS.brainstorm),
  };
}

/** A checked settings patch (PUT /api/settings `intent`); throws a plain Error with the reason. */
export function intentSettingsPatch(v: unknown, cur: IntentSettings): IntentSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('intent must be an object.');
  const o = v as Record<string, unknown>;
  const next = { ...cur };
  if ('restateWords' in o) {
    if (!RESTATE_CHOICES.includes(o.restateWords as never)) throw new Error(`restateWords must be one of ${RESTATE_CHOICES.join(', ')}.`);
    next.restateWords = o.restateWords as number;
  }
  if ('checkinDays' in o) {
    if (!CHECKIN_CHOICES.includes(o.checkinDays as never)) throw new Error(`checkinDays must be one of ${CHECKIN_CHOICES.join(', ')}.`);
    next.checkinDays = o.checkinDays as number;
  }
  for (const k of ['drift', 'decisions', 'brainstorm'] as const) {
    if (!(k in o)) continue;
    if (typeof o[k] !== 'boolean') throw new Error(`${k} must be true or false.`);
    next[k] = o[k] as boolean;
  }
  return next;
}

/** I1: the interview's progress, the offers, the check-ins and what each chat last saw. */
export const INTENT_SCHEMA = defineSchema('project-intent', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS intent_shape (
    project_id INTEGER PRIMARY KEY, conversation_id TEXT, kind TEXT, done TEXT NOT NULL, status TEXT NOT NULL,
    approved_version INTEGER, started_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intent_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, conversation_id TEXT, type TEXT NOT NULL,
    key TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS intent_offers_project ON intent_offers(project_id, status);
  CREATE TABLE IF NOT EXISTS intent_checkins (
    project_id INTEGER PRIMARY KEY, version INTEGER NOT NULL, at TEXT, outcome TEXT, due_reason TEXT, due_at TEXT
  );
  CREATE TABLE IF NOT EXISTS intent_seen (
    conversation_id TEXT PRIMARY KEY, project_id INTEGER NOT NULL, version INTEGER NOT NULL
  );`);
});

export const intentDb = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, INTENT_SCHEMA);
  return app.store.db;
};

/** The intent helpers are the owner's: never a household member's space, the demo or off the record. */
export const intentOwner = (app: AppContext): boolean => !app.member && !app.demo && !app.offRecord && Boolean(app.planner);

/** One of the owner's own projects (not a channel's), archived ones included. */
export function ownProject(app: AppContext, projectId: number): Project | undefined {
  return app.planner?.projects(true).find((p) => p.id === projectId && !p.builtin);
}

/** The owner's project of a chat (never a partner chat), else undefined. */
export function chatProject(app: AppContext, conv: Pick<Conversation, 'projectId' | 'partner'> | undefined): Project | undefined {
  if (!conv?.projectId || conv.partner || !intentOwner(app)) return undefined;
  return ownProject(app, conv.projectId);
}

export const clip = (s: unknown, n: number): string => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};

/** Small JSON reader that never throws. */
export function json<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || !s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/** A notice card in a chat ('intent:' + text, the card in meta.intent; web/intent.js draws it). */
export function postIntentNotice(app: AppContext, conversationId: string, text: string, card: IntentCard): number {
  const msg = app.store.addMessage(conversationId, 'notice', `intent:${clip(text, 600)}`, { intent: card });
  app.events?.publish({ type: 'message', conversationId, message: msg, reason: 'reply' });
  return msg.id;
}

/** The cards the intent helpers put in a chat (web/intent.js intentNotice). */
export type IntentCard =
  /** 1: the one-page brief at the end of shaping, for OK (then Plan it). */
  | { kind: 'brief-review'; projectId: number; version: number; text: string; status?: 'ok' | 'change' }
  /** 8: what she understood, will do and won't, before big work. */
  | { kind: 'restate'; projectId: number; understood: string; will: string[]; wont: string[]; plan?: boolean; status?: 'ok' | 'change' }
  /** 7: the questions she queued in this reply (answer here or later). */
  | { kind: 'questions'; projectId: number; ids: string[] }
  /** 9, 10, 51: offers waiting for an OK (a decision heard, a new word, brainstorm suggestions). */
  | { kind: 'offers'; projectId: number; ids: number[] }
  /** 11: the vision check-in. */
  | { kind: 'checkin'; projectId: number; from: number; to: number; reason: string; status?: 'keep' | 'adjust' };
