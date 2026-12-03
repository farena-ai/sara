// T208 A item 11: the vision check-in. At a milestone (a milestone card moved on the project's board), a
// release (a release made in the project's workspace) or every N days (a setting), she shows what
// changed in the brief since the last check-in and asks "still what you want?". Keep records the
// check-in; Adjust records it too and opens the brief to change. Shown on the project page, the Today
// tile and, at a good moment, in the project's chat (her prompt says a check-in is due).
import type { AppContext } from '../chat.ts';
import { briefChangesSince, briefHistory, getBrief, isBriefEmpty, type BriefDiff } from '../project-brief.ts';
import { shipStore } from '../shipping/store.ts';
import { intentDb, intentSettings, ownProject } from './core.ts';

export type CheckinReason = 'milestone' | 'release' | 'days' | 'asked';
export interface CheckinState {
  projectId: number;
  /** The last check-in (version and when; version 0 and null: never). */
  last: { version: number; at: string | null; outcome: 'keep' | 'adjust' | null };
  due: boolean;
  reason?: CheckinReason;
  /** What changed in the brief since the last check-in. */
  diff: BriefDiff;
}

type Row = { project_id: number; version: number; at: string | null; outcome: string | null; due_reason: string | null; due_at: string | null };
const rowOf = (app: AppContext, projectId: number) => intentDb(app).prepare('SELECT * FROM intent_checkins WHERE project_id = ?').get(projectId) as Row | undefined;

/** Marks a check-in due (a milestone card moved, the owner or she asked). */
export function markCheckinDue(app: AppContext, projectId: number, reason: CheckinReason): void {
  if (!ownProject(app, projectId)) return;
  const now = app.now().toISOString();
  intentDb(app).prepare('INSERT INTO intent_checkins (project_id, version, at, outcome, due_reason, due_at) VALUES (?, 0, NULL, NULL, ?, ?) ON CONFLICT(project_id) DO UPDATE SET due_reason = excluded.due_reason, due_at = excluded.due_at').run(projectId, reason, now);
}

/** A release made in the project's workspace since `since` (the shipping panels' runs). */
function releasedSince(app: AppContext, ws: string | null, since: string | null): boolean {
  if (!ws) return false;
  try {
    return shipStore(app).runs(ws, ['release'], 5).some((r) => r.status === 'ok' && (!since || r.startedAt > since));
  } catch {
    return false;
  }
}

/** Where the project stands: is a check-in due, why, and what changed since the last one. */
export function checkinState(app: AppContext, projectId: number): CheckinState {
  const p = ownProject(app, projectId);
  if (!p) throw new Error('No such project.');
  const r = rowOf(app, projectId);
  const b = getBrief(app, projectId);
  const last = { version: r ? Number(r.version) : 0, at: r?.at ?? null, outcome: (r?.outcome === 'keep' || r?.outcome === 'adjust' ? r.outcome : null) as CheckinState['last']['outcome'] };
  const diff = briefChangesSince(app, projectId, { sinceVersion: last.version });
  let reason: CheckinReason | undefined = r?.due_reason && (!last.at || String(r.due_at ?? '') >= last.at) ? (r.due_reason as CheckinReason) : undefined;
  // The first check-in counts from the brief's first change; later ones from the last check-in.
  const since = last.at ?? briefHistory(app, projectId, { limit: 1000 }).at(-1)?.at ?? null;
  if (!reason && since && releasedSince(app, p.workspace, since)) reason = 'release';
  const days = intentSettings(app).checkinDays;
  if (!reason && days && since && app.now().getTime() - Date.parse(since) >= days * 86_400_000 && b.version > last.version) reason = 'days';
  const due = Boolean(reason) && !isBriefEmpty(b) && p.status === 'active';
  return { projectId, last, due, ...(due ? { reason } : {}), diff };
}

/** Keep (still what I want) or Adjust (change the brief): the check-in is recorded at the brief's version now. */
export function answerCheckin(app: AppContext, projectId: number, outcome: 'keep' | 'adjust'): CheckinState {
  if (!ownProject(app, projectId)) throw new Error('No such project.');
  const v = getBrief(app, projectId).version;
  const now = app.now().toISOString();
  intentDb(app).prepare('INSERT INTO intent_checkins (project_id, version, at, outcome, due_reason, due_at) VALUES (?, ?, ?, ?, NULL, NULL) ON CONFLICT(project_id) DO UPDATE SET version = excluded.version, at = excluded.at, outcome = excluded.outcome, due_reason = NULL, due_at = NULL').run(projectId, v, now, outcome);
  return checkinState(app, projectId);
}

export function dropCheckins(app: AppContext, projectId: number): void {
  intentDb(app).prepare('DELETE FROM intent_checkins WHERE project_id = ?').run(projectId);
}

/** True for a card that marks a milestone: a "milestone" label or a title that starts with "Milestone". */
export const isMilestoneCard = (c: { title: string; labels?: string[] }): boolean => (c.labels ?? []).some((l) => /^milestones?$/i.test(l.trim())) || /^\s*milestone\b/i.test(c.title);

const REASON_WORDS: Record<CheckinReason, string> = { milestone: 'a milestone was reached', release: 'a release was made', days: 'it has been a while', asked: 'a check-in was asked for' };

/** Her note in the project's chat while a check-in is due. */
export function checkinNote(s: CheckinState, projectName: string, owner: string): string | undefined {
  if (!s.due || !s.reason) return undefined;
  const n = s.diff.changes.length;
  return `[Note from the app: a vision check-in is due for ${JSON.stringify(projectName)} (${REASON_WORDS[s.reason]}). At a natural point in this reply (not in the middle of a task), say in two or three short lines what changed in the brief since the last check-in (${n ? `${n} change${n === 1 ? '' : 's'}: read them with project_brief action "changes" since_version ${s.last.version}` : 'nothing changed'}) and ask ${owner} whether it is still what they want. When they answer, call check_in with "keep" or "adjust" (and help them change the brief if they adjust).]`;
}
