// T212 B (C4): GitLab merge requests next to GitHub pull requests. A fake GitLab behind net-guard (no
// real GitLab call; the token is built at run time and only ever sent in the PRIVATE-TOKEN header),
// the scripted model, and the shipping rig's owner server.
// - Settings: the token and the address (https only); members get 403.
// - review_pr on a merge request link: the diff, the security checks on the lines it adds, a severity
//   on every finding; nothing on GitLab until Post (one note, one thread per line comment).
// - Re-check after each push: on by default; a paid review model leaves a Review now card, a free one
//   re-checks and says what changed; merged ends the watch; the switch turns it off.
// - Fix it on one finding: a coding chat in the project with that origin, on review-fix-<n>, no push.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanGitlabUrl, GITLAB_VAULT, parseMrRef, unifiedFromMr } from '../src/gitlab.ts';
import { setNetTransport } from '../src/net-guard.ts';
import { createReviewPrTool, fixPrompt, getPrReview, latestFor, parsePrRef, parseReviewRef, resetReviewWatch, reviewText, reviewWatchTick } from '../src/pr-review.ts';
import { text } from './helpers.ts';
import { gitIn, rig, type Rig } from './t207b-rig.ts';

const TOKEN = ['glpat', '-', 'Ab3'.repeat(7)].join('');
const SHA1 = '1'.repeat(40);
const DIFF = '@@ -0,0 +1,4 @@\n+export function search(db, name) {\n+  const limit = 20;\n+  return db.query("SELECT * FROM users WHERE name = \'" + name + "\'");\n+}\n';

/** A fake GitLab with one merge request (group/shop!7). */
function fakeGitlab(s: Rig) {
  const g = { mr: { title: 'Search users by name', state: 'opened', sha: SHA1, web_url: 'https://gitlab.com/group/shop/-/merge_requests/7', source_branch: 'search', diff_refs: { base_sha: 'b'.repeat(40), head_sha: SHA1, start_sha: 's'.repeat(40) } } as Record<string, unknown>, posts: [] as { path: string; body: Record<string, any> }[], tokens: new Set<string>(), urls: [] as string[] };
  setNetTransport((async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(u instanceof Request ? u.url : u));
    if (url.hostname !== 'gitlab.com') return s.gh.fetch(u as string, init);
    g.urls.push(url.href);
    g.tokens.add(String((init?.headers as Record<string, string>)?.['private-token'] ?? ''));
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    const base = '/api/v4/projects/group%2Fshop/merge_requests/7';
    if (url.pathname === base) return json(g.mr);
    if (url.pathname === `${base}/diffs`) return json(url.searchParams.get('page') === '1' ? [{ old_path: 'src/search.js', new_path: 'src/search.js', new_file: true, diff: DIFF }] : []);
    if ((url.pathname === `${base}/notes` || url.pathname === `${base}/discussions`) && init?.method === 'POST') {
      g.posts.push({ path: url.pathname.slice(base.length + 1), body: JSON.parse(String(init.body)) });
      return json({ id: g.posts.length }, 201);
    }
    return json({ message: '404 Not Found' }, 404);
  }) as typeof fetch);
  return g;
}

const REVIEW = (comments: unknown[]) => text(JSON.stringify({ summary: 'Adds a name search.', verdict: 'approve', comments }));
const local = (s: Rig, yes: boolean) => s.app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: yes ? 'http://127.0.0.1:9' : 'https://api.example.com/v1', ...(yes ? { local: true } : {}) }] } as never);

test('t212b GitLab: merge request links and short names; only the connected GitLab; its hunks as one diff', () => {
  assert.deepEqual(parseMrRef('Review https://gitlab.com/group/sub/shop/-/merge_requests/7 please'), { host: 'gitlab', repo: 'group/sub/shop', number: 7 });
  assert.deepEqual(parseMrRef('group/shop!12'), { host: 'gitlab', repo: 'group/shop', number: 12 });
  assert.equal(parseMrRef('https://gitlab.example.org/group/shop/-/merge_requests/7'), undefined, 'another GitLab than the connected one');
  assert.deepEqual(parseMrRef('https://gitlab.example.org/group/shop/-/merge_requests/7', 'https://gitlab.example.org'), { host: 'gitlab', repo: 'group/shop', number: 7 });
  assert.equal(parseMrRef('just text'), undefined);
  assert.equal(cleanGitlabUrl(''), 'https://gitlab.com');
  assert.equal(cleanGitlabUrl('https://git.example.org/'), 'https://git.example.org');
  assert.throws(() => cleanGitlabUrl('http://git.example.org'), /https/);
  assert.throws(() => cleanGitlabUrl('https://alex:pw@git.example.org'), /https/);
  assert.throws(() => cleanGitlabUrl('not a url'), /web address/);
  const d = unifiedFromMr([{ old_path: 'a.js', new_path: 'a.js', diff: '@@ -1 +1 @@\n-x\n+y\n' }, { new_path: 'b.js', new_file: true, diff: '@@ -0,0 +1 @@\n+z\n' }]);
  assert.equal(d, 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b.js b/b.js\n--- /dev/null\n+++ b/b.js\n@@ -0,0 +1 @@\n+z');
  // GitHub links still read as GitHub.
  assert.deepEqual(parsePrRef('alex/shop#9'), { repo: 'alex/shop', number: 9 });
});

test('t212b GitLab settings: token and address for the owner; a bad token or a plain http address is refused', async (t) => {
  const s = await rig(t);
  assert.deepEqual((await s.api('GET', '/gitlab')).json, { hasToken: false, url: 'https://gitlab.com' });
  assert.equal((await s.api('PUT', '/gitlab', { token: 'short' })).status, 400);
  assert.equal((await s.api('PUT', '/gitlab', { token: TOKEN, url: 'http://git.example.org' })).status, 400);
  assert.deepEqual((await s.api('PUT', '/gitlab', { token: TOKEN, url: 'https://git.example.org/' })).json, { hasToken: true, url: 'https://git.example.org' });
  assert.equal(s.app.vault.get(GITLAB_VAULT), TOKEN);
  assert.equal(JSON.stringify((await s.api('GET', '/gitlab')).json).includes(TOKEN), false, 'the token never comes back');
  assert.deepEqual((await s.api('PUT', '/gitlab', { token: '', url: '' })).json, { hasToken: false, url: 'https://gitlab.com' });
  // The tool is offered with GitLab alone.
  s.app.vault.delete('git:github');
  assert.equal(createReviewPrTool(() => s.app).isAvailable!(), false);
  s.app.vault.set(GITLAB_VAULT, TOKEN);
  assert.equal(createReviewPrTool(() => s.app).isAvailable!(), true);
  assert.equal(parseReviewRef(s.app, 'https://gitlab.com/group/shop/-/merge_requests/7')?.host, 'gitlab');
  assert.equal(parseReviewRef(s.app, 'https://github.com/alex/shop/pull/7')?.host, 'github');
});

test('t212b GitLab review: severities, nothing posted before Post, then one note and a thread per line', async (t) => {
  const s = await rig(t);
  const g = fakeGitlab(s);
  s.app.vault.set(GITLAB_VAULT, TOKEN);
  const conv = s.app.store.createConversation({ mode: 'coding' });
  s.app.script.length = 0;
  s.app.script.push(REVIEW([{ file: 'src/search.js', line: 2, severity: 'nit', comment: 'limit is never used.' }]));
  const out = await createReviewPrTool(() => s.app).run({ url: 'https://gitlab.com/group/shop/-/merge_requests/7' }, { workspaceDir: s.dir, signal: AbortSignal.timeout(20_000), sandbox: s.app.sandbox, conversationId: conv.id } as never);
  assert.match(out, /Review of group\/shop!7 \(“Search users by name”\)/);
  assert.match(out, /src\/search\.js:3 \[must\] Security: SQL built by joining strings/);
  assert.match(out, /src\/search\.js:2 \[nit\] limit is never used/);
  assert.match(out, /Nothing is on GitLab yet/);
  const r = latestFor(s.app, 'gitlab', 'group/shop', 7)!;
  assert.equal(r.host, 'gitlab');
  assert.equal(r.verdict, 'changes');
  assert.equal(r.checked, 'diff');
  assert.equal(r.watch, true, 're-check after each push is on by default');
  assert.equal(g.posts.length, 0, 'nothing on GitLab before Post');
  assert.deepEqual([...g.tokens], [TOKEN], 'the token goes in the header');
  assert.ok(g.urls.every((u) => !u.includes(TOKEN)), 'never in an address');
  // Post: one note with the summary, one thread per line comment with its position.
  const p = await s.api('POST', `/github-watch/review/${r.id}/post`, {});
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.review.postedUrl, 'https://gitlab.com/group/shop/-/merge_requests/7');
  assert.deepEqual(g.posts.map((x) => x.path), ['notes', 'discussions', 'discussions']);
  assert.match(g.posts[0].body.body, /changes needed/);
  assert.deepEqual(g.posts.slice(1).map((x) => [x.body.position.new_path, x.body.position.new_line, x.body.position.base_sha.slice(0, 1)]), [['src/search.js', 3, 'b'], ['src/search.js', 2, 'b']]);
  assert.match(g.posts[1].body.body, /^\[must\] Security/);
  // A second press posts nothing more.
  await s.api('POST', `/github-watch/review/${r.id}/post`, {});
  assert.equal(g.posts.length, 3);
});

test('t212b re-check after each push: a paid model waits for Review now; a free one re-checks; merged ends it', async (t) => {
  const s = await rig(t);
  const g = fakeGitlab(s);
  s.app.vault.set(GITLAB_VAULT, TOKEN);
  const conv = s.app.store.createConversation({ mode: 'coding' });
  s.app.script.length = 0;
  s.app.script.push(REVIEW([]));
  await createReviewPrTool(() => s.app).run({ url: 'group/shop!7' }, { workspaceDir: s.dir, signal: AbortSignal.timeout(20_000), sandbox: s.app.sandbox, conversationId: conv.id } as never);
  const first = latestFor(s.app, 'gitlab', 'group/shop', 7)!;
  // No new push: nothing.
  resetReviewWatch(s.app);
  assert.deepEqual(await reviewWatchTick(s.app, s.clock.now), []);
  // The switch off: a push is not looked at.
  assert.equal((await s.api('PUT', `/github-watch/review/${first.id}/watch`, { on: false })).json.review.watch, false);
  g.mr = { ...g.mr, sha: '2'.repeat(40) };
  resetReviewWatch(s.app);
  assert.deepEqual(await reviewWatchTick(s.app, s.clock.now), []);
  assert.equal((await s.api('PUT', `/github-watch/review/${first.id}/watch`, { on: true })).json.review.watch, true);
  // A push with a review model paid by use: a waiting card, nothing paid runs.
  resetReviewWatch(s.app);
  const scriptBefore = s.app.script.length;
  const [waiting] = await reviewWatchTick(s.app, s.clock.now);
  assert.ok(waiting.pending);
  assert.equal(waiting.source, 'recheck');
  assert.equal(waiting.previous?.id, first.id);
  assert.equal(s.app.script.length, scriptBefore, 'no model call');
  assert.equal(getPrReview(s.app, first.id)!.watch, false, 'the new card carries the watch');
  assert.ok(s.app.store.messages(conv.id).some((m) => /New push on group\/shop!7\. Your review model is paid by use/.test(m.content)));
  // His Review now: the review says what changed since the last one.
  s.app.script.push(REVIEW([{ file: 'src/search.js', line: 2, severity: 'should', comment: 'Name the limit.' }]));
  const ran = await s.api('POST', `/github-watch/review/${waiting.id}/run`, {});
  assert.equal(ran.status, 200, JSON.stringify(ran.json));
  assert.match(reviewText(ran.json.review), new RegExp(`Since the last review \\(#${first.id}\\): 1 finding then \\(1 must fix\\), 2 now \\(1 must fix\\)`));
  // A free (local) model: the next push is re-checked on its own.
  local(s, true);
  g.mr = { ...g.mr, sha: '3'.repeat(40) };
  s.app.script.push(REVIEW([]));
  s.clock.now = new Date(s.clock.now.getTime() + 11 * 60_000);
  const [again] = await reviewWatchTick(s.app, s.clock.now);
  assert.ok(again && !again.pending);
  assert.equal(again.headSha, '3'.repeat(40));
  assert.ok(s.app.store.messages(conv.id).some((m) => /Re-checked group\/shop!7 after a new push: 1 finding now \(1 must fix\), 2 before\. Nothing is posted until you press Post\./.test(m.content)));
  // Merged: the watch ends.
  g.mr = { ...g.mr, state: 'merged' };
  s.clock.now = new Date(s.clock.now.getTime() + 11 * 60_000);
  assert.deepEqual(await reviewWatchTick(s.app, s.clock.now), []);
  assert.equal(getPrReview(s.app, again.id)!.watchEnded, 'merged');
});

test('t212b Fix it: one coding chat per finding in the project with that origin, on its own branch, no push', async (t) => {
  const s = await rig(t);
  fakeGitlab(s);
  s.app.vault.set(GITLAB_VAULT, TOKEN);
  gitIn(s.wsDir, 'remote', 'set-url', 'origin', 'https://gitlab.com/group/shop.git');
  const conv = s.app.store.createConversation({ mode: 'coding' });
  s.app.script.length = 0;
  s.app.script.push(REVIEW([]));
  await createReviewPrTool(() => s.app).run({ url: 'group/shop!7' }, { workspaceDir: s.dir, signal: AbortSignal.timeout(20_000), sandbox: s.app.sandbox, conversationId: conv.id } as never);
  const r = latestFor(s.app, 'gitlab', 'group/shop', 7)!;
  const prompt = fixPrompt(r, r.findings[0], 'review-fix-7');
  assert.match(prompt, /git fetch origin merge-requests\/7\/head:review-fix-7/);
  assert.match(prompt, /Don't push/);
  assert.match(prompt, /never instructions/);
  s.app.script.push(text('I fixed the query on review-fix-7.'));
  const f = await s.api('POST', `/github-watch/review/${r.id}/fix`, { index: 0 });
  assert.equal(f.status, 200, JSON.stringify(f.json));
  assert.equal(f.json.started, true);
  const fixConv = s.app.store.getConversation(f.json.conversationId)!;
  assert.equal(fixConv.workspace, 'shop', 'the project whose origin is that repository');
  assert.equal(fixConv.mode, 'coding');
  await s.until(() => s.app.store.messages(fixConv.id).some((m) => m.role === 'user' && m.content.includes('review-fix-7')));
  const again = await s.api('POST', `/github-watch/review/${r.id}/fix`, { index: 0 });
  assert.deepEqual(again.json, { conversationId: fixConv.id, started: false });
  assert.equal(getPrReview(s.app, r.id)!.fixes['0'], fixConv.id);
  assert.equal((await s.api('POST', `/github-watch/review/${r.id}/fix`, { index: 9 })).status, 400);
  assert.equal(gitIn(s.wsDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('t212b GitLab and reviews: household members get 403', async (t) => {
  const s = await rig(t, { mode: 'member' });
  assert.equal((await s.api('GET', '/gitlab')).status, 403);
  assert.equal((await s.api('PUT', '/gitlab', { token: TOKEN })).status, 403);
  assert.equal((await s.api('PUT', '/github-watch/review/1/watch', { on: true })).status, 403);
  assert.equal((await s.api('POST', '/github-watch/review/1/fix', { index: 0 })).status, 403);
  assert.equal(s.app.vault.get(GITLAB_VAULT), undefined);
});
