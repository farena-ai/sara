// T208 D items 23 and 41: build and installer recipes, templates per stack, the signing checklist,
// a local build (fake runner) that keeps its result files, and a build on another computer (fake SSH)
// that copies the last commit there and the results back. No real command, build or SSH runs.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { artifactPath, build, buildsText, recipeTemplates, removeRecipe, saveRecipe, signingSteps, startBuild, stopBuild, globRe } from '../src/platform/builds.ts';
import { platformDeps } from '../src/platform/common.ts';
import { setSecret } from '../src/platform/secrets.ts';
import { stackOfDir } from '../src/platform/stack.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const SERVER = { id: 'srv-mac', name: 'Alex Mac', fingerprint: 'SHA256:x' };

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  (app as unknown as { ssh: unknown }).ssh = { find: (ref: string) => (ref === SERVER.id || ref === SERVER.name ? SERVER : undefined), list: () => [SERVER] };
  const saved = { ...platformDeps };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Desk app')!;
  app.planner!.updateProject(pid, { workspace: 'desk-app' });
  const ws = join(dir, 'workspaces', 'desk-app');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'desk-app', devDependencies: { electron: '^33.0.0', 'electron-builder': '^25.0.0' } }));
  return { app, dir, pid, ws };
}

test('t208d builds: templates fit the stack; recipes are checked; the signing checklist names what is his', (t) => {
  const { app, pid, ws } = setup(t);
  const keys = recipeTemplates(stackOfDir(ws)).map((x) => x.key);
  for (const k of ['electron-win', 'electron-mac', 'electron-linux', 'dmg', 'appimage', 'deb']) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes('xcode-ios'));
  const r = saveRecipe(app, pid, { name: 'Windows app', target: 'windows', commands: ['npm ci', 'npx electron-builder --win'], artifacts: ['dist/*.exe'] });
  assert.deepEqual([r.place, r.kind, r.commands.length], ['local', 'build', 2]);
  assert.throws(() => saveRecipe(app, pid, { name: 'x', target: 'toaster', commands: ['a'] }), /Pick what it builds for/);
  assert.throws(() => saveRecipe(app, pid, { name: 'x', target: 'linux', commands: [] }), /at least one command/);
  assert.throws(() => saveRecipe(app, pid, { name: 'x', target: 'linux', commands: ['a'], artifacts: ['../secret'] }), /isn’t a file pattern/);
  assert.throws(() => saveRecipe(app, pid, { name: 'x', target: 'mac', place: 'ssh', server: 'nope', commands: ['a'] }), /SSH servers/);
  assert.throws(() => saveRecipe(app, pid, { name: 'x', target: 'mac', place: 'ssh', server: SERVER.id, remoteDir: '../../etc', commands: ['a'] }), /folder on the server/);
  const mac = saveRecipe(app, pid, { name: 'DMG', kind: 'installer', target: 'mac', place: 'ssh', server: 'Alex Mac', commands: ['xcrun notarytool submit dist/App.dmg --keychain-profile "notary" --wait'], artifacts: ['dist/*.dmg'] });
  assert.deepEqual([mac.server, mac.remoteDir], [SERVER.id, 'sara-builds/desk-app']);
  const steps = signingSteps(mac).join('\n');
  assert.match(steps, /Developer ID Application/);
  assert.match(steps, /store-credentials/);
  assert.match(signingSteps({ target: 'android', kind: 'build', commands: ['./gradlew assembleRelease'] }).join(' '), /keystore you keep yourself/);
  assert.match(signingSteps(r).join(' '), /never a password typed by Sara/);
  assert.match(buildsText(app, pid), /Windows app/);
  assert.equal(globRe('dist/*.exe').test('dist/App Setup.exe'), true);
  assert.equal(globRe('dist/*.exe').test('dist/sub/a.exe'), false);
  assert.equal(globRe('build/**/*.dmg').test('build/x/y/App.dmg'), true);
  assert.equal(removeRecipe(app, pid, r.id), true);
});

test('t208d builds: a local build runs its commands with the project secrets and keeps the result files', async (t) => {
  const { app, pid, ws } = setup(t);
  setSecret(app, pid, 'CSC_LINK_PASSWORD', 'pw-alex-123456');
  const ran: { cmd: string; env?: Record<string, string> }[] = [];
  platformDeps.run = async (_app, dir, cmd, o = {}) => {
    ran.push({ cmd, ...(o.env ? { env: o.env } : {}) });
    if (cmd.includes('electron-builder')) {
      mkdirSync(join(dir, 'dist'), { recursive: true });
      writeFileSync(join(dir, 'dist', 'Desk Setup.exe'), 'MZ fake');
    }
    return { code: 0, output: `ran ${cmd}` };
  };
  const r = saveRecipe(app, pid, { name: 'Windows app', target: 'windows', commands: ['npm ci', 'npx electron-builder --win'], artifacts: ['dist/*.exe'] });
  const { build: started, done } = startBuild(app, pid, r.id);
  assert.equal(started.status, 'running');
  const fin = await done;
  assert.equal(fin.status, 'ok', fin.output);
  assert.deepEqual(ran.map((x) => x.cmd), ['npm ci', 'npx electron-builder --win']);
  assert.equal(ran[0].env?.CSC_LINK_PASSWORD, 'pw-alex-123456');
  assert.deepEqual(fin.artifacts.map((a) => a.name), ['Desk Setup.exe']);
  const kept = artifactPath(app, fin, 'Desk Setup.exe')!;
  assert.equal(readFileSync(kept, 'utf8'), 'MZ fake');
  assert.ok(!kept.startsWith(ws), 'kept outside the workspace');
  assert.equal(artifactPath(app, fin, '../sara.db'), undefined);
  assert.equal(stopBuild(app, fin.id), false, 'an ended build is not stopped');
  // A failing command stops the build there.
  platformDeps.run = async (_a, _d, cmd) => ({ code: cmd === 'npm ci' ? 1 : 0, output: 'npm ERR!' });
  const bad = await startBuild(app, pid, r.id).done;
  assert.equal(bad.status, 'failed');
  assert.match(bad.title, /stopped at “npm ci”/);
});

test('t208d builds: a build on the Mac packs the last commit, runs there over SSH and copies the results back', async (t) => {
  const { app, pid } = setup(t);
  const remote: string[] = [];
  const copies: string[] = [];
  platformDeps.run = async (_a, dir, cmd) => {
    if (cmd.startsWith('git archive')) writeFileSync(join(dir, '.sara-build.tar'), 'tar');
    return { code: 0, output: '' };
  };
  platformDeps.remote = async (_a, server, cmd) => {
    remote.push(`${server}: ${cmd}`);
    if (cmd.includes('for f in')) return { code: 0, output: 'dist/Desk.dmg\n' };
    return { code: 0, output: 'ok' };
  };
  platformDeps.copy = async (_a, _s, direction, local, rem) => {
    copies.push(`${direction} ${rem}`);
    if (direction === 'down') writeFileSync(local, 'dmg bytes');
  };
  const r = saveRecipe(app, pid, { name: 'Mac app', target: 'mac', place: 'ssh', server: SERVER.id, remoteDir: '~/builds/desk', commands: ['npx electron-builder --mac'], artifacts: ['dist/*.dmg'] });
  const fin = await startBuild(app, pid, r.id).done;
  assert.equal(fin.status, 'ok', fin.output);
  assert.match(remote[0], /mkdir -p '~\/builds\/desk'/);
  assert.ok(remote.some((c) => c.includes("cd '~/builds/desk' && npx electron-builder --mac")));
  assert.deepEqual(copies, ['up ~/builds/desk/.sara-build.tar', 'down ~/builds/desk/dist/Desk.dmg']);
  assert.deepEqual(fin.artifacts.map((a) => a.name), ['Desk.dmg']);
  assert.ok(!existsSync(join(app.dataDir, 'workspaces', 'desk-app', '.sara-build.tar')), 'the archive is removed');
  assert.equal(build(app, fin.id)?.status, 'ok');
});
