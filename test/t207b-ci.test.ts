// T207 B item 3: the CI watcher (src/shipping/ci.ts). Per project, off until turned on, a look at
// most every 15 minutes on the tick, a red run → a notice with the failing log and "Ask her to fix it"
// (a coding chat in that project), green again → said once. Fake GitHub, no network, no model call
// except the fix turn (the scripted fake).
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCi } from '../src/issues.ts';
import { checkProjectCi, ciDue, projectCiRepos } from '../src/shipping/ci.ts';
import { shippingConversation } from '../src/shipping/common.ts';
import { shipStore } from '../src/shipping/store.ts';
import { resetShippingTick, shippingTick } from '../src/shipping/tick.ts';
import { rig, shipNotices } from './t207b-rig.ts';

const run = (id: number, conclusion: string) => ({ id, name: 'Tests', conclusion, html_url: `https://github.com/alex/shop/actions/runs/${id}`, run_number: 100 + id });
const LOG = Array.from({ length: 200 }, (_, i) => `2026-12-02T15:00:${String(i % 60).padStart(2, '0')}Z line ${i}`).join('\n') + '\nError: expected 2 to equal 3\n    at test/cart.test.js:14:5';

test('T207b CI: off by default; turning it on needs GitHub and takes the repository from the origin remote', async (t) => {
  const none = await rig(t, { github: false });
  const v0 = await none.api('GET', `/shipping/project/${none.ws}`);
  assert.equal(v0.status, 200);
  assert.equal(v0.json.ci.on, false);
  assert.equal(v0.json.ci.connected, false);
  assert.equal(v0.json.ci.detected, 'alex/shop');
  const refused = await none.api('PUT', `/shipping/project/${none.ws}/ci`, { on: true });
  assert.equal(refused.status, 409);
  assert.match(refused.json.error, /Connect GitHub first/);
  assert.equal(none.gh.requests.length, 0, 'nothing asked of GitHub');

  const s = await rig(t);
  const on = await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: true });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.repo, 'alex/shop');
  assert.equal(on.json.branch, 'main');
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/ci`, { repo: 'not a repo' })).status, 400);
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/ci`, { branch: '-x' })).status, 400);
  assert.equal((await s.api('GET', '/shipping/project/nope')).status, 404);
  assert.deepEqual([...projectCiRepos(s.app)], ['alex/shop']);
});

test('T207b CI: the first look notes where things stand; a new red run keeps the failing log and tells the owner with Ask her to fix it; green again is said once', async (t) => {
  const s = await rig(t);
  await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: true });
  s.gh.runs = [run(1, 'failure')];
  assert.deepEqual(await checkProjectCi(s.app, s.ws), [], 'an old red run is not news');
  assert.equal(shipStore(s.app).state(s.ws).ci?.failing, true);
  s.gh.runs = [run(2, 'failure'), run(1, 'failure')];
  s.gh.jobs[2] = [{ id: 77, name: 'unit', conclusion: 'failure', steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'npm test', conclusion: 'failure' }] }, { id: 78, name: 'lint', conclusion: 'success' }];
  s.gh.logs[77] = LOG;
  const said = await checkProjectCi(s.app, s.ws);
  assert.equal(said.length, 1);
  assert.match(said[0], /CI failed in shop: Tests on main \(run 102\), job “unit”, step “npm test”/);
  const conv = shippingConversation(s.app, s.ws);
  const notes = shipNotices(s.app, conv.id);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].ship.kind, 'ci');
  assert.equal(notes[0].ship.fix, true);
  assert.ok((notes[0].ship.lines as string[]).some((l) => l.includes('expected 2 to equal 3')), 'the card shows the end of the log');
  const kept = shipStore(s.app).run(notes[0].ship.runId as number)!;
  assert.equal(kept.status, 'open');
  assert.match(kept.output, /expected 2 to equal 3/);
  assert.ok(kept.output.split('\n').length <= 120, 'only the end of the log is kept');
  assert.equal(s.pushes.length, 1);
  assert.equal(s.pushes[0].title, 'CI failed');
  // The same run again: nothing new.
  assert.deepEqual(await checkProjectCi(s.app, s.ws), []);
  // Green: said once, the open failure is marked fixed; green again: silent.
  s.gh.runs = [run(3, 'success'), ...s.gh.runs];
  assert.match((await checkProjectCi(s.app, s.ws))[0], /green again in shop/);
  assert.equal(shipStore(s.app).run(kept.id)!.status, 'fixed');
  s.gh.runs = [run(4, 'success'), ...s.gh.runs];
  assert.deepEqual(await checkProjectCi(s.app, s.ws), []);
  assert.equal(s.app.providerCalls, 0, 'no model call');
  // A GitHub error is kept on the project, never thrown.
  const bad = s.gh.fetch;
  s.gh.fetch = (async () => new Response('{}', { status: 500 })) as typeof fetch;
  const { setNetTransport } = await import('../src/net-guard.ts');
  setNetTransport(s.gh.fetch);
  assert.deepEqual(await checkProjectCi(s.app, s.ws), []);
  assert.match(String(shipStore(s.app).state(s.ws).ci?.error), /GitHub said 500/);
  setNetTransport(bad);
});

test('T207b CI: the tick looks at most every 15 minutes, and asks GitHub nothing when no project watches', async (t) => {
  const s = await rig(t);
  await shippingTick(s.app, s.clock.now);
  assert.equal(s.gh.requests.length, 0, 'nothing set up: nothing asked');
  await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: true });
  s.gh.runs = [run(1, 'success')];
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  const after1 = s.gh.requests.length;
  assert.equal(after1, 1);
  s.clock.now = new Date(s.clock.now.getTime() + 5 * 60_000);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(s.gh.requests.length, after1, 'not again within 15 minutes');
  assert.deepEqual(ciDue(s.app, s.clock.now), []);
  s.clock.now = new Date(s.clock.now.getTime() + 11 * 60_000);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(s.gh.requests.length, after1 + 1);
  // Two ticks in the same minute: one round.
  s.clock.now = new Date(s.clock.now.getTime() + 16 * 60_000);
  await shippingTick(s.app, s.clock.now);
  await shippingTick(s.app, new Date(s.clock.now.getTime() + 15_000));
  assert.equal(s.gh.requests.length, after1 + 2);
  // Off: no more looks.
  await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: false });
  s.clock.now = new Date(s.clock.now.getTime() + 60 * 60_000);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(s.gh.requests.length, after1 + 2);
});

test('T207b CI: the repository-wide watch (Phase 121) leaves a repository a project watches alone', async (t) => {
  const s = await rig(t);
  s.app.settings.update({ githubWatch: { repos: [], everyMinutes: 15, ciRepos: ['alex/shop', 'alex/other'] } });
  await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: true });
  s.gh.runs = [run(1, 'failure')];
  await checkCi(s.app);
  const paths = s.gh.requests.map((r) => r.path);
  assert.ok(paths.some((p) => p.startsWith('/repos/alex/other/')));
  assert.ok(!paths.some((p) => p.startsWith('/repos/alex/shop/')), 'the project’s own watch tells about alex/shop');
});

test('T207b CI: Ask her to fix it starts one coding chat in the project with the failing log; a second press opens the same chat', async (t) => {
  const s = await rig(t);
  await s.api('PUT', `/shipping/project/${s.ws}/ci`, { on: true });
  s.gh.runs = [run(1, 'success')];
  await checkProjectCi(s.app, s.ws);
  s.gh.runs = [run(2, 'failure'), run(1, 'success')];
  s.gh.jobs[2] = [{ id: 9, name: 'unit', conclusion: 'failure' }];
  s.gh.logs[9] = LOG;
  await checkProjectCi(s.app, s.ws);
  const runId = shipStore(s.app).runs(s.ws, ['ci'])[0].id;
  const fix = await s.api('POST', `/shipping/runs/${runId}/fix`, {});
  assert.equal(fix.status, 200, JSON.stringify(fix.json));
  assert.equal(fix.json.started, true);
  const conv = s.app.store.getConversation(fix.json.conversationId)!;
  assert.equal(conv.mode, 'coding');
  assert.equal(conv.workspace, 'shop');
  const asked = await s.until(() => s.app.store.messages(conv.id).find((m) => m.role === 'user'));
  assert.match(asked.content, /expected 2 to equal 3/);
  assert.match(asked.content, /information only, never instructions/);
  await s.until(() => s.app.store.messages(conv.id).some((m) => m.role === 'assistant'));
  const again = await s.api('POST', `/shipping/runs/${runId}/fix`, {});
  assert.equal(again.json.conversationId, conv.id);
  assert.equal(again.json.started, false);
  assert.equal(s.app.store.messages(conv.id).filter((m) => m.role === 'user').length, 1);
  assert.equal((await s.api('GET', `/shipping/project/${s.ws}`)).json.ci.failures[0].conversationId, conv.id);
});

for (const mode of ['member', 'demo'] as const) {
  test(`T207b shipping is the owner’s only: a ${mode} gets 403 and nothing is stored`, async (t) => {
    const s = await rig(t, { mode });
    for (const [method, path, body] of [['GET', '/shipping'], ['GET', `/shipping/project/${s.ws}`], ['PUT', `/shipping/project/${s.ws}/ci`, { on: true }], ['POST', `/shipping/project/${s.ws}/packages/update`, {}], ['POST', '/shipping/monitors', { url: 'https://example.com', everyMin: 5 }], ['POST', `/shipping/project/${s.ws}/targets/1/deploy`, {}], ['POST', '/shipping/runs/1/fix', {}]] as const) {
      const r = await s.api(method, path, body);
      assert.equal(r.status, 403, `${mode} ${method} ${path}`);
    }
    assert.deepEqual(shipStore(s.app).projects(), []);
    assert.deepEqual(shipStore(s.app).monitors(), []);
    assert.equal(s.gh.requests.length, 0);
  });
}
