// T113 (G5, G6): `sara-chat run` and `sara-chat code` against a throwaway Sara with a scripted model.
// The CLI runs as its own process on a temp repo: her file tools and `node --test` run there, the
// JSON events and the three exit codes of a headless run, the terminal's y/n and diff, and nothing
// written to the server's workspaces.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { AuditTrail, setAuditTrail } from '../src/audit-trail.ts';
import { OwnerAuth } from '../src/auth.ts';
import { policy, PolicyStore, setPolicy } from '../src/policy-profile.ts';
import { createSaraServer } from '../src/server.ts';
import { editFileTool, listDir, readFileTool, searchTool, shellTool, writeFileTool } from '../src/tools/builtin.ts';
import { allowList, hasTestScript, lineDiff, LocalFolder, verdict, type TurnSummary } from '../clients/cli/code.ts';
import { parseArgs } from '../clients/cli/sara.ts';
import { call, makeApp, ROOT, tempDir, text } from './helpers.ts';

type Json = Record<string, unknown>;
const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T12:00:00Z') };
const app = makeApp(dir, clock);
for (const t of [readFileTool, writeFileTool, editFileTool, listDir, searchTool, shellTool]) app.tools.add(t);
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
setAuditTrail(new AuditTrail(dir, { key: () => 'k', policyRev: () => policy().get().rev }));
setPolicy(new PolicyStore(dir));
let base = '';
before(async () => {
  app.settings.update({ providers: [{ id: 'fake', label: 'Fake', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' }], defaultProviderId: 'fake', defaultModel: 'fake-small', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), toolPermissions: { shell: 'ask' } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});

/** A small repo with a bug in add() and a node:test file for it. */
function repo(name: string): string {
  const d = join(dir, 'repos', name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ name, type: 'module', scripts: { test: 'node --test' } }));
  writeFileSync(join(d, 'add.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(join(d, 'add.test.js'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './add.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n");
  writeFileSync(join(d, '.env'), 'SECRET=1\n');
  return d;
}

/** Runs the CLI in `cwd`; `input` lines are written to its stdin one by one as it asks. */
function cli(args: string[], cwd: string, o: { env?: Json; input?: string[] } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolveP) => {
    // Without the test runner's own marker, so `node --test` in the repo runs its tests.
    const { NODE_TEST_CONTEXT: _runner, ...env } = process.env;
    const p = spawn(process.execPath, [join(ROOT, 'clients', 'cli', 'sara.ts'), ...args], { cwd, env: { ...env, NO_COLOR: '1', SARA_URL: base, SARA_TOKEN: token, SARA_CHAT_CONFIG_DIR: join(dir, 'cli-config'), ...(o.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const input = [...(o.input ?? [])];
    p.stdout.on('data', (d) => {
      out += String(d);
      // Answer each question as it is asked (the chat prompt, a y/n), like a person would.
      if (/(you: |\] )$/.test(out) && input.length) p.stdin.write(`${input.shift()}\n`);
    });
    p.stderr.on('data', (d) => (err += String(d)));
    if (!o.input) p.stdin.end();
    p.on('close', (code) => resolveP({ code: code ?? -1, out, err }));
  });
}
const events = (out: string): Json[] => out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Json);
/** Files the server's workspace of that name holds (none: never made, or left empty). */
const serverFiles = (name: string): string[] => (existsSync(join(dir, 'workspaces', name)) ? readdirSync(join(dir, 'workspaces', name)) : []);

test('T113 run: a scripted fix with --json: events, the edit and test run happen locally, exit 0', async () => {
  const d = repo('fix-ok');
  app.script.push(
    [call('r1', 'read_file', { path: 'add.js' })],
    [call('e1', 'edit_file', { path: 'add.js', old_string: 'a - b', new_string: 'a + b' })],
    [call('s1', 'shell', { command: 'node --test' })],
    text('Fixed add(); the test passes now.'),
  );
  const r = await cli(['run', 'Fix add() so the test passes', '--dir', '.', '--json', '--allow', 'shell,edits'], d);
  assert.equal(r.code, 0, r.out + r.err);
  const ev = events(r.out);
  assert.equal(ev[0].type, 'start');
  for (const t of ['tool_call', 'ran_here', 'tool_result', 'approval', 'reply', 'checks', 'end']) assert.ok(ev.some((e) => e.type === t), t);
  assert.deepEqual(ev.slice(-3).map((e) => e.type), ['reply', 'checks', 'end']);
  assert.deepEqual(ev.filter((e) => e.type === 'tool_call').map((e) => [e.step, e.name]), [[1, 'read_file'], [2, 'edit_file'], [3, 'shell']]);
  assert.equal(ev.find((e) => e.type === 'approval')?.answer, 'allowed');
  assert.match(String(ev.find((e) => e.type === 'tool_result' && e.name === 'shell')?.output), /^\[exit code 0, .*in the local terminal\]/);
  assert.match(String(ev.find((e) => e.type === 'reply')?.text), /Fixed add/);
  assert.match(String(ev.find((e) => e.type === 'tool_result' && e.name === 'edit_file')?.output), /^Edited add\.js\.\nVerified: add\.js reads back as written\.$/, 'read back here, not on the server');
  assert.deepEqual(ev.find((e) => e.type === 'checks'), { type: 'checks', passed: true, problems: [], claims: 0, filesChanged: ['add.js'], tests: { runs: 1, lastExit: 0, afterLastChange: true } });
  assert.deepEqual(ev.at(-1), { type: 'end', exit: 0, reason: 'done', conversation: ev[0].conversation });
  assert.equal(readFileSync(join(d, 'add.js'), 'utf8'), 'export const add = (a, b) => a + b;\n');
  const conv = app.store.getConversation(String(ev[0].conversation))!;
  assert.equal(conv.mode, 'coding');
  assert.deepEqual(serverFiles(conv.workspace), [], 'nothing written to the server workspace');
});

test('T113 run: tests that still fail after her change exit 1 (checks failed)', async () => {
  const d = repo('fix-bad');
  app.script.push(
    [call('e2', 'edit_file', { path: 'add.js', old_string: 'a - b', new_string: 'a * b' })],
    [call('s2', 'shell', { command: 'node --test' })],
    text('I changed add(), but the test still fails.'),
  );
  const r = await cli(['run', 'Fix add()', '--json', '--allow', 'shell', '--allow', 'edits'], d);
  assert.equal(r.code, 1, r.out + r.err);
  const ev = events(r.out);
  const checks = ev.find((e) => e.type === 'checks')!;
  assert.equal(checks.passed, false);
  assert.match(String((checks.problems as string[]).join(' ')), /last test run failed \(exit code 1\)/);
  assert.deepEqual(ev.at(-1)?.reason, 'checks_failed');
});

test('T113 run: a command that is not in --allow stops the run for its approval, exit 2', async () => {
  const d = repo('needs-ok');
  app.script.push([call('s3', 'shell', { command: 'node --test' })], text('never seen'));
  const r = await cli(['run', 'Run the tests', '--json', '--allow', 'edits'], d);
  app.script.length = 0;
  assert.equal(r.code, 2, r.out + r.err);
  const ev = events(r.out);
  assert.deepEqual(ev.find((e) => e.type === 'approval'), { type: 'approval', id: 's3', name: 'shell', summary: ev.find((e) => e.type === 'approval')!.summary, answer: 'stopped', where: 'card' });
  const end = ev.at(-1)!;
  assert.equal(end.reason, 'approval');
  assert.equal((end.approval as Json).name, 'shell');
  assert.ok(!ev.some((e) => e.type === 'ran_here'), 'the command never ran here');
});

test('T113 run: a write the card does not ask about still needs --allow (exit 2, nothing written)', async () => {
  const d = repo('write-stop');
  app.script.push([call('w4', 'write_file', { path: 'notes.md', content: 'hi' })], text('never seen'));
  const r = await cli(['run', 'Write notes', '--json'], d);
  app.script.length = 0;
  assert.equal(r.code, 2, r.out + r.err);
  assert.equal(existsSync(join(d, 'notes.md')), false);
  assert.equal(events(r.out).find((e) => e.type === 'approval')?.where, 'local');
});

test('T113 run: not signed in or no task: exit 3 with a JSON end line', async () => {
  const d = repo('no-sign-in');
  const r = await cli(['run', 'Anything', '--json'], d, { env: { SARA_URL: '', SARA_TOKEN: '' } });
  assert.equal(r.code, 3);
  assert.equal(events(r.out).at(-1)?.reason, 'could_not_run');
  assert.equal((await cli(['run', '--json'], d)).code, 3);
});

test('T113 code: she reads, the diff is shown, the edit and node --test run here after a y', async () => {
  const d = repo('my-repo');
  app.script.push(
    [call('r5', 'read_file', { path: 'add.js' })],
    [call('e5', 'edit_file', { path: 'add.js', old_string: 'a - b', new_string: 'a + b' })],
    [call('s5', 'shell', { command: 'node --test' })],
    text('Fixed, and the test passes.'),
  );
  // The message, then y for the edit, y for her command card, then /quit.
  const r = await cli(['code'], d, { input: ['Fix add() and run the tests', 'y', 'y', '/quit'] });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /works in .*my-repo on this computer/);
  assert.match(r.out, /Edit add\.js\n- export const add = \(a, b\) => a - b;\n\+ export const add = \(a, b\) => a \+ b;/);
  assert.match(r.out, /Apply this change\? \[y\/N/);
  assert.match(r.out, /wants to: .*node --test[\s\S]*Allow it\? \[y\/N\]/);
  assert.match(r.out, /tests 1[\s\S]*pass 1/, 'node --test ran here and its output was shown');
  assert.match(r.out, /\[exit code 0, .*in the local terminal\]/);
  assert.match(r.out, /Sara: Fixed, and the test passes\./);
  assert.equal(readFileSync(join(d, 'add.js'), 'utf8'), 'export const add = (a, b) => a + b;\n');
  const conv = app.store.listConversations().find((c) => c.title.endsWith('my-repo'))!;
  assert.deepEqual(serverFiles(conv.workspace), [], 'nothing written to the server workspace');
  // Her memory and the conversation are on the server.
  assert.match(String(app.store.messages(conv.id).at(-1)?.content), /Fixed/);
});

test('T113 code: a declined edit writes nothing; .env is never read', async () => {
  const d = repo('declined');
  app.script.push([call('r6', 'read_file', { path: '.env' })], [call('w6', 'write_file', { path: 'x.txt', content: 'x' })], text('OK.'));
  const r = await cli(['code'], d, { input: ['Look around', 'n', '/quit'] });
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(existsSync(join(d, 'x.txt')), false);
  assert.match(r.out, /failed: (Error: )?Sara doesn't read or change env files/);
  assert.match(r.out, /failed: (Error: )?The owner declined this change in the terminal/);
});

test('T113 parts: verdict, diff, --allow and the local folder', async () => {
  const base: TurnSummary = { text: '', receipts: [], claims: 0, stopped: false };
  const rc = (name: string, args: Json, output = '', status: 'ok' | 'error' = 'ok') => ({ id: name, name, args, status, output });
  assert.equal(verdict(base, { testScript: true }).exit, 0, 'a question with no change is done');
  const changed = { ...base, receipts: [rc('edit_file', { path: 'a.js' })] };
  assert.equal(verdict(changed, { testScript: false }).exit, 0, 'no tests in the project: no false failure');
  assert.deepEqual(verdict(changed, { testScript: true }).problems, ['Files changed and the tests were not run.']);
  const stale = { ...base, receipts: [rc('shell', { command: 'npm test' }, '[exit code 0, 1s]'), rc('edit_file', { path: 'a.js' })] };
  assert.deepEqual(verdict(stale, { testScript: false }).problems, ['Files changed after the last test run.']);
  const declined = { ...base, receipts: [rc('shell', { command: 'npm test' }, 'The owner declined this command in the terminal.', 'error')] };
  assert.equal(verdict(declined, { testScript: true }).tests.runs, 0, 'a declined command is not a test run');
  const masked = { ...base, receipts: [rc('shell', { command: 'node --test; echo "EXIT: $?"' }, '[exit code 0, 1s]\n✖ adds\nℹ tests 1\nℹ pass 0\nℹ fail 1\nEXIT: 1')] };
  assert.deepEqual(verdict(masked, { testScript: true }).problems, ['The last test run reported failing tests.'], 'an echo after the tests does not hide a failure');
  const green = { ...base, receipts: [rc('shell', { command: 'node --test' }, '[exit code 0, 1s]\nℹ tests 3\nℹ pass 3\nℹ fail 0')] };
  assert.equal(verdict(green, { testScript: true }).exit, 0);
  assert.equal(verdict({ ...base, claims: 2 }, { testScript: false }).exit, 1);
  assert.equal(verdict({ ...base, chip: { state: 'left', left: 3, checker: 'tsc' } }, { testScript: false }).problems[0], '3 error(s) left (tsc).');
  assert.equal(verdict({ ...base, stoppedFor: { name: 'shell', summary: 'x' }, claims: 1 }, { testScript: false }).exit, 2);
  assert.deepEqual(lineDiff('a\nb\nc\nd\n', 'a\nb\nX\nd\n'), ['  a', '  b', '- c', '+ X', '  d']);
  assert.deepEqual(lineDiff(undefined, 'new'), ['+ new']);
  assert.deepEqual([...allowList('shell, edits')], ['shell', 'write_file', 'edit_file']);
  assert.equal(parseArgs(['run', 'x', '--allow', 'shell', '--allow=edits']).flags.allow, 'shell,edits');
  assert.equal(parseArgs(['run', 'x']).cmd, 'run');
  assert.equal(parseArgs(['code']).cmd, 'code');
  const d = repo('parts');
  assert.equal(hasTestScript(d), true);
  const f = new LocalFolder(d);
  const never = async () => 'no' as const;
  await assert.rejects(f.run({ name: 'read_file', args: { path: '../outside.txt' } }, never, new AbortController().signal), /outside the folder/);
  assert.match(await f.run({ name: 'list_dir', args: {} }, never, new AbortController().signal), /add\.js/);
  assert.doesNotMatch(await f.run({ name: 'list_dir', args: {} }, never, new AbortController().signal), /\.env/);
});
