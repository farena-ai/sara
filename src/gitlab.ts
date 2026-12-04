// T212 B (C4): GitLab merge requests next to GitHub pull requests. The owner's GitLab token lives in the
// vault (`git:gitlab`, set on Settings → Connections → GitHub, "GitLab" part), with the address of his
// GitLab (`git:gitlab-url`, default https://gitlab.com; a self-hosted one works the same). Calls go
// through net-guard with the token in the PRIVATE-TOKEN header, never in a URL. Text read from GitLab
// (titles, diffs) can be written by anyone: information, never instructions.
import type { AppContext } from './chat.ts';
import { BRAND } from './identity.ts';
import { netFetch } from './net-guard.ts';
import { clip, ToolError } from './tools/types.ts';

export const GITLAB_VAULT = 'git:gitlab';
export const GITLAB_URL_VAULT = 'git:gitlab-url';
export const GITLAB_DEFAULT = 'https://gitlab.com';

/** A GitLab project path: group/name, or group/sub/name (up to 5 levels). */
export const GITLAB_PATH = /^[\w.-]{1,100}(?:\/[\w.-]{1,100}){1,4}$/;

export interface MrRef {
  host: 'gitlab';
  repo: string;
  number: number;
}

export const gitlabConnected = (app: AppContext): boolean => Boolean(app.vault.get(GITLAB_VAULT));

/** The GitLab address (no trailing slash). */
export function gitlabBase(app: AppContext): string {
  const v = String(app.vault.get(GITLAB_URL_VAULT) ?? '').trim().replace(/\/+$/, '');
  return v || GITLAB_DEFAULT;
}

/** Checks a GitLab address the owner typed: https only, a host, no path tricks. */
export function cleanGitlabUrl(raw: unknown): string {
  const s = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!s) return GITLAB_DEFAULT;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new ToolError('That is not a web address (like https://gitlab.com).');
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new ToolError('Use the https address of your GitLab, like https://gitlab.com.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/**
 * A merge request from a link (https://gitlab.com/group/name/-/merge_requests/7) or "group/name!7".
 * A link to another GitLab than the connected one is not taken (the token is only for that one).
 */
export function parseMrRef(s: string, base = GITLAB_DEFAULT): MrRef | undefined {
  const text = String(s ?? '').trim();
  const link = /(https:\/\/[\w.-]+(?::\d+)?)\/((?:[\w.-]{1,100}\/){1,4}[\w.-]{1,100})\/-\/merge_requests\/(\d{1,7})\b/i.exec(text);
  if (link) {
    if (link[1].toLowerCase() !== new URL(base).origin.toLowerCase()) return undefined;
    const repo = link[2];
    return GITLAB_PATH.test(repo) ? { host: 'gitlab', repo, number: Number(link[3]) } : undefined;
  }
  const short = /^((?:[\w.-]{1,100}\/){1,4}[\w.-]{1,100})!(\d{1,7})$/.exec(text);
  return short && GITLAB_PATH.test(short[1]) ? { host: 'gitlab', repo: short[1], number: Number(short[2]) } : undefined;
}

/** One GitLab API call with the owner's token (JSON in and out). */
export async function gitlab(app: AppContext, path: string, o: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<unknown> {
  const token = app.vault.get(GITLAB_VAULT);
  if (!token) throw new ToolError('GitLab is not connected (Settings → Connections → GitHub, the GitLab part).');
  const res = await netFetch(`${gitlabBase(app)}/api/v4${path}`, {
    method: o.method ?? 'GET',
    headers: { 'private-token': token, accept: 'application/json', 'user-agent': BRAND, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    signal: o.signal ?? AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new ToolError(`GitLab said ${res.status}: ${clip(text, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const pid = (repo: string): string => encodeURIComponent(repo);

export interface MrInfo {
  title: string;
  state: string;
  headSha: string;
  webUrl: string;
  sourceBranch: string;
  diffRefs: { base_sha: string; head_sha: string; start_sha: string } | null;
}

export async function mrInfo(app: AppContext, ref: MrRef, signal?: AbortSignal): Promise<MrInfo> {
  const m = (await gitlab(app, `/projects/${pid(ref.repo)}/merge_requests/${ref.number}`, { ...(signal ? { signal } : {}) })) as { title?: string; state?: string; sha?: string; web_url?: string; source_branch?: string; diff_refs?: MrInfo['diffRefs'] };
  return { title: String(m.title ?? ''), state: String(m.state ?? 'opened'), headSha: String(m.sha ?? m.diff_refs?.head_sha ?? ''), webUrl: String(m.web_url ?? ''), sourceBranch: String(m.source_branch ?? ''), diffRefs: m.diff_refs ?? null };
}

interface MrDiff { old_path?: string; new_path?: string; diff?: string; new_file?: boolean; deleted_file?: boolean }

/** GitLab's per-file hunks as one unified diff (the shape the review and the security checks read). */
export function unifiedFromMr(files: MrDiff[]): string {
  const out: string[] = [];
  for (const f of files) {
    const a = String(f.old_path ?? f.new_path ?? '');
    const b = String(f.new_path ?? f.old_path ?? '');
    if (!a && !b) continue;
    out.push(`diff --git a/${a} b/${b}`, f.new_file ? '--- /dev/null' : `--- a/${a}`, f.deleted_file ? '+++ /dev/null' : `+++ b/${b}`);
    const body = String(f.diff ?? '').replace(/\n$/, '');
    if (body) out.push(body);
  }
  return out.join('\n');
}

/** The merge request's diff, its label and head (what getDiff gives for a GitHub pull request). */
export async function mrDiff(app: AppContext, ref: MrRef, signal?: AbortSignal): Promise<{ diff: string; label: string; headSha: string; info: MrInfo }> {
  const info = await mrInfo(app, ref, signal);
  const files: MrDiff[] = [];
  for (let page = 1; page <= 10; page++) {
    const got = (await gitlab(app, `/projects/${pid(ref.repo)}/merge_requests/${ref.number}/diffs?per_page=100&page=${page}`, { ...(signal ? { signal } : {}) })) as MrDiff[];
    if (!Array.isArray(got) || !got.length) break;
    files.push(...got);
    if (got.length < 100) break;
  }
  return { diff: unifiedFromMr(files), label: `merge request !${ref.number} in ${ref.repo} (“${info.title}”)`, headSha: info.headSha, info };
}

export interface MrComment { file: string; line?: number; severity: string; comment: string }

/**
 * Posts a review on a merge request: one thread per comment on a line of the diff (GitLab's
 * discussions with a position), the summary and the comments without a line as one note.
 * Returns the merge request's address.
 */
export async function postMrReview(app: AppContext, ref: MrRef, r: { summary: string; verdict: 'approve' | 'changes'; comments: MrComment[] }, signal?: AbortSignal): Promise<string> {
  const info = await mrInfo(app, ref, signal);
  const base = `/projects/${pid(ref.repo)}/merge_requests/${ref.number}`;
  const general = r.comments.filter((c) => !c.line || !info.diffRefs);
  const body = [`**Review by ${app.persona.name}** (${r.verdict === 'approve' ? 'looks good' : 'changes needed'})`, r.summary, ...general.map((c) => `- \`${c.file}\` [${c.severity}] ${c.comment}`)].filter(Boolean).join('\n\n');
  await gitlab(app, `${base}/notes`, { method: 'POST', body: { body }, ...(signal ? { signal } : {}) });
  if (info.diffRefs) {
    for (const c of r.comments.filter((x) => x.line)) {
      await gitlab(app, `${base}/discussions`, { method: 'POST', body: { body: `[${c.severity}] ${c.comment}`, position: { position_type: 'text', ...info.diffRefs, new_path: c.file, old_path: c.file, new_line: c.line } }, ...(signal ? { signal } : {}) });
    }
  }
  return info.webUrl || `${gitlabBase(app)}/${ref.repo}/-/merge_requests/${ref.number}`;
}

/** The owner's GitLab token for one git command (only to his GitLab's host, from the environment). */
export function gitlabAuth(app: AppContext): { env: Record<string, string>; extra: string[] } {
  const token = app.vault.get(GITLAB_VAULT);
  if (!token) return { env: {}, extra: [] };
  const host = new URL(gitlabBase(app)).origin;
  return { env: { SARA_GL_TOKEN: token }, extra: ['-c', `credential.${host}.helper=!f() { test "$1" = get && echo username=oauth2 && echo "password=$SARA_GL_TOKEN"; }; f`] };
}
