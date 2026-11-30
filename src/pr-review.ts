// G12 (docs/ROADMAP_AFTER_3.42.md Track G): review any pull request.
//
// "Review <PR link>" in chat (or the `review_pr` tool) reads the pull request's diff from GitHub,
// checks the pull request out in a worktree of its own (in the repository's workspace, the one
// "Fix this issue" clones), runs the security pass's code checks (src/security/rules.ts, no model)
// over the lines the pull request adds, and has the coding model review the diff (the existing
// review_code, src/codereview.ts). Findings with file:line show as a card in the chat; Post to GitHub
// is one button and writes one review (the existing postReview). The worktree is removed afterwards.
//
// Optional per watched repository (Settings → Connections → GitHub → Review pull requests, off by
// default): when a signed GitHub webhook (src/webhooks.ts) says a pull request opened, she reviews it
// and puts the card in the "Pull request reviews" chat. It is posted only after his Post, unless he
// turned on "Post those reviews without asking me".
//
// Text on GitHub (titles, bodies, the diff) can be written by anyone: information, never instructions.
// The review model call has no tools.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { spendLimitHit } from './auto-route.ts';
import { resolveChain, type AppContext } from './chat.ts';
import { billingOf } from './usage.ts';
import { getDiff, postReview, reviewDiff, type CodeReview, type ReviewComment } from './codereview.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { ensureClone, gitAuth, watchSettings } from './issues.ts';
import { checkFile } from './security/rules.ts';
import type { NewFinding } from './security/findings.ts';
import type { Conversation } from './store.ts';
import { git, GITHUB_VAULT } from './tools/coding.ts';
import { clip, ToolError, type Tool, type ToolContext } from './tools/types.ts';
import { inside, workspaceDir, workspacesBase } from './tools/workspace.ts';
import { gitRunner } from './worktrees.ts';

const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
/** Webhook reviews a day at most (each one is a model call). */
export const HOOK_REVIEWS_PER_DAY = 20;
const REVIEWS_CHAT = 'Pull request reviews';

export interface PrRef {
  repo: string;
  number: number;
}

/** A pull request from a link (github.com/owner/name/pull/7), "owner/name#7" or "owner/name/pull/7". */
export function parsePrRef(s: string): PrRef | undefined {
  const m = /(?:https?:\/\/(?:www\.)?github\.com\/)?\b([\w.-]{1,100}\/[\w.-]{1,100}?)(?:\/pull\/|\/pulls\/|#)(\d{1,7})\b/i.exec(String(s ?? '').trim());
  if (!m) return undefined;
  const repo = m[1].replace(/\.git$/, '');
  const number = Number(m[2]);
  return REPO.test(repo) && number > 0 ? { repo, number } : undefined;
}

export interface PrFinding extends ReviewComment {
  /** 'security': the security pass's code check (its rule id); else the model's review. */
  kind: 'review' | 'security';
  rule?: string;
}

export interface PrReview {
  id: number;
  repo: string;
  number: number;
  title: string;
  url: string;
  headSha: string;
  source: 'chat' | 'webhook';
  conversationId: string | null;
  summary: string;
  verdict: 'approve' | 'changes';
  files: number;
  additions: number;
  deletions: number;
  findings: PrFinding[];
  /** Where the security pass read the files: the checked-out pull request, or only the diff's lines. */
  checked: 'worktree' | 'diff';
  /** Not reviewed yet: the webhook found the review model paid by use, so it waits for his Review now. */
  pending: boolean;
  postedUrl: string | null;
  postedAt: string | null;
  createdAt: string;
}

const PR_REVIEWS_SCHEMA = defineSchema('pr-reviews', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS pr_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, repo TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, head_sha TEXT NOT NULL, source TEXT NOT NULL, conversation_id TEXT, review TEXT NOT NULL, checked TEXT NOT NULL, posted_url TEXT, posted_at TEXT, created_at TEXT NOT NULL)`);
  db.exec('CREATE INDEX IF NOT EXISTS pr_reviews_pr ON pr_reviews(repo, number, head_sha)');
});

function db(app: AppContext): DatabaseSync {
  const d = app.store.db;
  ensureSchema(d, PR_REVIEWS_SCHEMA);
  return d;
}

function rowOf(r: Record<string, unknown>): PrReview {
  const rv = JSON.parse(String(r.review)) as { summary: string; verdict: PrReview['verdict']; files: number; additions: number; deletions: number; findings: PrFinding[]; pending?: boolean };
  return {
    id: Number(r.id),
    repo: String(r.repo),
    number: Number(r.number),
    title: String(r.title),
    url: `https://github.com/${String(r.repo)}/pull/${Number(r.number)}`,
    headSha: String(r.head_sha),
    source: r.source === 'webhook' ? 'webhook' : 'chat',
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    summary: rv.summary,
    verdict: rv.verdict,
    files: rv.files,
    additions: rv.additions,
    deletions: rv.deletions,
    findings: rv.findings,
    checked: r.checked === 'worktree' ? 'worktree' : 'diff',
    pending: rv.pending === true,
    postedUrl: r.posted_url ? String(r.posted_url) : null,
    postedAt: r.posted_at ? String(r.posted_at) : null,
    createdAt: String(r.created_at),
  };
}

export function getPrReview(app: AppContext, id: number): PrReview | undefined {
  const r = db(app).prepare('SELECT * FROM pr_reviews WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return r ? rowOf(r) : undefined;
}

/** The newest review made in this conversation (her github_post_review posts it). */
export function latestPrReview(app: AppContext, conversationId: string): PrReview | undefined {
  const r = db(app).prepare('SELECT * FROM pr_reviews WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(conversationId) as Record<string, unknown> | undefined;
  return r ? rowOf(r) : undefined;
}

/** Lines each file's diff adds (new-file numbers): the security pass reports only on those. */
export function addedLines(diff: string): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  let cur: Map<number, string> | undefined;
  let line = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) {
      cur = undefined;
      continue;
    }
    if (l.startsWith('+++ ')) {
      const p = l.slice(4).trim();
      cur = p === '/dev/null' ? undefined : new Map();
      if (cur) out.set(p.replace(/^b\//, ''), cur);
      continue;
    }
    if (l.startsWith('--- ')) continue;
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      line = Number(h[1]);
      continue;
    }
    if (!cur) continue;
    if (l.startsWith('+')) cur.set(line++, l.slice(1));
    else if (l.startsWith(' ')) line++;
  }
  return out;
}

/**
 * The security pass's code checks over the pull request: in a worktree of the pull request's head
 * (whole files, so checks that need the file around a line see it), else over the diff's own lines.
 * Only findings on lines the pull request adds are kept.
 */
export async function securityChecks(app: AppContext, ref: PrRef, diff: string, signal: AbortSignal): Promise<{ findings: NewFinding[]; checked: 'worktree' | 'diff' }> {
  const added = addedLines(diff);
  const keep = (fs: NewFinding[]) => fs.filter((f) => f.file && f.line && added.get(f.file)?.has(f.line));
  const fromDiff = (): NewFinding[] => {
    const out: NewFinding[] = [];
    for (const [file, lines] of added) {
      const max = Math.max(0, ...lines.keys());
      const text = Array.from({ length: max }, (_, i) => lines.get(i + 1) ?? '').join('\n');
      out.push(...checkFile(file, text, { changed: new Set(lines.keys()) }));
    }
    return keep(out);
  };
  let tree: { repoDir: string; rel: string; refName: string } | undefined;
  try {
    const name = await ensureClone(app, ref.repo, signal);
    const repoDir = workspaceDir(workspacesBase(app), name);
    const ctx = { workspaceDir: repoDir, signal, sandbox: { ...app.sandbox, network: true } } as ToolContext;
    const { env, extra } = gitAuth(app);
    const refName = `refs/sara-review/pr-${ref.number}`;
    const f = await git(ctx, ['fetch', '--no-tags', '-q', 'origin', `+refs/pull/${ref.number}/head:${refName}`], { env, extra, network: true, timeoutMs: 120_000 });
    if (f.code !== 0) return { findings: fromDiff(), checked: 'diff' };
    const run = gitRunner();
    const rel = `.sara-worktrees/review-pr-${ref.number}`;
    await run(repoDir, ['worktree', 'remove', '--force', rel]);
    const add = await run(repoDir, ['worktree', 'add', '--detach', rel, refName]);
    if (add.code !== 0) return { findings: fromDiff(), checked: 'diff' };
    tree = { repoDir, rel, refName };
    const out: NewFinding[] = [];
    for (const [file, lines] of added) {
      const abs = join(repoDir, rel, file);
      if (!inside(join(repoDir, rel), abs) || !existsSync(abs)) continue;
      let text: string;
      try {
        text = readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      if (text.length > 2_000_000) continue;
      out.push(...checkFile(file, text, { changed: new Set(lines.keys()) }));
    }
    return { findings: keep(out), checked: 'worktree' };
  } catch {
    // No clone (no network, a busy workspace): the checks still read every line the diff adds.
    return { findings: fromDiff(), checked: 'diff' };
  } finally {
    if (tree) {
      const run = gitRunner();
      await run(tree.repoDir, ['worktree', 'remove', '--force', tree.rel]);
      await run(tree.repoDir, ['update-ref', '-d', tree.refName]);
    }
  }
}

const SEV: Record<string, ReviewComment['severity']> = { block: 'must', high: 'must', medium: 'should', low: 'nit', info: 'nit' };

/** Reads, checks and reviews one pull request; the review is kept for its card and its Post button. */
export async function reviewPullRequest(app: AppContext, conv: Conversation, ref: PrRef, o: { source: 'chat' | 'webhook'; signal?: AbortSignal; into?: number }): Promise<PrReview> {
  if (!REPO.test(ref.repo) || !(ref.number > 0)) throw new ToolError('Name the pull request: its link, or owner/name and its number.');
  if (!app.vault.get(GITHUB_VAULT)) throw new ToolError('GitHub is not connected (Settings → Connections → Apps and services → GitHub).');
  const signal = o.signal ?? AbortSignal.timeout(300_000);
  const ctx = { workspaceDir: '', signal, sandbox: app.sandbox } as unknown as ToolContext;
  const d = await getDiff(app, ctx, { kind: 'pr', number: ref.number, repo: ref.repo });
  const sec = await securityChecks(app, ref, d.diff, signal);
  const r: CodeReview = await reviewDiff(app, conv, d.diff, d.label);
  const findings: PrFinding[] = [
    ...sec.findings.map((f): PrFinding => ({ kind: 'security', rule: f.rule, file: String(f.file), ...(f.line ? { line: f.line } : {}), severity: SEV[f.severity] ?? 'should', comment: `Security: ${f.title}. ${f.advice}` })),
    ...r.comments.map((c): PrFinding => ({ ...c, kind: 'review' })),
  ].slice(0, 40);
  const verdict = findings.some((f) => f.severity === 'must') ? 'changes' : r.verdict;
  const title = clip(/\(“(.*)”\)$/.exec(d.label)?.[1] ?? '', 200);
  const review = { summary: r.summary, verdict, files: r.files, additions: r.additions, deletions: r.deletions, findings };
  if (o.into) {
    db(app).prepare('UPDATE pr_reviews SET title = ?, head_sha = ?, review = ?, checked = ? WHERE id = ?').run(title, d.headSha ?? '', JSON.stringify(review), sec.checked, o.into);
    return getPrReview(app, o.into)!;
  }
  const res = db(app).prepare('INSERT INTO pr_reviews (repo, number, title, head_sha, source, conversation_id, review, checked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(ref.repo, ref.number, title, d.headSha ?? '', o.source, conv.id, JSON.stringify(review), sec.checked, app.now().toISOString());
  return getPrReview(app, Number(res.lastInsertRowid))!;
}

/**
 * Whether the models a review would call (the Coding job's chain, backups included) all cost nothing
 * per call: on this computer, Ollama :cloud, or a subscription (usage.ts billingOf, the same split the
 * model check-up uses for "paid by use"). Only then may a webhook start a review on its own.
 */
export function freeReviewModels(app: AppContext, conv: Conversation): boolean {
  const chain = resolveChain(app, { ...conv, providerId: null, model: null, mode: 'coding' }, 'coding', false, true);
  return chain.length > 0 && chain.every((c) => billingOf(c.provider.config, c.model) !== 'api');
}

/** Review now (his press on a waiting card is the go-ahead; the spend limit still applies). */
export async function runPendingReview(app: AppContext, id: number, signal?: AbortSignal): Promise<PrReview> {
  const r = getPrReview(app, id);
  if (!r) throw new ToolError('No such review.');
  if (!r.pending) return r;
  if (spendLimitHit(app)) throw new ToolError('The spend limit for today or this month is reached, so the review waits. Raise it in Models & usage, or try again later.');
  const conv = (r.conversationId ? app.store.getConversation(r.conversationId) : undefined) ?? reviewsConversation(app);
  return reviewPullRequest(app, conv, { repo: r.repo, number: r.number }, { source: r.source, into: id, ...(signal ? { signal } : {}) });
}

/** Post to GitHub: one review on the pull request (a second press shows the one already posted). */
export async function postPrReview(app: AppContext, id: number, signal?: AbortSignal): Promise<PrReview> {
  const r = getPrReview(app, id);
  if (!r) throw new ToolError('No such review.');
  if (r.postedUrl) return r;
  if (r.pending) throw new ToolError('Review it first (Review now on its card).');
  const review: CodeReview = { label: `pull request #${r.number} in ${r.repo}`, summary: r.summary, verdict: r.verdict, comments: r.findings.map(({ file, line, severity, comment }) => ({ file, ...(line ? { line } : {}), severity, comment })), files: r.files, additions: r.additions, deletions: r.deletions };
  const url = await postReview(app, r.repo, r.number, review, signal);
  db(app).prepare('UPDATE pr_reviews SET posted_url = ?, posted_at = ? WHERE id = ? AND posted_url IS NULL').run(url, app.now().toISOString(), id);
  return getPrReview(app, id)!;
}

/** Plain lines for the chat (and for her, after review_pr). */
export function reviewText(r: PrReview): string {
  const head = `Review of ${r.repo}#${r.number}${r.title ? ` (“${r.title}”)` : ''}: ${r.files} file${r.files === 1 ? '' : 's'}, +${r.additions} −${r.deletions}. Verdict: ${r.verdict === 'approve' ? 'looks good' : 'changes needed'}.`;
  const list = r.findings.map((f) => `- ${f.file}${f.line ? `:${f.line}` : ''} [${f.severity}] ${f.comment}`);
  const sec = r.findings.filter((f) => f.kind === 'security').length;
  return [
    head,
    r.summary,
    `Security pass: ${sec ? `${sec} finding${sec === 1 ? '' : 's'}` : 'nothing found'} (${r.checked === 'worktree' ? 'the pull request checked out in a worktree' : 'the lines in the diff'}).`,
    ...(list.length ? ['Findings:', ...list] : ['No findings.']),
  ].filter(Boolean).join('\n');
}

/** Her tool: review a pull request by its link (read only; posting is the card's button or github_post_review). */
export function createReviewPrTool(app: () => AppContext): Tool {
  return {
    defaultPermission: 'auto',
    spec: {
      name: 'review_pr',
      description: 'Review any GitHub pull request from its link (or owner/name and number): reads the diff, checks the pull request out in a worktree, runs the security checks and your code review, and shows the findings with file:line as a card with a Post to GitHub button. Read only: nothing is posted until the owner presses Post (or asks you to use github_post_review).',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'The pull request link, e.g. https://github.com/owner/name/pull/7' }, repo: { type: 'string', description: 'owner/name (when no link)' }, number: { type: 'integer', description: 'Pull request number (when no link)' } } },
    },
    isAvailable: () => Boolean(app().vault.get(GITHUB_VAULT)),
    summarize: (a) => `Review ${String(a.url || `${String(a.repo ?? '')}#${String(a.number ?? '')}`)}`,
    async run(args, ctx) {
      const a = app();
      const conv = ctx.conversationId ? a.store.getConversation(ctx.conversationId) : undefined;
      if (!conv) throw new ToolError('Reviews need a conversation.');
      const ref = parsePrRef(String(args.url ?? '')) ?? (args.repo && Number(args.number) > 0 ? { repo: String(args.repo).trim(), number: Number(args.number) } : undefined);
      if (!ref) throw new ToolError('Which pull request? Give its link (https://github.com/owner/name/pull/7).');
      const r = await reviewPullRequest(a, conv, ref, { source: 'chat', signal: ctx.signal });
      return `${reviewText(r)}\n(Pull request review #${r.id}: the owner can post it with Post to GitHub on its card. Nothing is on GitHub yet.)`;
    },
  };
}

function reviewsConversation(app: AppContext): Conversation {
  const c = app.store.listConversations().find((x) => x.title === REVIEWS_CHAT && x.mode === 'coding');
  return c ?? app.store.createConversation({ title: REVIEWS_CHAT, mode: 'coding' });
}

const running = new Set<string>();

/**
 * The webhook path: a signed GitHub delivery saying a pull request opened in a repository he chose
 * gets one review card (one per pull request head, at most HOOK_REVIEWS_PER_DAY a day, never past
 * the spend limit). Posted only after his Post unless he turned auto-post on. Returns the review.
 */
export async function reviewOnHook(app: AppContext, d: { event: string; body: unknown; verify?: string }): Promise<PrReview | undefined> {
  if (d.event !== 'pull_request' || d.verify !== 'github' || app.demo || app.member) return undefined;
  const b = (d.body ?? {}) as { action?: unknown; number?: unknown; pull_request?: { number?: unknown; head?: { sha?: unknown }; draft?: unknown }; repository?: { full_name?: unknown } };
  if (b.action !== 'opened') return undefined;
  const repo = String(b.repository?.full_name ?? '');
  const number = Number(b.pull_request?.number ?? b.number);
  const sha = String(b.pull_request?.head?.sha ?? '');
  const w = watchSettings(app);
  if (!REPO.test(repo) || !(number > 0) || !(w.reviewRepos ?? []).some((r) => r.toLowerCase() === repo.toLowerCase())) return undefined;
  if (!app.vault.get(GITHUB_VAULT)) return undefined;
  const key = `${repo.toLowerCase()}#${number}@${sha}`;
  if (running.has(key)) return undefined;
  const d0 = db(app);
  if (d0.prepare("SELECT 1 FROM pr_reviews WHERE lower(repo) = ? AND number = ? AND head_sha = ? AND source = 'webhook'").get(repo.toLowerCase(), number, sha)) return undefined;
  const today = app.now().toISOString().slice(0, 10);
  const n = Number((d0.prepare("SELECT count(*) AS n FROM pr_reviews WHERE source = 'webhook' AND substr(created_at, 1, 10) = ?").get(today) as { n: number }).n);
  if (n >= HOOK_REVIEWS_PER_DAY || spendLimitHit(app)) {
    console.warn(`pr-review: ${repo}#${number} not reviewed (${n >= HOOK_REVIEWS_PER_DAY ? 'a day\'s reviews done' : 'spend limit reached'})`);
    return undefined;
  }
  running.add(key);
  try {
    const conv = reviewsConversation(app);
    // Nothing paid runs by itself: with a review model paid by use the card waits for his Review now.
    if (!freeReviewModels(app, conv)) {
      const title = clip(String((b.pull_request as { title?: unknown } | undefined)?.title ?? ''), 200);
      const res = d0.prepare('INSERT INTO pr_reviews (repo, number, title, head_sha, source, conversation_id, review, checked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(repo, number, title, sha, 'webhook', conv.id, JSON.stringify({ pending: true, summary: '', verdict: 'changes', files: 0, additions: 0, deletions: 0, findings: [] }), 'diff', app.now().toISOString());
      const waiting = getPrReview(app, Number(res.lastInsertRowid))!;
      const text = `New pull request ${repo}#${number}${title ? ` “${clip(title, 100)}”` : ''}. Your review model is paid by use, so I haven't reviewed it on my own: press Review now on the card when you want it.`;
      const msg = app.store.addMessage(conv.id, 'assistant', app.redactor.redact(text), { prReview: { id: waiting.id }, app: true });
      app.events?.publish({ type: 'message', conversationId: conv.id, message: msg, reason: 'job' });
      return waiting;
    }
    let r = await reviewPullRequest(app, conv, { repo, number }, { source: 'webhook' });
    let posted = '';
    if (w.reviewAutoPost === true) {
      try {
        r = await postPrReview(app, r.id);
        posted = ` Posted on GitHub: ${r.postedUrl}`;
      } catch (err) {
        posted = ` Posting it didn't work: ${clip((err as Error).message, 200)}`;
      }
    }
    const text = `New pull request ${repo}#${number}${r.title ? ` “${clip(r.title, 100)}”` : ''}: ${r.findings.length ? `${r.findings.length} finding${r.findings.length === 1 ? '' : 's'}` : 'no findings'}, ${r.verdict === 'approve' ? 'looks good' : 'changes needed'}.${posted || ' Nothing is on GitHub until you press Post to GitHub.'}`;
    const msg = app.store.addMessage(conv.id, 'assistant', app.redactor.redact(text), { prReview: { id: r.id }, app: true });
    app.events?.publish({ type: 'message', conversationId: conv.id, message: msg, reason: 'job' });
    return r;
  } finally {
    running.delete(key);
  }
}

/** What src/main.ts hands the webhook manager's onAccepted (a pull_request delivery only). */
export function prHookListener(d: { event: string; body?: unknown; verify?: string; app?: AppContext }): void {
  if (d.event !== 'pull_request' || !d.app) return;
  void reviewOnHook(d.app, { event: d.event, body: d.body, ...(d.verify ? { verify: d.verify } : {}) }).catch((err) => console.warn(`pr-review: ${(err as Error).message}`));
}
