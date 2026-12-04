// T212 J (W7): the website builder. Blog posts and pages of its own, pages from the brief, an Atom feed,
// and hosting on this server only after the owner's OK (Deny: nothing published; Allow: /ws/<name>/
// serves it read-only with no script; taking it down needs no OK). A member and the demo are refused.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { blogFor, siteSlug } from '../src/project-blog.ts';
import { updateBrief } from '../src/project-brief.ts';
import { buildSite } from '../src/project-site.ts';
import { hostedFile, hostedSite } from '../src/project-site-host.ts';
import { createProjectEaseTools } from '../src/tools/project-ease.ts';
import { routeServer } from './helpers/route.ts';

const until = async <T>(f: () => T | undefined | Promise<T | undefined>, ms = 4000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('timed out');
};

test('blog: posts and pages, drafts stay off the site, pages from the brief, the feed', async (t) => {
  const s = await routeServer(t);
  const app = s.app;
  const pid = app.planner!.projectId('Alex Garden Planner')!;
  updateBrief(app, pid, { goal: 'Plan a vegetable garden in an afternoon.', audience: 'home gardeners', mustHave: ['Bed layout'], notDoing: ['Selling seeds'], scope: { first: ['Layouts'], later: ['Watering reminders'] } }, 'owner' as never);
  const b = blogFor(app);
  const draft = b.add(pid, { kind: 'post', title: 'Hello garden', body: 'First words.' });
  assert.equal(draft.status, 'draft');
  const pub = b.add(pid, { kind: 'post', title: 'We launched', body: 'It is **live**.\n\nMore soon.', publish: true });
  assert.equal(pub.date, '2026-11-30');
  const page = b.add(pid, { kind: 'page', title: 'About', body: 'Our own about.', publish: true });
  assert.equal(page.slug, 'about-page', 'a page never takes a name the site uses');
  assert.equal(siteSlug('Café Ünïcode!'), 'cafe-unicode');
  assert.throws(() => b.publish(pid, b.add(pid, { kind: 'page', title: 'Empty' }).id, true), /Write something/);
  const r = buildSite(app, pid);
  for (const f of ['index.html', 'about.html', 'roadmap.html', 'about-page.html', 'blog.html', 'blog/we-launched.html', 'feed.xml']) assert.ok(r.files.includes(f), f);
  assert.ok(!r.files.some((f) => f.includes('hello-garden')), 'a draft is not on the site');
  const about = readFileSync(join(r.dir, 'about.html'), 'utf8');
  assert.match(about, /Selling seeds/);
  assert.match(readFileSync(join(r.dir, 'roadmap.html'), 'utf8'), /Watering reminders/);
  assert.match(readFileSync(join(r.dir, 'blog/we-launched.html'), 'utf8'), /<strong>live<\/strong>/);
  assert.match(readFileSync(join(r.dir, 'feed.xml'), 'utf8'), /<entry><title>We launched<\/title>/);
  assert.match(readFileSync(join(r.dir, 'index.html'), 'utf8'), /href="blog.html">Blog/);
  // Pages from the brief off: no About/Roadmap.
  b.setBriefPages(pid, false);
  const r2 = buildSite(app, pid);
  assert.ok(!r2.files.includes('about.html') && !r2.files.includes('roadmap.html'));
  // Routes: list, edit, publish, remove.
  const add = await s.call(`/project-ease/${pid}/site/items`, { method: 'POST', body: { kind: 'post', title: 'Tips <b>', body: 'x' } });
  assert.equal(add.status, 201);
  const iid = (add.json.item as { id: number }).id;
  assert.equal((await s.call(`/project-ease/${pid}/site/items/${iid}/publish`, { method: 'POST', body: {} })).json.item && 200, 200);
  assert.equal(((await s.call(`/project-ease/${pid}/site/items/${iid}`, { method: 'PATCH', body: { title: 'Tips' } })).json.item as { slug: string }).slug, 'tips');
  assert.equal((await s.call(`/project-ease/${pid}/site/items/${iid}`, { method: 'DELETE' })).status, 200);
  const st = await s.call(`/project-ease/${pid}/site`);
  assert.equal(st.json.briefPages, false);
  assert.equal(st.json.hosted, null);
});

test('hosting on this server: the card first, Deny publishes nothing, Allow serves /ws/, down needs no OK', async (t) => {
  const s = await routeServer(t);
  const pid = s.app.planner!.projectId('Alex Garden Planner')!;
  assert.equal((await s.call(`/project-ease/${pid}/site/host`, { method: 'POST', body: {} })).status, 409, 'no site yet');
  blogFor(s.app).add(pid, { kind: 'post', title: 'Hello', body: 'Hi there.', publish: true });
  await s.call(`/project-ease/${pid}/site`, { method: 'POST', body: {} });
  const ask = await s.call(`/project-ease/${pid}/site/host`, { method: 'POST', body: {} });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.approvalId);
  assert.match(String(ask.json.url), /\/ws\/alex-garden-planner\/$/);
  assert.equal(hostedSite(s.app, pid), undefined, 'nothing before the OK');
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner/`)).status, 404);
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: false } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(hostedSite(s.app, pid), undefined, 'Deny: nothing published');
  const ask2 = await s.call(`/project-ease/${pid}/site/host`, { method: 'POST', body: {} });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => hostedSite(s.app, pid));
  const home = await fetch(`${s.base}/ws/alex-garden-planner/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.doesNotMatch(home.headers.get('content-security-policy') ?? '', /script-src/);
  assert.match(await home.text(), /Alex Garden Planner/);
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner/blog/hello.html`)).status, 200);
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner`, { redirect: 'manual' })).status, 308);
  for (const p of ['../../settings.json', '..\store.db', 'docs/../../x']) assert.equal(hostedFile(s.app, 'alex-garden-planner', p), undefined, p);
  for (const bad of ['/ws/alex-garden-planner/.made-by-project-site.json', '/ws/nope/']) assert.equal((await fetch(`${s.base}${bad}`)).status, 404, bad);
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner/`, { method: 'POST' })).status, 405);
  // Later edits stay private until published again.
  blogFor(s.app).add(pid, { kind: 'post', title: 'Second', body: 'Not yet.', publish: true });
  await s.call(`/project-ease/${pid}/site`, { method: 'POST', body: {} });
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner/blog/second.html`)).status, 404);
  const down = await s.call(`/project-ease/${pid}/site/host`, { method: 'DELETE' });
  assert.equal(down.json.stopped, true);
  assert.equal((await fetch(`${s.base}/ws/alex-garden-planner/`)).status, 404);
});

test('a member and the demo are refused; /ws/ answers nothing in a member space', async (t) => {
  for (const mode of ['member', 'demo'] as const) {
    const s = await routeServer(t, { mode });
    const r = await s.call('/project-ease/1/site/host', { method: 'POST', body: {} });
    assert.equal(r.status, 403, mode);
    assert.equal((await fetch(`${s.base}/ws/anything/`)).status, 404, mode);
  }
});

test('her tools: project_blog writes, project_site_host asks first', async (t) => {
  const s = await routeServer(t);
  const pid = s.app.planner!.projectId('Alex Garden Planner')!;
  const tools = new Map(createProjectEaseTools(() => s.app).map((x) => [x.spec.name, x]));
  assert.equal(tools.get('project_blog')!.defaultPermission, 'auto');
  assert.equal(tools.get('project_site_host')!.defaultPermission, 'ask');
  const ctx = { signal: new AbortController().signal } as never;
  const out = await tools.get('project_blog')!.run({ action: 'add', project: String(pid), kind: 'post', title: 'Spring', body: 'Plant peas.', publish: true }, ctx);
  assert.match(out, /Added the post “Spring”/);
  assert.match(await tools.get('project_blog')!.run({ action: 'list', project: String(pid) }, ctx), /post “Spring” \(published/);
  await assert.rejects(() => tools.get('project_site_host')!.prepare!({ project: String(pid) }, ctx), /Make the website first/);
  buildSite(s.app, pid);
  assert.match(await tools.get('project_site_host')!.run({ project: String(pid) }, ctx), /\/ws\/alex-garden-planner\//);
  assert.match(await tools.get('project_site_host')!.run({ project: String(pid), stop: true }, ctx), /Took the website/);
});
