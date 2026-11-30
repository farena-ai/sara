// G12: review any pull request. A fixture repository (a local bare "remote" with the pull request's
// head at refs/pull/9/head, as GitHub has it), a fake GitHub API (globalThis.fetch: no real GitHub
// call, a fake token built at run time) and a scripted model.
// - "Review <link>" in chat: review_pr reads the diff, checks the pull request out in a worktree,
//   runs the security checks and the review; its card has findings with file:line; Post writes one
//   review (a second press writes none).
// - The webhook path: a signed pull_request "opened" delivery for a repository he chose makes one card
//   (not two for a redelivery, none for other repositories or unsigned hooks), posted only on Post
//   unless auto-post is on.
// - Settings: absent (off) on a fresh install, and an older page's save keeps them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn } from '../src/chat.ts';
import { createReviewTools } from '../src/codereview.ts';
import { cleanWatch, issueDeps, watchSettings } from '../src/issues.ts';
import { addedLines, createReviewPrTool, getPrReview, parsePrRef, prHookListener, type PrReview } from '../src/pr-review.ts';
import { createSaraServer } from '../src/server.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { HookManager } from '../src/webhooks.ts';
import { hmacHex } from '../src/webhook-verify.ts';
import { call, makeApp, ROOT, tempDir, text } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const app = makeApp(dir, clock);
app.companionId = 'main';
for (const tool of [...createReviewTools(() => app), createReviewPrTool(() => app)]) if (!app.tools.get(tool.spec.name)) app.tools.add(tool);
const realFetch = globalThis.fetch;
const realClone = issueDeps.cloneUrl;
const G = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' }).toString();

const posted: { path: string; body: Record<string, unknown> }[] = [];
const calls: string[] = [];
const prs = new Map<number, { title: string; sha: string; diff: string }>();
let auth: OwnerAuth;
let token: string;
let server: ReturnType<typeof createSaraServer>;
let base: string;
const hm = new HookManager({ db: app.store.db, vault: app.vault, scrub: (s) => app.redactor.redact(s), now: () => clock.now, onAccepted: (d) => prHookListener(d) });
hm.attach('main', app);
app.hooks = hm;

/** A branch with one change off main, pushed to the "remote" as refs/pull/<n>/head. */
function pullRequest(src: string, bare: string, n: number, title: string, files: Record<string, string>): void {
  G(src, 'checkout', '-q', '-b', `pr-${n}`, 'main');
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(src, p, '..'), { recursive: true });
    writeFileSync(join(src, p), c);
  }
  G(src, 'add', '.');
  G(src, 'commit', '-qm', title);
  G(src, 'push', '-q', bare, `pr-${n}:refs/pull/${n}/head`);
  prs.set(n, { title, sha: G(src, 'rev-parse', 'HEAD').trim(), diff: G(src, 'diff', '--no-color', 'main...HEAD') });
  G(src, 'checkout', '-q', 'main');
}

/** The coding model: on this computer (free) or a hosted API (paid by use). */
function setModel(local: boolean): void {
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: local ? 'http://127.0.0.1:9' : 'https://api.example.com/v1', ...(local ? { local: true } : {}) }] });
}
let srcDir = '';
let bareDir = '';
const pullRequestOnly = (n: number, title: string) => pullRequest(srcDir, bareDir, n, title, { [`doc-${n}.md`]: `${title}
` });

before(async () => {
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: clock.now.toISOString() });
  const src = join(dir, 'src-shop');
  mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'src', 'users.js'), 'export function find(db, id) {\n  return db.query("SELECT * FROM users WHERE id = ?", [id]);\n}\n');
  execFileSync('git', ['init', '-q', '-b', 'main', src]);
  G(src, 'add', '.');
  G(src, 'commit', '-qm', 'First');
  const bare = join(dir, 'remotes', 'alex', 'shop.git');
  mkdirSync(join(dir, 'remotes', 'alex'), { recursive: true });
  execFileSync('git', ['clone', '-q', '--bare', src, bare]);
  // #9: a search that builds SQL by joining strings (the security pass's sql-string check).
  pullRequest(src, bare, 9, 'Search users by name', { 'src/search.js': 'export function search(db, name) {\n  const limit = 20;\n  return db.query("SELECT * FROM users WHERE name = \'" + name + "\'");\n}\n' });
  // #10 and #11: plain changes (the webhook path).
  pullRequest(src, bare, 10, 'Add a README', { 'README.md': '# Shop\n' });
  pullRequest(src, bare, 11, 'Add notes', { 'NOTES.md': 'notes\n' });
  srcDir = src;
  bareDir = bare;
  issueDeps.cloneUrl = (repo) => pathToFileURL(join(dir, 'remotes', `${repo}.git`)).href;
  app.vault.set('git:github', ['gh', 'p_', 'f'.repeat(12)].join(''));
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.hostname !== 'api.github.com') return realFetch(url, init);
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    const m = /^\/repos\/alex\/shop\/pulls\/(\d+)(\/reviews)?$/.exec(u.pathname);
    const pr = m ? prs.get(Number(m[1])) : undefined;
    if (!m || !pr) return json({ message: 'Not Found' }, 404);
    if (m[2] && init?.method === 'POST') {
      posted.push({ path: u.pathname, body: JSON.parse(String(init.body)) });
      return json({ id: posted.length, html_url: `https://github.com/alex/shop/pull/${m[1]}#pullrequestreview-${posted.length}` });
    }
    if ((init?.headers as Record<string, string>)?.accept === 'application/vnd.github.diff') return new Response(pr.diff);
    return json({ title: pr.title, head: { sha: pr.sha } });
  }) as typeof fetch;
  auth = new OwnerAuth(dir, () => clock.now);
  token = auth.newToken!;
  server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  issueDeps.cloneUrl = realClone;
  hm.stop();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  app.store.close();
  try {
    cleanup();
  } catch {
    /* Windows */
  }
});

const req = (path: string, method = 'GET', body?: unknown) => realFetch(`${base}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const until = async (f: () => boolean, what: string) => {
  for (let i = 0; i < 1500 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(f(), `timed out waiting for ${what}`);
};

test('a pull request from its link, owner/name#n or owner/name/pull/n; the lines a diff adds', () => {
  assert.deepEqual(parsePrRef('Review https://github.com/alex/shop/pull/9 please'), { repo: 'alex/shop', number: 9 });
  assert.deepEqual(parsePrRef('alex/shop#12'), { repo: 'alex/shop', number: 12 });
  assert.deepEqual(parsePrRef('github.com/a.b/c-d/pull/3/files'), { repo: 'a.b/c-d', number: 3 });
  assert.equal(parsePrRef('https://github.com/alex/shop/issues/9'), undefined);
  assert.equal(parsePrRef('nothing here'), undefined);
  const a = addedLines(prs.get(9)!.diff);
  assert.deepEqual([...a.keys()], ['src/search.js']);
  assert.deepEqual([...a.get('src/search.js')!.keys()], [1, 2, 3, 4]);
});

test('"Review <link>" in chat: findings with file:line on a card; Post writes one review', async () => {
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.length = 0;
  app.script.push(
    [call('r1', 'review_pr', { url: 'https://github.com/alex/shop/pull/9' })],
    // Her review of the diff (the coding job), then her reply.
    text(JSON.stringify({ summary: 'Adds a name search.', verdict: 'approve', comments: [{ file: 'src/search.js', line: 2, severity: 'nit', comment: 'limit is never used.' }] })),
    text('Reviewed #9: the search builds SQL from the name. Details are on the card.'),
  );
  const errors: string[] = [];
  for await (const ev of runTurn(app, conv.id, 'Review https://github.com/alex/shop/pull/9')) if (ev.type === 'error') errors.push(ev.message);
  assert.deepEqual(errors, []);
  const step = app.store.messages(conv.id).find((m) => m.role === 'tool' && m.meta?.name === 'review_pr');
  assert.ok(step, 'review_pr ran');
  assert.equal(step.meta?.status ?? 'ok', 'ok', step.content);
  const card = step.meta?.card as { kind: string; id: number };
  assert.equal(card.kind, 'pr-review');
  assert.match(step.content, /src\/search\.js:3 \[must\] Security: SQL built by joining strings/);
  assert.match(step.content, /src\/search\.js:2 \[nit\] limit is never used/);
  assert.match(step.content, /checked out in a worktree/);
  assert.equal(posted.length, 0, 'nothing on GitHub before Post');
  // The worktree is gone again and the repository's checkout is clean.
  const ws = workspaceDir(join(dir), 'gh-alex-shop');
  assert.equal(existsSync(join(ws, '.sara-worktrees', 'review-pr-9')), false);
  assert.equal(G(ws, 'status', '--porcelain').trim(), '');
  // The card's data, from the route.
  const got = (await (await req(`/github-watch/review/${card.id}`)).json()) as { review: PrReview };
  const r = got.review;
  assert.equal(r.repo, 'alex/shop');
  assert.equal(r.number, 9);
  assert.equal(r.title, 'Search users by name');
  assert.equal(r.checked, 'worktree');
  assert.equal(r.verdict, 'changes', 'a must-fix security finding means changes needed');
  assert.deepEqual(r.findings.map((f) => [f.kind, `${f.file}:${f.line}`, f.severity]), [['security', 'src/search.js:3', 'must'], ['review', 'src/search.js:2', 'nit']]);
  assert.equal(r.postedUrl, null);
  // Post to GitHub: one review, comments on the lines.
  const p1 = (await (await req(`/github-watch/review/${card.id}/post`, 'POST')).json()) as { review: PrReview };
  assert.equal(p1.review.postedUrl, 'https://github.com/alex/shop/pull/9#pullrequestreview-1');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].path, '/repos/alex/shop/pulls/9/reviews');
  assert.equal(posted[0].body.event, 'COMMENT');
  assert.deepEqual((posted[0].body.comments as { path: string; line: number }[]).map((c) => `${c.path}:${c.line}`), ['src/search.js:3', 'src/search.js:2']);
  // A second press (or her github_post_review) posts nothing more.
  const p2 = (await (await req(`/github-watch/review/${card.id}/post`, 'POST')).json()) as { review: PrReview };
  assert.equal(p2.review.postedUrl, p1.review.postedUrl);
  const out = await app.tools.get('github_post_review')!.run({}, { workspaceDir: dir, signal: AbortSignal.timeout(10_000), sandbox: app.sandbox, conversationId: conv.id });
  assert.match(out, /pullrequestreview-1/);
  assert.equal(posted.length, 1, 'one review on GitHub');
  // Not for anyone but the owner; unknown ids are 404.
  assert.equal((await req('/github-watch/review/999')).status, 404);
  assert.equal((await realFetch(`${base}/api/github-watch/review/${card.id}`)).status, 401);
});

test('a pull request with no GitHub token says how to connect it', async () => {
  const saved = app.vault.get('git:github')!;
  app.vault.delete('git:github');
  try {
    const conv = app.store.createConversation({ mode: 'coding' });
    await assert.rejects(createReviewPrTool(() => app).run({ url: 'https://github.com/alex/shop/pull/9' }, { workspaceDir: dir, signal: AbortSignal.timeout(5000), sandbox: app.sandbox, conversationId: conv.id }), /GitHub is not connected/);
  } finally {
    app.vault.set('git:github', saved);
  }
});

test('settings: off on a fresh install; an older page that saves without them keeps them', () => {
  assert.equal(watchSettings(app).reviewRepos, undefined);
  assert.equal(watchSettings(app).reviewAutoPost, undefined);
  const set = cleanWatch({ reviewRepos: ['https://github.com/alex/shop'], reviewAutoPost: true }, watchSettings(app));
  assert.deepEqual(set.reviewRepos, ['alex/shop']);
  assert.equal(set.reviewAutoPost, true);
  // The Issues block's save (repos, label, how often) leaves the review choices as they are.
  const later = cleanWatch({ repos: ['alex/site'], label: '', everyMinutes: 15 }, set);
  assert.deepEqual(later.reviewRepos, ['alex/shop']);
  assert.equal(later.reviewAutoPost, true);
  assert.throws(() => cleanWatch({ reviewRepos: ['not a repo'] }, set), /owner\/name/);
});

test('webhook: a new pull request in a chosen repository makes one card; posted only after Post unless auto-post is on', async () => {
  const secret = 'a-test-webhook-secret-0001';
  const made = hm.create({ name: 'GitHub PRs', sender: 'github', secret, preset: 'github-pr-opened', action: { kind: 'tell', template: '{{repository.full_name}}: {{pull_request.title}}' } });
  const send = (n: number, id: string, repo = 'alex/shop', path = made.path, key = secret) => {
    const body = JSON.stringify({ action: 'opened', number: n, pull_request: { number: n, title: prs.get(n)?.title ?? 'x', head: { sha: prs.get(n)?.sha ?? 'f00' }, user: { login: 'sam' } }, repository: { full_name: repo } });
    return realFetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': id, 'x-hub-signature-256': `sha256=${hmacHex(key, body)}` }, body });
  };
  const reviewsChat = () => app.store.listConversations().find((c) => c.title === 'Pull request reviews');
  const cards = () => {
    const c = reviewsChat();
    return c ? app.store.messages(c.id).filter((m) => m.meta?.prReview) : [];
  };
  // Not chosen yet: nothing.
  app.settings.update({ githubWatch: cleanWatch({ reviewRepos: [] }, watchSettings(app)) });
  assert.equal((await send(10, 'd-0')).status, 202);
  await hm.settle();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(cards().length, 0, 'no review for a repository he did not choose');
  // Chosen, auto-post off (the default). The review model runs on this computer: free, so she reviews on her own.
  setModel(true);
  app.settings.update({ githubWatch: cleanWatch({ reviewRepos: ['alex/shop'] }, watchSettings(app)) });
  app.script.length = 0;
  app.script.push(text(JSON.stringify({ summary: 'Adds a README.', verdict: 'approve', comments: [] })));
  const before = posted.length;
  assert.equal((await send(10, 'd-1')).status, 202);
  await until(() => cards().length === 1, 'the review card');
  const msg = cards()[0];
  const r = getPrReview(app, (msg.meta!.prReview as { id: number }).id)!;
  assert.equal(r.source, 'webhook');
  assert.equal(r.number, 10);
  assert.equal(r.postedUrl, null);
  assert.match(msg.content, /New pull request alex\/shop#10 “Add a README”: no findings, looks good\. Nothing is on GitHub until you press Post to GitHub\./);
  assert.equal(posted.length, before, 'not posted on its own');
  // GitHub delivers it again (a new delivery id): still one card.
  assert.equal((await send(10, 'd-2')).status, 202);
  await hm.settle();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(cards().length, 1, 'one card per pull request');
  // Another repository's pull request: nothing.
  assert.equal((await send(10, 'd-3', 'alex/other')).status, 202);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(cards().length, 1);
  // Auto-post on: the next one is posted at once.
  app.settings.update({ githubWatch: cleanWatch({ reviewAutoPost: true }, watchSettings(app)) });
  app.script.push(text(JSON.stringify({ summary: 'Adds notes.', verdict: 'approve', comments: [] })));
  assert.equal((await send(11, 'd-4')).status, 202);
  await until(() => cards().length === 2, 'the second card');
  const r2 = getPrReview(app, (cards()[1].meta!.prReview as { id: number }).id)!;
  assert.match(String(r2.postedUrl), /pull\/11#pullrequestreview-/);
  assert.equal(posted.at(-1)!.path, '/repos/alex/shop/pulls/11/reviews');
  assert.match(cards()[1].content, /Posted on GitHub/);
});

test('webhook: with a review model paid by use nothing runs by itself; the card waits for Review now', async () => {
  setModel(false);
  const secret = 'a-test-webhook-secret-0002';
  const made = hm.create({ name: 'GitHub PRs 2', sender: 'github', secret, preset: 'github-pr-opened', action: { kind: 'tell', template: 'x' } });
  pullRequestOnly(12, 'Add a license');
  const body = JSON.stringify({ action: 'opened', number: 12, pull_request: { number: 12, title: 'Add a license', head: { sha: prs.get(12)!.sha } }, repository: { full_name: 'alex/shop' } });
  app.script.length = 0;
  const callsBefore = calls.length;
  const res = await realFetch(`${base}${made.path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request', 'x-github-delivery': 'p-1', 'x-hub-signature-256': `sha256=${hmacHex(secret, body)}` }, body });
  assert.equal(res.status, 202);
  const conv = () => app.store.listConversations().find((c) => c.title === 'Pull request reviews')!;
  const card = () => app.store.messages(conv().id).filter((m) => m.meta?.prReview).find((m) => getPrReview(app, (m.meta!.prReview as { id: number }).id)?.number === 12);
  await until(() => Boolean(card()), 'the waiting card');
  const id = (card()!.meta!.prReview as { id: number }).id;
  const waiting = getPrReview(app, id)!;
  assert.equal(waiting.pending, true);
  assert.equal(calls.length, callsBefore, 'not even the diff is fetched on its own');
  assert.match(card()!.content, /paid by use, so I haven't reviewed it on my own: press Review now/);
  // Post can't skip the review.
  assert.equal((await req(`/github-watch/review/${id}/post`, 'POST')).status, 400);
  // His press is the go-ahead: the review runs now (on the paid model), and Post works after it.
  app.script.push(text(JSON.stringify({ summary: 'Adds a license.', verdict: 'approve', comments: [] })));
  const ran = (await (await req(`/github-watch/review/${id}/run`, 'POST')).json()) as { review: PrReview };
  assert.equal(ran.review.pending, false);
  assert.equal(ran.review.id, id, 'the same card fills in');
  assert.equal(ran.review.summary, 'Adds a license.');
  assert.equal(ran.review.postedUrl, null, 'still not posted until Post');
  const n = posted.length;
  assert.equal((await req(`/github-watch/review/${id}/post`, 'POST')).status, 200);
  assert.equal(posted.length, n + 1);
});

test('webhook: an unsigned (address-only) hook never starts a review', async () => {
  const made = hm.create({ name: 'Plain', sender: 'other', verify: 'url', action: { kind: 'tell', template: 'x' } });
  const before = calls.length;
  const body = JSON.stringify({ action: 'opened', number: 9, pull_request: { number: 9, head: { sha: 'zzz' } }, repository: { full_name: 'alex/shop' } });
  const res = await realFetch(`${base}${made.path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'pull_request' }, body });
  assert.equal(res.status, 202);
  await hm.settle();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls.length, before, 'no GitHub call');
});
