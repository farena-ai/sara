// T208 group B: the stack advisor (a fixed table, ranked the same way every time, saved into the brief),
// the document starters (filled from the brief, rendered, kept in the Library and linked from the brief)
// and the new code starters (each copied and its own tests run with the node that runs these tests).
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { docStarterArgs, listDocStarters, makeDocStarter } from '../src/doc-starters.ts';
import { renderDocument } from '../src/documents/make.ts';
import { cleanSpec } from '../src/documents/spec.ts';
import { getBrief, updateBrief } from '../src/project-brief.ts';
import { planDeps } from '../src/project-plan.ts';
import { adviceText, chooseStack, cleanNeeds, needsFromBrief, recommendStacks, STACKS, stackWords } from '../src/stack-advisor.ts';
import { copyStarter, listStarters } from '../src/starters.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }, name = 'Recipe app') {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex' } as never);
  planDeps.model = null;
  t.after(() => {
    planDeps.model = undefined;
    app.store.close();
    cleanup();
  });
  return { app, dir, pid: app.planner!.projectId(name)! };
}

const ids = (needs: Record<string, unknown>, kind?: never) => recommendStacks(cleanNeeds(needs, kind)).map((p) => p.id);

test('T208b stack advisor: the same constraints always give the same three, with why; off-platform stacks are left out', () => {
  assert.deepEqual(ids({ kind: 'mobile', platforms: ['ios', 'android'], skills: ['js'], budget: 'some', hosting: 'store' }), ['expo', 'pwa', 'flutter']);
  assert.deepEqual(ids({ platforms: ['ios', 'android', 'web'], offline: true, skills: ['js'], hosting: 'static' }), ['pwa', 'expo', 'doc-markdown']);
  assert.deepEqual(ids({ platforms: ['windows'], skills: ['csharp'] }), ['dotnet', 'electron', 'node-cli']);
  assert.deepEqual(ids({ platforms: ['terminal'], skills: ['python'] }), ['python-cli', 'node-cli'], 'nothing else runs in a terminal');
  assert.deepEqual(ids({ platforms: ['print'], skills: ['none'] }), ['doc-word', 'doc-sheet', 'doc-slides']);
  assert.deepEqual(ids({ platforms: ['browser'], skills: ['js'], hosting: 'store' }), ['web-extension']);
  assert.deepEqual(ids({ platforms: ['mac', 'windows', 'linux'], skills: ['js'] }), ['electron', 'node-cli', 'tauri']);
  // Every family the brief names is in the table.
  for (const id of ['pwa', 'expo', 'flutter', 'swift-ios', 'kotlin-android', 'tauri', 'electron', 'dotnet', 'swiftui-mac', 'node-cli', 'node-api', 'web-extension', 'doc-word', 'doc-markdown', 'doc-latex', 'doc-sheet', 'doc-slides']) assert.ok(STACKS.some((s) => s.id === id), id);
  const [first] = recommendStacks(cleanNeeds({ platforms: ['windows'], skills: ['csharp'] }));
  assert.deepEqual(first.reasons.map((r) => r.code), ['covers', 'skill', 'hosting'], 'an untested starter earns nothing');
  const expo = recommendStacks(cleanNeeds({ platforms: ['ios', 'android'], skills: ['js'] })).find((p) => p.id === 'expo')!;
  assert.ok(expo.reasons.some((r) => r.code === 'fees'), 'free budget: store fees said');
  // Unknown values dropped; defaults where nothing was said.
  assert.deepEqual(cleanNeeds({ platforms: ['web', 'moon'], skills: 'js', budget: 'lots', hosting: 'x', offline: 'yes' }), { kind: null, platforms: ['web'], offline: true, budget: 'free', skills: [], hosting: 'none' });
  const text = adviceText(cleanNeeds({ platforms: ['windows'], skills: ['csharp'] }), recommendStacks(cleanNeeds({ platforms: ['windows'], skills: ['csharp'] })));
  assert.match(text, /^For windows, budget free, skills C#, hosting none:\n1\. \.NET \(WPF or WinUI\): covers 1 of the 1 platforms; uses C#, which you know; fits where it will run\. Good for: Native Windows apps and tools in C#\. Watch out: Windows only for the interface\. \(starter: dotnet-console, not tested here yet\)/);
});

test('T208b stack advisor: needs from the brief, her words (or none), the pick saved into brief.stack', async (t) => {
  const { app, pid } = setup(t);
  updateBrief(app, pid, { kind: 'mobile', goal: 'Recipes on the phone, offline in the kitchen', constraints: ['Play Store release'] }, 'owner');
  const needs = needsFromBrief(getBrief(app, pid));
  assert.deepEqual(needs, { kind: 'mobile', platforms: ['ios', 'android'], offline: true, budget: 'some', skills: [], hosting: 'store' });
  const picks = recommendStacks(needs);
  assert.equal(await stackWords(app, needs, picks), undefined, 'no model: the table alone');
  let asked = '';
  planDeps.model = async (_app, _system, prompt) => {
    asked = prompt;
    return 'Expo fits best: one code base, works offline, and Alex already knows JavaScript.';
  };
  assert.match((await stackWords(app, needs, picks))!, /^Expo fits best/);
  assert.match(asked, /RANKED:\n1\. Expo \(React Native\)/);
  planDeps.model = async () => {
    throw new Error('down');
  };
  assert.equal(await stackWords(app, needs, picks), undefined, 'a failing model says nothing');
  const b = chooseStack(app, pid, 'swift-ios', needs, 'owner', 'Native feel matters most.');
  assert.equal(b.stack.choice, 'Swift and SwiftUI for iPhone', 'any stack can be chosen, ranked or not');
  assert.match(b.stack.reasons, /^Native feel matters most\. Swift and SwiftUI for iPhone: made for this kind of project; covers 1 of the 2 platforms; works fully offline/);
  assert.equal(b.updatedBy, 'owner');
  assert.throws(() => chooseStack(app, pid, 'cobol', needs, 'owner'), /No such stack in the advisor\./);
  assert.throws(() => chooseStack(app, 9999, 'pwa', needs, 'owner'), /Project not found/);
});

test('T208b web stack words: the same good/watch lines as the server table, for every stack', () => {
  const js = readFileSync(join(ROOT, 'web/stack-advisor.js'), 'utf8');
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const s of STACKS) assert.match(js, new RegExp(`'${esc(s.id)}': \\[t\\('${esc(s.good)}'\\), t\\('${esc(s.watch)}'\\)\\]`), s.id);
  assert.equal([...js.matchAll(/^  '[\w-]+': \[t\(/gm)].length, STACKS.length);
});

test('T208b document starters: eight kinds, filled from the brief, each renders; making one keeps it and links it from the brief', async (t) => {
  const { app, pid } = setup(t, 'Community garden grant');
  const all = listDocStarters();
  assert.deepEqual(all.map((s) => [s.name, s.format]), [['grant', 'docx'], ['policy', 'docx'], ['proposal', 'docx'], ['report', 'docx'], ['resume', 'docx'], ['slide-outline', 'pptx'], ['sop', 'docx'], ['spreadsheet-model', 'xlsx']]);
  updateBrief(app, pid, { goal: 'Fund a community garden.', audience: 'The city parks fund', mustHave: ['Budget', 'Timeline'] }, 'owner');
  const b = getBrief(app, pid);
  for (const s of all) {
    const args = docStarterArgs(s, b, `Garden ${s.name}`);
    const flat = JSON.stringify(args);
    assert.doesNotMatch(flat, /__[A-Z_]+__/, `${s.name}: every placeholder filled`);
    const spec = cleanSpec(args);
    const data = renderDocument(spec, () => undefined);
    assert.ok(data.length > 500, `${s.name} renders`);
    assert.equal(data.subarray(0, 2).toString(), 'PK', `${s.name} is an Office file`);
  }
  const sheet = docStarterArgs(all.find((s) => s.name === 'spreadsheet-model')!, b, 'Model') as { sheets: { rows: unknown[][] }[] };
  assert.ok(sheet.sheets.some((sh) => sh.rows.some((r) => r.some((c) => typeof c === 'string' && c.startsWith('=')))), 'the model has formulas');
  const slides = docStarterArgs(all.find((s) => s.name === 'slide-outline')!, b, 'Pitch') as { slides: { bullets?: string[] }[] };
  assert.ok(slides.slides.some((sl) => JSON.stringify(sl.bullets) === JSON.stringify(['Budget', 'Timeline'])), 'must-haves become a slide');
  assert.match(JSON.stringify(docStarterArgs(all.find((s) => s.name === 'proposal')!, b, 'P')), /Fund a community garden/);
  // Made for the project.
  const made = await makeDocStarter(app, pid, 'grant', { by: 'owner' });
  assert.equal(made.title, 'Community garden grant grant application');
  const after = getBrief(app, pid);
  const ref = after.references.at(-1)!;
  assert.equal(ref.kind, 'file');
  assert.match(ref.path!, made.libraryId ? new RegExp(`^library:${made.libraryId}$`) : new RegExp(`^made:${made.id}$`));
  assert.match(ref.note ?? '', /^Started from the grant application starter: /);
  assert.equal(after.style.template, 'grant');
  assert.equal(after.kind, 'document', 'an empty kind becomes document');
  await assert.rejects(makeDocStarter(app, pid, 'novel', { by: 'owner' }), /No document starter called "novel"\. There are: grant, policy/);
});

test('T208b code starters: the new ones are listed, copy with the name filled in, and pass their own tests here', (t) => {
  const names = listStarters().map((s) => s.name);
  for (const n of ['pwa', 'expo-app', 'electron-app', 'tauri-app', 'browser-extension', 'dotnet-console', 'cli-tool', 'python-cli']) assert.ok(names.includes(n), n);
  assert.match(listStarters().find((s) => s.name === 'dotnet-console')!.description, /Not tested on the server that ships it\./);
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const n of ['pwa', 'expo-app', 'electron-app', 'tauri-app', 'browser-extension']) {
    const { folder } = copyStarter(dir, n, `Alex-${n}`);
    assert.ok(!existsSync(join(folder, 'starter.json')));
    assert.ok(!existsSync(join(folder, 'node_modules')), `${n}: no packages shipped`);
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { name: string };
    assert.equal(pkg.name, `alex-${n}`);
    const r = spawnSync(process.execPath, ['--test'], { cwd: folder, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(r.status, 0, `${n} tests:\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /fail 0/);
  }
  const pwa = join(dir, 'Alex-pwa');
  assert.match(readFileSync(join(pwa, 'manifest.json'), 'utf8'), /"name": "Alex-pwa"/);
});
