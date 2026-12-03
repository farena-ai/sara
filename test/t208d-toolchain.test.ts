// T208 D item 22: the toolchain doctor. What a project needs comes from its files and brief; what is
// there comes from the program service (a fake computer here: nothing is looked up or installed for
// real); installs go through the usual approval card; the Mac is checked over SSH (fake).
// toolchainStatus and toolchainMessage are exported for group C. Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { updateBrief } from '../src/project-brief.ts';
import { PROGRAMS, programFor } from '../src/prereqs/catalog.ts';
import { PrereqService } from '../src/prereqs/service.ts';
import { platformDeps } from '../src/platform/common.ts';
import { checkMac, MAC_CHECK_COMMAND, parseMacCheck, platformServers, toolchainMessage, toolchainStatus, toolchainText } from '../src/platform/toolchain.ts';
import { createPlatformTools } from '../src/platform/tools.ts';
import { usePrereqService } from '../src/routes/prereqs.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const MAC = { id: 'srv-mac', name: 'Alex Mac', fingerprint: 'SHA256:x' };

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  (app as unknown as { ssh: unknown }).ssh = { find: (ref: string) => (ref === MAC.id || ref === MAC.name ? MAC : undefined), list: () => [MAC] };
  // winget is there (Windows 11); nothing else yet.
  const files = new Set<string>(['c:\\users\\alex\\appdata\\local\\microsoft\\windowsapps\\winget.exe']);
  const ran: string[][] = [];
  const svc = new PrereqService({
    platform: 'win32',
    arch: 'x64',
    env: { PATH: 'C:\\bin', LOCALAPPDATA: 'C:\\Users\\alex\\AppData\\Local', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', USERPROFILE: 'C:\\Users\\alex' },
    exists: (f) => files.has(f.toLowerCase()),
    list: () => [],
    version: () => undefined,
    tmpRoot: join(dir, 'cache', 'prereqs'),
    setting: () => 'ask',
    // "Installs" by putting the program on the PATH.
    runner: async (argv) => {
      ran.push(argv);
      if (argv.includes('Git.Git')) files.add('c:\\bin\\git.exe');
      return { code: 0 };
    },
  });
  usePrereqService(app, svc);
  const saved = { ...platformDeps };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'weather-desk', devDependencies: { electron: '^33.0.0' } }));
  return { app, pid, ws, files, ran };
}

test('t208d toolchain: the catalog knows the developer programs (kept off Settings → Other programs)', () => {
  for (const id of ['git', 'dotnet', 'rust', 'jdk', 'go', 'androidstudio']) assert.ok(PROGRAMS.some((p) => p.id === id && p.dev), id);
  assert.deepEqual(['git', 'cargo', 'javac', 'go', 'dotnet'].map((c) => programFor(c)), ['git', 'rust', 'jdk', 'go', 'dotnet']);
});

test('t208d toolchain: an Electron project on Windows needs git and node; signing tools are optional; Mac tools wait for the Mac', (t) => {
  const { app, pid } = setup(t);
  const s = toolchainStatus(app, pid);
  assert.ok(s.stacks.includes('electron'));
  assert.equal(s.platform, 'win32');
  const ids = s.items.map((i) => i.id);
  for (const id of ['git', 'node', 'signtool', 'makeappx', 'notarytool', 'identity']) assert.ok(ids.includes(id), id);
  const git = s.items.find((i) => i.id === 'git')!;
  assert.equal(git.state, 'missing');
  assert.deepEqual(git.install, { kind: 'program', program: 'git' });
  assert.equal(s.items.find((i) => i.id === 'signtool')?.optional, true);
  assert.equal(s.items.find((i) => i.id === 'notarytool')?.state, 'unchecked');
  assert.deepEqual(s.items.find((i) => i.id === 'notarytool')?.install, { kind: 'mac' });
  assert.ok(s.missing.includes('git') && !s.missing.includes('signtool'), 'optional ones are not "missing"');
  assert.equal(s.ready, false);
  assert.match(toolchainMessage(s, ['git'])!, /Missing for this: Git/);
  assert.match(toolchainText(s, 'Weather Desk'), /toolchain_install git \(asks first\)/);
  // A document project needs nothing.
  const doc = app.planner!.projectId('Grant report')!;
  updateBrief(app, doc, { kind: 'document' }, 'owner');
  assert.equal(toolchainStatus(app, doc).nothing, true);
  assert.equal(toolchainMessage(toolchainStatus(app, doc)), undefined);
});

test('t208d toolchain: the Mac check reads versions and only a count of signing identities', async (t) => {
  const { app, pid } = setup(t);
  await assert.rejects(checkMac(app), /Pick your Mac first/);
  const sent: string[] = [];
  platformDeps.remote = async (_a, _s, cmd) => {
    sent.push(cmd);
    return { code: 0, output: 'Xcode 26.1\n--\n1.16.2\n--\nnotarytool\n--\n     2 valid identities found\n--\n26.1' };
  };
  const m = await checkMac(app, 'Alex Mac');
  assert.deepEqual(sent, [MAC_CHECK_COMMAND]);
  assert.deepEqual([m.ok, m.xcode, m.pods, m.notarytool, m.identities, m.macos], [true, '26.1', '1.16.2', true, 2, '26.1']);
  assert.ok(!JSON.stringify(m).includes('Developer ID'), 'no identity names are kept');
  assert.equal(platformServers(app).macServer, MAC.id);
  const s = toolchainStatus(app, pid);
  assert.equal(s.items.find((i) => i.id === 'notarytool')?.state, 'ok');
  assert.equal(s.items.find((i) => i.id === 'identity')?.state, 'ok');
  assert.equal(parseMacCheck('--\n--\n--\n--\n').identities, 0);
  // Not a Mac: says so.
  platformDeps.remote = async () => ({ code: 0, output: 'bash: xcodebuild: command not found' });
  assert.equal((await checkMac(app)).ok, false);
});

test('t208d toolchain: her install tool goes through the program card and runs the planned winget step only', async (t) => {
  const { app, pid, ran } = setup(t);
  const tools = createPlatformTools(() => app);
  const install = tools.find((x) => x.spec.name === 'toolchain_install')!;
  assert.equal(install.defaultPermission, 'ask', 'the chat card first');
  const conv = app.store.createConversation({ title: 'Weather Desk', projectId: pid });
  const ctx = { conversationId: conv.id, workspaceDir: '', signal: new AbortController().signal, sandbox: app.sandbox } as unknown as ToolContext;
  const out = await install.run({ program: 'git' }, ctx);
  assert.match(String(out), /Git/);
  assert.equal(ran.length, 1);
  assert.match(ran[0][0], /winget\.exe$/);
  assert.deepEqual(ran[0].slice(1, 4), ['install', '--id', 'Git.Git']);
  await assert.rejects(install.run({ program: 'curl | sh' }, ctx), /Unknown program/);
  assert.equal(toolchainStatus(app, pid).items.find((i) => i.id === 'git')?.state, 'ok', 'found after the install');
  const check = tools.find((x) => x.spec.name === 'toolchain_check')!;
  assert.equal(check.defaultPermission, 'auto');
  assert.match(String(await check.run({}, ctx)), /Weather Desk: built with/);
  // A household member's app is refused by her tools too.
  const member = createPlatformTools(() => Object.assign(Object.create(app), { member: { id: 2, name: 'Sam' } }));
  await assert.rejects(member[0].run({}, ctx), /Only the owner/);
});
