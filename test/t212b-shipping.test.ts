// T212 B (C5, C6, C13): re-run the failed jobs of a red CI run (only after the card, with the owner's
// GitHub token), "watch this PR until green", NuGet next to npm with changelog notes on upgrade
// branches, and the security check before a release (secret scan, semgrep when installed, SBOM in
// CycloneDX). A fake GitHub behind net-guard and a stand-in command runner: nothing reaches GitHub,
// nothing installs, semgrep and dotnet never really run. Household members get 403. Invented owner: Alex.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setNetTransport } from '../src/net-guard.ts';
import { shipDeps, shippingConversation, type ShellResult } from '../src/shipping/common.ts';
import { cappedCommand } from '../src/shipping/limits.ts';
import { addToChangelog, cargoLockVersions, checkPackages, diffVersions, npmLockVersions, parseDotnetOutdated, parseDotnetVulnerable, updatePackages, upgradeNotes } from '../src/shipping/packages.ts';
import { checkPrWatch, prWatchesDue } from '../src/shipping/prwatch.ts';
import { makeSbom, purl, sbomComponents } from '../src/shipping/sbom.ts';
import { parseSemgrep, scanSecretsIn, SEMGREP_COMMAND, verdictOf } from '../src/shipping/scan.ts';
import { shipStore } from '../src/shipping/store.ts';
import { createShippingTools } from '../src/shipping/tools.ts';
import { gitIn, rig, shipNotices, type Rig } from './t207b-rig.ts';

const SHA = 'a'.repeat(40);

/** More of GitHub: one pull request (#12), its head's check runs, and re-run requests. */
function moreGitHub(s: Rig) {
  const g = { pr: { state: 'open', merged: false, title: 'Faster cart', head: { sha: SHA } } as Record<string, unknown>, checks: [] as { name: string; status: string; conclusion: string | null }[], reruns: [] as string[], rerunStatus: 201 };
  setNetTransport((async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(u instanceof Request ? u.url : u));
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (url.hostname === 'api.github.com') {
      if (url.pathname === '/repos/alex/shop/pulls/12') return json(g.pr);
      if (url.pathname === `/repos/alex/shop/commits/${SHA}/check-runs`) return json({ check_runs: g.checks });
      const m = /^\/repos\/alex\/shop\/actions\/runs\/(\d+)\/rerun-failed-jobs$/.exec(url.pathname);
      if (m && init?.method === 'POST') {
        g.reruns.push(m[1]);
        return new Response(null, { status: g.rerunStatus });
      }
    }
    return s.gh.fetch(u as string, init);
  }) as typeof fetch);
  return g;
}

/** A red run #31 with its failing job and log in the fake GitHub. */
function redRun(s: Rig) {
  s.gh.runs = [{ id: 31, name: 'Tests', conclusion: 'failure', html_url: 'https://github.com/alex/shop/actions/runs/31', run_number: 7 }];
  s.gh.jobs[31] = [{ id: 310, name: 'test', conclusion: 'failure', steps: [{ name: 'npm test', conclusion: 'failure' }] }];
  s.gh.logs[310] = 'not ok 1 cart total\n# fail 1\n';
}

const finished = (s: Rig, id: number) => s.until(() => {
  const r = shipStore(s.app).run(id)!;
  return !['waiting', 'running'].includes(r.status) && r;
});

test('t212b PR watch: red says so once per head with the log, Fix and Re-run; green ends it; closed ends it', async (t) => {
  const s = await rig(t);
  const g = moreGitHub(s);
  redRun(s);
  g.checks = [{ name: 'test', status: 'in_progress', conclusion: null }];
  const r = await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: 'alex/shop#12' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const w = r.json.watch;
  assert.equal(w.repo, 'alex/shop');
  assert.equal(w.number, 12);
  assert.equal(w.state, 'pending');
  assert.match(w.title, /alex\/shop#12: Faster cart/);
  // The same pull request again: the same watch.
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: 'https://github.com/alex/shop/pull/12' })).json.watch.id, w.id);
  const run = () => shipStore(s.app).run(w.id)!;
  // Due only after 5 minutes.
  assert.equal(prWatchesDue(s.app, s.clock.now).length, 0);
  s.clock.now = new Date(s.clock.now.getTime() + 5 * 60_000);
  assert.equal(prWatchesDue(s.app, s.clock.now).length, 1);
  // Red: one notice with the log, Fix and Re-run, and a kept CI failure.
  g.checks = [{ name: 'test', status: 'completed', conclusion: 'failure' }, { name: 'lint', status: 'completed', conclusion: 'success' }];
  const said = await checkPrWatch(s.app, run());
  assert.match(said[0], /Checks failed on alex\/shop#12: test; job “test”, step “npm test”/);
  const conv = shippingConversation(s.app, s.ws).id;
  const red = shipNotices(s.app, conv).at(-1)!;
  assert.equal(red.ship.kind, 'ci');
  assert.equal(red.ship.fix, true);
  assert.equal(red.ship.rerun, true);
  const ci = shipStore(s.app).run(Number(red.ship.runId))!;
  assert.equal(ci.kind, 'ci');
  assert.match(ci.output, /not ok 1 cart total/);
  assert.equal(s.pushes.length > 0, true);
  // The same head again: quiet.
  assert.deepEqual(await checkPrWatch(s.app, run()), []);
  assert.equal(run().data.state, 'red');
  // Fixed and pushed, all green: one notice and the watch ends.
  g.checks = [{ name: 'test', status: 'completed', conclusion: 'success' }, { name: 'lint', status: 'completed', conclusion: 'skipped' }];
  assert.match((await checkPrWatch(s.app, run()))[0], /alex\/shop#12 is green: all 2 checks passed/);
  assert.equal(run().status, 'ok');
  assert.equal((await s.api('GET', `/shipping/project/${s.ws}`)).json.prWatches[0].state, 'green');
  // Another watch, then the pull request is merged: it ends and says so.
  g.pr = { ...g.pr, state: 'open' };
  g.checks = [{ name: 'test', status: 'queued', conclusion: null }];
  const w2 = (await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: '12' })).json.watch;
  assert.notEqual(w2.id, w.id);
  g.pr = { ...g.pr, state: 'closed', merged: true };
  assert.match((await checkPrWatch(s.app, shipStore(s.app).run(w2.id)!))[0], /was merged, so I stopped watching it/);
  // Stop by hand; a closed pull request is not watched.
  g.pr = { ...g.pr, state: 'open', merged: false };
  const w3 = (await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: '12' })).json.watch;
  assert.equal((await s.api('DELETE', `/shipping/project/${s.ws}/prwatch/${w3.id}`)).json.watch.state, 'ended');
  g.pr = { ...g.pr, state: 'closed' };
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: '12' })).status, 409);
  assert.equal((await s.api('POST', `/shipping/project/${s.ws}/prwatch`, { pr: 'which one' })).status, 400);
  assert.equal(g.reruns.length, 0, 'watching never re-runs anything by itself');
});

test('t212b re-run: nothing happens before the card; Allow asks GitHub once; Deny leaves it', async (t) => {
  const s = await rig(t);
  const g = moreGitHub(s);
  redRun(s);
  const ci = shipStore(s.app).addRun({ workspace: s.ws, kind: 'ci', ref: '31', status: 'open', title: 'Tests failed on main (run 7)', output: 'not ok', data: { repo: 'alex/shop', branch: 'main', number: 7 } });
  const r = await s.api('POST', `/shipping/runs/${ci.id}/rerun`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.approvalId, 'a card');
  assert.equal(r.json.run.status, 'waiting');
  assert.equal(g.reruns.length, 0, 'nothing on GitHub before the OK');
  s.decide(r.json.conversationId, true);
  const done = await finished(s, r.json.run.id);
  assert.equal(done.status, 'ok', done.title);
  assert.match(done.title, /Asked GitHub to re-run the failed jobs of run 7 in alex\/shop/);
  assert.deepEqual(g.reruns, ['31']);
  assert.ok(shipStore(s.app).run(ci.id)!.data.rerunAt);
  // Declined: nothing asked.
  const r2 = await s.api('POST', `/shipping/runs/${ci.id}/rerun`, {});
  s.decide(r2.json.conversationId, false);
  const no = await finished(s, r2.json.run.id);
  assert.equal(no.status, 'declined');
  assert.deepEqual(g.reruns, ['31']);
  // GitHub refuses: said plainly.
  g.rerunStatus = 403;
  const r3 = await s.api('POST', `/shipping/runs/${ci.id}/rerun`, {});
  s.decide(r3.json.conversationId, true);
  const bad = await finished(s, r3.json.run.id);
  assert.equal(bad.status, 'failed');
  assert.match(bad.title, /Re-running didn't work: GitHub said 403/);
  // Only a CI failure can be re-run.
  const other = shipStore(s.app).addRun({ workspace: s.ws, kind: 'deploy', status: 'ok', title: 'x' });
  assert.equal((await s.api('POST', `/shipping/runs/${other.id}/rerun`, {})).status, 404);
});

test('t212b shipping: household members cannot watch, re-run, scan or download the SBOM', async (t) => {
  const s = await rig(t, { mode: 'member' });
  for (const [m, p] of [['POST', `/shipping/project/${s.ws}/prwatch`], ['POST', '/shipping/runs/1/rerun'], ['POST', `/shipping/project/${s.ws}/scan`], ['GET', `/shipping/project/${s.ws}/scan`], ['GET', `/shipping/project/${s.ws}/sbom`]] as const) {
    assert.equal((await s.api(m, p, m === 'POST' ? {} : undefined)).status, 403, `${m} ${p}`);
  }
});

test('t212b NuGet: dotnet’s JSON lists read per project', () => {
  const outdated = JSON.stringify({ version: 1, projects: [{ path: 'C:/src/shop/Shop/Shop.csproj', frameworks: [{ framework: 'net8.0', topLevelPackages: [{ id: 'Newtonsoft.Json', requestedVersion: '12.0.1', resolvedVersion: '12.0.1', latestVersion: '13.0.3' }] }] }] });
  const out = parseDotnetOutdated(`Restore done.\n${outdated}`, 'C:/src/shop');
  assert.deepEqual(out.map((i) => [i.manager, i.name, i.current, i.latest, i.project]), [['nuget', 'Newtonsoft.Json', '12.0.1', '13.0.3', 'Shop/Shop.csproj']]);
  const vuln = JSON.stringify({ projects: [{ path: 'Shop.csproj', frameworks: [{ framework: 'net8.0', topLevelPackages: [{ id: 'System.Text.Encodings.Web', resolvedVersion: '4.5.0', vulnerabilities: [{ severity: 'Critical', advisoryurl: 'https://github.com/advisories/GHSA-ghhp-997w-qr28' }, { severity: 'Moderate', advisoryurl: 'https://github.com/advisories/GHSA-x' }] }, { id: 'Fine.Package', resolvedVersion: '1.0.0', vulnerabilities: [] }] }] }] });
  const v = parseDotnetVulnerable(vuln);
  assert.deepEqual(v.map((i) => [i.name, i.severity, i.advisory]), [['System.Text.Encodings.Web', 'critical', 'GHSA-ghhp-997w-qr28, GHSA-x']]);
  assert.deepEqual(parseDotnetOutdated('error: no projects'), []);
});

test('t212b changelog notes: what moved from which version to which, under ## Unreleased', () => {
  const before = npmLockVersions(JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/express': { version: '4.18.2' }, 'node_modules/left-pad': { version: '1.1.0' }, 'node_modules/express/node_modules/qs': { version: '6.0.0' } } }), new Set(['express', 'left-pad']));
  assert.deepEqual([...before], [['express', '4.18.2'], ['left-pad', '1.1.0']]);
  const after = new Map([['express', '5.1.0'], ['left-pad', '1.3.0']]);
  const changes = diffVersions('npm', before, after);
  assert.deepEqual(changes.map((c) => [c.name, c.from, c.to, c.major]), [['express', '4.18.2', '5.1.0', true], ['left-pad', '1.1.0', '1.3.0', false]]);
  const notes = upgradeNotes(changes);
  assert.match(notes, /^### Dependencies\n\n2 packages updated, 1 to a new major version\./);
  assert.match(notes, /- express \(npm\): 4\.18\.2 → 5\.1\.0 \(major: read its notes before merging\)\. \[Versions\]\(https:\/\/www\.npmjs\.com\/package\/express\?activeTab=versions\)/);
  assert.deepEqual([...cargoLockVersions('[[package]]\nname = "serde"\nversion = "1.0.200"\n\n[[package]]\nname = "tokio"\nversion = "1.38.0"\n')], [['serde', '1.0.200'], ['tokio', '1.38.0']]);
  assert.equal(addToChangelog('# Changes\n\n## Unreleased\n- Fixed: x\n\n## 1.0.0\n', 'N'), '# Changes\n\n## Unreleased\n\nN\n- Fixed: x\n\n## 1.0.0\n');
  assert.match(addToChangelog('# Changes\n\n## 1.0.0\n- First\n', 'N'), /# Changes\n\n## Unreleased\n\nN\n\n## 1\.0\.0/);
});

test('t212b upgrade branch: the changelog and the commit carry the notes; NuGet updates through dotnet add', async (t) => {
  const s = await rig(t);
  writeFileSync(join(s.wsDir, 'package.json'), `${JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { test: 'node --test' }, dependencies: { express: '^4.18.2' } }, null, 2)}\n`);
  writeFileSync(join(s.wsDir, 'package-lock.json'), '{"lockfileVersion": 3, "packages": {"node_modules/express": {"version": "4.18.2"}}}\n');
  writeFileSync(join(s.wsDir, 'CHANGELOG.md'), '# Changes\n\n## 1.0.0\n- First\n');
  writeFileSync(join(s.wsDir, 'Shop.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" Version="12.0.1" />\n  </ItemGroup>\n</Project>\n');
  gitIn(s.wsDir, 'add', '-A');
  gitIn(s.wsDir, 'commit', '-q', '-m', 'Dependencies');
  const ran: string[] = [];
  const real = shipDeps.run;
  shipDeps.has = (b) => b === 'dotnet';
  shipDeps.run = async (app, dir, command, o): Promise<ShellResult> => {
    if (command.startsWith('git ')) return real(app, dir, command, o);
    ran.push(command);
    if (command.startsWith('dotnet list package --outdated')) return { code: 0, output: JSON.stringify({ projects: [{ path: join(dir, 'Shop.csproj'), frameworks: [{ framework: 'net8.0', topLevelPackages: [{ id: 'Newtonsoft.Json', resolvedVersion: '12.0.1', latestVersion: '13.0.3' }] }] }] }) };
    if (command.startsWith('dotnet list package --vulnerable')) return { code: 0, output: '{"projects": []}' };
    if (command === 'npm update') {
      writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion": 3, "packages": {"node_modules/express": {"version": "4.21.2"}}}\n');
      return { code: 0, output: 'changed 1 package' };
    }
    if (command.startsWith('dotnet add')) {
      writeFileSync(join(dir, 'Shop.csproj'), readFileSync(join(dir, 'Shop.csproj'), 'utf8').replace('12.0.1', '13.0.3'));
      return { code: 0, output: 'info : PackageReference for package Newtonsoft.Json version 13.0.3 added' };
    }
    if (command === 'npm outdated --json' || command.startsWith('npm audit')) return { code: 0, output: '{}' };
    return { code: 0, output: '# pass 1\n' };
  };
  const { report } = await checkPackages(s.app, s.ws);
  assert.ok(ran.includes('dotnet list package --outdated --format json'), ran.join(' | '));
  const nuget = report.items.find((i) => i.manager === 'nuget')!;
  assert.deepEqual([nuget.name, nuget.current, nuget.latest, nuget.project], ['Newtonsoft.Json', '12.0.1', '13.0.3', 'Shop.csproj']);
  ran.length = 0;
  const done = await updatePackages(s.app, s.ws);
  assert.equal(done.status, 'ok', done.title + done.output);
  assert.ok(ran.some((c) => /^dotnet add .*Shop\.csproj.* package .*Newtonsoft\.Json.* --version .*13\.0\.3/.test(c)), ran.join(' | '));
  const changes = done.data.changes as { name: string; from: string; to: string }[];
  assert.deepEqual(changes.map((c) => `${c.name} ${c.from} ${c.to}`).sort(), ['Newtonsoft.Json 12.0.1 13.0.3', 'express 4.18.2 4.21.2']);
  const branch = String(done.data.branch);
  const log = gitIn(s.wsDir, 'show', `${branch}:CHANGELOG.md`);
  assert.match(log, /## Unreleased\n\n### Dependencies\n\n2 packages updated, 1 to a new major version\./);
  assert.match(log, /- express \(npm\): 4\.18\.2 → 4\.21\.2\./);
  assert.match(log, /- Newtonsoft\.Json \(nuget\): 12\.0\.1 → 13\.0\.3 \(major/);
  assert.match(gitIn(s.wsDir, 'log', '-1', '--format=%B', branch), /Update packages \(npm update, dotnet add package\)[\s\S]*### Dependencies/);
  assert.match(readFileSync(join(s.wsDir, 'CHANGELOG.md'), 'utf8').replace(/\r/g, ''), /^# Changes\n\n## 1\.0\.0/, 'main is untouched');
});

test('t212b secret scan: keys and passwords written into code, never examples; only a short preview', () => {
  const aws = ['AKIA', 'Z'.repeat(16)].join('');
  const gl = ['glpat', '-', 'x'.repeat(20)].join('');
  const hits = scanSecretsIn([
    { path: 'src/config.js', text: `const key = "${aws}";\nconst pw = { password: "${'h'.repeat(3)}unter2-real" };\n` },
    { path: 'deploy.sh', text: `TOKEN=${gl}\n` },
    { path: 'README.md', text: 'password: "your-password-here"\napi_key = "<your key>"\n' },
    { path: 'logo.bin', text: 'x\u0000y' },
  ]);
  assert.deepEqual(hits.filter((h) => h.rule !== 'secret-in-code').map((h) => [h.rule, h.file, h.line]), [['aws-key', 'src/config.js', 1], ['password-in-code', 'src/config.js', 2], ['gitlab-token', 'deploy.sh', 1]]);
  for (const h of hits) assert.ok(h.preview.length <= 5, 'never the whole value');
  assert.ok(!hits.some((h) => h.file === 'README.md'), 'examples are not secrets');
});

test('t212b semgrep, the verdict, the SBOM and the CPU cap', () => {
  const sg = parseSemgrep(`Scanning 12 files\n${JSON.stringify({ results: [{ check_id: 'javascript.express.security.audit.xss.direct-response-write', path: 'src/app.js', start: { line: 9 }, extra: { message: 'Detected  direct write\n of user input', severity: 'ERROR' } }, { check_id: 'x.y.weak-hash', path: 'src/h.js', start: { line: 2 }, extra: { message: 'MD5', severity: 'WARNING' } }] })}`);
  assert.deepEqual(sg.map((h) => [h.rule, h.file, h.line, h.severity]), [['direct-response-write', 'src/app.js', 9, 'high'], ['weak-hash', 'src/h.js', 2, 'medium']]);
  assert.equal(sg[0].message, 'Detected direct write of user input');
  assert.deepEqual(parseSemgrep('not json'), []);
  const none = { checked: true, vulnerable: 0, high: 0, outdated: 0, note: null };
  assert.equal(verdictOf({ secrets: [], sast: [], deps: none }), 'clear');
  assert.equal(verdictOf({ secrets: [], sast: [sg[1]], deps: none }), 'look');
  assert.equal(verdictOf({ secrets: [], sast: [sg[0]], deps: none }), 'stop');
  assert.equal(verdictOf({ secrets: [], sast: [], deps: { ...none, vulnerable: 2, high: 1 } }), 'stop');
  assert.match(SEMGREP_COMMAND, /--metrics off/);
  assert.match(SEMGREP_COMMAND, /--jobs 2/);
  assert.equal(cappedCommand('npm test', { platform: 'linux', has: (b) => b === 'taskset' }), "taskset -c 0-1 nice -n 10 sh -c 'npm test'");
  assert.equal(cappedCommand("echo 'a'", { platform: 'darwin', has: () => false }), "nice -n 10 sh -c 'echo '\\''a'\\'''");
  assert.equal(cappedCommand('npm test', { platform: 'win32' }), 'npm test');
  assert.equal(purl('npm', '@scope/pkg', '1.0.0'), 'pkg:npm/%40scope/pkg@1.0.0');
  assert.equal(purl('pypi', 'Flask_Login', '0.6.3'), 'pkg:pypi/flask-login@0.6.3');
});

test('t212b security check: one at a time, on 2 cores, semgrep only when installed; the SBOM downloads', async (t) => {
  const s = await rig(t);
  writeFileSync(join(s.wsDir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'shop' }, 'node_modules/express': { version: '4.21.2' }, 'node_modules/mocha': { version: '10.0.0', dev: true } } }));
  writeFileSync(join(s.wsDir, 'Cargo.lock'), '[[package]]\nname = "serde"\nversion = "1.0.200"\n');
  writeFileSync(join(s.wsDir, 'config.js'), `export const key = "${['AKIA', 'Q'.repeat(16)].join('')}";\n`);
  gitIn(s.wsDir, 'add', '-A');
  gitIn(s.wsDir, 'commit', '-q', '-m', 'Config');
  // The components straight from the files.
  const comps = sbomComponents(s.wsDir);
  assert.deepEqual(comps.map((c) => [c.purl, c.scope]), [['pkg:cargo/serde@1.0.200', 'required'], ['pkg:npm/express@4.21.2', 'required'], ['pkg:npm/mocha@10.0.0', 'optional']]);
  const bom = makeSbom(s.wsDir, { name: 'shop', now: s.clock.now });
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.5');
  assert.equal((bom.metadata.component as { version?: string }).version, '1.0.0');
  // No semgrep here: the rest still runs.
  const ran: { command: string; timeoutMs?: number; network?: boolean }[] = [];
  let semgrep = false;
  shipDeps.has = (b) => (b === 'semgrep' ? semgrep : false);
  shipDeps.run = async (_app, _dir, command, o = {}) => {
    ran.push({ command, ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}), ...(o.network !== undefined ? { network: o.network } : {}) });
    if (command.includes('semgrep')) return { code: 1, output: JSON.stringify({ results: [{ check_id: 'r.weak-hash', path: 'config.js', start: { line: 1 }, extra: { message: 'MD5', severity: 'WARNING' } }] }) };
    return { code: 0, output: '{}' };
  };
  assert.equal((await s.api('GET', `/shipping/project/${s.ws}/sbom`)).status, 404, 'no SBOM before a check');
  const first = await s.api('POST', `/shipping/project/${s.ws}/scan`, {});
  assert.equal(first.status, 200);
  const view = async () => (await s.api('GET', `/shipping/project/${s.ws}/scan`)).json;
  const v1 = await s.until(async () => {
    const v = await view();
    return !v.running && v.latest && v;
  });
  assert.equal(v1.semgrep, false);
  assert.equal(v1.latest.sastState, 'missing');
  assert.equal(v1.latest.verdict, 'stop');
  assert.deepEqual(v1.latest.secrets.map((h: { rule: string; file: string }) => `${h.rule} ${h.file}`), ['aws-key config.js']);
  assert.equal(v1.latest.secrets[0].preview, 'AKIA…');
  assert.match(v1.latest.title, /^Fix before releasing: 1 secret, no code scan, 0 packages with known problems, SBOM of 3 components/);
  assert.ok(!ran.some((r) => r.command.includes('semgrep')));
  const dl = await s.api('GET', `/shipping/project/${s.ws}/sbom`);
  assert.equal(dl.status, 200);
  assert.equal(dl.json.bomFormat, 'CycloneDX');
  assert.equal(dl.json.components.length, 3);
  // A notice in the Shipping chat; the release draft names it.
  const conv = shippingConversation(s.app, s.ws).id;
  assert.ok(shipNotices(s.app, conv).some((n) => n.ship.kind === 'scan' && /Security check of shop: Fix before releasing/.test(n.text)));
  const tools = createShippingTools(() => s.app);
  const draft = await tools.find((x) => x.spec.name === 'ship_release_draft')!.run({ project: s.ws }, { workspaceDir: s.dir, signal: AbortSignal.timeout(10_000), sandbox: s.app.sandbox, conversationId: conv });
  assert.match(draft, /Security check before release \(2026-12-02 15:00\): Fix before releasing/);
  // semgrep installed: it runs once, capped, time-limited.
  semgrep = true;
  writeFileSync(join(s.wsDir, 'config.js'), 'export const key = process.env.KEY;\n');
  gitIn(s.wsDir, 'commit', '-qam', 'No key');
  s.clock.now = new Date(s.clock.now.getTime() + 60_000);
  assert.equal((await view()).stale, true, 'newer commits than the last check');
  await s.api('POST', `/shipping/project/${s.ws}/scan`, {});
  const v2 = await s.until(async () => {
    const v = await view();
    return !v.running && v.latest && v.latest.runId !== v1.latest.runId && v;
  });
  const sg = ran.filter((r) => r.command.includes('semgrep'));
  assert.equal(sg.length, 1);
  assert.equal(sg[0].timeoutMs, 10 * 60_000);
  assert.ok(sg[0].command.includes(SEMGREP_COMMAND));
  assert.equal(v2.latest.sastState, 'ran');
  assert.equal(v2.latest.verdict, 'look');
  assert.deepEqual(v2.latest.secrets, []);
  assert.match(v2.latest.title, /^Worth a look: 0 secrets, 1 code finding/);
  // Her tool says the same.
  const out = await tools.find((x) => x.spec.name === 'ship_security_check')!.run({ project: s.ws }, { workspaceDir: s.dir, signal: AbortSignal.timeout(20_000), sandbox: s.app.sandbox, conversationId: conv });
  assert.match(out, /Worth a look|Security check/);
});
