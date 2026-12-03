// T208 group C item 31 (owner, 2026-12-03): "What did you change and why?" on any commit, any edit of
// hers (a file-changing tool call, which always has a restore point taken just before it) or any
// restore point (src/snapshots.ts, the workspace checkpoints). The answer is a plain-language summary
// from the diff and what she said in that turn (her reply), with the files and the diff under Details.
// One tap undoes it: a commit is reverted with a new commit (git revert), an edit or a restore point
// goes back to the restore point before it (the restore itself takes a safety point first, so the undo
// can be undone too). Undo is the owner's click only.
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { complete } from '../life.ts';
import type { Project } from '../planner.ts';
import { projectConversations } from '../project-home.ts';
import type { StoredMessage } from '../store.ts';
import { gitRunner, type GitRun } from '../worktrees.ts';
import { buildProject, codeDir } from './common.ts';
import { BuildError, clip } from './store.ts';

export const explainDeps = { git: (): GitRun => gitRunner(), words: (app: AppContext, conv: Parameters<typeof complete>[1], prompt: string): Promise<string> => complete(app, conv, [{ role: 'user', content: prompt }], 400, 'quick') };

/** File-changing tools (each has a restore point taken right before it). */
const EDIT_TOOLS = new Set(['write_file', 'edit_file', 'multi_edit', 'shell', 'notebook_edit', 'run_notebook', 'apply_patch']);

export interface ChangeRef {
  ref: string;
  kind: 'commit' | 'edit' | 'checkpoint';
  at: string;
  title: string;
}

function conversationsOf(app: AppContext, p: Project) {
  return projectConversations(app, p.id)
    .filter((c) => c.workspace === p.workspace)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 30);
}

/** Her edits in the project's chats (newest first). */
function edits(app: AppContext, p: Project, limit = 15): (StoredMessage & { title: string })[] {
  const out: (StoredMessage & { title: string })[] = [];
  for (const c of conversationsOf(app, p)) {
    for (const m of app.store.messages(c.id)) {
      if (m.role === 'tool' && typeof m.meta?.snapshotId === 'string' && m.meta.status === 'ok' && EDIT_TOOLS.has(String(m.meta.name))) out.push({ ...m, title: clip(String(m.meta.summary ?? m.meta.name), 160) });
    }
  }
  return out.sort((a, b) => b.id - a.id).slice(0, limit);
}

/** The project's recent commits, her edits and its restore points. */
export async function changeList(app: AppContext, projectId: number): Promise<{ commits: ChangeRef[]; edits: ChangeRef[]; checkpoints: ChangeRef[] }> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const log = await explainDeps.git()(dir, ['log', '-15', '--format=%H%x09%aI%x09%s']);
  const commits = log.code === 0 ? log.out.split('\n').filter(Boolean).map((l): ChangeRef => {
    const [sha, at, ...s] = l.split('\t');
    return { ref: `c:${sha}`, kind: 'commit', at, title: clip(s.join('\t'), 160) };
  }) : [];
  const checkpoints = app.snapshots.list(p.workspace!).slice(0, 10).map((s): ChangeRef => ({ ref: `s:${s.id}`, kind: 'checkpoint', at: s.createdAt, title: clip(s.label, 160) }));
  return { commits, edits: edits(app, p).map((m): ChangeRef => ({ ref: `e:${m.id}`, kind: 'edit', at: m.createdAt, title: m.title })), checkpoints };
}

export interface Explained {
  ref: string;
  kind: ChangeRef['kind'];
  title: string;
  at: string;
  files: string[];
  diff: string;
  /** What she said in that turn (her reply), when it is known. */
  reasoning: string;
  summary: string;
  undo: { how: 'revert' | 'restore'; snapshotId?: string } | null;
}

function parseRef(ref: string): { kind: 'c' | 'e' | 's'; id: string } {
  const m = /^(c):([0-9a-f]{7,40})$|^(e):(\d+)$|^(s):(\d+-[0-9a-f]{8})$/i.exec(String(ref ?? '').trim());
  if (!m) throw new BuildError(en('No such change.'), 404);
  return { kind: (m[1] ?? m[3] ?? m[5]).toLowerCase() as 'c' | 'e' | 's', id: m[2] ?? m[4] ?? m[6] };
}

/** Her reply in the turn that made a tool call (the next words she wrote after it). */
function replyAfter(app: AppContext, m: StoredMessage): string {
  const list = app.store.messages(m.conversationId);
  const i = list.findIndex((x) => x.id === m.id);
  const after = list.slice(i + 1).find((x) => x.role === 'assistant' && x.content.trim());
  const before = list.slice(0, i).reverse().find((x) => x.role === 'user');
  return clip([before ? `Asked: ${clip(before.content, 300)}` : '', after ? `She said: ${after.content}` : ''].filter(Boolean).join('\n'), 1500);
}

function argsDiff(m: StoredMessage): string {
  const a = (m.meta?.args ?? {}) as Record<string, unknown>;
  const path = String(a.path ?? a.file ?? '');
  const lines: string[] = [];
  if (path) lines.push(`--- ${path}`);
  if (typeof a.old_string === 'string' || typeof a.new_string === 'string') {
    for (const l of String(a.old_string ?? '').split('\n').slice(0, 60)) lines.push(`- ${l}`);
    for (const l of String(a.new_string ?? '').split('\n').slice(0, 60)) lines.push(`+ ${l}`);
  } else if (Array.isArray(a.edits)) {
    for (const e of a.edits.slice(0, 10) as Record<string, unknown>[]) {
      for (const l of String(e.old_string ?? e.find ?? '').split('\n').slice(0, 20)) lines.push(`- ${l}`);
      for (const l of String(e.new_string ?? e.replace ?? '').split('\n').slice(0, 20)) lines.push(`+ ${l}`);
    }
  } else if (typeof a.content === 'string') for (const l of a.content.split('\n').slice(0, 80)) lines.push(`+ ${l}`);
  else if (typeof a.command === 'string') lines.push(`$ ${a.command}`);
  return clip(lines.join('\n'), 8000);
}

/** The plain words for a change (her quick model; without one, a sentence made from the facts). */
async function summarize(app: AppContext, p: Project, e: Omit<Explained, 'summary'>): Promise<string> {
  const plain = `${e.kind === 'commit' ? 'A commit' : e.kind === 'edit' ? 'An edit' : 'A restore point'}: ${e.title}.${e.files.length ? ` Files: ${e.files.slice(0, 8).join(', ')}${e.files.length > 8 ? ` and ${e.files.length - 8} more` : ''}.` : ''}`;
  const conv = conversationsOf(app, p)[0];
  if (!conv) return plain;
  const prompt = [
    'Explain this code change to the owner of the project in two to four short, plain sentences: what changed and why. No code, no jargon, no lists. Use only what is below; if the reason is not there, say what it does.',
    `Change: ${e.title}`,
    e.files.length ? `Files: ${e.files.slice(0, 20).join(', ')}` : '',
    e.reasoning ? `What was said in that chat:\n${e.reasoning}` : '',
    `Diff (shortened):\n${clip(e.diff, 5000)}`,
  ].filter(Boolean).join('\n\n');
  try {
    const out = (await explainDeps.words(app, conv, prompt)).trim();
    return out ? clip(out, 1200) : plain;
  } catch {
    return plain;
  }
}

export async function explainChange(app: AppContext, projectId: number, ref: string): Promise<Explained> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const r = parseRef(ref);
  let base: Omit<Explained, 'summary'>;
  if (r.kind === 'c') {
    const git = explainDeps.git();
    const head = await git(dir, ['show', '--no-color', '--name-only', '--format=%H%x09%aI%x09%s', r.id]);
    if (head.code !== 0) throw new BuildError(en('No such change.'), 404);
    const [first, ...names] = head.out.split('\n');
    const [sha, at, ...s] = first.split('\t');
    const diff = await git(dir, ['show', '--no-color', '--no-ext-diff', '--no-textconv', '-U2', '--format=', sha]);
    // The turn that made it: a shell call whose output names the commit.
    let reasoning = '';
    for (const c of conversationsOf(app, p)) {
      const m = app.store.messages(c.id).find((x) => x.role === 'tool' && x.content.includes(sha.slice(0, 7)) && /commit/.test(`${String(x.meta?.summary ?? '')} ${JSON.stringify(x.meta?.args ?? {})}`));
      if (m) {
        reasoning = replyAfter(app, m);
        break;
      }
    }
    base = { ref: `c:${sha}`, kind: 'commit', title: clip(s.join('\t'), 200), at, files: names.filter(Boolean).slice(0, 100), diff: clip(diff.out, 12_000), reasoning, undo: { how: 'revert' } };
  } else if (r.kind === 'e') {
    const m = app.store.messageById(Number(r.id));
    const conv = m ? app.store.getConversation(m.conversationId) : undefined;
    if (!m || !conv || conv.projectId !== p.id || m.role !== 'tool' || typeof m.meta?.snapshotId !== 'string') throw new BuildError(en('No such change.'), 404);
    const snap = String(m.meta.snapshotId);
    const all = app.snapshots.list(p.workspace!);
    const i = all.findIndex((s) => s.id === snap);
    const next = i > 0 ? all[i - 1] : undefined;
    let files: string[] = [];
    if (next) {
      try {
        const d = app.snapshots.compare(p.workspace!, snap, next.id);
        files = [...d.added, ...d.changed, ...d.removed];
      } catch {
        files = [];
      }
    }
    const a = (m.meta.args ?? {}) as Record<string, unknown>;
    if (!files.length && (a.path || a.file)) files = [String(a.path ?? a.file)];
    base = { ref: `e:${m.id}`, kind: 'edit', title: clip(String(m.meta.summary ?? m.meta.name), 200), at: m.createdAt, files, diff: argsDiff(m), reasoning: replyAfter(app, m), undo: i >= 0 ? { how: 'restore', snapshotId: snap } : null };
  } else {
    const all = app.snapshots.list(p.workspace!);
    const s = all.find((x) => x.id === r.id);
    if (!s) throw new BuildError(en('No such change.'), 404);
    let files: string[] = [];
    if (all[0] && all[0].id !== s.id) {
      try {
        const d = app.snapshots.compare(p.workspace!, s.id, all[0].id);
        files = [...d.added, ...d.changed, ...d.removed];
      } catch {
        files = [];
      }
    }
    base = { ref: `s:${s.id}`, kind: 'checkpoint', title: clip(s.label, 200), at: s.createdAt, files, diff: files.length ? `Changed since then:\n${files.slice(0, 100).join('\n')}` : '', reasoning: '', undo: { how: 'restore', snapshotId: s.id } };
  }
  return { ...base, summary: await summarize(app, p, base) };
}

/** One-tap undo (the owner's click): revert a commit, or go back to the restore point. */
export async function undoChange(app: AppContext, projectId: number, ref: string): Promise<{ kind: 'revert' | 'restore'; restored?: number; removed?: number; safety?: string }> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const r = parseRef(ref);
  if (r.kind === 'c') {
    const git = explainDeps.git();
    const dirty = await git(dir, ['status', '--porcelain', '--untracked-files=no']);
    if (dirty.code !== 0) throw new BuildError(en('No such change.'), 404);
    if (dirty.out.trim()) throw new BuildError(en('The workspace has changes that are not committed. Commit or put them away first.'), 409);
    const rev = await git(dir, ['revert', '--no-edit', r.id]);
    if (rev.code !== 0) {
      await git(dir, ['revert', '--abort']);
      throw new BuildError(en('That commit cannot be undone on its own: later changes build on it.'), 409);
    }
    return { kind: 'revert' };
  }
  let snap = r.id;
  if (r.kind === 'e') {
    const m = app.store.messageById(Number(r.id));
    const conv = m ? app.store.getConversation(m.conversationId) : undefined;
    if (!m || !conv || conv.projectId !== p.id || typeof m.meta?.snapshotId !== 'string') throw new BuildError(en('No such change.'), 404);
    snap = String(m.meta.snapshotId);
  }
  try {
    const out = app.snapshots.restore(p.workspace!, dir, snap);
    return { kind: 'restore', restored: out.restored, removed: out.removed, safety: out.safety.id };
  } catch {
    throw new BuildError(en('No such change.'), 404);
  }
}
