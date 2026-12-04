// T212 B (C5): "watch this PR until green". The owner (or she, when asked) names a GitHub pull request;
// on the reminder tick, at most every 5 minutes, its head commit's checks are read with the owner's
// GitHub token (read only, no CI minutes). All checks green: one notice, and the watch ends. A red
// check: one notice per head commit with the failing job's log, "Ask her to fix it" and "Re-run failed
// jobs" (that one after his OK). A new push is watched again. Merged or closed, or a week without
// green: the watch ends and says so. Kept as shipping runs (kind 'prwatch'), so no new table.
import type { AppContext } from '../chat.ts';
import { parsePrRef } from '../pr-review.ts';
import { clip } from '../tools/types.ts';
import { failingLog } from './ci.ts';
import { github, githubConnected, ShipError, shippingConversation, tail, tellOwner } from './common.ts';
import { shipStore, type ShipRun } from './store.ts';

export const PR_WATCH_EVERY_MS = 5 * 60_000;
export const PR_WATCH_FOR_MS = 7 * 24 * 3600_000;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

export interface PrWatchView {
  id: number;
  repo: string;
  number: number;
  url: string;
  title: string;
  status: ShipRun['status'];
  state: 'pending' | 'red' | 'green' | 'ended';
  checks: { name: string; conclusion: string | null }[];
  lastCheck: string | null;
  startedAt: string;
}

export function prWatchView(r: ShipRun): PrWatchView {
  const d = r.data as { repo?: string; number?: number; state?: PrWatchView['state']; checks?: PrWatchView['checks']; lastCheck?: string };
  return { id: r.id, repo: String(d.repo ?? ''), number: Number(d.number ?? 0), url: `https://github.com/${String(d.repo ?? '')}/pull/${Number(d.number ?? 0)}`, title: r.title, status: r.status, state: r.status === 'running' ? (d.state ?? 'pending') : r.status === 'ok' ? 'green' : 'ended', checks: d.checks ?? [], lastCheck: d.lastCheck ?? null, startedAt: r.startedAt };
}

export function prWatches(app: AppContext, ws: string | null, limit = 10): PrWatchView[] {
  return shipStore(app).runs(ws, ['prwatch'], limit).map(prWatchView);
}

/** Starts watching a pull request (a link, owner/name#7, or a number in the project's repository). */
export async function watchPr(app: AppContext, ws: string, input: { pr?: unknown; repo?: unknown; number?: unknown }, defaultRepo?: string): Promise<PrWatchView> {
  if (!githubConnected(app)) throw new ShipError('Connect GitHub first (Settings → Connections → Apps and services → GitHub).', 409);
  const text = String(input.pr ?? '').trim();
  const ref = parsePrRef(text) ?? (/^#?\d{1,7}$/.test(text) && defaultRepo ? { repo: defaultRepo, number: Number(text.replace('#', '')) } : undefined) ?? (input.repo && Number(input.number) > 0 ? { repo: String(input.repo).trim(), number: Number(input.number) } : undefined);
  if (!ref || !REPO.test(ref.repo) || !(ref.number > 0)) throw new ShipError('Which pull request? Its link, owner/name#7, or its number.');
  const st = shipStore(app);
  const open = st.runs(null, ['prwatch'], 200).find((r) => r.status === 'running' && String(r.data.repo).toLowerCase() === ref.repo.toLowerCase() && Number(r.data.number) === ref.number);
  if (open) return prWatchView(open);
  const pr = (await github(app, `/repos/${ref.repo}/pulls/${ref.number}`)) as { title?: string; state?: string };
  if (pr.state && pr.state !== 'open') throw new ShipError('That pull request is not open.', 409);
  const run = st.addRun({ workspace: ws, kind: 'prwatch', ref: `${ref.repo}#${ref.number}`, status: 'running', title: clip(`${ref.repo}#${ref.number}: ${String(pr.title ?? '')}`, 200), data: { repo: ref.repo, number: ref.number, state: 'pending' } });
  await checkPrWatch(app, run).catch(() => []);
  return prWatchView(st.run(run.id)!);
}

export function stopPrWatch(app: AppContext, id: number): PrWatchView {
  const st = shipStore(app);
  const r = st.run(id);
  if (!r || r.kind !== 'prwatch') throw new ShipError('That watch is gone.', 404);
  return prWatchView(r.status === 'running' ? st.updateRun(id, { status: 'declined', title: `Stopped watching ${String(r.ref)}`, ended: true })! : r);
}

interface CheckRun { name: string; status: string; conclusion: string | null }
const BAD = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
const OK = new Set(['success', 'neutral', 'skipped']);

/** One look at a watched pull request. Returns what was said. */
export async function checkPrWatch(app: AppContext, run: ShipRun): Promise<string[]> {
  const st = shipStore(app);
  const d = run.data as { repo: string; number: number; sha?: string; toldSha?: string; state?: string };
  const now = app.now();
  const conv = () => shippingConversation(app, run.workspace);
  const name = `${d.repo}#${d.number}`;
  const end = async (status: 'ok' | 'failed', title: string, text: string, kind: 'recovered' | 'prwatch') => {
    st.updateRun(run.id, { status, title, ended: true, data: { lastCheck: now.toISOString(), state: status === 'ok' ? 'green' : 'ended' } });
    await tellOwner(app, conv().id, title, text, { kind, workspace: run.workspace }, `prwatch-${run.id}`);
    return [text];
  };
  if (now.getTime() - Date.parse(run.startedAt) > PR_WATCH_FOR_MS) return end('failed', `Stopped watching ${name}`, `Stopped watching ${name}: a week without all checks green.`, 'prwatch');
  const pr = (await github(app, `/repos/${d.repo}/pulls/${d.number}`)) as { state?: string; merged?: boolean; merged_at?: string | null; head?: { sha?: string } };
  if (pr.state !== 'open') return end('failed', `${name} is ${pr.merged || pr.merged_at ? 'merged' : 'closed'}`, `${name} was ${pr.merged || pr.merged_at ? 'merged' : 'closed'}, so I stopped watching it.`, 'prwatch');
  const sha = String(pr.head?.sha ?? '');
  const got = (await github(app, `/repos/${d.repo}/commits/${sha}/check-runs?per_page=100`)) as { check_runs?: CheckRun[] };
  const checks = (got.check_runs ?? []).map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion }));
  const view = checks.map((c) => ({ name: c.name, conclusion: c.status === 'completed' ? c.conclusion : null }));
  const done = checks.length > 0 && checks.every((c) => c.status === 'completed');
  const red = checks.filter((c) => c.status === 'completed' && BAD.has(String(c.conclusion)));
  const green = done && checks.every((c) => OK.has(String(c.conclusion)));
  st.updateRun(run.id, { data: { sha, checks: view, lastCheck: now.toISOString(), state: green ? 'green' : red.length ? 'red' : 'pending' } });
  if (green) return end('ok', `${name} is green`, `${name} is green: all ${checks.length} check${checks.length === 1 ? '' : 's'} passed. I stopped watching it.`, 'recovered');
  if (!red.length || d.toldSha === sha) return [];
  // Red on this head: the failing workflow run with the end of its log, kept like the CI watch's.
  st.updateRun(run.id, { data: { toldSha: sha } });
  const runs = ((await github(app, `/repos/${d.repo}/actions/runs?head_sha=${encodeURIComponent(sha)}&per_page=10`)) as { workflow_runs?: { id: number; name: string; conclusion: string | null; html_url: string; run_number: number }[] }).workflow_runs ?? [];
  const bad = runs.find((r) => r.conclusion === 'failure') ?? runs.find((r) => r.conclusion && BAD.has(r.conclusion));
  const failing = red.map((c) => c.name).slice(0, 5).join(', ');
  if (!bad) {
    const text = `${name} has red checks: ${failing}. Not a GitHub Actions run, so there is no log to read here.`;
    await tellOwner(app, conv().id, 'Pull request checks failed', text, { kind: 'prwatch', workspace: run.workspace }, `prwatch-${run.id}`);
    return [text];
  }
  const { job, steps, log } = await failingLog(app, d.repo, bad.id).catch((err) => ({ job: null, steps: [] as string[], log: `(The log couldn't be read: ${(err as Error).message})` }));
  const ci = st.addRun({ workspace: run.workspace, kind: 'ci', ref: String(bad.id), status: 'open', title: `${clip(bad.name, 80)} failed on ${name} (run ${bad.run_number})`, output: log, data: { repo: d.repo, branch: `pull/${d.number}`, url: bad.html_url, number: bad.run_number, job, steps, pr: d.number } });
  const text = `Checks failed on ${name}: ${failing}${job ? `; job “${clip(job, 60)}”${steps.length ? `, step “${clip(steps[0], 60)}”` : ''}` : ''}. ${bad.html_url}`;
  await tellOwner(app, conv().id, 'Pull request checks failed', text, { kind: 'ci', workspace: run.workspace, runId: ci.id, fix: true, rerun: true, lines: tail(log, 8, 1200).split('\n') }, `prwatch-${run.id}`);
  return [text];
}

/** Watches whose look is due (running, not looked at in the last 5 minutes). */
export function prWatchesDue(app: AppContext, now: Date): ShipRun[] {
  return shipStore(app).runs(null, ['prwatch'], 200).filter((r) => {
    if (r.status !== 'running') return false;
    const last = r.data.lastCheck as string | undefined;
    return !last || now.getTime() - Date.parse(last) >= PR_WATCH_EVERY_MS;
  });
}
