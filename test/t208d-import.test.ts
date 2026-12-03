// T208 D item 25: importing an existing project. A folder copied (with its git history, without
// node_modules) or linked to work in place, or a git address cloned (fake runner), then the project,
// its coding chat, a guided tour and a reverse-engineered brief whose guesses are unconfirmed
// assumptions. Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { briefItems, getBrief } from '../src/project-brief.ts';
import { platformDeps } from '../src/platform/common.ts';
import { importProject, roleOf, tourOf, tourText, workspaceNameFor } from '../src/platform/import.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const data = tempDir();
  const src = tempDir();
  const app: TestApp = makeApp(data.dir, { now: new Date('2026-12-03T15:00:00Z') });
  const saved = { ...platformDeps };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    data.cleanup();
    src.cleanup();
  });
  // Alex's existing project: an Electron app with tests, a README and a git folder.
  const root = join(src.dir, 'weather-desk');
  for (const d of ['src', 'test', 'node_modules/left-pad', '.git']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'weather-desk', scripts: { start: 'electron .', test: 'node --test' }, devDependencies: { electron: '^33.0.0' } }));
  writeFileSync(join(root, 'README.md'), '# Weather Desk\nA desktop weather app for people who fly small planes.\n');
  writeFileSync(join(root, 'src', 'main.js'), "import { load } from './data.js';\nload();\n");
  writeFileSync(join(root, 'src', 'data.js'), 'export function load() {}\n');
  writeFileSync(join(root, 'test', 'data.test.js'), "import '../src/data.js';\n");
  writeFileSync(join(root, 'node_modules', 'left-pad', 'index.js'), '//');
  writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  return { app, root };
}

test('t208d import: a copied folder becomes a project with its chat, a tour and guesses to confirm', async (t) => {
  const { app, root } = setup(t);
  const r = await importProject(app, { source: root, mode: 'copy' });
  assert.equal(r.workspace, 'weather-desk');
  const ws = join(app.dataDir, 'workspaces', 'weather-desk');
  assert.ok(existsSync(join(ws, 'src', 'main.js')));
  assert.ok(existsSync(join(ws, '.git', 'HEAD')), 'the history comes along');
  assert.ok(!existsSync(join(ws, 'node_modules')), 'dependencies stay behind');
  const p = app.planner!.projects().find((x) => x.id === r.projectId)!;
  assert.equal(p.workspace, 'weather-desk');
  const conv = app.store.getConversation(r.conversationId!)!;
  assert.deepEqual([conv.projectId, conv.workspace, conv.mode], [r.projectId, 'weather-desk', 'coding']);
  // The tour: stacks, parts, how to run it, tests; also kept for the page and her tool.
  assert.ok(r.tour.stacks.includes('electron'));
  assert.equal(r.tour.mode, 'copy');
  assert.match(r.tour.readme ?? '', /desktop weather app/);
  assert.deepEqual(tourOf(app, r.projectId)?.name, 'weather-desk');
  const text = tourText(r.tour);
  assert.match(text, /A tour of weather-desk \(copied from/);
  assert.match(text, /Tests:/);
  assert.match(app.store.messages(r.conversationId!).at(-1)!.content, /A tour of weather-desk/);
  // The brief: kind and stack filled (by her), the rest as unconfirmed assumptions.
  const b = getBrief(app, r.projectId);
  assert.equal(b.kind, 'desktop');
  assert.match(b.stack.choice ?? '', /Electron/);
  const guesses = briefItems(app, r.projectId, 'assumptions');
  assert.ok(guesses.length >= 2);
  assert.ok(guesses.every((g) => g.status === 'unconfirmed'));
  assert.ok(guesses.some((g) => /goal \(guessed from the README\)/.test(g.text)));
  assert.ok(guesses.some((g) => /audience/.test(g.text) && /people who fly small planes/.test(g.text)));
  // The same name again is refused; the original folder is untouched.
  await assert.rejects(importProject(app, { source: root }), /already a project called/);
  assert.equal(readFileSync(join(root, 'src', 'data.js'), 'utf8'), 'export function load() {}\n');
});

test('t208d import: linking works in place; bad sources are refused; a git address is cloned', async (t) => {
  const { app, root } = setup(t);
  const r = await importProject(app, { source: root, mode: 'link', name: 'Weather linked' });
  assert.equal(r.tour.mode, 'link');
  const ws = join(app.dataDir, 'workspaces', r.workspace);
  assert.equal(realpathSync(ws), realpathSync(root), 'the workspace is the folder itself');
  writeFileSync(join(ws, 'NOTE.md'), 'from Sara');
  assert.ok(existsSync(join(root, 'NOTE.md')));
  await assert.rejects(importProject(app, { source: 'relative/path' }), /full path/);
  await assert.rejects(importProject(app, { source: join(root, 'missing') }), /isn’t there/);
  await assert.rejects(importProject(app, { source: app.dataDir, name: 'own data' }), /Sara’s own data/);
  await assert.rejects(importProject(app, { source: '--upload-pack=evil' }), /folder path or a git address/);
  await assert.rejects(importProject(Object.assign(Object.create(app), { member: { id: 2 } }), { source: root, name: 'x' }), /Only the owner/);
  // A git address: cloned with the (fake) runner, the address quoted.
  const ran: string[] = [];
  platformDeps.run = async (_a, dir, cmd) => {
    ran.push(cmd);
    mkdirSync(join(dir, 'shop'), { recursive: true });
    writeFileSync(join(dir, 'shop', 'go.mod'), 'module shop\n');
    return { code: 0, output: '' };
  };
  const g = await importProject(app, { source: 'https://github.com/alex/shop.git' });
  assert.deepEqual(ran, ["git clone -- 'https://github.com/alex/shop.git' 'shop'"]);
  assert.equal(g.tour.mode, 'clone');
  assert.ok(g.tour.stacks.includes('go'));
  assert.equal(workspaceNameFor('git@github.com:alex/My App.git'), 'My-App');
  assert.equal(roleOf('src-tauri'), 'the Tauri (Rust) side of the desktop app');
});
