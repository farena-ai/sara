// T207 B item 5: the release helper. A saved recipe per project (which part of the version goes up,
// the changelog file, the tag prefix, and what publishing does) so every release takes the same
// steps: draft (the next version and notes drafted from the commits since the last tag), make (the
// version written, the notes added to the changelog, a commit and a tag, all local), publish (push
// the branch and the tag, and a GitHub release with the notes) only after the owner's OK.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { gitAuth } from '../issues.ts';
import { clip } from '../tools/types.ts';
import { github, githubConnected, projectDir, projectGit, projectRepo, ShipError } from './common.ts';
import { DEFAULT_RECIPE, shipStore, type ReleaseRecipe, type ShipRun } from './store.ts';

export const BUMPS = ['patch', 'minor', 'major'] as const;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:[-+][\w.+-]*)?$/;
const PREFIX = /^[\w.-]{0,20}$/;
const FILE = /^(?!\.\.)(?!\/)[\w./-]{1,120}$/;

export function recipeOf(app: AppContext, ws: string): ReleaseRecipe {
  return { ...DEFAULT_RECIPE, ...(shipStore(app).config(ws).release ?? {}) };
}

export function setRecipe(app: AppContext, ws: string, body: Record<string, unknown>): ReleaseRecipe {
  const cur = recipeOf(app, ws);
  const bump = body.bump === undefined ? cur.bump : String(body.bump);
  if (!BUMPS.includes(bump as ReleaseRecipe['bump'])) throw new ShipError('Pick patch, minor or major.');
  const changelog = body.changelog === undefined ? cur.changelog : String(body.changelog ?? '').trim();
  if (changelog && (!FILE.test(changelog) || changelog.includes('..'))) throw new ShipError('The changelog must be a file in the project (like CHANGELOG.md).');
  const tagPrefix = body.tagPrefix === undefined ? cur.tagPrefix : String(body.tagPrefix ?? '').trim();
  if (!PREFIX.test(tagPrefix)) throw new ShipError('The tag prefix may only have letters, digits, dots and dashes.');
  const next: ReleaseRecipe = { bump: bump as ReleaseRecipe['bump'], changelog, tagPrefix, push: typeof body.push === 'boolean' ? body.push : cur.push, githubRelease: typeof body.githubRelease === 'boolean' ? body.githubRelease : cur.githubRelease };
  shipStore(app).setConfig(ws, { release: next });
  return next;
}

export function bumpVersion(v: string, part: ReleaseRecipe['bump']): string {
  const m = SEMVER.exec(v.trim());
  if (!m) throw new ShipError(`"${v}" isn't a version like 1.2.3.`);
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return part === 'major' ? `${a + 1}.0.0` : part === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

interface VersionFile { file: string; version: string; write: (text: string, next: string) => string }
const TOML_VERSION = /^(\s*version\s*=\s*")([^"]+)(")/m;

/** Where the project keeps its version: package.json, Cargo.toml, pyproject.toml or VERSION. */
export function versionFile(dir: string): VersionFile | undefined {
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : undefined);
  const pkg = read('package.json');
  if (pkg) {
    const m = /"version"\s*:\s*"([^"]+)"/.exec(pkg);
    if (m) return { file: 'package.json', version: m[1], write: (t, n) => t.replace(/("version"\s*:\s*")[^"]+(")/, `$1${n}$2`) };
  }
  for (const f of ['Cargo.toml', 'pyproject.toml']) {
    const t = read(f);
    const m = t ? TOML_VERSION.exec(t) : null;
    if (m) return { file: f, version: m[2], write: (x, n) => x.replace(TOML_VERSION, `$1${n}$3`) };
  }
  const v = read('VERSION')?.trim();
  if (v && SEMVER.test(v)) return { file: 'VERSION', version: v, write: (_t, n) => `${n}\n` };
  return undefined;
}

/** Release notes from commit subjects: New, Fixed, Changed (release commits and merges left out). */
export function draftNotes(subjects: string[]): string {
  const groups: Record<'New' | 'Fixed' | 'Changed', string[]> = { New: [], Fixed: [], Changed: [] };
  for (const raw of subjects) {
    const s = raw.trim();
    if (!s || /^(release\b|chore\(release\)|merge\b|bump version)/i.test(s)) continue;
    const m = /^(\w+)(\([^)]*\))?!?:\s*(.+)$/.exec(s);
    const type = m?.[1].toLowerCase();
    const text = (m ? m[3] : s).replace(/^\w/, (c) => c.toUpperCase());
    const g = type === 'feat' || /^(add|new)\b/i.test(s) ? 'New' : type === 'fix' || /^fix(es|ed)?\b/i.test(s) ? 'Fixed' : 'Changed';
    if (!groups[g].includes(text)) groups[g].push(text);
  }
  return (Object.entries(groups) as [string, string[]][]).filter(([, l]) => l.length).map(([g, l]) => `### ${g}\n${l.map((x) => `- ${x}`).join('\n')}`).join('\n\n');
}

export interface ReleaseDraft {
  recipe: ReleaseRecipe;
  versionFile: string | null;
  current: string | null;
  next: string | null;
  tag: string | null;
  lastTag: string | null;
  commits: { sha: string; subject: string }[];
  notes: string;
  branch: string | null;
  /** Uncommitted changes to tracked files (a release needs a clean project). */
  dirty: number;
  repo: string | null;
  githubConnected: boolean;
}

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export async function releaseDraft(app: AppContext, ws: string, bump?: unknown): Promise<ReleaseDraft> {
  const dir = projectDir(app, ws);
  const recipe = recipeOf(app, ws);
  const part = BUMPS.includes(bump as ReleaseRecipe['bump']) ? (bump as ReleaseRecipe['bump']) : recipe.bump;
  const inside = await projectGit(app, dir, ['rev-parse', '--is-inside-work-tree']);
  if (inside.code !== 0) throw new ShipError('This project isn’t a git repository yet, so it has no commits to release.', 409);
  const vf = versionFile(dir);
  const t = await projectGit(app, dir, ['describe', '--tags', '--abbrev=0']);
  const lastTag = t.code === 0 ? (lines(t.out).pop() ?? null) : null;
  const log = await projectGit(app, dir, ['log', '--no-merges', '--max-count=200', '--format=%h%x09%s', ...(lastTag ? [`${lastTag}..HEAD`] : [])]);
  const commits = log.code === 0 ? lines(log.out).filter((l) => l.includes('\t')).map((l) => ({ sha: l.split('\t')[0], subject: l.split('\t').slice(1).join('\t') })) : [];
  const next = vf && SEMVER.test(vf.version) ? bumpVersion(vf.version, part) : null;
  const branch = lines((await projectGit(app, dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).out).pop() ?? null;
  const dirty = lines((await projectGit(app, dir, ['status', '--porcelain', '--untracked-files=no'])).out).length;
  return { recipe: { ...recipe, bump: part }, versionFile: vf?.file ?? null, current: vf?.version ?? null, next, tag: next ? `${recipe.tagPrefix}${next}` : null, lastTag, commits, notes: draftNotes(commits.map((c) => c.subject)), branch, dirty, repo: (await projectRepo(app, ws)) ?? null, githubConnected: githubConnected(app) };
}

/** The changelog with a new section on top (above the first "## " section, under the title). */
export function addToChangelog(text: string, version: string, date: string, notes: string): string {
  const section = `## ${version} (${date})\n\n${notes.trim() || '- No notable changes.'}\n\n`;
  if (!text.trim()) return `# Changelog\n\n${section}`;
  const ls = text.split('\n');
  // Keep an "## Unreleased" heading on top (now empty) so the next changes still have a place.
  const unreleased = ls.findIndex((l) => /^##\s+\[?unreleased\]?\s*$/i.test(l));
  if (unreleased >= 0) {
    const nextSection = ls.findIndex((l, i) => i > unreleased && /^##\s/.test(l));
    const end = nextSection < 0 ? ls.length : nextSection;
    return [...ls.slice(0, unreleased + 1), '', ...section.trimEnd().split('\n'), '', ...ls.slice(end)].join('\n');
  }
  const first = ls.findIndex((l) => /^##\s/.test(l));
  if (first >= 0) return [...ls.slice(0, first), ...section.split('\n').slice(0, -1), ...ls.slice(first)].join('\n');
  const title = ls.findIndex((l) => /^#\s/.test(l));
  return title >= 0 ? [...ls.slice(0, title + 1), '', ...section.split('\n'), ...ls.slice(title + 1)].join('\n') : `${section}${text}`;
}

/** Make the release here (local only): version, changelog, commit and tag. */
export async function makeRelease(app: AppContext, ws: string, body: { version?: unknown; notes?: unknown; bump?: unknown }): Promise<ShipRun> {
  const dir = projectDir(app, ws);
  const draft = await releaseDraft(app, ws, body.bump);
  if (draft.dirty) throw new ShipError('The project has changes that aren’t committed. Commit or undo them first.', 409);
  const version = String(body.version ?? draft.next ?? '').trim().replace(/^v/, '');
  if (!SEMVER.test(version)) throw new ShipError('Give the new version (like 1.2.3).');
  const notes = clip(String(body.notes ?? draft.notes), 20_000);
  const tag = `${draft.recipe.tagPrefix}${version}`;
  if (!/^(?!-)[\w./-]{1,100}$/.test(tag) || tag.includes('..')) throw new ShipError('That tag name isn’t allowed.');
  if ((await projectGit(app, dir, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`])).code === 0) throw new ShipError(`The tag ${tag} already exists.`, 409);
  const st = shipStore(app);
  const run = st.addRun({ workspace: ws, kind: 'release', ref: tag, status: 'running', title: `Release ${tag}` });
  const vf = versionFile(dir);
  const changed: string[] = [];
  try {
    if (vf) {
      writeFileSync(join(dir, vf.file), vf.write(readFileSync(join(dir, vf.file), 'utf8'), version));
      changed.push(vf.file);
    }
    if (draft.recipe.changelog) {
      const p = join(dir, draft.recipe.changelog);
      writeFileSync(p, addToChangelog(existsSync(p) ? readFileSync(p, 'utf8') : '', version, app.now().toISOString().slice(0, 10), notes));
      changed.push(draft.recipe.changelog);
    }
    if (changed.length) {
      const add = await projectGit(app, dir, ['add', '--', ...changed]);
      if (add.code !== 0) throw new ShipError(`Couldn't stage the release: ${clip(add.out, 300)}`);
      const c = await projectGit(app, dir, ['commit', '-q', '-m', `Release ${tag}`]);
      if (c.code !== 0) throw new ShipError(`Couldn't commit the release: ${clip(c.out, 300)}`);
    }
    const tg = await projectGit(app, dir, ['tag', '-a', tag, '-m', `Release ${tag}\n\n${notes}`]);
    if (tg.code !== 0) throw new ShipError(`Couldn't tag the release: ${clip(tg.out, 300)}`);
    return st.updateRun(run.id, { status: 'ok', title: `Release ${tag} made here (not published yet)`, output: `Changed: ${changed.join(', ') || 'nothing'}\nTag: ${tag}`, data: { tag, version, notes, changed, branch: draft.branch, published: false }, ended: true })!;
  } catch (err) {
    st.updateRun(run.id, { status: 'failed', title: `Release ${tag} failed: ${clip((err as Error).message, 200)}`, ended: true });
    throw err;
  }
}

/**
 * Publish a release made here (runs only after the owner's OK): push the branch and the tag
 * (never forced; the GitHub token goes to github.com only), then a GitHub release when the recipe
 * says so.
 */
export async function publishRelease(app: AppContext, ws: string, releaseRunId: number, runId?: number): Promise<ShipRun> {
  const st = shipStore(app);
  const made = st.run(releaseRunId);
  if (!made || made.workspace !== ws || made.kind !== 'release' || made.status !== 'ok') throw new ShipError('That release wasn’t made here.', 404);
  const d = made.data as { tag: string; notes: string; branch: string | null; published?: boolean };
  const recipe = recipeOf(app, ws);
  const dir = projectDir(app, ws);
  const run = runId ? st.updateRun(runId, { status: 'running' })! : st.addRun({ workspace: ws, kind: 'publish', ref: d.tag, status: 'running', title: `Publish ${d.tag}` });
  const out: string[] = [];
  try {
    if (recipe.push) {
      const { env, extra, hide } = gitAuth(app);
      for (const ref of [d.branch && d.branch !== 'HEAD' ? d.branch : 'HEAD', `refs/tags/${d.tag}`]) {
        const r = await projectGit(app, dir, ['push', '--no-verify', 'origin', ref], { network: true, env, extra, timeoutMs: 180_000 });
        out.push(`$ git push origin ${ref}\n${hide(clip(r.out, 2000))}`);
        if (r.code !== 0) throw new ShipError(`The push failed: ${hide(clip(r.out, 300))}`);
      }
    }
    let url: string | null = null;
    if (recipe.githubRelease) {
      const repo = await projectRepo(app, ws);
      if (!repo) throw new ShipError('The project’s origin isn’t on github.com, so there is no GitHub release to make.');
      const rel = (await github(app, `/repos/${repo}/releases`, { method: 'POST', body: { tag_name: d.tag, name: d.tag, body: d.notes } })) as { html_url?: string };
      url = rel.html_url ?? null;
      out.push(`GitHub release: ${url ?? 'made'}`);
    }
    if (!recipe.push && !recipe.githubRelease) out.push('The recipe publishes nothing (no push, no GitHub release).');
    st.updateRun(made.id, { data: { published: true } });
    const done = st.updateRun(run.id, { status: 'ok', title: `Published ${d.tag}`, output: out.join('\n\n'), data: { tag: d.tag, url }, ended: true })!;
    return done;
  } catch (err) {
    st.updateRun(run.id, { status: 'failed', title: `Publishing ${d.tag} failed: ${clip((err as Error).message, 200)}`, output: out.join('\n\n'), ended: true });
    throw err;
  }
}
