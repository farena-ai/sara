// T208 D (owner, 2026-12-03): platforms and foundations of a project (docs/PLATFORMS.md). What the
// parts share: the store (the space's own database, so each household space has its own), the project
// lookup (a Planner project of the owner, with or without a workspace), its workspace folder, where
// approval cards and build reports go (the project's Shipping chat, src/shipping/common.ts), and the
// command runners, swapped for fakes in tests (nothing here installs, builds or signs in a test).
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { ownerOnly, projectById, projectDir } from '../project-home.ts';
import { shippingConversation } from '../shipping/common.ts';
import { runCommand } from '../tools/sandbox.ts';
import { platformDb, secretVaultKey } from './db.ts';

export { getConfig, platformDb, secretVaultKey, setConfig } from './db.ts';

export class PlatformError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The project was deleted: its platform rows and its secrets (the vault values too) go with it. */
export function dropPlatform(app: AppContext, projectId: number): void {
  const db = platformDb(app);
  for (const r of db.prepare('SELECT name FROM project_secrets WHERE project_id = ?').all(projectId) as { name: string }[]) app.vault.delete(secretVaultKey(projectId, r.name));
  for (const t of ['platform_config', 'platform_recipes', 'platform_builds', 'project_secrets']) db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId);
}

/** The owner's project (never a channel's own project), or a 404. Household members and the demo get 403. */
export function platformProject(app: AppContext, id: unknown): Project {
  if (!ownerOnly(app)) throw new PlatformError('Only the owner of this server can use this.', 403);
  const n = typeof id === 'number' ? id : /^\d+$/.test(String(id ?? '')) ? Number(id) : NaN;
  const p = Number.isFinite(n) ? projectById(app, n) : undefined;
  if (!p) throw new PlatformError('Project not found.', 404);
  return p;
}

/** A project by its id or its name (her tools). */
export function findProject(app: AppContext, raw: unknown, conversationId?: string): Project {
  const s = String(raw ?? '').trim();
  if (!s) {
    const conv = conversationId ? app.store.getConversation(conversationId) : undefined;
    if (conv?.projectId) return platformProject(app, conv.projectId);
    throw new PlatformError('Say which project (this chat is not in one).');
  }
  if (/^\d+$/.test(s)) return platformProject(app, Number(s));
  const p = (app.planner?.projects() ?? []).find((x) => !x.builtin && x.name.toLowerCase() === s.toLowerCase());
  if (!p) throw new PlatformError(`There is no project called “${s}”.`, 404);
  return platformProject(app, p.id);
}

/** The project's workspace folder, or undefined (a document or plan project without code). */
export const workspaceOf = (app: AppContext, p: Project): string | undefined => projectDir(app, p);

export function needWorkspace(app: AppContext, p: Project): string {
  const dir = workspaceOf(app, p);
  if (!dir || !p.workspace) throw new PlatformError('This project has no workspace (code folder) yet.', 409);
  return dir;
}

/** Where approval cards and build reports of a project go: its Shipping chat (one per workspace). */
export function projectConversation(app: AppContext, p: Project): string {
  if (p.workspace) return shippingConversation(app, p.workspace).id;
  const title = `Builds: ${p.name}`;
  const c = app.store.listConversations().find((x) => x.title === title && x.projectId === p.id);
  return (c ?? app.store.createConversation({ title, projectId: p.id })).id;
}

/** Where kept build artifacts live (outside the workspace, never in git): <data>/platform/<project>/<build>. */
export function artifactDir(app: Pick<AppContext, 'dataDir'>, projectId: number, buildId: number): string {
  const d = join(app.dataDir, 'platform', String(projectId), String(buildId));
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

export interface LocalRun {
  code: number | null;
  output: string;
  timedOut?: boolean;
}

/**
 * How the platform parts run things (tests swap every function for a stand-in). Local commands go
 * through her normal sandboxed runner; remote ones through the owner's SSH servers (src/ssh.ts).
 */
export const platformDeps = {
  run: async (app: AppContext, dir: string, command: string, o: { env?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal; network?: boolean; onOutput?: (t: string) => void } = {}): Promise<LocalRun> => {
    const timeoutMs = o.timeoutMs ?? 30 * 60_000;
    const r = await runCommand(command, dir, { ...app.sandbox, network: o.network ?? true }, { timeoutMs, signal: o.signal ?? AbortSignal.timeout(timeoutMs), maxBytes: 400_000, ...(o.env ? { env: o.env } : {}), ...(o.onOutput ? { onOutput: o.onOutput } : {}) });
    return { code: r.exitCode, output: r.output, timedOut: r.timedOut };
  },
  remote: async (app: AppContext, server: string, command: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<LocalRun> => {
    if (!app.ssh) throw new PlatformError('Servers over SSH aren’t available here.', 409);
    const r = await app.ssh.exec(server, command, { timeoutMs: o.timeoutMs ?? 30 * 60_000, maxBytes: 400_000, ...(o.signal ? { signal: o.signal } : {}) });
    return { code: r.code, output: [r.stdout, r.stderr].filter((x) => x?.trim()).join('\n') };
  },
  copy: async (app: AppContext, server: string, direction: 'up' | 'down', local: string, remote: string, o: { signal?: AbortSignal } = {}): Promise<void> => {
    if (!app.ssh) throw new PlatformError('Servers over SSH aren’t available here.', 409);
    await app.ssh.copy(server, direction, local, remote, { timeoutMs: 30 * 60_000, ...(o.signal ? { signal: o.signal } : {}) });
  },
};

/** Quotes one argument for a POSIX shell. */
export const sh = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

export const clean = (v: unknown, max = 200): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
