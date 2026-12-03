// T208 D item 28: secrets per project. Keys and environment values of one project live in the encrypted
// vault (src/vault.ts, `project-env:<project>:<NAME>`; a reference like env:… or op://… works too);
// this table keeps only their names. They are put in the environment of the commands she runs for the
// project (her shell, background jobs, builds), never written into a file in the repository: the
// `.env.example` she writes has the names only. Before she commits, the staged changes are checked for
// any of the project's secret values (src/tools/coding.ts git_commit refuses then).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Conversation } from '../store.ts';
import { platformDb, secretVaultKey } from './db.ts';

export const SECRET_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const SECRETS_MAX = 60;
/** Values shorter than this are never searched for in a commit (too many false alarms). */
const MIN_LEAK = 6;
/** Names the sandbox and the shell need for themselves; a project secret never replaces them. */
const RESERVED = /^(PATH|HOME|USER|USERNAME|SHELL|TMP|TEMP|TMPDIR|LANG|TERM|PWD|SYSTEMROOT|COMSPEC|APPDATA|LOCALAPPDATA|USERPROFILE|GIT_.*|SARA_.*|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_.*)$/i;

export class SecretError extends Error {}

export interface SecretView {
  name: string;
  note: string;
  /** A value is in the vault. */
  set: boolean;
  /** The vault keeps a reference (env:…, op://…), not the value itself. */
  reference: boolean;
  updatedAt: string;
}

interface Row {
  name: string;
  note: string;
  created_at: string;
  updated_at: string;
}

const rows = (app: Pick<AppContext, 'store'>, projectId: number): Row[] => platformDb(app).prepare('SELECT * FROM project_secrets WHERE project_id = ? ORDER BY name').all(projectId) as unknown as Row[];

/** The project's secrets: names, notes and whether a value is set. Never a value. */
export function listSecrets(app: Pick<AppContext, 'store' | 'vault'>, projectId: number): SecretView[] {
  return rows(app, projectId).map((r) => {
    const key = secretVaultKey(projectId, r.name);
    return { name: r.name, note: r.note, set: app.vault.has(key), reference: Boolean(app.vault.reference(key)), updatedAt: r.updated_at };
  });
}

export function checkName(raw: unknown): string {
  const name = String(raw ?? '').trim();
  if (!SECRET_NAME_RE.test(name)) throw new SecretError('Name it with letters, digits and underscores, like STRIPE_KEY.');
  if (RESERVED.test(name)) throw new SecretError(`${name} is one the system needs for itself. Pick another name.`);
  return name;
}

/**
 * Adds or changes one secret. `value` undefined keeps the stored value (only the note changes); an
 * empty value is refused for a new name. Returns the view (never the value).
 */
export function setSecret(app: Pick<AppContext, 'store' | 'vault' | 'now'>, projectId: number, rawName: unknown, value: unknown, note?: unknown): SecretView {
  const name = checkName(rawName);
  const db = platformDb(app);
  const had = rows(app, projectId).find((r) => r.name === name);
  if (!had && rows(app, projectId).length >= SECRETS_MAX) throw new SecretError(`A project can keep ${SECRETS_MAX} secrets.`);
  const v = value === undefined || value === null ? undefined : String(value);
  if (v !== undefined && (v.length > 8000 || /[\0]/.test(v))) throw new SecretError('That value is too long or has a character that can’t be used.');
  if (!had && !v) throw new SecretError('Give the value (it is kept encrypted and never shown again).');
  const at = app.now().toISOString();
  const n = note === undefined ? (had?.note ?? '') : String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (v) app.vault.set(secretVaultKey(projectId, name), v);
  db.prepare('INSERT INTO project_secrets (project_id, name, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, name) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at').run(projectId, name, n, had?.created_at ?? at, at);
  return listSecrets(app, projectId).find((s) => s.name === name)!;
}

export function removeSecret(app: Pick<AppContext, 'store' | 'vault'>, projectId: number, rawName: unknown): boolean {
  const name = String(rawName ?? '');
  const gone = platformDb(app).prepare('DELETE FROM project_secrets WHERE project_id = ? AND name = ?').run(projectId, name).changes > 0;
  if (gone) app.vault.delete(secretVaultKey(projectId, name));
  return gone;
}

/** The project's environment: every secret that has a value (for her commands and the builds). */
export function projectEnv(app: Pick<AppContext, 'store' | 'vault'>, projectId: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows(app, projectId)) {
    const v = app.vault.get(secretVaultKey(projectId, r.name));
    if (v !== undefined && v !== '') out[r.name] = v;
  }
  return out;
}

/**
 * The environment for a command she runs in this conversation: the project's secrets, in the owner's
 * own app only (never a household member's, the demo or an off-the-record twin). Empty when the chat
 * is in no project or the project has none.
 */
export function commandEnvFor(app: AppContext, conv: Pick<Conversation, 'projectId'> | undefined): Record<string, string> {
  if (!conv?.projectId || app.member || app.demo || app.offRecord) return {};
  try {
    return projectEnv(app, conv.projectId);
  } catch {
    return {};
  }
}

/** Output with the values of `env` hidden (a command that printed a key shows *** instead). */
export function maskValues(text: string, env: Record<string, string>): string {
  let out = text;
  for (const v of Object.values(env).filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(v).join('***');
  return out;
}

/** Which of the project's secrets appear in `text` (by name; the value is never returned). */
export function secretsInText(app: Pick<AppContext, 'store' | 'vault'>, projectId: number, text: string): string[] {
  const env = projectEnv(app, projectId);
  return Object.entries(env)
    .filter(([, v]) => v.length >= MIN_LEAK && text.includes(v))
    .map(([k]) => k);
}

/** Only the added lines of a unified diff (what a commit would put into the repository). */
export function addedLines(diff: string): string {
  return diff
    .split(/\r?\n/)
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');
}

/** The warning for a commit that would carry a secret (src/tools/coding.ts git_commit). */
export function leakWarning(names: string[]): string {
  return `Not committed: the staged changes contain the value of ${names.join(', ')} (a secret of this project). Read it from the environment instead (for example process.env.${names[0]}), remove the value from the files, and commit again.`;
}

/** The names in a `.env.example`-style text (KEY=… lines). */
export function namesIn(text: string): string[] {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/**
 * Writes `.env.example` in the workspace with names only: the project's secrets plus the names an
 * existing file already lists (their values are dropped too). Returns the file's text.
 */
export function writeEnvExample(app: Pick<AppContext, 'store' | 'vault'>, projectId: number, dir: string): { text: string; names: string[] } {
  const file = join(dir, '.env.example');
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const secrets = listSecrets(app, projectId);
  const names = [...new Set([...secrets.map((s) => s.name), ...namesIn(old)])];
  const lines = ['# Names of the settings this project reads from its environment. Values are never kept here:', '# set them in the project’s Secrets (they are put in the environment when commands run).'];
  for (const n of names) {
    const note = secrets.find((s) => s.name === n)?.note;
    if (note) lines.push(`# ${note}`);
    lines.push(`${n}=`);
  }
  const text = `${lines.join('\n')}\n`;
  writeFileSync(file, text);
  return { text, names };
}
