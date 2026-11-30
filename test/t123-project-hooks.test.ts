// T123 (G18, docs/ROADMAP_AFTER_3.42.md Track G): simple project hooks. A project's settings hold
// "After each edit run …", "Before each commit run …" and "When she's done run …". Each runs as a
// normal shell call (the usual approval; Always allow works) and what it prints reaches her next step.
// Proven here with real child processes in a real git repository and a scripted model:
// - an after-edit formatter runs once per edit call (a list of edits across two files is one run), its
//   change is in the file, in the result she reads (as a diff) and in `git diff`, and her next edit of
//   the formatted file is not refused as stale;
// - a failing before-commit hook stops the commit and shows its output; a passing one lets it through;
// - "when she's done" runs after her final answer in a turn that changed files, a failure gives her one
//   more step with its output, and a turn without edits runs nothing;
// - nothing runs in Never stored, off the record, other people's chats, groups, other apps or replays;
//   a project with no hooks has none; the route is the owner's and an update keeps the commands.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn, type AppContext, type ChatEvent } from '../src/chat.ts';
import { neverStoredContext } from '../src/never-stored.ts';
import { projectHooks, projectHooksFor, setProjectHooks } from '../src/project-hooks.ts';
import { createSaraServer } from '../src/server.ts';
import { BUILTIN_TOOLS } from '../src/tools/builtin.ts';
import { createCodingTools } from '../src/tools/coding.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const START = new Date('2026-11-30T12:00:00Z');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });

// A "formatter": double quotes become single quotes in every .js file under src/; each run is counted.
const FMT = `const fs = require('fs'); const path = require('path');
fs.appendFileSync(path.join(process.cwd(), '..', 'runs-T123.txt'), 'fmt\\n');
for (const f of fs.readdirSync('src')) if (f.endsWith('.js')) { const p = path.join('src', f); const s = fs.readFileSync(p, 'utf8'); const t = s.split('"').join("'"); if (t !== s) { fs.writeFileSync(p, t); console.log('formatted ' + p.split(path.sep).join('/')); } }
`;
// A "lint" for commits: fails while src/a.js holds a TODO.
const CHECK = `const fs = require('fs'); const path = require('path');
fs.appendFileSync(path.join(process.cwd(), '..', 'runs-T123.txt'), 'check\\n');
if (fs.readFileSync('src/a.js', 'utf8').includes('TODO')) { console.log('lint: 1 problem\\nsrc/a.js:1 no TODO left in code'); process.exit(1); }
console.log('lint: clean');
`;
// A "test run" for when she's done: fails while src/a.js holds BUG.
const DONE = `const fs = require('fs'); const path = require('path');
fs.appendFileSync(path.join(process.cwd(), '..', 'runs-T123.txt'), 'done\\n');
if (fs.readFileSync('src/a.js', 'utf8').includes('BUG')) { console.log('1 test failed: a.js still has BUG'); process.exit(1); }
console.log('all 3 tests passed');
`;

function setup(t: { after: (fn: () => void) => void }, hooks: Record<string, string>) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: START });
  for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
  for (const tool of createCodingTools(app as AppContext)) if (!app.tools.get(tool.spec.name)) app.tools.add(tool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString(), toolPermissions: { edit_file: 'auto', write_file: 'auto', git_commit: 'auto' }, precise: { checks: { doneGate: false, review: false, strongReview: false } } } as never);
  const projectId = app.planner!.projectId('Web app')!;
  const conv = app.store.createConversation({ title: 'Code', workspace: 'web', mode: 'coding', projectId } as never);
  const ws = workspaceDir(app.dataDir, conv.workspace);
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(join(ws, 'fmt.cjs'), FMT);
  writeFileSync(join(ws, 'check.cjs'), CHECK);
  writeFileSync(join(ws, 'done.cjs'), DONE);
  writeFileSync(join(ws, 'src', 'a.js'), "export const a = 'a';\n");
  writeFileSync(join(ws, 'src', 'b.js'), "export const b = 'b';\n");
  git(ws, 'init', '-q', '-b', 'main');
  git(ws, 'add', '.');
  git(ws, 'commit', '-q', '-m', 'start');
  setProjectHooks(app as AppContext, projectId, hooks);
  resetEditGuard();
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const runs = () => (existsSync(join(ws, '..', 'runs-T123.txt')) ? readFileSync(join(ws, '..', 'runs-T123.txt'), 'utf8').trim().split('\n') : []);
  return { app, conv, ws, projectId, runs };
}

async function turn(app: TestApp, convId: string, msg: string, onApproval?: (e: Extract<ChatEvent, { type: 'approval' }>) => void): Promise<ChatEvent[]> {
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, convId, msg)) {
    evs.push(e);
    if (e.type === 'approval') (onApproval ?? ((x) => app.approvals.decide(x.approvalId, true)))(e);
  }
  return evs;
}
const results = (evs: ChatEvent[]) => evs.filter((e): e is Extract<ChatEvent, { type: 'tool_result' }> => e.type === 'tool_result');

test('G18: an after-edit formatter runs once per edit call, its change is in the diff, and Always allow works', async (t) => {
  const { app, conv, ws, runs } = setup(t, { afterEdit: 'node fmt.cjs' });
  app.script.push(
    // One call, a list of edits across two files: one run of the formatter.
    [call('e1', 'edit_file', { edits: [{ path: 'src/a.js', old_string: "'a'", new_string: '"A"' }, { path: 'src/b.js', old_string: "'b'", new_string: '"B"' }] })],
    [call('w1', 'write_file', { path: 'src/c.js', content: 'export const c = "C";\n' })],
    // The formatted text: her next edit of a file the formatter changed is not refused as stale.
    [call('e2', 'edit_file', { path: 'src/a.js', old_string: "'A'", new_string: "'AA'" })],
    text('Done.'),
  );
  const cards: string[] = [];
  const evs = await turn(app, conv.id, 'make the constants upper case', (e) => {
    cards.push(e.name);
    // "Always allow this tool" on the first card.
    app.approvals.decide(e.approvalId, true, 'tool');
  });
  assert.deepEqual(runs(), ['fmt', 'fmt', 'fmt'], 'once per edit call: the two-file list is one run');
  assert.deepEqual(cards, ['shell'], 'one card, the first time; Always allow covers the rest');
  assert.equal(app.settings.get().toolPermissions?.shell, 'auto');
  const byId = new Map(results(evs).map((r) => [r.id, r]));
  for (const id of ['e1', 'w1', 'e2']) assert.equal(byId.get(id)?.status, 'ok', `${id}: ${byId.get(id)?.output}`);
  assert.equal(byId.get('e1~after-edit')?.status, 'ok', 'the hook is its own step in the timeline');
  // What she reads next: the hook's output and its change as a diff, in the edit's own result.
  const e1 = app.store.messages(conv.id).find((m) => m.role === 'tool' && m.meta?.toolCallId === 'e1')!.content;
  assert.match(e1, /\[After each edit, the project ran: node fmt\.cjs\]/);
  assert.match(e1, /formatted src\/a\.js/);
  assert.match(e1, /It changed your edit \(this is in the file now\):/);
  assert.match(e1, /^-export const a = "A";$/m);
  assert.match(e1, /^\+export const a = 'A';$/m);
  assert.match(e1, /^\+export const b = 'B';$/m);
  // On disk and in git's diff.
  assert.equal(readFileSync(join(ws, 'src', 'a.js'), 'utf8'), "export const a = 'AA';\n");
  assert.equal(readFileSync(join(ws, 'src', 'c.js'), 'utf8'), "export const c = 'C';\n");
  const diff = git(ws, 'diff');
  assert.match(diff, /^\+export const a = 'AA';$/m);
  assert.match(diff, /^\+export const b = 'B';$/m);
  assert.doesNotMatch(diff, /"/, 'no double quote is left in the diff');
  // The hook's own tool row never reaches the model as a separate result (no request for it).
  const last = app.requests.at(-1)!;
  assert.ok(!last.messages.some((m) => m.role === 'tool' && m.toolCallId.includes('~after-edit')));
});

test('G18: a failing before-commit hook stops the commit and shows its output; a passing one lets it through', async (t) => {
  const { app, conv, ws, runs } = setup(t, { beforeCommit: 'node check.cjs' });
  app.settings.update({ toolPermissions: { ...app.settings.get().toolPermissions, shell: 'auto' } });
  writeFileSync(join(ws, 'src', 'a.js'), "export const a = 'a2'; // TODO\n");
  app.script.push(
    [call('c1', 'git_commit', { message: 'Add a' })],
    [call('e1', 'edit_file', { path: 'src/a.js', old_string: ' // TODO', new_string: '' })],
    [call('c2', 'git_commit', { message: 'Add a' })],
    text('Committed.'),
  );
  const evs = await turn(app, conv.id, 'commit it');
  const byId = new Map(results(evs).map((r) => [r.id, r]));
  assert.equal(byId.get('c1')?.status, 'error');
  assert.match(byId.get('c1')!.output, /Not committed: the project's before-commit command failed: node check\.cjs/);
  assert.match(byId.get('c1')!.output, /src\/a\.js:1 no TODO left in code/, 'its output is shown');
  assert.equal(byId.get('c1~before-commit')?.status, 'ok', 'the hook ran as a shell step (it exited 1)');
  // What the model read for the first commit is the hook's failure.
  const second = app.requests[1]!;
  const r1 = second.messages.find((m) => m.role === 'tool' && m.toolCallId === 'c1');
  assert.match(r1?.content ?? '', /no TODO left in code/);
  assert.equal(byId.get('c2')?.status, 'ok', byId.get('c2')?.output);
  assert.match(byId.get('c2')!.output, /^\[Before commit, the project ran: node check\.cjs \(exit code 0/);
  assert.deepEqual(runs(), ['check', 'check']);
  assert.deepEqual(git(ws, 'log', '--format=%s').trim().split('\n'), ['Add a', 'start'], 'one commit, after the hook passed');
});

test('G18: "when she\'s done" runs after her answer in a turn with edits; a failure gives her one more step', async (t) => {
  const { app, conv, runs } = setup(t, { whenDone: 'node done.cjs' });
  app.settings.update({ toolPermissions: { ...app.settings.get().toolPermissions, shell: 'auto' } });
  // A turn without edits runs nothing.
  app.script.push(text('Hi Alex.'));
  await turn(app, conv.id, 'hello');
  assert.deepEqual(runs(), []);
  assert.equal(app.requests.length, 1);
  app.script.push(
    [call('e1', 'edit_file', { path: 'src/a.js', old_string: "'a'", new_string: "'a' // BUG" })],
    text('Done.'),
    [call('e2', 'edit_file', { path: 'src/a.js', old_string: " // BUG", new_string: '' })],
    text('Fixed, the tests pass now.'),
  );
  const evs = await turn(app, conv.id, 'change a');
  assert.deepEqual(runs(), ['done', 'done'], 'after "Done." (failed) and after the fix (passed)');
  assert.equal(app.requests.length, 5, 'one more step after the failure, none after the pass');
  const note = JSON.stringify(app.requests[3]!.messages.slice(-2));
  assert.match(note, /when you finished, the project's when-done command failed: node done\.cjs/);
  assert.match(note, /1 test failed: a\.js still has BUG/);
  const shells = results(evs).filter((r) => r.name === 'shell');
  assert.equal(shells.length, 2, 'each run is a step in the timeline');
  assert.equal(evs.at(-1)?.type, 'done');
});

test('G18: nothing runs in Never stored, off the record, other people\'s chats, groups, other apps or replays', async (t) => {
  const { app, conv, projectId, runs } = setup(t, { afterEdit: 'node fmt.cjs', beforeCommit: 'node check.cjs', whenDone: 'node done.cjs' });
  const a = app as AppContext;
  assert.ok(projectHooksFor(a, conv, { tools: 5 }), 'the owner\'s own chat in the project has them');
  assert.equal(projectHooksFor(a, conv, { tools: 5, group: true }), undefined, 'group');
  assert.equal(projectHooksFor(a, conv, { tools: 5, external: true }), undefined, 'another app or an outside request');
  assert.equal(projectHooksFor(a, conv, { tools: 5, replay: true }), undefined, 'replay');
  assert.equal(projectHooksFor(a, conv, { tools: 0 }), undefined, 'no tools');
  assert.equal(projectHooksFor(a, { ...conv, partner: 'friend-1' }, { tools: 5 }), undefined, 'a partner\'s chat');
  assert.equal(projectHooksFor({ ...a, member: { id: 'm1' } } as never, conv, { tools: 5 }), undefined, 'a household member');
  assert.equal(projectHooksFor({ ...a, offRecord: true } as never, conv, { tools: 5 }), undefined, 'off the record');
  assert.equal(projectHooksFor(neverStoredContext(a, {}), conv, { tools: 5 }), undefined, 'Never stored');
  assert.equal(projectHooksFor(a, { ...conv, projectId: null }, { tools: 5 }), undefined, 'not in a project');
  assert.deepEqual(runs(), []);
  // Another project with nothing set: no hooks (and the store row is not even made).
  const other = app.planner!.projectId('Other')!;
  assert.deepEqual(projectHooks(a, other), { afterEdit: '', beforeCommit: '', whenDone: '' });
  assert.equal(projectHooksFor(a, { ...conv, projectId: other }, { tools: 5 }), undefined);
  assert.ok(projectId !== other);
});

test('G18: the project route is the owner\'s; empty by default, saved per project, cleared on delete', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: START });
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex' });
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const H = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  const p = (await req('POST', '/api/projects', { name: 'Site', workspace: 'site' })).body;
  const q = (await req('POST', '/api/projects', { name: 'Other' })).body;
  assert.deepEqual((await req('GET', `/api/projects/${p.id}/hooks`)).body, { afterEdit: '', beforeCommit: '', whenDone: '' }, 'off by default');
  const put = await req('PUT', `/api/projects/${p.id}/hooks`, { afterEdit: '  npx prettier --write .\n', beforeCommit: 'npm test' });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body, { afterEdit: 'npx prettier --write .', beforeCommit: 'npm test', whenDone: '' });
  // A partial save keeps the others.
  assert.deepEqual((await req('PUT', `/api/projects/${p.id}/hooks`, { whenDone: 'npm run lint' })).body, { afterEdit: 'npx prettier --write .', beforeCommit: 'npm test', whenDone: 'npm run lint' });
  assert.deepEqual((await req('GET', `/api/projects/${q.id}/hooks`)).body, { afterEdit: '', beforeCommit: '', whenDone: '' }, 'per project');
  // Private: never in the project list or the project page.
  assert.doesNotMatch(JSON.stringify((await req('GET', '/api/projects')).body), /prettier/);
  assert.doesNotMatch(JSON.stringify((await req('GET', `/api/projects/${p.id}`)).body), /prettier/);
  assert.equal((await req('GET', '/api/projects/9999/hooks')).status, 404);
  assert.equal((await req('DELETE', `/api/projects/${p.id}`)).status, 200);
  assert.deepEqual(projectHooks(app as AppContext, p.id), { afterEdit: '', beforeCommit: '', whenDone: '' }, 'gone with the project');
});
