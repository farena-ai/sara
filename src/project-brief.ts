// T208 wave 0 (owner, 2026-12-03): the project brief. One brief per Planner project (a coding project
// or not: documents and plans have one too): what it is, the goal and audience, what must be in it and
// what is left out, the stack, the first cut, the style of a document, and seven lists of items with
// their own ids and rows (done means, assumptions, open questions, decisions, glossary, risks,
// references). Every change bumps the brief's version and leaves a compact history row (field, before,
// after, when, by the owner or her), so "what changed since version N / since a date" can be told.
// Everything is optional: an empty brief is fine. The owner's own data in his own space's database
// (app.store.db, the same one the planner uses), so each household space has its own briefs; the
// routes and her tools are the owner's only. docs/PROJECT_BRIEF.md "For developers" documents this API.
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import type { Project } from './planner.ts';
import type { Conversation } from './store.ts';

// ---------------------------------------------------------------- types

export const BRIEF_KINDS = ['document', 'web', 'mobile', 'desktop', 'tool', 'api', 'extension', 'creative', 'other'] as const;
export type BriefKind = (typeof BRIEF_KINDS)[number];
/** Who made a change: the owner (the app, his routes) or her (her tools). */
export type BriefBy = 'owner' | 'her';

export interface DoneMeans {
  id: string;
  /** The feature or part it belongs to ('' for the whole project). */
  feature: string;
  text: string;
  status: 'open' | 'met' | 'failed';
  /** What showed it is met or failed (a test run, a check, her note). */
  evidence?: string;
  /** The test that covers it (a path or test name; group C links these). */
  test?: string;
}
export interface Assumption {
  id: string;
  text: string;
  status: 'unconfirmed' | 'confirmed' | 'corrected';
  /** The owner's correction (status corrected). */
  correction?: string;
  /** The conversation it came from. */
  source?: string;
}
export interface Question {
  id: string;
  text: string;
  /** Why she asks (what the answer changes). */
  why: string;
  status: 'open' | 'answered' | 'dropped';
  answer?: string;
  /** The answer is needed before she can go on (phone push only for these). */
  blocking?: boolean;
  /** When it was put to the owner (set by whoever batches the questions). */
  askedAt?: string;
  /** Set when the status becomes answered. */
  answeredAt?: string;
  /** The conversation it came from. */
  source?: string;
}
export interface Decision {
  id: string;
  what: string;
  why: string;
  /** When it was decided (default: when it was added). */
  at: string;
  /** The conversation it was said in. */
  source?: string;
}
export interface GlossaryEntry {
  id: string;
  term: string;
  meaning: string;
}
export interface Risk {
  id: string;
  text: string;
  /** A small "try it first" spike that would settle it. */
  spike?: string;
  status: 'open' | 'spiked' | 'resolved' | 'accepted';
}
export interface Reference {
  id: string;
  kind: 'link' | 'image' | 'file' | 'app';
  /** A link (kind link or app) … */
  url?: string;
  /** … or a path (an upload, a Library file, a workspace file). */
  path?: string;
  note: string;
  /** What is liked about it (layout, colours, tone, flow), short notes. */
  likes?: string[];
}

/** The seven lists and the item each holds. */
export interface BriefLists {
  doneMeans: DoneMeans;
  assumptions: Assumption;
  questions: Question;
  decisions: Decision;
  glossary: GlossaryEntry;
  risks: Risk;
  references: Reference;
}
export type BriefList = keyof BriefLists;
export const BRIEF_LISTS = ['doneMeans', 'assumptions', 'questions', 'decisions', 'glossary', 'risks', 'references'] as const satisfies readonly BriefList[];
/** Each item as stored and returned: its fields plus when its row was made and last changed. */
export type BriefItem<L extends BriefList = BriefList> = BriefLists[L] & { createdAt: string; updatedAt: string };

/** The plain fields (everything but the lists). Strings are '' and lists [] when not set. */
export interface BriefFields {
  kind: BriefKind | null;
  goal: string;
  audience: string;
  mustHave: string[];
  niceToHave: string[];
  notDoing: string[];
  constraints: string[];
  stack: { choice: string; reasons: string };
  scope: { first: string[]; later: string[] };
  style: { tone: string; readingLevel: string; template: string };
}
export const BRIEF_FIELDS = ['kind', 'goal', 'audience', 'mustHave', 'niceToHave', 'notDoing', 'constraints', 'stack', 'scope', 'style'] as const satisfies readonly (keyof BriefFields)[];

export interface ProjectBrief extends BriefFields {
  projectId: number;
  /** 0 until the first change. */
  version: number;
  updatedAt: string | null;
  updatedBy: BriefBy | null;
  doneMeans: BriefItem<'doneMeans'>[];
  assumptions: BriefItem<'assumptions'>[];
  questions: BriefItem<'questions'>[];
  decisions: BriefItem<'decisions'>[];
  glossary: BriefItem<'glossary'>[];
  risks: BriefItem<'risks'>[];
  references: BriefItem<'references'>[];
}

/** A change to the plain fields. Only the keys given change; `null` or '' clears; stack/scope/style merge by sub-key. */
export interface BriefPatch {
  kind?: BriefKind | null;
  goal?: string | null;
  audience?: string | null;
  mustHave?: string[] | null;
  niceToHave?: string[] | null;
  notDoing?: string[] | null;
  constraints?: string[] | null;
  stack?: Partial<BriefFields['stack']> | null;
  scope?: Partial<BriefFields['scope']> | null;
  style?: Partial<BriefFields['style']> | null;
}

/** One history row. `field` is a plain field ('goal', 'stack.choice') or an item ('questions.q4'). */
export interface BriefChange {
  version: number;
  field: string;
  /** The value before (a string, or JSON for a list or an item); null: it was not there. */
  before: string | null;
  after: string | null;
  at: string;
  by: BriefBy;
}

/** A refused change (bad value, too long, too many): the route answers 400, her tool says it. */
export class BriefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BriefError';
  }
}

/** The brief moved on since the version the change was made against (the route answers 409). */
export class BriefConflictError extends BriefError {
  constructor() {
    super('The brief changed since it was opened. Load it again and redo the change.');
    this.name = 'BriefConflictError';
  }
}

// ---------------------------------------------------------------- limits

const LIMIT = {
  goal: 1000,
  audience: 500,
  line: 300,
  lines: 40,
  stackChoice: 200,
  stackReasons: 1000,
  style: 200,
  itemText: 1000,
  itemShort: 200,
  items: 200,
  likes: 12,
  history: 400,
} as const;

const ITEM_PREFIX: Record<BriefList, string> = { doneMeans: 'dm', assumptions: 'a', questions: 'q', decisions: 'd', glossary: 'g', risks: 'r', references: 'ref' };

/** The words a list goes by in routes and her tools ('done-means' and 'doneMeans' both work). */
export function briefListOf(raw: unknown): BriefList | undefined {
  const v = String(raw ?? '').trim();
  const camel = v.replace(/[-_]([a-z])/g, (_m, c: string) => c.toUpperCase());
  const alias: Record<string, BriefList> = { done: 'doneMeans', doneMean: 'doneMeans', assumption: 'assumptions', question: 'questions', decision: 'decisions', term: 'glossary', terms: 'glossary', risk: 'risks', reference: 'references', refs: 'references' };
  return (BRIEF_LISTS as readonly string[]).includes(camel) ? (camel as BriefList) : alias[camel];
}

// ---------------------------------------------------------------- the tables

/** D1: the brief's fields and version, its items (one row each) and the history. */
export const PROJECT_BRIEF_SCHEMA = defineSchema('project-brief', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_briefs (
    project_id INTEGER PRIMARY KEY, fields TEXT NOT NULL, version INTEGER NOT NULL, seq INTEGER NOT NULL,
    updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_brief_items (
    project_id INTEGER NOT NULL, list TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, data TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (project_id, list, id)
  );
  CREATE TABLE IF NOT EXISTS project_brief_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, version INTEGER NOT NULL, field TEXT NOT NULL,
    before TEXT, after TEXT, at TEXT NOT NULL, by TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_brief_history_project ON project_brief_history(project_id, version);`);
});

export const briefDb = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, PROJECT_BRIEF_SCHEMA);
  return app.store.db;
};

// ---------------------------------------------------------------- cleaning values

const oneLine = (v: unknown, max: number, what: string): string => {
  const s = String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim();
  if (s.length > max) throw new BriefError(`Keep ${what} under ${max} characters.`);
  return s;
};
const text = (v: unknown, max: number, what: string): string => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > max) throw new BriefError(`Keep ${what} under ${max} characters.`);
  return s;
};
const lines = (v: unknown, what: string): string[] => {
  if (v === null || v === undefined || v === '') return [];
  const arr = Array.isArray(v) ? v : String(v).split('\n');
  const out: string[] = [];
  for (const x of arr) {
    const s = oneLine(x, LIMIT.line, `each line of ${what}`);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  if (out.length > LIMIT.lines) throw new BriefError(`Keep ${what} to ${LIMIT.lines} lines or fewer.`);
  return out;
};
const pick = <T extends string>(v: unknown, allowed: readonly T[], what: string): T => {
  const s = String(v ?? '').trim();
  if (!(allowed as readonly string[]).includes(s)) throw new BriefError(`${what} must be one of: ${allowed.join(', ')}.`);
  return s as T;
};
const opt = <K extends string>(key: K, v: string | undefined): Partial<Record<K, string>> => (v ? ({ [key]: v } as Record<K, string>) : {});
const isoOr = (v: unknown, fallback: string | undefined, what: string): string | undefined => {
  if (v === undefined || v === null || v === '') return fallback;
  const ms = Date.parse(String(v));
  if (Number.isNaN(ms)) throw new BriefError(`${what} must be a date and time.`);
  return new Date(ms).toISOString();
};

const EMPTY: BriefFields = { kind: null, goal: '', audience: '', mustHave: [], niceToHave: [], notDoing: [], constraints: [], stack: { choice: '', reasons: '' }, scope: { first: [], later: [] }, style: { tone: '', readingLevel: '', template: '' } };
const emptyFields = (): BriefFields => JSON.parse(JSON.stringify(EMPTY)) as BriefFields;

/** Stored fields read back (anything odd falls back to empty, never throws). */
function readFields(json: string | undefined): BriefFields {
  const f = emptyFields();
  if (!json) return f;
  let o: Record<string, any>;
  try {
    o = JSON.parse(json) as Record<string, any>;
  } catch {
    return f;
  }
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const a = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  f.kind = (BRIEF_KINDS as readonly string[]).includes(o.kind) ? (o.kind as BriefKind) : null;
  f.goal = s(o.goal);
  f.audience = s(o.audience);
  f.mustHave = a(o.mustHave);
  f.niceToHave = a(o.niceToHave);
  f.notDoing = a(o.notDoing);
  f.constraints = a(o.constraints);
  f.stack = { choice: s(o.stack?.choice), reasons: s(o.stack?.reasons) };
  f.scope = { first: a(o.scope?.first), later: a(o.scope?.later) };
  f.style = { tone: s(o.style?.tone), readingLevel: s(o.style?.readingLevel), template: s(o.style?.template) };
  return f;
}

/** The patch applied to `cur` (validated); returns the new fields. Unknown keys are refused. */
function applyPatch(cur: BriefFields, patch: Record<string, unknown>): BriefFields {
  const next = JSON.parse(JSON.stringify(cur)) as BriefFields;
  for (const key of Object.keys(patch)) if (!(BRIEF_FIELDS as readonly string[]).includes(key)) throw new BriefError(`The brief has no field "${key}". Fields: ${BRIEF_FIELDS.join(', ')}.`);
  const p = patch as Record<string, any>;
  if ('kind' in p) next.kind = p.kind === null || p.kind === '' ? null : pick(p.kind, BRIEF_KINDS, 'kind');
  if ('goal' in p) next.goal = text(p.goal, LIMIT.goal, 'the goal');
  if ('audience' in p) next.audience = text(p.audience, LIMIT.audience, 'the audience');
  for (const k of ['mustHave', 'niceToHave', 'notDoing', 'constraints'] as const) if (k in p) next[k] = lines(p[k], k);
  const sub = (v: unknown, what: string): Record<string, unknown> | null => {
    if (v === null) return null;
    if (typeof v !== 'object' || Array.isArray(v)) throw new BriefError(`${what} must be an object.`);
    return v as Record<string, unknown>;
  };
  if ('stack' in p) {
    const v = sub(p.stack, 'stack');
    if (!v) next.stack = { choice: '', reasons: '' };
    else {
      if ('choice' in v) next.stack.choice = oneLine(v.choice, LIMIT.stackChoice, 'the stack');
      if ('reasons' in v) next.stack.reasons = text(v.reasons, LIMIT.stackReasons, 'the reasons for the stack');
    }
  }
  if ('scope' in p) {
    const v = sub(p.scope, 'scope');
    if (!v) next.scope = { first: [], later: [] };
    else {
      if ('first' in v) next.scope.first = lines(v.first, 'the first version');
      if ('later' in v) next.scope.later = lines(v.later, 'later');
    }
  }
  if ('style' in p) {
    const v = sub(p.style, 'style');
    if (!v) next.style = { tone: '', readingLevel: '', template: '' };
    else for (const k of ['tone', 'readingLevel', 'template'] as const) if (k in v) next.style[k] = oneLine(v[k], LIMIT.style, `the ${k}`);
  }
  return next;
}

/** The flat parts of the fields (history compares these one by one). */
function flat(f: BriefFields): Record<string, string> {
  const j = (a: string[]) => (a.length ? JSON.stringify(a) : '');
  return {
    kind: f.kind ?? '',
    goal: f.goal,
    audience: f.audience,
    mustHave: j(f.mustHave),
    niceToHave: j(f.niceToHave),
    notDoing: j(f.notDoing),
    constraints: j(f.constraints),
    'stack.choice': f.stack.choice,
    'stack.reasons': f.stack.reasons,
    'scope.first': j(f.scope.first),
    'scope.later': j(f.scope.later),
    'style.tone': f.style.tone,
    'style.readingLevel': f.style.readingLevel,
    'style.template': f.style.template,
  };
}

/** One item checked and cleaned (`cur`: the stored item when updating; its fields stay unless given). */
function cleanItem(list: BriefList, input: Record<string, unknown>, cur: Record<string, unknown> | undefined, now: string): Record<string, unknown> {
  const v: Record<string, unknown> = { ...(cur ?? {}), ...input };
  const req = (key: string, what: string, max: number = LIMIT.itemText): string => {
    const s = text(v[key], max, what);
    if (!s) throw new BriefError(`Give ${what}.`);
    return s;
  };
  const o = (key: string, what: string, max: number = LIMIT.itemText) => opt(key, text(v[key], max, what));
  switch (list) {
    case 'doneMeans':
      return { feature: oneLine(v.feature, LIMIT.itemShort, 'the feature'), text: req('text', 'what done means'), status: v.status === undefined ? 'open' : pick(v.status, ['open', 'met', 'failed'] as const, 'status'), ...o('evidence', 'the evidence'), ...o('test', 'the test', LIMIT.itemShort) };
    case 'assumptions': {
      const status = v.status === undefined ? 'unconfirmed' : pick(v.status, ['unconfirmed', 'confirmed', 'corrected'] as const, 'status');
      const correction = text(v.correction, LIMIT.itemText, 'the correction');
      if (status === 'corrected' && !correction) throw new BriefError('Give the correction.');
      return { text: req('text', 'the assumption'), status, ...opt('correction', correction), ...o('source', 'the source', LIMIT.itemShort) };
    }
    case 'questions': {
      const status = v.status === undefined ? 'open' : pick(v.status, ['open', 'answered', 'dropped'] as const, 'status');
      const answer = text(v.answer, LIMIT.itemText, 'the answer');
      if (status === 'answered' && !answer) throw new BriefError('Give the answer.');
      const was = cur?.status;
      const answeredAt = status === 'answered' ? (was === 'answered' && cur?.answeredAt ? String(cur.answeredAt) : isoOr(input.answeredAt, now, 'answeredAt')) : undefined;
      return {
        text: req('text', 'the question'),
        why: text(v.why, LIMIT.itemText, 'why you ask'),
        status,
        ...opt('answer', answer),
        ...(v.blocking === true ? { blocking: true } : {}),
        ...opt('askedAt', isoOr(v.askedAt, undefined, 'askedAt')),
        ...opt('answeredAt', answeredAt),
        ...o('source', 'the source', LIMIT.itemShort),
      };
    }
    case 'decisions':
      return { what: req('what', 'what was decided'), why: text(v.why, LIMIT.itemText, 'why'), at: isoOr(v.at, now, 'at')!, ...o('source', 'the source', LIMIT.itemShort) };
    case 'glossary':
      return { term: oneLine(req('term', 'the term', LIMIT.itemShort), LIMIT.itemShort, 'the term'), meaning: req('meaning', 'what the term means') };
    case 'risks':
      return { text: req('text', 'the risk'), ...o('spike', 'the spike'), status: v.status === undefined ? 'open' : pick(v.status, ['open', 'spiked', 'resolved', 'accepted'] as const, 'status') };
    case 'references': {
      const kind = v.kind === undefined ? 'link' : pick(v.kind, ['link', 'image', 'file', 'app'] as const, 'kind');
      const url = oneLine(v.url, 2000, 'the link');
      const path = oneLine(v.path, 1000, 'the path');
      if (url && !/^https?:\/\//i.test(url)) throw new BriefError('A link starts with http:// or https://.');
      if (!url && !path) throw new BriefError('Give a link or a path.');
      const likes = v.likes === undefined || v.likes === null ? [] : lines(v.likes, 'what is liked');
      if (likes.length > LIMIT.likes) throw new BriefError(`Keep what is liked to ${LIMIT.likes} notes or fewer.`);
      return { kind, ...opt('url', url), ...opt('path', path), note: text(v.note, LIMIT.itemText, 'the note'), ...(likes.length ? { likes } : {}) };
    }
  }
}

// ---------------------------------------------------------------- reading

type Row = { fields: string; version: number; seq: number; updated_at: string; updated_by: string };
type ItemRow = { list: string; id: string; data: string; created_at: string; updated_at: string };

const briefRow = (app: Pick<AppContext, 'store'>, projectId: number) => briefDb(app).prepare('SELECT fields, version, seq, updated_at, updated_by FROM project_briefs WHERE project_id = ?').get(projectId) as Row | undefined;

function itemOf(r: ItemRow): BriefItem {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(r.data) as Record<string, unknown>;
  } catch {
    /* a broken row reads as empty */
  }
  return { ...data, id: r.id, createdAt: r.created_at, updatedAt: r.updated_at } as unknown as BriefItem;
}

/** The projects a brief can belong to: the owner's own (not a channel's), archived ones included. */
function projectOf(app: AppContext, projectId: number): Project | undefined {
  return app.planner?.projects(true).find((p) => p.id === projectId && !p.builtin);
}
function needProject(app: AppContext, projectId: number): Project {
  const p = projectOf(app, projectId);
  if (!p) throw new BriefError('No such project.');
  return p;
}

/** The brief of a project (an empty one, version 0, when nothing is set). Throws BriefError for an unknown project. */
export function getBrief(app: AppContext, projectId: number): ProjectBrief {
  needProject(app, projectId);
  const r = briefRow(app, projectId);
  const items = briefDb(app).prepare('SELECT list, id, data, created_at, updated_at FROM project_brief_items WHERE project_id = ? ORDER BY pos, created_at').all(projectId) as ItemRow[];
  const lists = Object.fromEntries(BRIEF_LISTS.map((l) => [l, [] as BriefItem[]])) as Record<BriefList, BriefItem[]>;
  for (const it of items) if ((BRIEF_LISTS as readonly string[]).includes(it.list)) lists[it.list as BriefList].push(itemOf(it));
  return {
    projectId,
    version: r ? Number(r.version) : 0,
    updatedAt: r?.updated_at ?? null,
    updatedBy: r ? (r.updated_by === 'her' ? 'her' : 'owner') : null,
    ...readFields(r?.fields),
    ...(lists as unknown as Pick<ProjectBrief, BriefList>),
  };
}

/** One list's items (in their order). */
export function briefItems<L extends BriefList>(app: AppContext, projectId: number, list: L): BriefItem<L>[] {
  return getBrief(app, projectId)[list] as unknown as BriefItem<L>[];
}

/** True when nothing is set: no field and no item. */
export function isBriefEmpty(b: ProjectBrief): boolean {
  const f = flat(b);
  return Object.values(f).every((v) => !v) && BRIEF_LISTS.every((l) => b[l].length === 0);
}

export interface BriefStats {
  version: number;
  /** Plain fields set, of all (kind, goal, audience, must have, nice to have, not doing, constraints, stack, scope, style). */
  filled: number;
  fields: number;
  openQuestions: number;
  blockingQuestions: number;
  unconfirmedAssumptions: number;
  doneMeans: { open: number; met: number; failed: number };
  openRisks: number;
  decisions: number;
  glossary: number;
  references: number;
}

/** Counts for a status line, the project's health and the Today tile. */
export function briefStats(b: ProjectBrief): BriefStats {
  const set = [b.kind, b.goal, b.audience, b.mustHave.length, b.niceToHave.length, b.notDoing.length, b.constraints.length, b.stack.choice, b.scope.first.length || b.scope.later.length, b.style.tone || b.style.readingLevel || b.style.template];
  const dm = (s: DoneMeans['status']) => b.doneMeans.filter((d) => d.status === s).length;
  const open = b.questions.filter((q) => q.status === 'open');
  return {
    version: b.version,
    filled: set.filter(Boolean).length,
    fields: set.length,
    openQuestions: open.length,
    blockingQuestions: open.filter((q) => q.blocking).length,
    unconfirmedAssumptions: b.assumptions.filter((a) => a.status === 'unconfirmed').length,
    doneMeans: { open: dm('open'), met: dm('met'), failed: dm('failed') },
    openRisks: b.risks.filter((r) => r.status === 'open').length,
    decisions: b.decisions.length,
    glossary: b.glossary.length,
    references: b.references.length,
  };
}

/** One list's items across all of the owner's active projects (a queue of open questions, the health line). */
export function briefItemsAcross<L extends BriefList>(app: AppContext, list: L, o: { status?: string } = {}): { projectId: number; projectName: string; item: BriefItem<L> }[] {
  const projects = new Map((app.planner?.projects() ?? []).filter((p) => !p.builtin).map((p) => [p.id, p.name]));
  if (!projects.size) return [];
  const rows = briefDb(app).prepare('SELECT project_id, list, id, data, created_at, updated_at FROM project_brief_items WHERE list = ? ORDER BY project_id, pos, created_at').all(list) as (ItemRow & { project_id: number })[];
  const out: { projectId: number; projectName: string; item: BriefItem<L> }[] = [];
  for (const r of rows) {
    const name = projects.get(Number(r.project_id));
    if (name === undefined) continue;
    const item = itemOf(r) as unknown as BriefItem<L>;
    if (o.status && (item as { status?: string }).status !== o.status) continue;
    out.push({ projectId: Number(r.project_id), projectName: name, item });
  }
  return out;
}

// ---------------------------------------------------------------- changing

export interface BriefChangeEvent {
  app: AppContext;
  projectId: number;
  version: number;
  by: BriefBy;
  changes: BriefChange[];
}
const listeners = new Set<(e: BriefChangeEvent) => void>();

/**
 * Told after every change that bumped a version (vision check-ins, re-planning, drift checks hook in
 * here). Returns the function that stops it. A listener that throws is logged and skipped.
 */
export function onBriefChange(fn: (e: BriefChangeEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const cap = (s: string | null): string | null => (s === null ? null : s.length > LIMIT.history ? `${s.slice(0, LIMIT.history - 1)}…` : s);

/** Writes one change: the new fields and/or item rows, a version bump and the history rows, in one transaction. */
function commit(app: AppContext, projectId: number, by: BriefBy, work: (db: ReturnType<typeof briefDb>, ctx: { now: string; nextId: (list: BriefList) => string; record: (field: string, before: string | null, after: string | null) => void; fields: (f: BriefFields) => void }) => void): number | undefined {
  const db = briefDb(app);
  const now = app.now().toISOString();
  const changes: BriefChange[] = [];
  let version = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = briefRow(app, projectId);
    version = r ? Number(r.version) : 0;
    let seq = r ? Number(r.seq) : 0;
    let fields = r?.fields ?? JSON.stringify(emptyFields());
    const next = version + 1;
    work(db, {
      now,
      nextId: (list) => `${ITEM_PREFIX[list]}${++seq}`,
      record: (field, before, after) => {
        if (before === after) return;
        changes.push({ version: next, field, before: cap(before), after: cap(after), at: now, by });
      },
      fields: (f) => {
        fields = JSON.stringify(f);
      },
    });
    if (!changes.length) {
      db.exec('ROLLBACK');
      return undefined;
    }
    db.prepare('INSERT INTO project_briefs (project_id, fields, version, seq, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET fields = excluded.fields, version = excluded.version, seq = excluded.seq, updated_at = excluded.updated_at, updated_by = excluded.updated_by').run(projectId, fields, next, seq, now, by);
    const ins = db.prepare('INSERT INTO project_brief_history (project_id, version, field, before, after, at, by) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const c of changes) ins.run(projectId, c.version, c.field, c.before, c.after, c.at, c.by);
    db.exec('COMMIT');
    version = next;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already ended */
    }
    throw err;
  }
  app.events?.publish({ type: 'brief', projectId, version, by });
  for (const fn of listeners) {
    try {
      fn({ app, projectId, version, by, changes });
    } catch (err) {
      console.warn(`brief listener: ${(err as Error).message}`);
    }
  }
  return version;
}

/**
 * Changes plain fields (only the keys given; see BriefPatch). `expectVersion`: refuse with a
 * BriefError when the brief moved on since that version (the page's Save after someone else's change).
 * A patch that changes nothing bumps nothing. Returns the brief after.
 */
export function updateBrief(app: AppContext, projectId: number, patch: BriefPatch | Record<string, unknown>, by: BriefBy, o: { expectVersion?: number } = {}): ProjectBrief {
  needProject(app, projectId);
  commit(app, projectId, by, (_db, c) => {
    const r = briefRow(app, projectId);
    if (o.expectVersion !== undefined && (r ? Number(r.version) : 0) !== o.expectVersion) throw new BriefConflictError();
    const cur = readFields(r?.fields);
    const next = applyPatch(cur, patch as Record<string, unknown>);
    const a = flat(cur);
    const b = flat(next);
    for (const k of Object.keys(b)) c.record(k, a[k] || null, b[k] || null);
    c.fields(next);
  });
  return getBrief(app, projectId);
}

/** Adds an item to a list (`input`: its fields without id; see the list's type). Returns the item. */
export function addBriefItem<L extends BriefList>(app: AppContext, projectId: number, list: L, input: Partial<BriefLists[L]> | Record<string, unknown>, by: BriefBy): BriefItem<L> {
  needProject(app, projectId);
  if (!(BRIEF_LISTS as readonly string[]).includes(list)) throw new BriefError(`No list "${String(list)}". Lists: ${BRIEF_LISTS.join(', ')}.`);
  let id = '';
  commit(app, projectId, by, (db, c) => {
    const count = (db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(pos), 0) AS pos FROM project_brief_items WHERE project_id = ? AND list = ?').get(projectId, list) as { n: number; pos: number });
    if (Number(count.n) >= LIMIT.items) throw new BriefError(`This list is full (${LIMIT.items} items). Remove some first.`);
    const clean = cleanItem(list, input as Record<string, unknown>, undefined, c.now);
    if (list === 'glossary') {
      const term = String(clean.term).toLowerCase();
      const dup = (db.prepare("SELECT data FROM project_brief_items WHERE project_id = ? AND list = 'glossary'").all(projectId) as { data: string }[]).some((r) => String((JSON.parse(r.data) as { term?: string }).term ?? '').toLowerCase() === term);
      if (dup) throw new BriefError(`"${String(clean.term)}" is in the glossary already. Change that one instead.`);
    }
    id = c.nextId(list);
    db.prepare('INSERT INTO project_brief_items (project_id, list, id, pos, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(projectId, list, id, Number(count.pos) + 1, JSON.stringify(clean), c.now, c.now);
    c.record(`${list}.${id}`, null, JSON.stringify(clean));
  });
  return briefItems(app, projectId, list).find((x) => x.id === id)!;
}

/** Changes an item (only the fields given). Returns the item after, or undefined when there is no such item. */
export function updateBriefItem<L extends BriefList>(app: AppContext, projectId: number, list: L, id: string, patch: Partial<BriefLists[L]> | Record<string, unknown>, by: BriefBy): BriefItem<L> | undefined {
  needProject(app, projectId);
  let found = false;
  commit(app, projectId, by, (db, c) => {
    const r = db.prepare('SELECT data FROM project_brief_items WHERE project_id = ? AND list = ? AND id = ?').get(projectId, list, id) as { data: string } | undefined;
    if (!r) return;
    found = true;
    const cur = JSON.parse(r.data) as Record<string, unknown>;
    const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = patch as Record<string, unknown>;
    const clean = cleanItem(list, rest, cur, c.now);
    if (list === 'glossary' && String(clean.term).toLowerCase() !== String(cur.term ?? '').toLowerCase()) {
      const term = String(clean.term).toLowerCase();
      const dup = (db.prepare("SELECT id, data FROM project_brief_items WHERE project_id = ? AND list = 'glossary'").all(projectId) as { id: string; data: string }[]).some((x) => x.id !== id && String((JSON.parse(x.data) as { term?: string }).term ?? '').toLowerCase() === term);
      if (dup) throw new BriefError(`"${String(clean.term)}" is in the glossary already.`);
    }
    const before = JSON.stringify(cur);
    const after = JSON.stringify(clean);
    if (before === after) return;
    db.prepare('UPDATE project_brief_items SET data = ?, updated_at = ? WHERE project_id = ? AND list = ? AND id = ?').run(after, c.now, projectId, list, id);
    c.record(`${list}.${id}`, before, after);
  });
  return found ? briefItems(app, projectId, list).find((x) => x.id === id) : undefined;
}

/** Removes an item. False when there was no such item. */
export function removeBriefItem(app: AppContext, projectId: number, list: BriefList, id: string, by: BriefBy): boolean {
  needProject(app, projectId);
  let found = false;
  commit(app, projectId, by, (db, c) => {
    const r = db.prepare('SELECT data FROM project_brief_items WHERE project_id = ? AND list = ? AND id = ?').get(projectId, list, id) as { data: string } | undefined;
    if (!r) return;
    found = true;
    db.prepare('DELETE FROM project_brief_items WHERE project_id = ? AND list = ? AND id = ?').run(projectId, list, id);
    c.record(`${list}.${id}`, r.data, null);
  });
  return found;
}

/** Removes a project's whole brief and its history (the project was deleted). */
export function dropBrief(app: Pick<AppContext, 'store'>, projectId: number): void {
  const db = briefDb(app);
  db.prepare('DELETE FROM project_briefs WHERE project_id = ?').run(projectId);
  db.prepare('DELETE FROM project_brief_items WHERE project_id = ?').run(projectId);
  db.prepare('DELETE FROM project_brief_history WHERE project_id = ?').run(projectId);
}

// ---------------------------------------------------------------- history

/** History rows, newest first. `sinceVersion`: only versions after it; `since`: only changes at or after that time. */
export function briefHistory(app: AppContext, projectId: number, o: { sinceVersion?: number; since?: string; limit?: number } = {}): BriefChange[] {
  needProject(app, projectId);
  const since = o.since ? isoOr(o.since, undefined, 'since') : undefined;
  const limit = Math.max(1, Math.min(1000, Math.floor(o.limit ?? 200)));
  const rows = briefDb(app).prepare('SELECT version, field, before, after, at, by FROM project_brief_history WHERE project_id = ? AND version > ? AND at >= ? ORDER BY id DESC LIMIT ?').all(projectId, o.sinceVersion ?? 0, since ?? '', limit) as { version: number; field: string; before: string | null; after: string | null; at: string; by: string }[];
  return rows.map((r) => ({ version: Number(r.version), field: r.field, before: r.before, after: r.after, at: r.at, by: r.by === 'her' ? 'her' : 'owner' }));
}

export interface BriefDiff {
  /** The version compared from (the one before the first change counted). */
  from: number;
  to: number;
  /** One entry per field or item that changed: its first before and its last after. */
  changes: { field: string; before: string | null; after: string | null; by: BriefBy[]; at: string }[];
}

/**
 * What changed since a version (`sinceVersion`) or a date (`since`): each field or item once, with its
 * value then and now. For vision check-ins ("still what you want?").
 */
export function briefChangesSince(app: AppContext, projectId: number, o: { sinceVersion?: number; since?: string }): BriefDiff {
  const rows = briefHistory(app, projectId, { ...o, limit: 1000 }).reverse();
  const cur = getBrief(app, projectId).version;
  const by = new Map<string, BriefDiff['changes'][number]>();
  for (const r of rows) {
    const had = by.get(r.field);
    if (!had) by.set(r.field, { field: r.field, before: r.before, after: r.after, by: [r.by], at: r.at });
    else {
      had.after = r.after;
      had.at = r.at;
      if (!had.by.includes(r.by)) had.by.push(r.by);
    }
  }
  const changes = [...by.values()].filter((c) => c.before !== c.after);
  const from = o.sinceVersion ?? (rows.length ? rows[0]!.version - 1 : cur);
  return { from, to: cur, changes };
}

// ---------------------------------------------------------------- words for her

const FIELD_WORDS: Record<string, string> = { kind: 'Kind', goal: 'Goal', audience: 'Audience', mustHave: 'Must have', niceToHave: 'Nice to have', notDoing: 'Not doing', constraints: 'Constraints', 'stack.choice': 'Stack', 'stack.reasons': 'Why this stack', 'scope.first': 'First version', 'scope.later': 'Later', 'style.tone': 'Tone', 'style.readingLevel': 'Reading level', 'style.template': 'Template' };
const LIST_WORDS: Record<BriefList, string> = { doneMeans: 'Done means', assumptions: 'Assumptions', questions: 'Open questions', decisions: 'Decisions', glossary: 'Glossary', risks: 'Risks', references: 'References' };

/** One item in one line (her tool's read, the history text). */
export function briefItemLine(list: BriefList, it: Record<string, any>): string {
  const q = (s: unknown) => JSON.stringify(String(s ?? ''));
  switch (list) {
    case 'doneMeans':
      return `${it.feature ? `[${it.feature}] ` : ''}${q(it.text)} (${it.status}${it.evidence ? `: ${it.evidence}` : ''}${it.test ? `, test ${it.test}` : ''})`;
    case 'assumptions':
      return `${q(it.text)} (${it.status}${it.correction ? `, corrected: ${q(it.correction)}` : ''})`;
    case 'questions':
      return `${q(it.text)}${it.why ? ` why: ${q(it.why)}` : ''} (${it.status}${it.blocking ? ', blocking' : ''}${it.answer ? `, answer: ${q(it.answer)}` : ''})`;
    case 'decisions':
      return `${q(it.what)}${it.why ? ` because ${q(it.why)}` : ''} (${String(it.at ?? '').slice(0, 10)})`;
    case 'glossary':
      return `${q(it.term)}: ${q(it.meaning)}`;
    case 'risks':
      return `${q(it.text)} (${it.status}${it.spike ? `, spike: ${q(it.spike)}` : ''})`;
    case 'references':
      return `${it.kind} ${it.url ?? it.path ?? ''}${it.note ? ` ${q(it.note)}` : ''}${it.likes?.length ? ` likes: ${it.likes.join('; ')}` : ''}`;
  }
}

/** The whole brief as text for her (the project_brief tool). The owner's own words, quoted. */
export function briefText(b: ProjectBrief, projectName: string): string {
  if (isBriefEmpty(b)) return `The brief of ${JSON.stringify(projectName)} is empty. Fill it in as you learn what the owner wants (project_brief action "update", project_brief_item action "add").`;
  const q = (s: string) => JSON.stringify(s);
  const out = [`Brief of ${q(projectName)} (version ${b.version}${b.updatedAt ? `, changed ${b.updatedAt.slice(0, 10)} by ${b.updatedBy === 'her' ? 'you' : 'the owner'}` : ''}):`];
  if (b.kind) out.push(`Kind: ${b.kind}`);
  if (b.goal) out.push(`Goal: ${q(b.goal)}`);
  if (b.audience) out.push(`Audience: ${q(b.audience)}`);
  for (const k of ['mustHave', 'niceToHave', 'notDoing', 'constraints'] as const) if (b[k].length) out.push(`${FIELD_WORDS[k]}: ${b[k].map(q).join('; ')}`);
  if (b.stack.choice) out.push(`Stack: ${q(b.stack.choice)}${b.stack.reasons ? ` because ${q(b.stack.reasons)}` : ''}`);
  if (b.scope.first.length) out.push(`First version: ${b.scope.first.map(q).join('; ')}`);
  if (b.scope.later.length) out.push(`Later: ${b.scope.later.map(q).join('; ')}`);
  const st = [b.style.tone && `tone ${q(b.style.tone)}`, b.style.readingLevel && `reading level ${q(b.style.readingLevel)}`, b.style.template && `template ${q(b.style.template)}`].filter(Boolean);
  if (st.length) out.push(`Style: ${st.join(', ')}`);
  for (const l of BRIEF_LISTS) if (b[l].length) out.push(`${LIST_WORDS[l]}:`, ...b[l].slice(0, 40).map((it) => `- ${it.id}: ${briefItemLine(l, it)}`));
  return out.join('\n').slice(0, 8000);
}

/** The changes as lines for her ("what changed since"). */
export function briefDiffText(d: BriefDiff): string {
  if (!d.changes.length) return `Nothing changed in the brief since version ${d.from}.`;
  const name = (f: string) => {
    const [l, id] = f.split('.');
    const list = briefListOf(l);
    return list && id && !(f in FIELD_WORDS) ? `${LIST_WORDS[list]} ${id}` : (FIELD_WORDS[f] ?? f);
  };
  return [`Changes in the brief from version ${d.from} to ${d.to}:`, ...d.changes.map((c) => `- ${name(c.field)}: ${c.before === null ? 'added' : c.after === null ? 'removed' : 'changed'}${c.before !== null ? ` (was ${c.before})` : ''}${c.after !== null ? ` now ${c.after}` : ''}`)].join('\n').slice(0, 6000);
}

/** The prompt section's cap (characters, about 300 tokens). */
export const BRIEF_SECTION_CHARS = 1200;

/** The short brief for her instructions: goal, kind, must have, not doing, glossary terms, open counts. */
export function briefPromptText(b: ProjectBrief, projectName: string, max = BRIEF_SECTION_CHARS): string | undefined {
  if (isBriefEmpty(b)) return undefined;
  const s = briefStats(b);
  const clip = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);
  const list = (a: string[], n: number) => a.slice(0, n).map((x) => clip(x, 90)).join('; ') + (a.length > n ? ` (+${a.length - n} more)` : '');
  const out = [`Project ${JSON.stringify(clip(projectName, 60))}${b.kind ? ` (${b.kind})` : ''}, brief version ${b.version}.`];
  if (b.goal) out.push(`Goal: ${clip(b.goal, 300)}`);
  if (b.mustHave.length) out.push(`Must have: ${list(b.mustHave, 6)}`);
  if (b.notDoing.length) out.push(`Not doing: ${list(b.notDoing, 5)}`);
  if (b.glossary.length) out.push(`Terms: ${b.glossary.slice(0, 12).map((g) => clip(g.term, 30)).join(', ')}${b.glossary.length > 12 ? ` (+${b.glossary.length - 12} more)` : ''}`);
  const open = [s.unconfirmedAssumptions ? `${s.unconfirmedAssumptions} unconfirmed assumption${s.unconfirmedAssumptions === 1 ? '' : 's'}` : '', s.openQuestions ? `${s.openQuestions} open question${s.openQuestions === 1 ? '' : 's'}` : ''].filter(Boolean);
  if (open.length) out.push(`Open: ${open.join(', ')}.`);
  out.push('Work toward this brief. Read all of it with project_brief; keep it current with project_brief and project_brief_item.');
  let t = out.join('\n');
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t;
}

/**
 * The prompt section for one turn: only in a chat that belongs to a project with a non-empty brief,
 * in the owner's own app (never a member's space, the demo, off the record, a partner's or someone
 * else's line in a group). Undefined otherwise.
 */
export function briefSection(app: AppContext, conv: Pick<Conversation, 'projectId' | 'partner'>, o: { othersLine?: boolean; outside?: boolean } = {}): string | undefined {
  if (!conv.projectId || conv.partner || o.othersLine || o.outside || app.member || app.demo || app.offRecord) return undefined;
  const p = projectOf(app, conv.projectId);
  if (!p) return undefined;
  try {
    return briefPromptText(getBrief(app, p.id), p.name);
  } catch (err) {
    console.warn(`project brief: ${(err as Error).message}`);
    return undefined;
  }
}
