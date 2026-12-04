// T212 P6 (docs/MY_TESTS.md): his own test sets. "Test my models" (src/model-tests.ts) grades the
// models with tasks the app ships; here he writes his own:
//   writing: prompts he really sends, each with plain checks (words it must use, words it must not,
//     a word range). The models he picks answer each prompt; the checks are graded by code, and he
//     rates the answers side by side without seeing which model wrote which (blind), then reveals.
//   pictures: prompts for her picture engine (Settings → Her look and pictures). Each picture is made
//     by her own engine's path (src/creating/again.ts makersOf: ComfyUI goes through the GPU host's
//     queue), he gives it stars, and a model that can see may score it too: a cloud model, or a model
//     on the GPU host (gpuReady('llm')); never a model on this server's own CPU.
// A model's score per set is the share of checks it passed, his stars and the judge's score (each
// out of 1). Paid-per-use models only run when he ticks them. One run at a time; Stop keeps what
// finished. Tables (additive, the space's own store.db): own_test_sets, own_test_items,
// own_test_runs, own_test_results.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { en, enf } from './i18n.ts';

export const OWN_TESTS = { sets: 30, items: 25, promptChars: 2000, nameChars: 80, words: 12, wordChars: 60, models: 6, maxTokens: 900 } as const;
export const SET_KINDS = ['writing', 'picture'] as const;
export type SetKind = (typeof SET_KINDS)[number];
export type Billing = 'local' | 'subscription' | 'api';

export interface ModelRef {
  providerId: string;
  model: string;
}
export interface WritingChecks {
  mustInclude?: string[];
  mustNot?: string[];
  minWords?: number;
  maxWords?: number;
}
export interface TestItem {
  id: number;
  setId: number;
  prompt: string;
  checks: WritingChecks;
}
export interface TestSet {
  id: number;
  name: string;
  kind: SetKind;
  items: TestItem[];
  createdAt: string;
  updatedAt: string;
}
export type RunStatus = 'running' | 'done' | 'stopped' | 'failed';
export interface TestRun {
  id: number;
  setId: number;
  kind: SetKind;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  /** The writers (writing) or the engine's label (pictures). */
  models: ModelRef[];
  judge: ModelRef | null;
  revealed: boolean;
  note: string;
  done: number;
  total: number;
}
export interface TestResult {
  id: number;
  runId: number;
  itemId: number;
  /** Shown instead of the model until the run is revealed (A, B, C…). */
  letter: string;
  providerId?: string;
  model?: string;
  text: string;
  picture: boolean;
  checksPassed: number;
  checksTotal: number;
  /** Which checks failed (lines, plain words). */
  misses: { t: string; p?: Record<string, string | number> }[];
  stars: number | null;
  judgeScore: number | null;
  judgeNote: string;
  ms: number;
  error: string;
}
export interface ModelScore extends ModelRef {
  /** Out of 1 each (null: nothing to count). */
  checks: number | null;
  stars: number | null;
  judge: number | null;
  /** The mix of the three that exist. */
  score: number | null;
  answers: number;
}

export class OwnTestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'OwnTestError';
    this.status = status;
  }
}

export const OWN_LINES = {
  noSet: en('That test set is gone.'),
  noItems: en('Add at least one prompt to the set first.'),
  tooMany: enf('Up to {n} sets.', { n: OWN_TESTS.sets }),
  tooManyItems: enf('Up to {n} prompts in a set.', { n: OWN_TESTS.items }),
  busy: en('A test run is already going. Wait for it or stop it.'),
  noModels: en('Pick at least one model.'),
  paid: en('{model} is paid per use. Tick “Include paid models” to test it.'),
  noPainter: en('Her picture engine isn’t ready. Set it up in Settings → Sara → Pictures from her.'),
  judgeCpu: en('A model on this computer can’t judge pictures here. Pick a cloud model that can see, or connect a GPU host.'),
  judgeBlind: en('That model can’t see pictures.'),
  noName: en('Give the set a name.'),
  noPrompt: en('Write the prompt first.'),
  stopped: en('Stopped. What finished is kept.'),
  restart: en('The server restarted during the run.'),
  // the check lines
  missing: en('It left out “{word}”.'),
  banned: en('It used “{word}”.'),
  short: en('{n} words, fewer than {min}.'),
  long: en('{n} words, more than {max}.'),
} as const;

const SCHEMA = defineSchema('own-tests', 1, (db) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS own_test_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS own_test_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      set_id INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      checks TEXT NOT NULL DEFAULT '{}',
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS own_test_items_set ON own_test_items (set_id, position);
    CREATE TABLE IF NOT EXISTS own_test_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      set_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      models TEXT NOT NULL DEFAULT '[]',
      judge TEXT,
      revealed INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      total INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS own_test_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      letter TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      model TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      file TEXT NOT NULL DEFAULT '',
      checks_passed INTEGER NOT NULL DEFAULT 0,
      checks_total INTEGER NOT NULL DEFAULT 0,
      misses TEXT NOT NULL DEFAULT '[]',
      stars INTEGER,
      judge_score REAL,
      judge_note TEXT NOT NULL DEFAULT '',
      ms INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS own_test_results_run ON own_test_results (run_id, item_id);
  `);
});

const words = (s: string): number => s.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const cleanWords = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.map((x) => String(x ?? '').trim().slice(0, OWN_TESTS.wordChars)).filter(Boolean))].slice(0, OWN_TESTS.words)
    : [];
const wholeNumber = (v: unknown, max: number): number | undefined => {
  const n = Number(v);
  return v === undefined || v === null || v === '' || !Number.isFinite(n) || n <= 0 ? undefined : Math.min(max, Math.round(n));
};

/** The checks as stored (unknown fields dropped, sizes capped). */
export function cleanChecks(v: unknown): WritingChecks {
  const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: WritingChecks = {};
  const inc = cleanWords(b.mustInclude);
  const not = cleanWords(b.mustNot);
  if (inc.length) out.mustInclude = inc;
  if (not.length) out.mustNot = not;
  const min = wholeNumber(b.minWords, 5000);
  const max = wholeNumber(b.maxWords, 5000);
  if (min) out.minWords = min;
  if (max) out.maxWords = Math.max(max, min ?? 0);
  return out;
}

/** Grades one answer against its checks (code only; case-insensitive words). */
export function gradeWriting(text: string, c: WritingChecks): { passed: number; total: number; misses: TestResult['misses'] } {
  const low = text.toLowerCase();
  const misses: TestResult['misses'] = [];
  let total = 0;
  for (const w of c.mustInclude ?? []) {
    total++;
    if (!low.includes(w.toLowerCase())) misses.push({ t: OWN_LINES.missing, p: { word: w } });
  }
  for (const w of c.mustNot ?? []) {
    total++;
    if (low.includes(w.toLowerCase())) misses.push({ t: OWN_LINES.banned, p: { word: w } });
  }
  const n = words(text);
  if (c.minWords) {
    total++;
    if (n < c.minWords) misses.push({ t: OWN_LINES.short, p: { n, min: c.minWords } });
  }
  if (c.maxWords) {
    total++;
    if (n > c.maxWords) misses.push({ t: OWN_LINES.long, p: { n, max: c.maxWords } });
  }
  return { passed: total - misses.length, total, misses };
}

/** The judge's answer: the first number from 1 to 5, as a share of 1 (null when there is none). */
export function readJudge(text: string): { score: number | null; note: string } {
  const m = /\b([1-5])(?:\s*(?:\/|of|out of)\s*5)?\b/.exec(text);
  const note = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  return { score: m ? (Number(m[1]) - 1) / 4 : null, note };
}

export const JUDGE_PROMPT = (prompt: string): string =>
  `Someone asked for this picture:\n"${prompt}"\n\nHow well does the picture match what was asked, from 1 (not at all) to 5 (exactly)? Answer with the number first, then one short sentence why.`;
export const JUDGE_TEXT_PROMPT = (prompt: string, answer: string): string =>
  `Someone asked:\n"${prompt}"\n\nThis is the answer:\n"""\n${answer.slice(0, 6000)}\n"""\n\nHow good is the answer, from 1 (poor) to 5 (excellent)? Answer with the number first, then one short sentence why.`;

/** What a run needs from the app (src/own-tests-app.ts; tests pass fakes). */
export interface OwnTestDeps {
  db: DatabaseSync;
  now: () => Date;
  /** Where the pictures go (one folder per run). */
  dir: string;
  billing: (m: ModelRef) => Billing | undefined;
  write: (m: ModelRef, prompt: string, signal: AbortSignal) => Promise<string>;
  /** Her picture engine (undefined: not set up). */
  painter?: () => { label: string; model: string; ready: boolean; make: (prompt: string, signal: AbortSignal) => Promise<Buffer> } | undefined;
  /** Scores an answer or a picture (1 to 5 in words; readJudge reads it). */
  judge?: (m: ModelRef, prompt: string, signal: AbortSignal, picture?: Buffer) => Promise<string>;
  /** Why this judge can't be used ('cpu': on this computer, not the GPU host; 'blind': can't see). */
  judgeProblem?: (m: ModelRef, pictures: boolean) => 'cpu' | 'blind' | undefined;
  random?: () => number;
}

type Row = Record<string, unknown>;
const json = <T>(s: unknown, d: T): T => {
  try {
    return s ? (JSON.parse(String(s)) as T) : d;
  } catch {
    return d;
  }
};

export class OwnTests {
  readonly #d: OwnTestDeps;
  readonly #db: DatabaseSync;
  #running: { id: number; ctl: AbortController; done: Promise<void> } | undefined;

  constructor(d: OwnTestDeps) {
    this.#d = d;
    this.#db = d.db;
    ensureSchema(this.#db, SCHEMA);
    // A run the server stopped in the middle is kept as stopped (what finished stays).
    this.#db.prepare("UPDATE own_test_runs SET status = 'stopped', note = ?, ended_at = COALESCE(ended_at, ?) WHERE status = 'running'").run(OWN_LINES.restart, this.#iso());
  }

  #iso(): string {
    return this.#d.now().toISOString();
  }

  // ---- sets ----

  sets(): TestSet[] {
    return (this.#db.prepare('SELECT * FROM own_test_sets ORDER BY updated_at DESC, id DESC').all() as Row[]).map((r) => this.#set(r));
  }

  set(id: number): TestSet | undefined {
    const r = this.#db.prepare('SELECT * FROM own_test_sets WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#set(r) : undefined;
  }

  #set(r: Row): TestSet {
    const items = (this.#db.prepare('SELECT * FROM own_test_items WHERE set_id = ? ORDER BY position, id').all(Number(r.id)) as Row[]).map((i) => ({ id: Number(i.id), setId: Number(i.set_id), prompt: String(i.prompt), checks: json<WritingChecks>(i.checks, {}) }));
    return { id: Number(r.id), name: String(r.name), kind: (r.kind === 'picture' ? 'picture' : 'writing') as SetKind, items, createdAt: String(r.created_at), updatedAt: String(r.updated_at) };
  }

  #need(id: number): TestSet {
    const s = this.set(id);
    if (!s) throw new OwnTestError(404, OWN_LINES.noSet);
    return s;
  }

  createSet(o: { name?: unknown; kind?: unknown }): TestSet {
    const name = String(o.name ?? '').trim().slice(0, OWN_TESTS.nameChars);
    if (!name) throw new OwnTestError(400, OWN_LINES.noName);
    if (Number((this.#db.prepare('SELECT COUNT(*) AS n FROM own_test_sets').get() as Row).n) >= OWN_TESTS.sets) throw new OwnTestError(400, OWN_LINES.tooMany);
    const kind: SetKind = o.kind === 'picture' ? 'picture' : 'writing';
    const at = this.#iso();
    const r = this.#db.prepare('INSERT INTO own_test_sets (name, kind, created_at, updated_at) VALUES (?, ?, ?, ?)').run(name, kind, at, at);
    return this.#need(Number(r.lastInsertRowid));
  }

  renameSet(id: number, name: unknown): TestSet {
    this.#need(id);
    const n = String(name ?? '').trim().slice(0, OWN_TESTS.nameChars);
    if (!n) throw new OwnTestError(400, OWN_LINES.noName);
    this.#db.prepare('UPDATE own_test_sets SET name = ?, updated_at = ? WHERE id = ?').run(n, this.#iso(), id);
    return this.#need(id);
  }

  removeSet(id: number): boolean {
    if (this.#running && this.run(this.#running.id)?.setId === id) throw new OwnTestError(409, OWN_LINES.busy);
    const runs = (this.#db.prepare('SELECT id FROM own_test_runs WHERE set_id = ?').all(id) as Row[]).map((r) => Number(r.id));
    for (const r of runs) this.#db.prepare('DELETE FROM own_test_results WHERE run_id = ?').run(r);
    this.#db.prepare('DELETE FROM own_test_runs WHERE set_id = ?').run(id);
    this.#db.prepare('DELETE FROM own_test_items WHERE set_id = ?').run(id);
    return this.#db.prepare('DELETE FROM own_test_sets WHERE id = ?').run(id).changes > 0;
  }

  addItem(setId: number, o: { prompt?: unknown; checks?: unknown }): TestItem {
    const s = this.#need(setId);
    if (s.items.length >= OWN_TESTS.items) throw new OwnTestError(400, OWN_LINES.tooManyItems);
    const prompt = String(o.prompt ?? '').trim().slice(0, OWN_TESTS.promptChars);
    if (!prompt) throw new OwnTestError(400, OWN_LINES.noPrompt);
    const checks = s.kind === 'writing' ? cleanChecks(o.checks) : {};
    const r = this.#db.prepare('INSERT INTO own_test_items (set_id, prompt, checks, position) VALUES (?, ?, ?, ?)').run(setId, prompt, JSON.stringify(checks), s.items.length);
    this.#db.prepare('UPDATE own_test_sets SET updated_at = ? WHERE id = ?').run(this.#iso(), setId);
    return { id: Number(r.lastInsertRowid), setId, prompt, checks };
  }

  updateItem(id: number, o: { prompt?: unknown; checks?: unknown }): TestItem {
    const r = this.#db.prepare('SELECT * FROM own_test_items WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new OwnTestError(404, OWN_LINES.noSet);
    const s = this.#need(Number(r.set_id));
    const prompt = o.prompt === undefined ? String(r.prompt) : String(o.prompt ?? '').trim().slice(0, OWN_TESTS.promptChars);
    if (!prompt) throw new OwnTestError(400, OWN_LINES.noPrompt);
    const checks = s.kind === 'writing' ? (o.checks === undefined ? json<WritingChecks>(r.checks, {}) : cleanChecks(o.checks)) : {};
    this.#db.prepare('UPDATE own_test_items SET prompt = ?, checks = ? WHERE id = ?').run(prompt, JSON.stringify(checks), id);
    this.#db.prepare('UPDATE own_test_sets SET updated_at = ? WHERE id = ?').run(this.#iso(), s.id);
    return { id, setId: s.id, prompt, checks };
  }

  removeItem(id: number): boolean {
    return this.#db.prepare('DELETE FROM own_test_items WHERE id = ?').run(id).changes > 0;
  }

  // ---- runs ----

  runs(setId?: number, limit = 20): TestRun[] {
    const rows = (setId ? this.#db.prepare('SELECT * FROM own_test_runs WHERE set_id = ? ORDER BY id DESC LIMIT ?').all(setId, limit) : this.#db.prepare('SELECT * FROM own_test_runs ORDER BY id DESC LIMIT ?').all(limit)) as Row[];
    return rows.map((r) => this.#run(r));
  }

  run(id: number): TestRun | undefined {
    const r = this.#db.prepare('SELECT * FROM own_test_runs WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#run(r) : undefined;
  }

  #run(r: Row): TestRun {
    const done = Number((this.#db.prepare("SELECT COUNT(*) AS n FROM own_test_results WHERE run_id = ?").get(Number(r.id)) as Row).n);
    return {
      id: Number(r.id),
      setId: Number(r.set_id),
      kind: (r.kind === 'picture' ? 'picture' : 'writing') as SetKind,
      status: String(r.status) as RunStatus,
      startedAt: String(r.started_at),
      endedAt: r.ended_at ? String(r.ended_at) : null,
      models: json<ModelRef[]>(r.models, []),
      judge: json<ModelRef | null>(r.judge, null),
      revealed: Number(r.revealed) === 1,
      note: String(r.note ?? ''),
      done,
      total: Number(r.total),
    };
  }

  busy(): number | undefined {
    return this.#running?.id;
  }

  /**
   * Starts a run (in the background; `done` settles when it ends). Writing: each picked model answers
   * each prompt. Pictures: her picture engine makes each prompt once per `copies`.
   */
  start(o: { setId: number; models?: ModelRef[]; judge?: ModelRef | null; includePaid?: boolean; copies?: number }): { run: TestRun; done: Promise<void> } {
    if (this.#running) throw new OwnTestError(409, OWN_LINES.busy);
    const s = this.#need(o.setId);
    if (!s.items.length) throw new OwnTestError(400, OWN_LINES.noItems);
    const judge = o.judge?.providerId && o.judge.model ? { providerId: o.judge.providerId, model: o.judge.model } : null;
    const paidCheck = (m: ModelRef) => {
      const b = this.#d.billing(m);
      if (!b) throw new OwnTestError(400, OWN_LINES.noModels);
      if (b === 'api' && !o.includePaid) throw new OwnTestError(400, enf(OWN_LINES.paid, { model: m.model }));
    };
    let models: ModelRef[];
    let painter: ReturnType<NonNullable<OwnTestDeps['painter']>> = undefined;
    if (s.kind === 'writing') {
      const seen = new Set<string>();
      models = (o.models ?? []).filter((m) => m?.providerId && m.model && !seen.has(`${m.providerId}\n${m.model}`) && seen.add(`${m.providerId}\n${m.model}`)).slice(0, OWN_TESTS.models).map((m) => ({ providerId: String(m.providerId), model: String(m.model) }));
      if (!models.length) throw new OwnTestError(400, OWN_LINES.noModels);
      for (const m of models) paidCheck(m);
    } else {
      painter = this.#d.painter?.();
      if (!painter?.ready) throw new OwnTestError(400, OWN_LINES.noPainter);
      models = [{ providerId: `engine:${painter.label}`.slice(0, 80), model: painter.model || painter.label }];
    }
    if (judge) {
      paidCheck(judge);
      const p = this.#d.judgeProblem?.(judge, s.kind === 'picture');
      if (p === 'cpu') throw new OwnTestError(400, OWN_LINES.judgeCpu);
      if (p === 'blind') throw new OwnTestError(400, OWN_LINES.judgeBlind);
    }
    const copies = s.kind === 'picture' ? Math.min(4, Math.max(1, Math.round(Number(o.copies) || 1))) : 1;
    const total = s.items.length * models.length * copies;
    const r = this.#db.prepare("INSERT INTO own_test_runs (set_id, kind, status, started_at, models, judge, total) VALUES (?, ?, 'running', ?, ?, ?, ?)").run(s.id, s.kind, this.#iso(), JSON.stringify(models), judge ? JSON.stringify(judge) : null, total);
    const id = Number(r.lastInsertRowid);
    const ctl = new AbortController();
    const done = this.#go(id, s, models, judge, copies, painter, ctl.signal).finally(() => {
      if (this.#running?.id === id) this.#running = undefined;
    });
    this.#running = { id, ctl, done };
    return { run: this.run(id)!, done };
  }

  stop(id: number): boolean {
    if (this.#running?.id !== id) return false;
    this.#running.ctl.abort();
    return true;
  }

  async #go(id: number, s: TestSet, models: ModelRef[], judge: ModelRef | null, copies: number, painter: ReturnType<NonNullable<OwnTestDeps['painter']>>, signal: AbortSignal): Promise<void> {
    const rnd = this.#d.random ?? Math.random;
    const letters = 'ABCDEFGHIJ';
    let failed = 0;
    let made = 0;
    try {
      for (const item of s.items) {
        // A new shuffle per prompt: the same model is not always "A".
        const order = models.map((m, i) => ({ m, i, k: rnd() })).sort((a, b) => a.k - b.k);
        for (let c = 0; c < copies; c++) {
          for (let n = 0; n < order.length; n++) {
            if (signal.aborted) throw new Error('stopped');
            const m = order[n].m;
            const letter = letters[(copies > 1 ? c * order.length + n : n) % letters.length];
            const t0 = Date.now();
            let text = '';
            let file = '';
            let error = '';
            let picture: Buffer | undefined;
            try {
              if (s.kind === 'writing') text = (await this.#d.write(m, item.prompt, signal)).trim();
              else {
                picture = await painter!.make(item.prompt, signal);
                const folder = join(this.#d.dir, String(id));
                mkdirSync(folder, { recursive: true });
                file = join(folder, `${item.id}-${c}-${n}.png`);
                writeFileSync(file, picture);
              }
            } catch (err) {
              if (signal.aborted) throw new Error('stopped');
              error = (err as Error).message.slice(0, 300) || 'error';
              failed++;
            }
            const ms = Date.now() - t0;
            const g = s.kind === 'writing' && !error ? gradeWriting(text, item.checks) : { passed: 0, total: s.kind === 'writing' ? gradeWriting('', item.checks).total : 0, misses: [] };
            let jScore: number | null = null;
            let jNote = '';
            if (judge && !error && this.#d.judge) {
              try {
                const said = await this.#d.judge(judge, s.kind === 'picture' ? JUDGE_PROMPT(item.prompt) : JUDGE_TEXT_PROMPT(item.prompt, text), signal, picture);
                ({ score: jScore, note: jNote } = readJudge(said));
              } catch (err) {
                if (signal.aborted) throw new Error('stopped');
                jNote = (err as Error).message.slice(0, 200);
              }
            }
            this.#db
              .prepare('INSERT INTO own_test_results (run_id, item_id, letter, provider_id, model, text, file, checks_passed, checks_total, misses, judge_score, judge_note, ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .run(id, item.id, letter, m.providerId, m.model, text.slice(0, 20_000), file, g.passed, g.total, JSON.stringify(g.misses), jScore, jNote, ms, error);
            made++;
          }
        }
      }
      const note = failed && failed === made ? en('Nothing came back. Check the models in Settings → Models & usage.') : '';
      this.#end(id, failed && failed === made ? 'failed' : 'done', note);
    } catch (err) {
      if (signal.aborted || (err as Error).message === 'stopped') this.#end(id, 'stopped', OWN_LINES.stopped);
      else this.#end(id, 'failed', (err as Error).message.slice(0, 300));
    }
  }

  #end(id: number, status: RunStatus, note: string): void {
    this.#db.prepare('UPDATE own_test_runs SET status = ?, note = ?, ended_at = ? WHERE id = ?').run(status, note, this.#iso(), id);
  }

  removeRun(id: number): boolean {
    if (this.#running?.id === id) throw new OwnTestError(409, OWN_LINES.busy);
    this.#db.prepare('DELETE FROM own_test_results WHERE run_id = ?').run(id);
    return this.#db.prepare('DELETE FROM own_test_runs WHERE id = ?').run(id).changes > 0;
  }

  // ---- results, blind rating ----

  /** A run's answers; the models stay hidden until he reveals the run. */
  results(runId: number): TestResult[] {
    const run = this.run(runId);
    if (!run) throw new OwnTestError(404, OWN_LINES.noSet);
    return (this.#db.prepare('SELECT * FROM own_test_results WHERE run_id = ? ORDER BY item_id, letter, id').all(runId) as Row[]).map((r) => ({
      id: Number(r.id),
      runId,
      itemId: Number(r.item_id),
      letter: String(r.letter),
      ...(run.revealed ? { providerId: String(r.provider_id), model: String(r.model) } : {}),
      text: String(r.text),
      picture: Boolean(r.file),
      checksPassed: Number(r.checks_passed),
      checksTotal: Number(r.checks_total),
      misses: json<TestResult['misses']>(r.misses, []),
      stars: r.stars === null || r.stars === undefined ? null : Number(r.stars),
      judgeScore: r.judge_score === null || r.judge_score === undefined ? null : Number(r.judge_score),
      judgeNote: String(r.judge_note ?? ''),
      ms: Number(r.ms),
      error: String(r.error ?? ''),
    }));
  }

  rate(resultId: number, stars: unknown): void {
    const n = Number(stars);
    const v = stars === null ? null : Number.isInteger(n) && n >= 1 && n <= 5 ? n : undefined;
    if (v === undefined) throw new OwnTestError(400, en('Pick 1 to 5 stars.'));
    if (this.#db.prepare('UPDATE own_test_results SET stars = ? WHERE id = ?').run(v, resultId).changes === 0) throw new OwnTestError(404, OWN_LINES.noSet);
  }

  reveal(runId: number): TestRun {
    if (this.#db.prepare('UPDATE own_test_runs SET revealed = 1 WHERE id = ?').run(runId).changes === 0) throw new OwnTestError(404, OWN_LINES.noSet);
    return this.run(runId)!;
  }

  /** A picture a run made (its bytes), when it is still there. */
  picture(resultId: number): Buffer | undefined {
    const r = this.#db.prepare('SELECT file FROM own_test_results WHERE id = ?').get(resultId) as Row | undefined;
    if (!r?.file) return undefined;
    try {
      return readFileSync(String(r.file));
    } catch {
      return undefined;
    }
  }

  /** Each model's score in a set (or in all sets), best first. Stars and judge scores count once the run is revealed or not: they are his. */
  scores(setId?: number): ModelScore[] {
    const rows = (setId
      ? this.#db.prepare('SELECT r.* FROM own_test_results r JOIN own_test_runs u ON u.id = r.run_id WHERE u.set_id = ?').all(setId)
      : this.#db.prepare('SELECT * FROM own_test_results').all()) as Row[];
    const by = new Map<string, { ref: ModelRef; cp: number; ct: number; st: number[]; js: number[]; n: number }>();
    for (const r of rows) {
      if (r.error) continue;
      const key = `${r.provider_id}\n${r.model}`;
      const cur = by.get(key) ?? { ref: { providerId: String(r.provider_id), model: String(r.model) }, cp: 0, ct: 0, st: [], js: [], n: 0 };
      cur.cp += Number(r.checks_passed);
      cur.ct += Number(r.checks_total);
      if (r.stars !== null && r.stars !== undefined) cur.st.push((Number(r.stars) - 1) / 4);
      if (r.judge_score !== null && r.judge_score !== undefined) cur.js.push(Number(r.judge_score));
      cur.n++;
      by.set(key, cur);
    }
    const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null);
    const out: ModelScore[] = [...by.values()].map((v) => {
      const checks = v.ct ? Math.round((v.cp / v.ct) * 100) / 100 : null;
      const stars = avg(v.st);
      const judge = avg(v.js);
      // His stars weigh most: they are his taste.
      const parts: [number | null, number][] = [
        [checks, 1],
        [stars, 2],
        [judge, 1],
      ];
      const have = parts.filter((p) => p[0] !== null) as [number, number][];
      const score = have.length ? Math.round((have.reduce((s, [x, w]) => s + x * w, 0) / have.reduce((s, [, w]) => s + w, 0)) * 100) / 100 : null;
      return { ...v.ref, checks, stars, judge, score, answers: v.n };
    });
    return out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.answers - a.answers);
  }
}
