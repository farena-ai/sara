// T207 B: what the shipping parts share: which projects there are (workspaces), the project's
// Shipping conversation (where approval cards and notices go), the notices themselves, the GitHub
// calls (the owner's token from the vault, through net-guard), and running commands in a project
// (git and the package managers, through the same sandboxed runner as her own commands).
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppContext } from '../chat.ts';
import { onPath } from '../diagnostics.ts';
import { BRAND } from '../identity.ts';
import { netFetch } from '../net-guard.ts';
import { git, GITHUB_VAULT } from '../tools/coding.ts';
import { runCommand } from '../tools/sandbox.ts';
import { clip } from '../tools/types.ts';
import { WORKSPACE_NAME_RE, workspaceDir, workspacesBase } from '../tools/workspace.ts';

export class ShipError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The owner's workspaces (projects), "main" first. */
export function projectNames(app: AppContext): string[] {
  const dir = join(workspacesBase(app), 'workspaces');
  const names = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && WORKSPACE_NAME_RE.test(d.name)).map((d) => d.name) : [];
  return ['main', ...names.filter((n) => n !== 'main').sort()];
}

/** A project's name checked (it must be one of the workspaces). */
export function projectOrThrow(app: AppContext, raw: unknown): string {
  const name = String(raw ?? '').trim();
  if (!WORKSPACE_NAME_RE.test(name)) throw new ShipError('Pick one of your projects.');
  if (name !== 'main' && !existsSync(resolve(workspacesBase(app), 'workspaces', name))) throw new ShipError(`There is no project called ${name}.`, 404);
  return name;
}

export const projectDir = (app: AppContext, ws: string): string => workspaceDir(workspacesBase(app), ws);

/** The project's Shipping conversation: approval cards, notices and reports go there. */
export function shippingConversation(app: AppContext, ws: string) {
  const title = `Shipping: ${ws}`;
  const c = app.store.listConversations().find((x) => x.title === title && x.mode === 'coding' && x.workspace === ws);
  return c ?? app.store.createConversation({ title, mode: 'coding', workspace: ws });
}

export interface ShipNoticeMeta {
  kind: 'ci' | 'uptime' | 'log' | 'packages' | 'update' | 'release' | 'publish' | 'deploy' | 'rollback' | 'recovered' | /* T212 B */ 'prwatch' | 'scan';
  workspace: string | null;
  runId?: number;
  /** "Ask her to fix it" / "Start a fix" on the card. */
  fix?: boolean;
  /** T212 B: "Re-run failed jobs" on the card (after the owner's OK). */
  rerun?: boolean;
  lines?: string[];
}

/** A notice in a conversation (shown as a card with its buttons, web/shipping.js shipNotice). */
export function postNotice(app: AppContext, conversationId: string, text: string, meta: ShipNoticeMeta): number {
  const msg = app.store.addMessage(conversationId, 'notice', `ship:${app.redactor.redact(clip(text, 1500))}`, { ship: meta });
  app.events?.publish({ type: 'message', conversationId, message: msg, reason: 'job' });
  return msg.id;
}

/** A notice plus a push to the owner's phone. */
export async function tellOwner(app: AppContext, conversationId: string, title: string, text: string, meta: ShipNoticeMeta, tag: string): Promise<void> {
  postNotice(app, conversationId, text, meta);
  await app.push?.notifyOwner(title, clip(text, 200), conversationId, tag).catch(() => {});
}

// ------------------------------------------------------------------ GitHub

export const githubConnected = (app: AppContext): boolean => Boolean(app.vault.get(GITHUB_VAULT));

/** One GitHub API call with the owner's token (JSON in and out, or the text of the answer). */
export async function github(app: AppContext, path: string, o: { method?: string; body?: unknown; text?: boolean; signal?: AbortSignal } = {}): Promise<unknown> {
  const token = app.vault.get(GITHUB_VAULT);
  if (!token) throw new ShipError('GitHub is not connected (Settings → Connections → Apps and services → GitHub).', 409);
  const res = await netFetch(`https://api.github.com${path}`, {
    method: o.method ?? 'GET',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': BRAND, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    signal: o.signal ?? AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new ShipError(`GitHub said ${res.status} for ${path.split('?')[0]}`, 502);
  return o.text ? await res.text() : await res.json();
}

/** owner/name from a git remote address on github.com, or undefined. */
export function githubRepoOf(remote: string): string | undefined {
  const m = /github\.com[:/]+([\w.-]{1,100})\/([\w.-]{1,100}?)(?:\.git)?\/?$/i.exec(remote.trim());
  return m ? `${m[1]}/${m[2]}` : undefined;
}

// ------------------------------------------------------------------ commands in a project

export interface ShellResult { code: number | null; output: string; timedOut?: boolean }

/**
 * How shipping runs a command in a project folder (tests swap `run` for a stand-in). Commands go
 * through her normal runner: the same sandbox, private paths guard and egress rules as her own.
 */
export const shipDeps = {
  run: async (app: AppContext, dir: string, command: string, o: { network?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ShellResult> => {
    const r = await runCommand(command, dir, { ...app.sandbox, network: o.network ?? false }, { timeoutMs: o.timeoutMs ?? 300_000, signal: o.signal ?? AbortSignal.timeout(o.timeoutMs ?? 300_000) });
    return { code: r.exitCode, output: r.output, timedOut: r.timedOut };
  },
  /** Is this program on the PATH (pip-audit, cargo-audit…)? */
  has: (bin: string): boolean => onPath(bin),
};

/** git in a project (the safe settings of src/tools/coding.ts; no network unless asked). */
export async function projectGit(app: AppContext, dir: string, args: string[], o: { network?: boolean; env?: Record<string, string>; extra?: string[]; timeoutMs?: number } = {}): Promise<{ code: number | null; out: string }> {
  return git({ workspaceDir: dir, signal: AbortSignal.timeout(o.timeoutMs ?? 120_000), sandbox: app.sandbox, companionName: app.persona?.name }, args, { ...(o.network ? { network: true } : {}), ...(o.env ? { env: o.env } : {}), ...(o.extra ? { extra: o.extra } : {}), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
}

/** The project's GitHub repository (from its origin remote), if it has one. */
export async function projectRepo(app: AppContext, ws: string): Promise<string | undefined> {
  try {
    const r = await projectGit(app, projectDir(app, ws), ['remote', 'get-url', 'origin']);
    return r.code === 0 ? githubRepoOf(r.out.split(/\r?\n/).pop() ?? '') : undefined;
  } catch {
    return undefined;
  }
}

/** The last lines of some output (what a notice or report shows). */
export function tail(text: string, lines = 40, chars = 6000): string {
  const t = text.replace(/\r\n/g, '\n').trimEnd().split('\n').slice(-lines).join('\n');
  return t.length > chars ? t.slice(-chars) : t;
}

/** Quotes one argument for a POSIX shell. */
export const sh = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
