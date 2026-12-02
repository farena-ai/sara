// T207 B item 5: the release helper (src/shipping/release.ts). Real git in the test project; its
// origin names github.com/alex/shop but pushes go to a local bare repository; the GitHub release is
// made on the fake GitHub. Publishing waits for the owner's OK.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ShipError } from '../src/shipping/common.ts';
import { addToChangelog, bumpVersion, draftNotes, makeRelease, versionFile } from '../src/shipping/release.ts';
import { shipStore } from '../src/shipping/store.ts';
import { gitIn, rig, type Rig } from './t207b-rig.ts';

function commit(s: Rig, file: string, text: string, msg: string) {
  writeFileSync(join(s.wsDir, file), text);
  gitIn(s.wsDir, 'add', '-A');
  gitIn(s.wsDir, 'commit', '-q', '-m', msg);
}

test('T207b release: versions, notes from commit subjects and the changelog section', () => {
  assert.equal(bumpVersion('1.2.3', 'patch'), '1.2.4');
  assert.equal(bumpVersion('1.2.3', 'minor'), '1.3.0');
  assert.equal(bumpVersion('1.2.3-beta.1', 'major'), '2.0.0');
  assert.throws(() => bumpVersion('one', 'patch'), ShipError);
  const notes = draftNotes(['feat(cart): add a coupon field', 'fix: totals round to cents', 'Add dark mode', 'Release v1.0.0', 'refactor: split the cart module', 'Merge branch x', 'fix: totals round to cents']);
  assert.equal(notes, '### New\n- Add a coupon field\n- Add dark mode\n\n### Fixed\n- Totals round to cents\n\n### Changed\n- Split the cart module');
  assert.equal(addToChangelog('', '1.0.1', '2026-12-02', '- A'), '# Changelog\n\n## 1.0.1 (2026-12-02)\n\n- A\n\n');
  assert.equal(addToChangelog('# Changelog\n\n## 1.0.0 (2026-11-01)\n\n- First\n', '1.0.1', '2026-12-02', '- A'), '# Changelog\n\n## 1.0.1 (2026-12-02)\n\n- A\n\n## 1.0.0 (2026-11-01)\n\n- First\n');
  // An "Unreleased" section stays on top, emptied; its lines are in the notes.
  assert.equal(addToChangelog('# Changelog\n\n## Unreleased\n\n- Pending thing\n\n## 1.0.0\n\n- First\n', '1.0.1', '2026-12-02', '- A'), '# Changelog\n\n## Unreleased\n\n## 1.0.1 (2026-12-02)\n\n- A\n\n## 1.0.0\n\n- First\n');
});

test('T207b release: the draft has the next version from the recipe, the commits since the last tag and drafted notes', async (t) => {
  const s = await rig(t);
  commit(s, 'cart.js', 'export const total = 1;\n', 'feat: a cart');
  commit(s, 'cart.js', 'export const total = 2;\n', 'fix: cart total');
  const d = await s.api('GET', `/shipping/project/${s.ws}/release`);
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(d.json.current, '1.0.0');
  assert.equal(d.json.next, '1.0.1');
  assert.equal(d.json.tag, 'v1.0.1');
  assert.equal(d.json.lastTag, 'v1.0.0');
  assert.deepEqual(d.json.commits.map((c: { subject: string }) => c.subject), ['fix: cart total', 'feat: a cart']);
  assert.match(d.json.notes, /### New\n- A cart/);
  assert.equal(d.json.repo, 'alex/shop');
  assert.equal((await s.api('GET', `/shipping/project/${s.ws}/release?bump=minor`)).json.next, '1.1.0');
  // The recipe is saved per project and checked.
  const put = await s.api('PUT', `/shipping/project/${s.ws}/release`, { bump: 'minor', tagPrefix: 'release-', githubRelease: true });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json.recipe, { bump: 'minor', changelog: 'CHANGELOG.md', tagPrefix: 'release-', push: true, githubRelease: true });
  assert.equal((await s.api('GET', `/shipping/project/${s.ws}/release`)).json.tag, 'release-1.1.0');
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/release`, { bump: 'huge' })).status, 400);
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/release`, { changelog: '../outside.md' })).status, 400);
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/release`, { tagPrefix: 'a b' })).status, 400);
});

test('T207b release: Make writes the version and the changelog, commits and tags here, and pushes nothing', async (t) => {
  const s = await rig(t);
  commit(s, 'cart.js', 'x\n', 'feat: a cart');
  const made = await s.api('POST', `/shipping/project/${s.ws}/release`, { notes: '### New\n- A cart' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(made.json.run.status, 'ok');
  assert.equal(JSON.parse(readFileSync(join(s.wsDir, 'package.json'), 'utf8')).version, '1.0.1');
  assert.match(readFileSync(join(s.wsDir, 'CHANGELOG.md'), 'utf8'), /^# Changelog\n\n## 1\.0\.1 \(2026-12-02\)\n\n### New\n- A cart/);
  assert.equal(gitIn(s.wsDir, 'log', '-1', '--format=%s'), 'Release v1.0.1');
  assert.equal(gitIn(s.wsDir, 'describe', '--tags', '--abbrev=0'), 'v1.0.1');
  assert.equal(gitIn(s.dir, '--git-dir', s.bare, 'tag', '--list'), '', 'nothing pushed');
  assert.equal(s.gh.requests.length, 0);
  // The same tag again is refused; so is a project with uncommitted changes.
  await assert.rejects(makeRelease(s.app, s.ws, { version: '1.0.1' }), /already exists/);
  writeFileSync(join(s.wsDir, 'cart.js'), 'changed\n');
  await assert.rejects(makeRelease(s.app, s.ws, {}), /aren’t committed/);
  assert.equal(versionFile(s.wsDir)?.version, '1.0.1');
});

test('T207b release: Publish waits for the OK; Deny pushes nothing; Allow pushes the branch and the tag and makes the GitHub release', async (t) => {
  const s = await rig(t);
  await s.api('PUT', `/shipping/project/${s.ws}/release`, { githubRelease: true });
  commit(s, 'cart.js', 'x\n', 'feat: a cart');
  const made = (await s.api('POST', `/shipping/project/${s.ws}/release`, {})).json.run;
  const no = await s.api('POST', `/shipping/project/${s.ws}/release/${made.id}/publish`, {});
  assert.equal(no.status, 200, JSON.stringify(no.json));
  assert.ok(no.json.approvalId);
  s.decide(no.json.conversationId, false);
  await s.until(() => shipStore(s.app).run(no.json.run.id)!.status === 'declined');
  assert.equal(gitIn(s.dir, '--git-dir', s.bare, 'tag', '--list'), '');
  assert.equal(s.gh.releases.length, 0);

  const yes = await s.api('POST', `/shipping/project/${s.ws}/release/${made.id}/publish`, {});
  s.decide(yes.json.conversationId, true);
  const run = await s.until(() => {
    const x = shipStore(s.app).run(yes.json.run.id)!;
    return !['waiting', 'running'].includes(x.status) && x;
  });
  assert.equal(run.status, 'ok', run.title + run.output);
  assert.equal(gitIn(s.dir, '--git-dir', s.bare, 'tag', '--list'), 'v1.0.1');
  assert.equal(gitIn(s.dir, '--git-dir', s.bare, 'log', '-1', '--format=%s', 'main'), 'Release v1.0.1');
  assert.equal(s.gh.releases.length, 1);
  assert.equal(s.gh.releases[0].tag_name, 'v1.0.1');
  assert.match(s.gh.releases[0].body, /A cart/);
  assert.equal(run.data.url, 'https://github.com/alex/shop/releases/tag/v1.0.1');
  assert.equal(shipStore(s.app).run(made.id)!.data.published, true);
  assert.doesNotMatch(run.output, /ghp_testtoken/, 'the token never shows');
  // A release that wasn't made here can't be published.
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/release/999/publish`, {})).status, 404);
});
