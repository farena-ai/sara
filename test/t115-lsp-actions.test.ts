// T115 (G10, docs/ROADMAP_AFTER_3.42.md): language servers that can act. A rename across three
// files lands as one change (one snapshot, one timeline row, one Undo puts all three back); code
// actions list and apply (a quick fix with its edit, an organise-imports action resolved later, a
// command whose edit comes back through workspace/applyEdit); the edits go through edit_file's
// guards (stale-write refusal, all or nothing, nothing outside the workspace, no file creation);
// the tools follow edit_file's permission; the Doctor line names the servers found. Against the
// fake server in test/fixtures/fake-lsp.mjs, plus a real TypeScript language server when the
// repo's own node_modules has one.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { doneGateWhy } from '../src/done-gate.ts';
import { runDoctor } from '../src/doctor.ts';
import { LspEngine, serversFound, type LspCommand } from '../src/lsp.ts';
import { applyFileEdits, applyTextEdits } from '../src/lsp-edits.ts';
import { lspWrites } from '../src/lsp-writes.ts';
import { timelineOf } from '../src/timeline.ts';
import { noteSeen, resetEditGuard } from '../src/tools/edit-guard.ts';
import { createLspTools } from '../src/tools/lsp.ts';
import type { Permission, ToolContext } from '../src/tools/types.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { call, makeApp, ROOT, tempDir, text } from './helpers.ts';

const FAKE = join(ROOT, 'test', 'fixtures', 'fake-lsp.mjs');
const NOW = new Date('2026-11-30T12:00:00Z');
const engines: LspEngine[] = [];
const cleanups: (() => void)[] = [];
after(() => {
  for (const e of engines) e.stopAll();
  for (const c of cleanups) c();
});
const fakeEngine = (mode = '') => {
  const e = new LspEngine({ resolve: (lang) => (lang === 'typescript' ? { command: process.execPath, args: [FAKE], env: { FAKE_LSP_MODE: mode } } : undefined), timeoutMs: 8000 });
  engines.push(e);
  return e;
};
const A = 'export function greet(name: string) {\n  return `hi ${name}`;\n}\n';
const B = "import { greet } from './a.ts';\n\nexport const twice = (n: string) => greet(n) + greet(n);\n";
const C = "import { greet } from './a.ts';\nimport { twice } from './b.ts';\n\nconsole.log(greet('x'), twice('y'));\n";
const project = (ws: string) => {
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(join(ws, 'src', 'a.ts'), A);
  writeFileSync(join(ws, 'src', 'b.ts'), B);
  writeFileSync(join(ws, 'src', 'c.ts'), C);
};
const read = (ws: string, f: string) => readFileSync(join(ws, f), 'utf8');
const ctxFor = (ws: string, conversationId = 'conv-t115'): ToolContext => ({ workspaceDir: ws, signal: AbortSignal.timeout(20_000), sandbox: { mode: 'none', network: false, detail: '' }, conversationId });

test('a rename across three files is one change, and one Undo puts all three back', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const engine = fakeEngine();
  app.lsp = engine;
  for (const tool of createLspTools(() => app.lsp)) app.tools.add(tool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1' }], defaultProviderId: 'p', defaultModel: 'm', disclosureAcceptedAt: NOW.toISOString() });
  const conv = app.store.createConversation();
  const ws = workspaceDir(app.dataDir, conv.workspace);
  project(ws);

  app.script.push([call('c1', 'code_rename', { path: 'src/a.ts', line: 1, column: 17, new_name: 'welcome' })], text('Renamed.'));
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, conv.id, 'rename greet to welcome')) evs.push(e);
  const res = evs.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }> | undefined;
  assert.equal(res?.status, 'ok', String(res?.output));
  assert.match(String(res?.output), /Renamed to welcome: 6 places in 3 files/);
  for (const f of ['src/a.ts', 'src/b.ts', 'src/c.ts']) {
    assert.doesNotMatch(read(ws, f), /\bgreet\b/, `${f} has no old name left`);
    assert.match(read(ws, f), /\bwelcome\b/);
  }
  assert.equal(read(ws, 'src/b.ts'), B.replaceAll('greet', 'welcome'), 'the rest of the file is untouched');

  // One call, one snapshot, one timeline row (kind files) with Undo.
  const rows = timelineOf(app).list({ limit: 10 }).filter((r) => r.conversationId === conv.id);
  assert.equal(rows.length, 1, 'one change on the timeline');
  assert.equal(rows[0].kind, 'files');
  assert.equal(rows[0].canRevert, true);
  await timelineOf(app).revert(rows[0].id);
  assert.equal(read(ws, 'src/a.ts'), A);
  assert.equal(read(ws, 'src/b.ts'), B);
  assert.equal(read(ws, 'src/c.ts'), C);
});

test('code actions: listed without changing anything, then a quick fix, organise imports and a command apply', async () => {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const ws = join(dir, 'ws');
  mkdirSync(join(ws, 'src'), { recursive: true });
  const original = "import { z } from './z.ts';\nimport { a } from './a.ts';\n\nexport const v = oops + a + z;\n";
  writeFileSync(join(ws, 'src', 'm.ts'), original);
  resetEditGuard();
  const engine = fakeEngine();
  const tools = createLspTools(() => engine);
  const actions = tools.find((x) => x.spec.name === 'code_actions')!;
  const ctx = ctxFor(ws);

  const list = String(await actions.run({ path: 'src/m.ts', line: 4, column: 18 }, ctx));
  assert.match(list, /1\. Declare 'oops' \(quickfix, preferred\)/);
  assert.match(list, /2\. Organize imports \(source\.organizeImports\)/);
  assert.match(list, /3\. Add a header comment \(refactor\.rewrite\)/);
  assert.equal(read(ws, 'src/m.ts'), original, 'listing changes nothing');
  assert.equal(lspWrites('code_actions', { path: 'src/m.ts' }), false);
  assert.equal(lspWrites('code_actions', { path: 'src/m.ts', apply: 1 }), true);

  const fixed = String(await actions.run({ path: 'src/m.ts', line: 4, column: 18, apply: 1 }, ctx));
  assert.match(fixed, /Applied "Declare 'oops'" in 1 file:\nsrc\/m\.ts \(1 edit\)/);
  assert.equal(read(ws, 'src/m.ts'), "import { z } from './z.ts';\nimport { a } from './a.ts';\n\nconst oops = 1;\nexport const v = oops + a + z;\n");

  // Organise imports needs no line; its edit comes from codeAction/resolve.
  const organised = String(await actions.run({ path: 'src/m.ts', kind: 'organize_imports', apply: 1 }, ctx));
  assert.match(organised, /Applied "Organize imports"/);
  assert.ok(read(ws, 'src/m.ts').startsWith("import { a } from './a.ts';\nimport { z } from './z.ts';\n"), read(ws, 'src/m.ts'));

  // A command: the server sends the edit back with workspace/applyEdit while it runs.
  const header = String(await actions.run({ path: 'src/m.ts', line: 1, kind: 'refactor', apply: 1 }, ctx));
  assert.match(header, /Applied "Add a header comment"/);
  assert.ok(read(ws, 'src/m.ts').startsWith('// header\n'));

  await assert.rejects(actions.run({ path: 'src/m.ts', line: 1, kind: 'refactor', apply: 7 }, ctx), /apply must be a number from 1 to 1.*Nothing was changed/);
});

test('the edits go through edit_file’s guards: stale file, outside the workspace, made files; all or nothing', async () => {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const ws = join(dir, 'ws');
  project(ws);
  resetEditGuard();
  const ctx = ctxFor(ws);
  const rename = (e: LspEngine) => createLspTools(() => e).find((x) => x.spec.name === 'code_rename')!;

  // She read b.ts, then something else changed it: the whole rename is refused, no file changes.
  await noteSeen(ctx, join(ws, 'src', 'b.ts'));
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(ws, 'src', 'b.ts'), `${B}// edited elsewhere\n`);
  await assert.rejects(rename(fakeEngine()).run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'hello' }, ctx), /src\/b\.ts changed since you last read it/);
  assert.equal(read(ws, 'src/a.ts'), A, 'a.ts untouched');
  assert.equal(read(ws, 'src/c.ts'), C, 'c.ts untouched');
  resetEditGuard();

  await assert.rejects(rename(fakeEngine('outside')).run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'hello' }, ctx), /outside the workspace/);
  await assert.rejects(rename(fakeEngine('create')).run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'hello' }, ctx), /make a file/);
  assert.equal(read(ws, 'src/a.ts'), A);
  assert.ok(!existsSync(join(dir, 'elsewhere.ts')) && !existsSync(join(ws, 'new.ts')));

  // A write that fails half way puts the files already written back.
  await assert.rejects(
    applyFileEdits(ctx, [
      { path: 'src/a.ts', abs: join(ws, 'src', 'a.ts'), edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// x\n' }] },
      { path: 'src/gone.ts', abs: join(ws, 'src', 'gone.ts'), edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'x' }] },
    ]),
    /File not found: src\/gone\.ts/,
  );
  assert.equal(read(ws, 'src/a.ts'), A, 'nothing written when one file fails');

  // A rename that breaks the syntax says so, like edit_file.
  const out = String(await rename(fakeEngine()).run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'bad(' }, ctx).catch((e: Error) => e.message));
  assert.match(out, /SYNTAX ERROR: src\/a\.ts as it is now does not parse/);
});

test('text edits: line endings, several on one line, characters as UTF-16, overlap refused', () => {
  const at = (l: number, c: number) => ({ line: l, character: c });
  assert.equal(applyTextEdits('one\r\ntwo two\r\nthree', [{ range: { start: at(1, 0), end: at(1, 3) }, newText: 'TWO' }, { range: { start: at(1, 4), end: at(1, 7) }, newText: 'TWO' }]), 'one\r\nTWO TWO\r\nthree');
  assert.equal(applyTextEdits('😀 x = 1', [{ range: { start: at(0, 3), end: at(0, 4) }, newText: 'y' }]), '😀 y = 1', 'the emoji is two UTF-16 units');
  assert.equal(applyTextEdits('ab', [{ range: { start: at(0, 99), end: at(5, 0) }, newText: '!' }]), 'ab!', 'past the end is the end');
  assert.throws(() => applyTextEdits('abcdef', [{ range: { start: at(0, 0), end: at(0, 4) }, newText: '' }, { range: { start: at(0, 2), end: at(0, 5) }, newText: '' }]), /overlap/);
});

test('they follow edit_file: Ask there asks here, Off there is off here; a list never asks', async () => {
  let perm: Permission = 'ask';
  const tools = createLspTools(() => fakeEngine(), { writePermission: () => perm });
  const rename = tools.find((x) => x.spec.name === 'code_rename')!;
  const actions = tools.find((x) => x.spec.name === 'code_actions')!;
  assert.equal(rename.defaultPermission, 'auto');
  assert.equal(rename.asksFirst?.({}), true);
  assert.equal(actions.asksFirst?.({ path: 'a.ts' }), false);
  assert.equal(actions.asksFirst?.({ path: 'a.ts', apply: 1 }), true);
  perm = 'auto';
  assert.equal(rename.asksFirst?.({}), false);
  perm = 'never';
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  project(join(dir, 'ws'));
  await assert.rejects(rename.run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'x' }, ctxFor(join(dir, 'ws'))), /turned off/);
  assert.equal(read(join(dir, 'ws'), 'src/a.ts'), A);
});

test('the done gate counts a rename or an applied action as a change; a list is not one', () => {
  const ok = (name: string, args: Record<string, unknown>) => ({ name, status: 'ok' as const, args, output: '' });
  assert.equal(doneGateWhy({ receipts: [ok('code_rename', { path: 'a.ts' })], reply: 'Done.', testCommand: 'npm test', ownerText: 'rename it' })?.why, 'not-run');
  assert.equal(doneGateWhy({ receipts: [ok('code_actions', { path: 'a.ts', apply: 2 })], reply: 'Done.', testCommand: 'npm test', ownerText: 'fix it' })?.why, 'not-run');
  assert.equal(doneGateWhy({ receipts: [ok('code_actions', { path: 'a.ts' })], reply: 'Done.', testCommand: 'npm test', ownerText: 'what can it fix' }), undefined);
});

test('Doctor: one quiet line saying which language servers were found', async () => {
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const exe = process.platform === 'win32' ? '.cmd' : '';
  writeFileSync(join(bin, `clangd${exe}`), '');
  writeFileSync(join(bin, `lua-language-server${exe}`), '');
  const env = { PATH: bin, PATHEXT: '.CMD' };
  const found = serversFound(env).filter((s) => s.found).map((s) => s.language);
  assert.deepEqual(found, ['c', 'lua']);
  const app = makeApp(dir, { now: NOW });
  try {
    const checks = await runDoctor({ dataDir: dir, settings: app.settings, vault: app.vault, providerTimeoutS: 1, lspServers: () => serversFound(env) });
    const line = checks.find((c) => c.name === 'Language servers (optional)');
    assert.equal(line?.status, 'ok');
    assert.equal(line?.detail, 'found: c (clangd), lua (lua-language-server)');
    const none = await runDoctor({ dataDir: dir, settings: app.settings, vault: app.vault, providerTimeoutS: 1, lspServers: () => serversFound({ PATH: join(dir, 'nothing') }) });
    const l2 = none.find((c) => c.name === 'Language servers (optional)');
    assert.equal(l2?.status, 'ok', 'optional: never a warning');
    assert.match(l2?.detail ?? '', /^none on PATH; .*clangd, jdtls, csharp-ls, intelephense, solargraph, lua-language-server, kotlin-language-server\)$/);
  } finally {
    app.store.close();
  }
});

/** The repo's own TypeScript language server, if its node_modules has one (nothing is installed). */
async function realTypeScriptServer(): Promise<LspCommand | undefined> {
  const tls = join(ROOT, 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs');
  if (existsSync(tls)) return { command: process.execPath, args: [tls, '--stdio'] };
  // TypeScript 7's native compiler is a language server too (tsc --lsp --stdio).
  try {
    const m = (await import(pathToFileURL(join(ROOT, 'node_modules', 'typescript', 'lib', 'getExePath.js')).href)) as { default: () => string };
    const exe = m.default();
    return existsSync(exe.replace(/^\\\\\?\\/, '')) ? { command: exe, args: ['--lsp', '--stdio'] } : undefined;
  } catch {
    return undefined;
  }
}

test('a real TypeScript language server renames across a fixture repo', async (t) => {
  const cmd = await realTypeScriptServer();
  if (!cmd) return t.skip('no TypeScript language server in node_modules');
  const { dir, cleanup } = tempDir();
  cleanups.push(cleanup);
  const ws = join(dir, 'repo');
  project(ws);
  writeFileSync(join(ws, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'es2022', module: 'nodenext', strict: true, noEmit: true, allowImportingTsExtensions: true }, include: ['src'] }));
  const engine = new LspEngine({ resolve: (lang) => (lang === 'typescript' ? cmd : undefined), timeoutMs: 60_000 });
  engines.push(engine);
  resetEditGuard();
  const rename = createLspTools(() => engine).find((x) => x.spec.name === 'code_rename')!;
  const out = String(await rename.run({ path: 'src/a.ts', line: 1, column: 17, new_name: 'welcome' }, ctxFor(ws, 'conv-real')));
  t.diagnostic(`${engine.serverInfo(ws, 'typescript')?.name ?? 'server'}: ${out.split('\n')[0]}`);
  assert.match(out, /in 3 files/);
  assert.equal(read(ws, 'src/a.ts'), A.replace('greet', 'welcome'));
  assert.equal(read(ws, 'src/b.ts'), B.replaceAll('greet', 'welcome'));
  assert.equal(read(ws, 'src/c.ts'), C.replaceAll('greet', 'welcome'));

  // And a source action from the same server: organise imports sorts them.
  writeFileSync(join(ws, 'src', 'd.ts'), "import { twice } from './b.ts';\nimport { welcome } from './a.ts';\n\nconsole.log(welcome('x'), twice('y'));\n");
  const actions = createLspTools(() => engine).find((x) => x.spec.name === 'code_actions')!;
  const done = String(await actions.run({ path: 'src/d.ts', kind: 'organize_imports', apply: 1 }, ctxFor(ws, 'conv-real')));
  t.diagnostic(done.split('\n')[0]);
  assert.match(done, /^Applied "/);
  assert.equal(read(ws, 'src/d.ts'), "import { welcome } from './a.ts';\nimport { twice } from './b.ts';\n\nconsole.log(welcome('x'), twice('y'));\n");
});
