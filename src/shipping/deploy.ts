// T207 B item 6: deploy targets. Named per project ("ship to web box"): one of the owner's SSH
// servers (src/ssh.ts, with its approved host key and her own key), the commands to run there, a
// health-check address and a rollback command. Every deploy and every rollback runs only after the
// owner's OK (the approval card) and is kept in the history with its output.
import type { AppContext } from '../chat.ts';
import { clip } from '../tools/types.ts';
import { ShipError, shippingConversation } from './common.ts';
import { shipStore, type DeployTarget, type ShipRun } from './store.ts';
import { checkUrl } from './uptime.ts';

export const TARGETS_MAX = 10;
export const COMMANDS_MAX = 20;
const STEP_TIMEOUT_MS = 10 * 60_000;

export interface TargetView extends DeployTarget {
  serverName: string | null;
  last: { id: number; kind: string; status: string; title: string; at: string } | null;
}

export function targetsView(app: AppContext, ws: string): TargetView[] {
  const st = shipStore(app);
  const runs = st.runs(ws, ['deploy', 'rollback'], 100);
  return st.targets(ws).map((t) => {
    const r = runs.find((x) => x.ref === String(t.id));
    return { ...t, serverName: app.ssh?.find(t.server)?.name ?? null, last: r ? { id: r.id, kind: r.kind, status: r.status, title: r.title, at: r.startedAt } : null };
  });
}

function commandList(raw: unknown): string[] {
  const list = (Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
  if (!list.length) throw new ShipError('Give at least one command to run on the server.');
  if (list.length > COMMANDS_MAX) throw new ShipError(`At most ${COMMANDS_MAX} commands.`);
  if (list.some((l) => l.length > 2000)) throw new ShipError('A command may be up to 2,000 characters.');
  return list;
}

/** Adds (no id) or changes a target, checked. */
export function saveTarget(app: AppContext, ws: string, body: Record<string, unknown>, id?: number): DeployTarget {
  const st = shipStore(app);
  const cur = id ? st.target(id) : undefined;
  if (id && (!cur || cur.workspace !== ws)) throw new ShipError('That target is gone.', 404);
  if (!cur && st.targets(ws).length >= TARGETS_MAX) throw new ShipError(`A project can have ${TARGETS_MAX} targets.`);
  if (!app.ssh) throw new ShipError('Servers over SSH aren’t available here.', 409);
  const name = String(body.name ?? cur?.name ?? '').trim().slice(0, 60);
  if (!name) throw new ShipError('Give the target a name (like “web box”).');
  const server = app.ssh.find(String(body.server ?? cur?.server ?? ''));
  if (!server) throw new ShipError('Pick one of your SSH servers (Settings → Projects & building → Servers over SSH).');
  const commands = body.commands === undefined && cur ? cur.commands : commandList(body.commands);
  const health = body.healthUrl === undefined ? (cur?.healthUrl ?? '') : String(body.healthUrl ?? '').trim();
  if (health) {
    let u: URL | undefined;
    try {
      u = new URL(health);
    } catch {
      /* below */
    }
    if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) throw new ShipError('The health check must be an http or https address.');
  }
  const rollback = body.rollback === undefined ? (cur?.rollback ?? '') : String(body.rollback ?? '').trim();
  if (rollback.length > 2000) throw new ShipError('The rollback command may be up to 2,000 characters.');
  const t = { name, server: server.id, commands, healthUrl: health || null, rollback: rollback || null };
  return cur ? st.updateTarget(cur.id, t)! : st.addTarget({ workspace: ws, ...t });
}

export function targetOrThrow(app: AppContext, ws: string, id: number): DeployTarget {
  const t = shipStore(app).target(id);
  if (!t || t.workspace !== ws) throw new ShipError('That target is gone.', 404);
  return t;
}

/** The approval card's line. */
export function deploySummary(app: AppContext, t: DeployTarget, rollback = false): string {
  const server = app.ssh?.find(t.server)?.name ?? t.server;
  return rollback ? `Roll back ${t.workspace} on ${server} (${t.name}): ${clip(t.rollback ?? '', 120)}` : `Deploy ${t.workspace} to ${t.name} (${server}): ${t.commands.length} command${t.commands.length === 1 ? '' : 's'}, first: ${clip(t.commands[0], 80)}`;
}

/** A waiting run (the card is up; its status changes when the owner answers). */
export function waitingRun(app: AppContext, t: DeployTarget, rollback = false): ShipRun {
  return shipStore(app).addRun({ workspace: t.workspace, kind: rollback ? 'rollback' : 'deploy', ref: String(t.id), status: 'waiting', title: rollback ? `Roll back ${t.name}` : `Deploy to ${t.name}`, data: { target: t.id } });
}

/** Runs a deploy or a rollback (only after the owner's OK): each command in turn, stopping at the first that fails, then the health check. */
export async function runTarget(app: AppContext, targetId: number, o: { rollback?: boolean; runId?: number } = {}): Promise<ShipRun> {
  const st = shipStore(app);
  const t = st.target(targetId);
  if (!t) throw new ShipError('That target is gone.', 404);
  if (o.rollback && !t.rollback) throw new ShipError('This target has no rollback command.');
  if (!app.ssh) throw new ShipError('Servers over SSH aren’t available here.', 409);
  const run = o.runId ? st.updateRun(o.runId, { status: 'running' })! : st.addRun({ workspace: t.workspace, kind: o.rollback ? 'rollback' : 'deploy', ref: String(t.id), status: 'running', title: o.rollback ? `Roll back ${t.name}` : `Deploy to ${t.name}`, data: { target: t.id } });
  const out: string[] = [];
  let ok = true;
  let failedAt: string | null = null;
  for (const cmd of o.rollback ? [t.rollback!] : t.commands) {
    try {
      const r = await app.ssh.exec(t.server, cmd, { timeoutMs: STEP_TIMEOUT_MS, maxBytes: 200_000 });
      out.push(`$ ${cmd}\n${[r.stdout.trimEnd(), r.stderr.trimEnd()].filter(Boolean).join('\n')}${r.code === 0 ? '' : `\n(exit ${r.code ?? 'timeout'})`}`);
      if (r.code !== 0) {
        ok = false;
        failedAt = cmd;
        break;
      }
    } catch (err) {
      out.push(`$ ${cmd}\n${(err as Error).message}`);
      ok = false;
      failedAt = cmd;
      break;
    }
    st.updateRun(run.id, { output: out.join('\n\n') });
  }
  let health: { ok: boolean; status: number | null; error?: string } | null = null;
  if (ok && t.healthUrl) {
    health = await checkUrl(t.healthUrl);
    out.push(`Health check ${t.healthUrl}: ${health.ok ? 'answering' : `not answering (${health.error ?? health.status ?? 'no answer'})`}`);
    if (!health.ok) ok = false;
  }
  const what = o.rollback ? 'Rollback' : 'Deploy';
  const title = ok ? `${what} of ${t.workspace} to ${t.name} done${health ? ', the health check answers' : ''}` : failedAt ? `${what} to ${t.name} stopped: “${clip(failedAt, 60)}” failed` : `${what} to ${t.name} done, but the health check doesn’t answer`;
  const done = st.updateRun(run.id, { status: ok ? 'ok' : 'failed', title, output: out.join('\n\n'), data: { failedAt, health }, ended: true })!;
  await app.push?.notifyOwner(ok ? `${what} done` : `${what} failed`, title, shippingConversation(app, t.workspace).id, `deploy-${t.id}`).catch(() => {});
  return done;
}
