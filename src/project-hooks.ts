// G18 (docs/ROADMAP_AFTER_3.42.md Track G): simple project hooks. A project's settings may hold three
// commands: "After each edit run …", "Before each commit run …" and "When she's done run …". Each runs
// as an ordinary `shell` call through the whole tool path (runToolCall: the normal command approval,
// Always allow, Always allow everything, the sandbox gate, the loop guard, the receipt), so a hook can
// never do more than she could do with the same command. Its output goes into the result she reads
// next, like the checks after edits (src/diagnostics.ts):
// - after an edit: once per edit call (a list of edits across files is one call), before the checks,
//   so a formatter's change is checked and shown to her as a diff (and counts as seen by the
//   stale-write guard, so her next edit is not refused for it);
// - before a commit: before git_commit runs; when it fails or does not run, nothing is committed and
//   its output is the commit's result;
// - when she's done: once she gives her final answer in a turn that changed files, as one more step;
//   when it fails she gets one more step with its output (at most twice a turn).
// Off unless set (empty), kept per project in the planner's database (never in shared views), and only
// in the owner's own chats: never Never stored / off the record, other people's (members, partners,
// groups, other apps, outside requests) or replays. A project with no hooks costs one row lookup.
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext, CallEnd, ChatEvent } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { lspWrites } from './lsp-writes.ts';
import type { ToolCall } from './providers/types.ts';
import type { Receipt } from './receipts.ts';
import { unifiedDiff } from './run-diff.ts';
import type { Conversation } from './store.ts';
import { stepFailed } from './triggers.ts';
import { noteSeen } from './tools/edit-guard.ts';
import { editPaths } from './tools/multi-edit.ts';
import { resolveInside } from './tools/workspace.ts';

export interface ProjectHookSet {
  afterEdit: string;
  beforeCommit: string;
  whenDone: string;
}
export const HOOK_KINDS = ['afterEdit', 'beforeCommit', 'whenDone'] as const;
export type HookKind = (typeof HOOK_KINDS)[number];
export const NO_HOOKS: ProjectHookSet = { afterEdit: '', beforeCommit: '', whenDone: '' };
/** Longest command kept (one line). */
export const HOOK_MAX = 500;
/** Output of a hook that passed / failed, as she reads it. */
const SHOWN = { ok: 1_200, failed: 4_000, diff: 4_000 };
/** "When she's done" runs at most this often in one turn. */
export const DONE_RUNS = 2;

export const PROJECT_HOOKS_SCHEMA = defineSchema('project-hooks', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_hooks (
  project_id INTEGER PRIMARY KEY,
  after_edit TEXT NOT NULL DEFAULT '',
  before_commit TEXT NOT NULL DEFAULT '',
  when_done TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);`);
});

const clean = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, HOOK_MAX) : '');

function hooksDb(app: AppContext): DatabaseSync | undefined {
  const db = app.planner?.db;
  if (!db) return undefined;
  ensureSchema(db, PROJECT_HOOKS_SCHEMA);
  return db;
}

/** The project's hooks (all empty when none are set or the project is gone). */
export function projectHooks(app: AppContext, projectId: number): ProjectHookSet {
  const db = hooksDb(app);
  const r = db?.prepare('SELECT after_edit, before_commit, when_done FROM project_hooks WHERE project_id = ?').get(projectId) as Record<string, string> | undefined;
  return r ? { afterEdit: r.after_edit ?? '', beforeCommit: r.before_commit ?? '', whenDone: r.when_done ?? '' } : { ...NO_HOOKS };
}

/** PUT /api/projects/:id/hooks: each field given replaces that command ('' clears it); the rest stay. */
export function setProjectHooks(app: AppContext, projectId: number, body: Record<string, unknown>): ProjectHookSet {
  const db = hooksDb(app);
  if (!db) throw new Error('Planner is not available');
  const cur = projectHooks(app, projectId);
  const next: ProjectHookSet = { ...cur };
  for (const k of HOOK_KINDS) if (body[k] !== undefined) next[k] = clean(body[k]);
  if (!next.afterEdit && !next.beforeCommit && !next.whenDone) db.prepare('DELETE FROM project_hooks WHERE project_id = ?').run(projectId);
  else db.prepare('INSERT INTO project_hooks (project_id, after_edit, before_commit, when_done, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET after_edit = excluded.after_edit, before_commit = excluded.before_commit, when_done = excluded.when_done, updated_at = excluded.updated_at').run(projectId, next.afterEdit, next.beforeCommit, next.whenDone, app.now().toISOString());
  return next;
}

/** A deleted project's hooks go with it. */
export function dropProjectHooks(app: AppContext, projectId: number): void {
  hooksDb(app)?.prepare('DELETE FROM project_hooks WHERE project_id = ?').run(projectId);
}

/** A call that changed files she named (a list of edits is one call). */
export const isEdit = (name: string, args: Record<string, unknown> | undefined): boolean => name === 'write_file' || name === 'edit_file' || name === 'notebook_edit' || name === 'apply_patch' || lspWrites(name, args);

/**
 * This turn's hooks, or undefined (no project, nothing set, or a chat where hooks never run). The
 * same "who" rule as the checks after edits (checksAllowed), plus off the record / Never stored.
 */
export function projectHooksFor(app: AppContext, conv: Conversation, o: { replay?: boolean; external?: boolean; group?: boolean; tools: number }): ProjectHookTurn | undefined {
  if (conv.projectId === null || conv.projectId === undefined) return undefined;
  if (o.replay || o.external || o.group || conv.partner || app.member || app.demo || app.offRecord || !o.tools) return undefined;
  try {
    const set = projectHooks(app, conv.projectId);
    return set.afterEdit || set.beforeCommit || set.whenDone ? new ProjectHookTurn(set, conv.id) : undefined;
  } catch {
    return undefined;
  }
}

export type HookRunner = (call: ToolCall) => AsyncGenerator<ChatEvent, CallEnd>;

const tail = (s: string, n: number): string => (s.length > n ? `[…]\n${s.slice(-n)}` : s);
const firstLine = (s: string): string => s.replace(/^Error:\s*/, '').split('\n')[0]!.slice(0, 200);
const readOr = (p: string): string | undefined => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return undefined;
  }
};

/** One turn's project hooks. */
export class ProjectHookTurn {
  readonly set: ProjectHookSet;
  readonly #conv: string;
  /** How many times "when she's done" ran, and the receipts it has seen. */
  doneRuns = 0;
  #doneMark = 0;
  #doneId: string | undefined;
  /** Each hook kind that ran (tests, the run record). */
  readonly ran: { kind: HookKind; status: 'ok' | 'failed' | 'denied' }[] = [];

  constructor(set: ProjectHookSet, conversationId: string) {
    this.set = set;
    this.#conv = conversationId;
  }

  #outcome(r: Exclude<CallEnd, 'end'>): 'ok' | 'failed' | 'denied' {
    return r.status === 'denied' ? 'denied' : stepFailed('shell', r.status, r.output) ? 'failed' : 'ok';
  }

  /**
   * After an edit call that worked: the "after each edit" command, once for the call. Returns the text
   * for the edit's result ('' when there is no hook for it), or 'end' when the turn ended.
   */
  async *afterEdit(call: ToolCall, wsDir: string, run: HookRunner): AsyncGenerator<ChatEvent, string | 'end'> {
    const command = this.set.afterEdit;
    if (!command || !isEdit(call.name, call.arguments)) return '';
    const files: { abs: string; shown: string; before: string | undefined }[] = [];
    const named = call.name === 'edit_file' ? editPaths(call.arguments) : call.name === 'write_file' || call.name === 'notebook_edit' ? [call.arguments.path ?? call.arguments.file] : [];
    for (const p of named) {
      if (typeof p !== 'string' || !p.trim()) continue;
      try {
        const abs = resolveInside(wsDir, p);
        if (files.some((f) => f.abs === abs)) continue;
        files.push({ abs, shown: relative(wsDir, abs).split(sep).join('/'), before: readOr(abs) });
      } catch {
        /* outside the workspace: the edit itself refused it */
      }
    }
    const r = yield* run({ id: `${call.id}~after-edit`, name: 'shell', arguments: { command } });
    if (r === 'end') return 'end';
    const how = this.#outcome(r);
    this.ran.push({ kind: 'afterEdit', status: how });
    if (how === 'denied') return `[After each edit: the project's command (${command}) did not run: ${firstLine(r.output)}]`;
    const diffs: string[] = [];
    for (const f of files) {
      const after = readOr(f.abs);
      if (f.before === undefined || after === undefined || after === f.before) continue;
      diffs.push(unifiedDiff(f.shown, f.before, after));
      // She sees the change here, so her next edit of this file is not refused as stale.
      await noteSeen({ conversationId: this.#conv }, f.abs).catch(() => undefined);
    }
    let diff = diffs.filter(Boolean).join('\n');
    if (diff.length > SHOWN.diff) diff = `${diff.slice(0, SHOWN.diff)}\n[diff cut; read the file for the rest]`;
    const head = how === 'failed' ? `[After each edit, the project's command failed: ${command}]` : `[After each edit, the project ran: ${command}]`;
    const out = tail(r.output.trim(), how === 'failed' ? SHOWN.failed : SHOWN.ok);
    const changed = diff ? `\nIt changed your edit (this is in the file now):\n${diff}` : named.length ? '' : '\nIt may have changed the files: read them again before editing them.';
    return `${head}\n${out}${changed}${how === 'failed' ? '\nFix what it reports if it is about your change.' : ''}`;
  }

  /**
   * Before git_commit runs: the "before each commit" command. `fail` stops the commit (its text is the
   * commit's result); `note` goes before the commit's own output. Undefined: no hook.
   */
  async *beforeCommit(call: ToolCall, run: HookRunner): AsyncGenerator<ChatEvent, { fail?: string; note?: string } | undefined | 'end'> {
    const command = this.set.beforeCommit;
    if (!command || call.name !== 'git_commit') return undefined;
    const r = yield* run({ id: `${call.id}~before-commit`, name: 'shell', arguments: { command } });
    if (r === 'end') return 'end';
    const how = this.#outcome(r);
    this.ran.push({ kind: 'beforeCommit', status: how });
    if (how === 'denied') return { fail: `Not committed: the project's before-commit command (${command}) did not run: ${firstLine(r.output)}` };
    if (how === 'failed') return { fail: `Not committed: the project's before-commit command failed: ${command}\n${tail(r.output.trim(), SHOWN.failed)}\nFix what it reports, then commit again.` };
    return { note: `[Before commit, the project ran: ${command} (${firstLine(r.output).replace(/^\[|\]$/g, '')})]` };
  }

  /**
   * Her final answer came in a turn that changed files since the last run: the "when she's done"
   * command goes on `calls` as one more step (returns true). Only while she has a step left.
   */
  queueDone(calls: ToolCall[], receipts: readonly Receipt[], canStep: boolean): boolean {
    const command = this.set.whenDone;
    if (!command || !canStep || this.doneRuns >= DONE_RUNS) return false;
    const changed = receipts.slice(this.#doneMark).some((r) => r.status === 'ok' && isEdit(r.name, r.args));
    if (!changed) return false;
    this.doneRuns++;
    this.#doneMark = receipts.length;
    this.#doneId = `hook-done-${this.doneRuns}-${Date.now().toString(36)}`;
    calls.push({ id: this.#doneId, name: 'shell', arguments: { command } });
    return true;
  }

  /**
   * After the step: undefined when no "when she's done" command ran in it; '' when the turn ends now
   * (it passed, or did not run); else the app's note for her next step.
   */
  doneStep(receipts: readonly Receipt[], ownerWord: string): string | undefined {
    if (!this.#doneId) return undefined;
    this.#doneId = undefined;
    const command = this.set.whenDone;
    const r = receipts.at(-1);
    this.#doneMark = receipts.length;
    if (!r || r.name !== 'shell' || r.args.command !== command) return '';
    const how = r.status === 'denied' ? 'denied' : stepFailed('shell', r.status, r.output) ? 'failed' : 'ok';
    this.ran.push({ kind: 'whenDone', status: how });
    if (how !== 'failed') return '';
    return `[Note from the app, not from ${ownerWord}: when you finished, the project's when-done command failed: ${command}\n${tail(r.output.trim(), SHOWN.failed)}\nFix what it reports, then finish (or say plainly why it is left).]`;
  }
}
