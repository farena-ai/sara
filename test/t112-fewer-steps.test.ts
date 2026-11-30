// T112 (G9, docs/ROADMAP_AFTER_3.42.md Track G): fewer steps per change. edit_file takes a list of
// edits across one or more files, applied all or none with one combined diff, and find_files lists
// paths by glob following .gitignore (negation lines included). The rest of the app (run record,
// checks after an edit, rule check, read-back line, timeline Undo, review and team summaries) sees
// every file a list of edits touched. The step-count test runs the same scripted task both ways.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { planEdits } from '../clients/cli/acp.ts';
import { cardFor } from '../src/cards.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { planOf } from '../src/contradict.ts';
import { closeChecks, fullCheck, projectsOf, setProjectChecks } from '../src/diagnostics.ts';
import { doneGateWhy } from '../src/done-gate.ts';
import { CORE_CODING, tokensOf } from '../src/lean.ts';
import { filesNamed } from '../src/runs.ts';
import { reviewMaterial } from '../src/spec-review.ts';
import { receiptLines } from '../src/team.ts';
import { timelineOf } from '../src/timeline.ts';
import { fixQuote, signaturesOf } from '../src/triggers.ts';
import { BUILTIN_TOOLS, editFileTool } from '../src/tools/builtin.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { findFilesTool, globMatcher } from '../src/tools/find-files.ts';
import { editList, editPaths } from '../src/tools/multi-edit.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { verifyAction } from '../src/verify-action.ts';
// @ts-expect-error plain JS module shared with the browser
import { checksVerified } from '../web/run-model.js';
import { call, makeApp, tempDir, text, type TestApp } from './helpers.ts';

process.env.SARA_TEST_PRECISE = '1';
const START = new Date('2026-11-30T12:00:00Z');

function ctxFor(dir: string, extra: Partial<ToolContext> = {}): ToolContext {
  return { workspaceDir: dir, signal: new AbortController().signal, sandbox: { mode: 'none', reason: 'test' }, ...extra } as ToolContext;
}
function repo(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'calc.ts'), 'export const add = (a: number, b: number) => a - b;\nexport const sub = (a: number, b: number) => a + b;\n');
  writeFileSync(join(dir, 'src', 'calc.test.ts'), "import { add } from './calc.ts';\n// add(1, 2) is 3\n");
  return dir;
}

// ------------------------------------------------------------------ edit_file, the list shape

test('G9: three edits across two files land together, with one combined diff and one card', async (t) => {
  const dir = repo(t);
  const out = await editFileTool.run(
    {
      path: 'src/calc.ts',
      edits: [
        { old_string: 'a - b;', new_string: 'a + b;' },
        { old_string: '=> a + b;\nexport const sub', new_string: '=> a + b;\n/** a minus b */\nexport const sub' },
        { path: 'src/calc.test.ts', old_string: '// add(1, 2) is 3', new_string: "// add(1, 2) is 3, sub(3, 1) is 2\nimport { sub } from './calc.ts';" },
      ],
    },
    ctxFor(dir),
  );
  assert.equal(readFileSync(join(dir, 'src', 'calc.ts'), 'utf8'), 'export const add = (a: number, b: number) => a + b;\n/** a minus b */\nexport const sub = (a: number, b: number) => a + b;\n');
  assert.match(readFileSync(join(dir, 'src', 'calc.test.ts'), 'utf8'), /sub\(3, 1\) is 2\nimport \{ sub \}/);
  assert.match(out, /^Edited 2 files \(3 replacements\): src\/calc\.ts, src\/calc\.test\.ts\.$/m);
  // One combined diff: both files' headers, in order.
  assert.ok(out.indexOf('--- a/src/calc.ts') > 0 && out.indexOf('--- a/src/calc.test.ts') > out.indexOf('--- a/src/calc.ts'), out);
  assert.match(out, /^-export const add = \(a: number, b: number\) => a - b;$/m);
  assert.match(out, /^\+\/\*\* a minus b \*\/$/m);
  const card = cardFor({ name: 'edit_file', args: {}, status: 'ok', output: out });
  assert.deepEqual(card, { kind: 'file', action: 'edited', path: 'src/calc.ts, src/calc.test.ts', paths: ['src/calc.ts', 'src/calc.test.ts'], replacements: 3 });
  assert.equal(editFileTool.summarize({ path: 'src/calc.ts', edits: [{ old_string: 'x', new_string: 'y' }, { path: 'src/calc.test.ts', old_string: 'x', new_string: 'y' }] }), 'edit src/calc.ts, src/calc.test.ts (2 changes)');
});

test('G9: one edit that misses leaves every file exactly as it was', async (t) => {
  const dir = repo(t);
  const before = [readFileSync(join(dir, 'src', 'calc.ts')), readFileSync(join(dir, 'src', 'calc.test.ts'))];
  const tries: Record<string, unknown>[] = [
    // The last edit misses.
    { edits: [{ path: 'src/calc.ts', old_string: 'a - b;', new_string: 'a + b;' }, { path: 'src/calc.test.ts', old_string: '// add', new_string: '// ADD' }, { path: 'src/calc.ts', old_string: 'not there', new_string: 'x' }] },
    // Matches twice without replace_all.
    { edits: [{ path: 'src/calc.test.ts', old_string: '// add', new_string: '// ADD' }, { path: 'src/calc.ts', old_string: '(a: number, b: number)', new_string: '(x)' }] },
    // A file that is not there, and one outside the workspace.
    { edits: [{ path: 'src/calc.ts', old_string: 'a - b;', new_string: 'a + b;' }, { path: 'src/nope.ts', old_string: 'a', new_string: 'b' }] },
    { edits: [{ path: 'src/calc.ts', old_string: 'a - b;', new_string: 'a + b;' }, { path: '../outside.ts', old_string: 'a', new_string: 'b' }] },
    // An edit without old_string, and an empty list.
    { path: 'src/calc.ts', edits: [{ old_string: 'a - b;', new_string: 'a + b;' }, { new_string: 'x' }] },
    { path: 'src/calc.ts', edits: [] },
  ];
  const why = [/Edit 3 \(src\/calc\.ts\): old_string was not found.*Nothing was changed/, /Edit 2 \(src\/calc\.ts\): old_string matches 2 places/, /Edit 2: file not found: src\/nope\.ts\. Nothing was changed/, /Edit 2 \(\.\.\/outside\.ts\): .*outside the workspace.*Nothing was changed/, /Edit 2 \(src\/calc\.ts\) has no old_string/, /edits is empty/];
  for (const [i, args] of tries.entries()) {
    await assert.rejects(editFileTool.run(args, ctxFor(dir)), why[i]);
    assert.deepEqual([readFileSync(join(dir, 'src', 'calc.ts')), readFileSync(join(dir, 'src', 'calc.test.ts'))], before, `try ${i + 1} changed nothing`);
  }
});

test('G9: the single-edit call works exactly as before; edits see each other in order; CRLF and the stale guard hold', async (t) => {
  resetEditGuard();
  const dir = repo(t);
  // The old shape, byte for byte the old result.
  assert.equal(await editFileTool.run({ path: 'src/calc.ts', old_string: 'a - b;', new_string: 'a + b;' }, ctxFor(dir)), 'Edited src/calc.ts (1 replacement).');
  assert.equal(await editFileTool.run({ path: 'src/calc.ts', old_string: 'number', new_string: 'num', replace_all: true }, ctxFor(dir)), 'Edited src/calc.ts (4 replacements).');
  await assert.rejects(editFileTool.run({ path: 'src/calc.ts', old_string: 'zzz', new_string: 'x' }, ctxFor(dir)), /^ToolError: old_string was not found in the file\. Read the file again and copy the text exactly\.$|old_string was not found in the file\. Read the file again and copy the text exactly\.$/);
  // In order: the second edit matches text the first one wrote.
  writeFileSync(join(dir, 'a.txt'), 'one\r\ntwo\r\n');
  const out = await editFileTool.run({ path: 'a.txt', edits: [{ old_string: 'one\ntwo', new_string: 'uno\ndos' }, { old_string: 'dos', new_string: 'DOS', replace_all: true }] }, ctxFor(dir));
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'uno\r\nDOS\r\n', 'CRLF kept');
  assert.match(out, /^Edited a\.txt \(2 replacements\)\./);
  // The stale-write guard: a file changed behind her back stops the whole list.
  const ctx = ctxFor(dir, { conversationId: 'conv-g9' });
  await editFileTool.run({ path: 'a.txt', edits: [{ old_string: 'uno', new_string: 'one' }] }, ctx);
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(dir, 'a.txt'), 'one\r\nDOS\r\nsomeone else\r\n');
  const calc = readFileSync(join(dir, 'src', 'calc.ts'), 'utf8');
  await assert.rejects(editFileTool.run({ edits: [{ path: 'src/calc.ts', old_string: 'num', new_string: 'n', replace_all: true }, { path: 'a.txt', old_string: 'one', new_string: '1' }] }, ctx), /a\.txt changed since you last read it.*Nothing was changed/);
  assert.equal(readFileSync(join(dir, 'src', 'calc.ts'), 'utf8'), calc);
  // The syntax check runs on every file written.
  const bad = await editFileTool.run({ edits: [{ path: 'src/calc.ts', old_string: 'export const add', new_string: 'export const add = (' }] }, ctxFor(dir));
  assert.match(bad, /SYNTAX ERROR/);
});

test('G9: editList and editPaths read both shapes; the editor link (ACP) applies a list the same way', async () => {
  assert.deepEqual(editList({ path: 'a', old_string: 'x', new_string: 'y' }), [{ path: 'a', old_string: 'x', new_string: 'y' }]);
  assert.deepEqual(editPaths({ path: 'a', edits: [{ old_string: 'x', new_string: 'y' }, { path: 'b', old_string: 'x', new_string: 'y' }, { path: 'a', old_string: 'z', new_string: 'w' }] }), ['a', 'b']);
  assert.deepEqual(editPaths({ path: 'a', old_string: 'x', new_string: 'y', edits: [{ path: 'b', old_string: 'q', new_string: 'r' }] }), ['a', 'b']);
  const files: Record<string, string> = { '/r/a.ts': 'const a = 1;\n', '/r/b.ts': 'const b = 2;\n' };
  const place = (p: string) => ({ abs: `/r/${p}`, rel: p });
  const read = async (abs: string) => {
    if (!(abs in files)) throw new Error('no');
    return files[abs]!;
  };
  const plan = await planEdits({ edits: [{ path: 'a.ts', old_string: '1', new_string: '10' }, { path: 'b.ts', old_string: '2', new_string: '20' }] }, place, read);
  assert.deepEqual(plan.map((c) => [c.rel, c.after]), [['a.ts', 'const a = 10;\n'], ['b.ts', 'const b = 20;\n']]);
  await assert.rejects(planEdits({ edits: [{ path: 'a.ts', old_string: '1', new_string: '10' }, { path: 'b.ts', old_string: 'nope', new_string: '' }] }, place, read), /Edit 2 \(b\.ts\).*Nothing was changed/);
});

// ------------------------------------------------------------------ every file is seen

test('G9: the run record, rule check, read-back line, review, team lines, fixes and done gate see every file', async (t) => {
  const dir = repo(t);
  const args = { edits: [{ path: 'src/calc.ts', old_string: 'a - b;', new_string: 'a + b;' }, { path: 'src/calc.test.ts', old_string: '// add(1, 2) is 3', new_string: '// add(2, 2) is 4' }] };
  const output = await editFileTool.run(args, ctxFor(dir));
  assert.deepEqual(filesNamed('edit_file', args), ['src/calc.ts', 'src/calc.test.ts']);
  assert.deepEqual(filesNamed('edit_file', { path: 'x.ts', old_string: 'a', new_string: 'b' }), ['x.ts'], 'the old shape as before');
  assert.deepEqual(planOf('edit_file', args).changes, ['src/calc.ts', 'src/calc.test.ts'], 'a "never touch" rule sees both files');
  assert.match((await verifyAction('edit_file', args, output, { wsDir: dir }))!, /^Verified: read 2 files \(src\/calc\.ts, src\/calc\.test\.ts\) back; the new text of all 2 edits is there\./);
  writeFileSync(join(dir, 'src', 'calc.test.ts'), 'reverted\n');
  assert.match((await verifyAction('edit_file', args, output, { wsDir: dir }))!, /^Could not verify: the new text is not in src\/calc\.test\.ts when read back\./);
  // A later edit that changes an earlier one's text again is no false "could not verify".
  writeFileSync(join(dir, 'b.txt'), 'x\n');
  const chained = { path: 'b.txt', edits: [{ old_string: 'x', new_string: 'y1' }, { old_string: 'y1', new_string: 'z' }] };
  await editFileTool.run(chained, ctxFor(dir));
  assert.match((await verifyAction('edit_file', chained, '', { wsDir: dir }))!, /^Verified:/);
  const receipt = { name: 'edit_file', status: 'ok' as const, args, output };
  const review = reviewMaterial('fix add', [receipt], (p) => `now: ${p}`)!;
  assert.match(review.text, /--- src\/calc\.ts \(replaced\)\n- a - b;\n\+ a \+ b;/);
  assert.match(review.text, /--- src\/calc\.test\.ts \(replaced\)/);
  assert.match(review.text, /now: src\/calc\.test\.ts/);
  assert.deepEqual(receiptLines([{ receipts: [receipt] } as never], new Map()), ['Files written or changed: src/calc.ts, src/calc.test.ts']);
  const ev = { tool: 'edit_file', status: 'ok', args, output } as never;
  assert.deepEqual(signaturesOf(ev).filter((s) => s.kind === 'file').map((s) => s.quote), ['src/calc.ts', 'src/calc.test.ts']);
  assert.match(fixQuote(ev)!, /^edited src\/calc\.ts, src\/calc\.test\.ts: “a - b;” → “a \+ b;” and 1 more$/);
  assert.equal(doneGateWhy({ receipts: [receipt], reply: 'Done.', testCommand: 'npm test', ownerText: 'fix it' })?.why, 'not-run', 'the done gate counts it as a change');
  // The run timeline marks it checked only when the clean chip covers both files.
  const step = { name: 'edit_file', status: 'ok', args };
  assert.equal(checksVerified(step, { state: 'clean', files: ['src/calc.ts'] }), false);
  assert.equal(checksVerified(step, { state: 'clean', files: ['src/calc.ts', 'src/calc.test.ts'] }), true);
  assert.equal(checksVerified({ name: 'edit_file', status: 'ok', args: { path: 'src/calc.ts' } }, { state: 'clean', files: ['src/calc.ts'] }), true, 'old shape as before');
});

test('G9: timeline Undo after a list of edits puts both files back', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: START });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.tools.add(editFileTool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString(), toolPermissions: { edit_file: 'auto' } });
  const conv = app.store.createConversation();
  const ws = workspaceDir(app.dataDir, conv.workspace);
  mkdirSync(join(ws, 'notes'), { recursive: true });
  writeFileSync(join(ws, 'notes', 'a.txt'), 'alpha\n');
  writeFileSync(join(ws, 'notes', 'b.txt'), 'beta\n');
  app.script.push([call('c1', 'edit_file', { edits: [{ path: 'notes/a.txt', old_string: 'alpha', new_string: 'ALPHA' }, { path: 'notes/b.txt', old_string: 'beta', new_string: 'BETA' }] })], text('Done.'));
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, conv.id, 'shout both notes')) evs.push(e);
  const res = evs.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>;
  assert.equal(res.status, 'ok', res.output);
  assert.match(res.output, /^Verified: read 2 files/m, 'the read-back line joined the result');
  assert.equal(readFileSync(join(ws, 'notes', 'b.txt'), 'utf8'), 'BETA\n');
  const row = timelineOf(app).list({ limit: 1 })[0]!;
  assert.equal(row.kind, 'files');
  assert.equal(row.canRevert, true);
  await timelineOf(app).revert(row.id);
  assert.equal(readFileSync(join(ws, 'notes', 'a.txt'), 'utf8'), 'alpha\n');
  assert.equal(readFileSync(join(ws, 'notes', 'b.txt'), 'utf8'), 'beta\n');
});

// The checks after an edit (src/diagnostics.ts) with a fake tsc that reports `// TYPE-ERROR: TSnnnn msg` lines.
const FAKE_TSC = `#!/usr/bin/env node
const fs = require('fs'); const path = require('path');
const root = process.cwd(); const out = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'node_modules' || e.name.startsWith('.')) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\\.ts$/.test(e.name)) fs.readFileSync(p, 'utf8').split(/\\r?\\n/).forEach((l, i) => { const m = /\\/\\/ TYPE-ERROR: (TS\\d+) (.*)$/.exec(l); if (m) out.push(path.relative(root, p).split(path.sep).join('/') + '(' + (i + 1) + ',' + (l.indexOf('//') + 1) + '): error ' + m[1] + ': ' + m[2]); }); } };
walk(root);
process.stdout.write(out.join('\\n') + (out.length ? '\\n' : ''));
process.exit(out.length ? 2 : 0);
`;

test('G9: the checks after an edit cover every file of a list of edits', async (t) => {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: START });
  for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString(), precise: { checks: { doneGate: false, review: false, waitS: 15, timeoutS: 30 } } } as never);
  const ws = join(dir, 'workspaces', 'main');
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(join(ws, 'node_modules', 'typescript', 'bin'), { recursive: true });
  writeFileSync(join(ws, 'node_modules', 'typescript', 'bin', 'tsc'), FAKE_TSC);
  writeFileSync(join(ws, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'demo', scripts: { typecheck: 'tsc --noEmit' } }));
  writeFileSync(join(ws, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(ws, 'src', 'b.ts'), 'export const b = 2;\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: ws });
  const conv = app.store.createConversation({ title: 'Code', workspace: 'main', mode: 'coding' } as never);
  t.after(() => {
    closeChecks(app);
    app.store.close();
    cleanup();
  });
  assert.ok(setProjectChecks(app, 'main', ws, { project: '.', state: 'on', checkers: ['tsc'], confirm: true }).ok);
  await fullCheck(app, 'main', ws, projectsOf(ws)[0]!, AbortSignal.timeout(20_000));
  const ERR = 'export const n: number = "x"; // TYPE-ERROR: TS2322 Type \'string\' is not assignable to type \'number\'.';
  app.script.push([call('e1', 'edit_file', { edits: [{ path: 'src/a.ts', old_string: 'export const a = 1;', new_string: `export const a = 10;\n${ERR}` }, { path: 'src/b.ts', old_string: 'export const b = 2;', new_string: `export const b = 2;\n${ERR}` }] })], text('Done.'));
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, conv.id, 'change both')) evs.push(e);
  const res = app.store.messages(conv.id).find((m) => m.role === 'tool')!;
  assert.match(res.content, /^Edited 2 files/);
  // Both count as hers (an error in a file she did not change would be "other files").
  assert.match(res.content, /2 new errors in the files you changed:\nsrc\/a\.ts:2:\d+ error TS2322[^\n]*\nsrc\/b\.ts:2:\d+ error TS2322/);
  const chip = evs.find((e) => e.type === 'checks') as Extract<ChatEvent, { type: 'checks' }>;
  assert.deepEqual([...chip.chip.files].sort(), ['src/a.ts', 'src/b.ts']);
});

// ------------------------------------------------------------------ find_files

test('G9: find_files follows .gitignore, negation lines (C28) and nested ones included', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const put = (rel: string, body = 'x\n') => {
    mkdirSync(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, ...rel.split('/')), body);
  };
  put('.gitignore', '*.log\n!keep.log\nbuild/\n/secret.txt\ngen/**\n!gen/keep.ts\n');
  for (const f of ['a.ts', 'a.test.ts', 'debug.log', 'keep.log', 'secret.txt', 'src/b.ts', 'src/b.test.ts', 'src/deep/c.test.ts', 'src/deep/secret.txt', 'build/out.test.ts', 'node_modules/x/x.test.ts', '.git/HEAD', 'pkg/.gitignore', 'pkg/tmp.ts', 'pkg/main.ts', 'gen/x.ts', 'gen/keep.ts']) put(f);
  writeFileSync(join(dir, 'pkg', '.gitignore'), 'tmp.ts\n');
  try {
    symlinkSync(join(dir, 'src'), join(dir, 'linked'), 'junction');
  } catch {
    /* no links here */
  }
  const find = (args: Record<string, unknown>) => findFilesTool.run(args, ctxFor(dir));
  assert.equal(await find({ pattern: '**/*.test.ts' }), 'a.test.ts\nsrc/b.test.ts\nsrc/deep/c.test.ts\n[3 files]', 'build/, node_modules and the link are left out');
  assert.equal(await find({ pattern: '*.log' }), 'keep.log\n[1 file]', '"!keep.log" takes it back');
  assert.equal(await find({ pattern: '*.txt' }), 'src/deep/secret.txt\n[1 file]', '"/secret.txt" is the top one only');
  assert.equal(await find({ pattern: 'pkg/*.ts' }), 'pkg/main.ts\n[1 file]', 'the folder\'s own .gitignore');
  assert.equal(await find({ pattern: 'gen/*.ts' }), 'gen/keep.ts\n[1 file]');
  assert.equal(await find({ pattern: '*.{ts,log}', path: 'src/deep' }), 'src/deep/c.test.ts\n[1 file]', 'a folder, and braces');
  assert.equal(await find({ pattern: 'deep/*.ts', path: 'src' }), 'src/deep/c.test.ts\n[1 file]', 'pattern from the folder asked for');
  assert.equal(await find({ pattern: 'node_modules/**/*.ts' }), 'node_modules/x/x.test.ts\n[1 file]', 'named on purpose');
  assert.match(await find({ pattern: '**/*.ts', limit: 2 }), /^a\.test\.ts\na\.ts\n\[stopped at 2 paths/);
  assert.equal(await find({ pattern: '*.py' }), 'No files match *.py.');
  assert.equal(await find({ pattern: '*.ts', path: 'build' }), 'No files match *.ts (build is in .gitignore).');
  await assert.rejects(find({ pattern: '*', path: '../..' }), /outside the workspace/);
  assert.equal(globMatcher('src/**/*.ts')('src/a.ts'), true);
  assert.equal(globMatcher('src/**/*.ts')('lib/a.ts'), false);
  assert.equal(globMatcher('README*')('docs/README.md'), true);
  assert.equal(findFilesTool.changes, false, 'a read: it never backs an "I changed it" claim');
});

// ------------------------------------------------------------------ the measured step drop

test('G9: on the scripted task, the steps drop from 7 to 3 with the same result', async (t) => {
  // The task: "rename add to plus everywhere and tell me which test files there are" in a repo whose
  // tests sit in three folders. Before G9: one list_dir per folder and one edit_file per change.
  const seed = (ws: string) => {
    for (const d of ['src', 'src/lib', 'test']) mkdirSync(join(ws, ...d.split('/')), { recursive: true });
    writeFileSync(join(ws, 'src', 'calc.ts'), 'export const add = (a: number, b: number) => a + b;\n');
    writeFileSync(join(ws, 'src', 'lib', 'use.ts'), "import { add } from '../calc.ts';\nexport const two = add(1, 1);\n");
    writeFileSync(join(ws, 'src', 'lib', 'use.test.ts'), '// test\n');
    writeFileSync(join(ws, 'test', 'calc.test.ts'), '// test\n');
  };
  const before = [
    [call('s1', 'list_dir', { path: '.' })],
    [call('s2', 'list_dir', { path: 'src/lib' })],
    [call('s3', 'list_dir', { path: 'test' })],
    [call('s4', 'edit_file', { path: 'src/calc.ts', old_string: 'export const add', new_string: 'export const plus' })],
    [call('s5', 'edit_file', { path: 'src/lib/use.ts', old_string: 'import { add }', new_string: 'import { plus }' })],
    [call('s6', 'edit_file', { path: 'src/lib/use.ts', old_string: '= add(1, 1)', new_string: '= plus(1, 1)' })],
    text('Renamed. Test files: src/lib/use.test.ts, test/calc.test.ts.'),
  ];
  const after = [
    [call('s1', 'find_files', { pattern: '**/*.test.ts' })],
    [call('s2', 'edit_file', { edits: [{ path: 'src/calc.ts', old_string: 'export const add', new_string: 'export const plus' }, { path: 'src/lib/use.ts', old_string: 'import { add }', new_string: 'import { plus }' }, { path: 'src/lib/use.ts', old_string: '= add(1, 1)', new_string: '= plus(1, 1)' }] })],
    text('Renamed. Test files: src/lib/use.test.ts, test/calc.test.ts.'),
  ];
  const run = async (script: typeof before) => {
    const { dir, cleanup } = tempDir();
    const app = makeApp(dir, { now: START });
    t.after(() => {
      app.store.close();
      cleanup();
    });
    for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
    app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString(), precise: { checks: { doneGate: false, review: false } } } as never);
    const conv = app.store.createConversation({ title: 'Code', workspace: 'main', mode: 'coding' } as never);
    const ws = workspaceDir(app.dataDir, 'main');
    seed(ws);
    app.script.push(...script);
    const evs: ChatEvent[] = [];
    for await (const e of runTurn(app, conv.id, 'Rename add to plus everywhere and tell me which test files there are')) evs.push(e);
    const results = evs.filter((e): e is Extract<ChatEvent, { type: 'tool_result' }> => e.type === 'tool_result');
    assert.ok(results.every((r) => r.status === 'ok'), results.map((r) => r.output).join('\n'));
    return { steps: app.requests.length, calls: results.length, toolChars: results.reduce((n, r) => n + r.output.length, 0), files: [readFileSync(join(ws, 'src', 'calc.ts'), 'utf8'), readFileSync(join(ws, 'src', 'lib', 'use.ts'), 'utf8')], found: results[0]!.output, tools: app.requests[0]!.tools?.map((x) => x.name) ?? [] };
  };
  const old = await run(before);
  const now = await run(after);
  assert.deepEqual(now.files, old.files, 'the same change');
  assert.equal(now.found, 'src/lib/use.test.ts\ntest/calc.test.ts\n[2 files]');
  assert.equal(old.steps, 7);
  assert.equal(now.steps, 3);
  assert.ok(now.tools.includes('find_files') && now.tools.includes('edit_file'), 'both are in the coding core');
  // What the two tools cost in the coding core's instructions, for the record.
  const core = BUILTIN_TOOLS.filter((x) => (CORE_CODING as readonly string[]).includes(x.spec.name));
  t.diagnostic(`steps ${old.steps} -> ${now.steps}; tool calls ${old.calls} -> ${now.calls}; tool output chars ${old.toolChars} -> ${now.toolChars}; built-in core tool tokens ${tokensOf(core)} (find_files ${tokensOf([findFilesTool])}, edit_file ${tokensOf([editFileTool])})`);
});
