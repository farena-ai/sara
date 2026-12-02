// T207 B item 4: package upkeep (src/shipping/packages.ts). The package managers' output is read
// from saved samples through a stand-in runner (no npm, pip or cargo runs, no network); git runs for
// real in the test project. "Update on a branch and run the tests" waits for the owner's OK.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shipDeps, ShipError, shippingConversation, type ShellResult } from '../src/shipping/common.ts';
import { checkPackages, jsonFrom, managersOf, mergeItems, packagesDue, parseCargoAudit, parseNpmAudit, parseNpmOutdated, parsePipAudit, parsePipOutdated, testCommand, updatePackages, WEEK_MS } from '../src/shipping/packages.ts';
import { shipStore } from '../src/shipping/store.ts';
import { resetShippingTick, shippingTick } from '../src/shipping/tick.ts';
import { gitIn, rig, shipNotices, type Rig } from './t207b-rig.ts';

const NPM_OUTDATED = `npm warn config production Use \`--omit=dev\` instead.
{
  "express": { "current": "4.18.2", "wanted": "4.21.2", "latest": "5.1.0", "dependent": "shop", "location": "node_modules/express" },
  "left-pad": { "current": "1.1.0", "wanted": "1.3.0", "latest": "1.3.0" }
}`;
const NPM_AUDIT = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    express: { name: 'express', severity: 'high', via: [{ source: 1, title: 'Open redirect in express', url: 'https://github.com/advisories/GHSA-x', severity: 'high' }], range: '<4.19.2' },
    'path-to-regexp': { name: 'path-to-regexp', severity: 'critical', via: [{ title: 'ReDoS in path-to-regexp', url: 'https://github.com/advisories/GHSA-y', severity: 'critical' }] },
    body: { name: 'body', severity: 'moderate', via: ['qs'] },
  },
  metadata: { vulnerabilities: { total: 3 } },
});

/** A stand-in for the package managers: answers by command, records each, and can change files (an update). */
function fakeManagers(s: Rig, o: { onUpdate?: () => void; testCode?: number } = {}) {
  const ran: string[] = [];
  const real = shipDeps.run;
  shipDeps.run = async (app, dir, command, opts): Promise<ShellResult> => {
    if (command.startsWith('git ')) return real(app, dir, command, opts);
    ran.push(command);
    if (command.startsWith('npm outdated')) return { code: 1, output: NPM_OUTDATED };
    if (command.startsWith('npm audit --json')) return { code: 1, output: NPM_AUDIT };
    if (command === 'npm update' || command === 'npm audit fix') {
      o.onUpdate?.();
      return { code: 0, output: 'changed 2 packages' };
    }
    if (command === 'npm test') return { code: o.testCode ?? 0, output: o.testCode ? 'not ok 1 cart total' : 'ok 1 cart total' };
    return { code: 0, output: '' };
  };
  shipDeps.has = () => false;
  return ran;
}

test('T207b packages: the package managers’ JSON is read whatever they print around it', () => {
  assert.deepEqual(jsonFrom('warn: x\n[{"a":1}]\ntrailing ] text'), [{ a: 1 }]);
  assert.equal(jsonFrom('nothing here'), undefined);
  const out = parseNpmOutdated(NPM_OUTDATED);
  assert.deepEqual(out.map((i) => [i.name, i.current, i.latest]), [['express', '4.18.2', '5.1.0'], ['left-pad', '1.1.0', '1.3.0']]);
  const audit = parseNpmAudit(NPM_AUDIT);
  assert.equal(audit.find((i) => i.name === 'express')?.severity, 'high');
  assert.equal(audit.find((i) => i.name === 'express')?.url, 'https://github.com/advisories/GHSA-x');
  assert.match(String(audit.find((i) => i.name === 'body')?.advisory), /Through qs/);
  // npm 6's shape.
  assert.deepEqual(parseNpmAudit(JSON.stringify({ advisories: { 1: { module_name: 'lodash', severity: 'low', title: 'Proto pollution', url: 'u', findings: [{ version: '4.17.1' }] } } })).map((i) => [i.name, i.severity, i.current]), [['lodash', 'low', '4.17.1']]);
  assert.deepEqual(parsePipOutdated('[{"name":"requests","version":"2.25.0","latest_version":"2.32.3","latest_filetype":"wheel"}]').map((i) => [i.manager, i.name, i.latest]), [['pip', 'requests', '2.32.3']]);
  const pa = parsePipAudit(JSON.stringify({ dependencies: [{ name: 'jinja2', version: '3.1.2', vulns: [{ id: 'PYSEC-2024-1', fix_versions: ['3.1.3'] }] }, { name: 'ok', version: '1', vulns: [] }] }));
  assert.deepEqual(pa.map((i) => [i.name, i.wanted, i.advisory]), [['jinja2', '3.1.3', 'PYSEC-2024-1']]);
  const ca = parseCargoAudit(JSON.stringify({ vulnerabilities: { list: [{ advisory: { id: 'RUSTSEC-2024-0001', title: 'Use after free' }, package: { name: 'smallvec', version: '1.6.0' }, versions: { patched: ['>=1.6.1'] } }] } }));
  assert.deepEqual(ca.map((i) => [i.name, i.current, i.url]), [['smallvec', '1.6.0', 'https://rustsec.org/advisories/RUSTSEC-2024-0001']]);
  // One row per package, the worst first.
  const merged = mergeItems([out, audit]);
  assert.deepEqual(merged.map((i) => i.name), ['path-to-regexp', 'express', 'body', 'left-pad']);
  assert.equal(merged[1].latest, '5.1.0');
  assert.equal(merged[1].severity, 'high');
});

test('T207b packages: Check now runs only the read commands and keeps the report on the project', async (t) => {
  const s = await rig(t);
  const ran = fakeManagers(s);
  assert.deepEqual(managersOf(s.wsDir), ['npm']);
  const r = await s.api('POST', `/shipping/project/${s.ws}/packages/check`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(ran, ['npm outdated --json --long', 'npm audit --json']);
  assert.equal(r.json.report.outdated, 2);
  assert.equal(r.json.report.vulnerable, 3);
  assert.equal(r.json.report.items[0].severity, 'critical');
  const view = await s.api('GET', `/shipping/project/${s.ws}`);
  assert.equal(view.json.packages.latest.report.items.length, 4);
  assert.equal(view.json.packages.weekly, false);
  // No lockfile: npm audit is left out and the report says why.
  writeFileSync(join(s.wsDir, 'package-lock.json'), '');
  const { rmSync } = await import('node:fs');
  rmSync(join(s.wsDir, 'package-lock.json'));
  ran.length = 0;
  const r2 = await checkPackages(s.app, s.ws);
  assert.deepEqual(ran, ['npm outdated --json --long']);
  assert.match(r2.report.notes.join(' '), /no package-lock\.json/);
});

test('T207b packages: Update waits for the OK on a card; Deny runs nothing', async (t) => {
  const s = await rig(t);
  const ran = fakeManagers(s);
  const r = await s.api('POST', `/shipping/project/${s.ws}/packages/update`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.approvalId, 'the card is up');
  assert.equal(r.json.conversationId, shippingConversation(s.app, s.ws).id);
  assert.equal(r.json.run.status, 'waiting');
  assert.deepEqual(ran, [], 'nothing before the OK');
  s.decide(r.json.conversationId, false);
  const run = await s.until(() => {
    const x = shipStore(s.app).run(r.json.run.id)!;
    return x.status !== 'waiting' && x;
  });
  assert.equal(run.status, 'declined');
  assert.deepEqual(ran, []);
  assert.equal(gitIn(s.wsDir, 'branch', '--list', 'packages-update-*'), '');
});

test('T207b packages: Allow makes a branch, updates, runs the tests, commits there and goes back to the branch it was on', async (t) => {
  const s = await rig(t);
  const ran = fakeManagers(s, { onUpdate: () => writeFileSync(join(s.wsDir, 'package-lock.json'), '{"lockfileVersion": 3, "packages": {"node_modules/express": {"version": "4.21.2"}}}\n') });
  await s.api('POST', `/shipping/project/${s.ws}/packages/check`, {});
  ran.length = 0;
  const r = await s.api('POST', `/shipping/project/${s.ws}/packages/update`, {});
  s.decide(r.json.conversationId, true);
  const run = await s.until(() => {
    const x = shipStore(s.app).run(r.json.run.id)!;
    return !['waiting', 'running'].includes(x.status) && x;
  });
  assert.equal(run.status, 'ok', run.title + run.output);
  assert.deepEqual(ran, ['npm update', 'npm audit fix', 'npm test'], 'audit fix because the last check found problems');
  assert.equal(run.data.testsPassed, true);
  assert.deepEqual(run.data.changed, ['package-lock.json']);
  const branch = String(run.data.branch);
  assert.match(branch, /^packages-update-20261202-1500$/);
  assert.equal(gitIn(s.wsDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'back on main');
  assert.match(gitIn(s.wsDir, 'log', '-1', '--format=%s', branch), /^Update packages \(npm update, npm audit fix\)/);
  assert.doesNotMatch(readFileSync(join(s.wsDir, 'package-lock.json'), 'utf8'), /4\.21\.2/, 'main is untouched');
  // The result is reported on the card's conversation.
  await s.until(() => s.app.store.messages(r.json.conversationId).some((m) => m.content.startsWith('job:') && m.content.includes('the tests pass')));
  // Failing tests: still committed on its branch, reported as failed.
  const ran2 = fakeManagers(s, { testCode: 1, onUpdate: () => writeFileSync(join(s.wsDir, 'package-lock.json'), '{"lockfileVersion": 3, "x": 2}\n') });
  s.clock.now = new Date(s.clock.now.getTime() + 60_000);
  const failed = await updatePackages(s.app, s.ws);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.data.testsPassed, false);
  assert.ok(ran2.includes('npm test'));
  assert.equal(gitIn(s.wsDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('T207b packages: uncommitted changes stop an update before anything runs', async (t) => {
  const s = await rig(t);
  const ran = fakeManagers(s);
  writeFileSync(join(s.wsDir, 'package.json'), '{"name":"shop","version":"1.0.0","dirty":true}\n');
  await assert.rejects(updatePackages(s.app, s.ws), (err: unknown) => err instanceof ShipError && err.status === 409 && /aren’t committed/.test(err.message));
  assert.deepEqual(ran, []);
  assert.equal(shipStore(s.app).runs(s.ws, ['update'])[0].status, 'failed');
  assert.equal(gitIn(s.wsDir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('T207b packages: the weekly check runs once a week when turned on, and tells only when something is found', async (t) => {
  const s = await rig(t);
  const ran = fakeManagers(s);
  assert.deepEqual(packagesDue(s.app, s.clock.now), []);
  assert.equal((await s.api('PUT', `/shipping/project/${s.ws}/packages`, { weekly: true })).json.weekly, true);
  assert.deepEqual(packagesDue(s.app, s.clock.now), ['shop']);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(ran.length, 2);
  const conv = shippingConversation(s.app, s.ws);
  const n = shipNotices(s.app, conv.id);
  assert.equal(n.length, 1);
  assert.match(n[0].text, /Weekly package check for shop: 2 out of date, 3 with known security problems \(2 high or critical\)/);
  s.clock.now = new Date(s.clock.now.getTime() + WEEK_MS - 3600_000);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(ran.length, 2, 'not again within the week');
  s.clock.now = new Date(s.clock.now.getTime() + 2 * 3600_000);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(ran.length, 4);
  // Nothing found: no notice.
  shipDeps.run = async () => ({ code: 0, output: '{}' });
  s.clock.now = new Date(s.clock.now.getTime() + WEEK_MS);
  resetShippingTick(s.app);
  await shippingTick(s.app, s.clock.now);
  assert.equal(shipNotices(s.app, conv.id).length, 2);
});

test('T207b packages: the project’s own checks are found from its files', async (t) => {
  const s = await rig(t);
  assert.equal(testCommand(s.wsDir), 'npm test');
  writeFileSync(join(s.wsDir, 'package.json'), JSON.stringify({ scripts: { check: 'tsc && node --test', test: 'node --test' } }));
  assert.equal(testCommand(s.wsDir), 'npm run check');
  writeFileSync(join(s.wsDir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.equal(testCommand(s.wsDir), undefined);
});
