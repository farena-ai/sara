// T207 B item 6: deploy targets. Named per project ("ship to web box"): one of the owner's SSH
// servers (src/ssh.ts, with its approved host key and her own key), the commands to run there, a
// health-check address and a rollback command. Every deploy and every rollback runs only after the
// owner's OK (the approval card) and is kept in the history with its output.
// T212 C11: a target has a kind (src/shipping/deploy-kinds.ts): the plain SSH commands, a systemd
// service or containers on his own server (commands made from a short form), or Cloudflare Pages, Fly
// or Vercel from this computer. Each carries a plain cost note on its card, and a branch other than the
// production one deploys as a preview with its own address.
import type { AppContext } from '../chat.ts';
import { clip } from '../tools/types.ts';
import { projectDir, ShipError, shippingConversation } from './common.ts';
import { branchSlug, checkBranch, checkExtras, cloudCommand, COST_NOTES, fillPlaceholders, isCloud, KIND_SECRETS, runCloud, serverTemplate, siteFor, type DeployExtras } from './deploy-kinds.ts';
import { shipStore, type DeployTarget, type ShipRun } from './store.ts';
import { checkUrl } from './uptime.ts';

export const TARGETS_MAX = 10;
export const COMMANDS_MAX = 20;
const STEP_TIMEOUT_MS = 10 * 60_000;

export interface TargetView extends DeployTarget {
  serverName: string | null;
  last: { id: number; kind: string; status: string; title: string; at: string } | null;
  /** T212 C11: the kind and its fields, the cost note, the secrets it reads, the preview addresses by branch. */
  extras: DeployExtras;
  cost: string;
  secrets: string[];
  previews: { branch: string; url: string; at: string }[];
}

/** T212 C11: a target's kind and its fields (an older target is a plain SSH one). */
export function extrasOf(app: AppContext, t: Pick<DeployTarget, 'id' | 'workspace'>): DeployExtras {
  return shipStore(app).config(t.workspace).deployKinds?.[String(t.id)] ?? { kind: 'ssh', branch: 'main' };
}

export function targetsView(app: AppContext, ws: string): TargetView[] {
  const st = shipStore(app);
  const runs = st.runs(ws, ['deploy', 'rollback'], 100);
  return st.targets(ws).map((t) => {
    const r = runs.find((x) => x.ref === String(t.id));
    const extras = extrasOf(app, t);
    const previews: TargetView['previews'] = [];
    for (const x of runs) if (x.ref === String(t.id) && x.kind === 'deploy' && x.status === 'ok' && typeof x.data.url === 'string' && typeof x.data.branch === 'string' && !previews.some((p) => p.branch === x.data.branch)) previews.push({ branch: x.data.branch, url: x.data.url, at: x.startedAt });
    return { ...t, serverName: app.ssh?.find(t.server)?.name ?? null, last: r ? { id: r.id, kind: r.kind, status: r.status, title: r.title, at: r.startedAt } : null, extras, cost: COST_NOTES[extras.kind], secrets: KIND_SECRETS[extras.kind] ?? [], previews: previews.slice(0, 10) };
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
  const curExtras = cur ? extrasOf(app, cur) : undefined;
  const extras = checkExtras(body, curExtras);
  const cloud = isCloud(extras.kind);
  if (!cloud && !app.ssh) throw new ShipError('Servers over SSH aren’t available here.', 409);
  const name = String(body.name ?? cur?.name ?? '').trim().slice(0, 60);
  if (!name) throw new ShipError('Give the target a name (like “web box”).');
  const server = cloud ? null : app.ssh!.find(String(body.server ?? cur?.server ?? ''));
  if (!cloud && !server) throw new ShipError('Pick one of your SSH servers (Settings → Projects & building → Servers over SSH).');
  // systemd and containers: the commands come from the short form unless the owner wrote his own.
  const made = extras.kind === 'systemd' || extras.kind === 'container' ? serverTemplate(extras) : null;
  const kindChanged = Boolean(curExtras && curExtras.kind !== extras.kind);
  const own = body.commands !== undefined && String(Array.isArray(body.commands) ? body.commands.join('') : body.commands).trim() !== '';
  const remake = Boolean(made) && !own && (!cur || kindChanged || body.commands !== undefined || body.dir !== undefined || body.service !== undefined);
  const commands = cloud ? [cloudCommand(extras, extras.branch ?? 'main')] : remake ? made!.commands : body.commands === undefined && cur ? cur.commands : commandList(body.commands);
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
  const rollback = cloud ? '' : body.rollback === undefined ? (remake ? made!.rollback : (cur?.rollback ?? '')) : String(body.rollback ?? '').trim();
  if (rollback.length > 2000) throw new ShipError('The rollback command may be up to 2,000 characters.');
  const t = { name, server: server?.id ?? '', commands, healthUrl: health || null, rollback: rollback || null };
  const saved = cur ? st.updateTarget(cur.id, t)! : st.addTarget({ workspace: ws, ...t });
  st.setConfig(ws, { deployKinds: { ...(st.config(ws).deployKinds ?? {}), [String(saved.id)]: extras } });
  return saved;
}

export function targetOrThrow(app: AppContext, ws: string, id: number): DeployTarget {
  const t = shipStore(app).target(id);
  if (!t || t.workspace !== ws) throw new ShipError('That target is gone.', 404);
  return t;
}

/** The approval card's line (T212 C11: with the branch when it is a preview, and the cost note). */
export function deploySummary(app: AppContext, t: DeployTarget, rollback = false, branch?: string): string {
  const x = extrasOf(app, t);
  const b = branch ?? x.branch ?? 'main';
  const preview = b !== (x.branch ?? 'main') ? ` as a preview of the branch ${b}` : '';
  if (isCloud(x.kind)) return `Deploy ${t.workspace} to ${t.name} (${x.kind === 'cloudflare-pages' ? 'Cloudflare Pages' : x.kind === 'fly' ? 'Fly' : 'Vercel'}${x.site ? ` ${siteFor(x.site, b, x.branch ?? 'main')}` : ''})${preview}: ${clip(cloudCommand(x, b), 100)}. ${COST_NOTES[x.kind]}`;
  const server = app.ssh?.find(t.server)?.name ?? t.server;
  return rollback ? `Roll back ${t.workspace} on ${server} (${t.name}): ${clip(t.rollback ?? '', 120)}` : `Deploy ${t.workspace} to ${t.name} (${server})${preview}: ${t.commands.length} command${t.commands.length === 1 ? '' : 's'}, first: ${clip(fillPlaceholders(t.commands[0], b, siteFor(x.site ?? t.workspace.toLowerCase().replace(/[^a-z0-9-]+/g, '-'), b, x.branch ?? 'main')), 80)}. ${COST_NOTES[x.kind]}`;
}

/** A waiting run (the card is up; its status changes when the owner answers). */
export function waitingRun(app: AppContext, t: DeployTarget, rollback = false, branch?: string): ShipRun {
  return shipStore(app).addRun({ workspace: t.workspace, kind: rollback ? 'rollback' : 'deploy', ref: String(t.id), status: 'waiting', title: rollback ? `Roll back ${t.name}` : `Deploy to ${t.name}${branch ? ` (${branch})` : ''}`, data: { target: t.id, ...(branch ? { branch } : {}) } });
}

/** Runs a deploy or a rollback (only after the owner's OK): each command in turn, stopping at the first that fails, then the health check. */
export async function runTarget(app: AppContext, targetId: number, o: { rollback?: boolean; runId?: number; branch?: string } = {}): Promise<ShipRun> {
  const st = shipStore(app);
  const t = st.target(targetId);
  if (!t) throw new ShipError('That target is gone.', 404);
  const x = extrasOf(app, t);
  const production = x.branch ?? 'main';
  const branch = checkBranch(o.branch, production);
  if (o.rollback && !t.rollback) throw new ShipError('This target has no rollback command.');
  const cloud = isCloud(x.kind);
  if (!cloud && !app.ssh) throw new ShipError('Servers over SSH aren’t available here.', 409);
  const run = o.runId ? st.updateRun(o.runId, { status: 'running' })! : st.addRun({ workspace: t.workspace, kind: o.rollback ? 'rollback' : 'deploy', ref: String(t.id), status: 'running', title: o.rollback ? `Roll back ${t.name}` : `Deploy to ${t.name}`, data: { target: t.id, branch } });
  const out: string[] = [];
  let ok = true;
  let failedAt: string | null = null;
  const site = siteFor(x.site ?? (t.workspace.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'app'), branch, production);
  let url: string | null = null;
  if (cloud) {
    const r = await runCloud(app, t.workspace, projectDir(app, t.workspace), x, branch, (line) => {
      out.push(line);
      st.updateRun(run.id, { output: out.join('\n\n') });
    });
    ok = r.ok;
    failedAt = r.failedAt;
    url = r.url;
  } else if (x.previewUrl || branch !== production) url = x.previewUrl ? fillPlaceholders(x.previewUrl, branchSlug(branch), site) : null;
  for (const raw of cloud ? [] : o.rollback ? [t.rollback!] : t.commands) {
    const cmd = fillPlaceholders(raw, branch, site);
    try {
      const r = await app.ssh!.exec(t.server, cmd, { timeoutMs: STEP_TIMEOUT_MS, maxBytes: 200_000 });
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
  // A preview is checked at its own address; production at the target's health check.
  const healthUrl = branch !== production ? url : (t.healthUrl ?? (cloud ? url : null));
  if (ok && healthUrl) {
    health = await checkUrl(healthUrl);
    out.push(`Health check ${healthUrl}: ${health.ok ? 'answering' : `not answering (${health.error ?? health.status ?? 'no answer'})`}`);
    if (!health.ok) ok = false;
  }
  const what = o.rollback ? 'Rollback' : branch !== production ? `Preview of ${branch}` : 'Deploy';
  const title = ok ? `${what} of ${t.workspace} to ${t.name} done${health ? ', the health check answers' : ''}${url ? `: ${url}` : ''}` : failedAt ? `${what} to ${t.name} stopped: “${clip(failedAt, 60)}” failed` : `${what} to ${t.name} done, but the health check doesn’t answer`;
  const done = st.updateRun(run.id, { status: ok ? 'ok' : 'failed', title, output: out.join('\n\n'), data: { failedAt, health, branch, ...(url ? { url } : {}) }, ended: true })!;
  await app.push?.notifyOwner(ok ? `${what} done` : `${what} failed`, title, shippingConversation(app, t.workspace).id, `deploy-${t.id}`).catch(() => {});
  return done;
}
