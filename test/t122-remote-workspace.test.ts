// T122 (G15, docs/ROADMAP_AFTER_3.42.md Track G): a workspace on another machine. One seam under
// the existing tools (src/workspace-host.ts, src/tools/workspace-fs.ts, runCommand): read_file,
// edit_file (the list too), write_file, list_dir, find_files, search, shell, start_job, git and the
// timeline's Undo all work on the other machine, and nothing lands in the folder on this computer.
//
// The "other machine" here is a real POSIX shell reached through a transport (Git Bash on Windows,
// /bin/sh elsewhere) running in its own temp folder with its own HOME, so every remote script runs
// for real. The last test goes through a real sshd on 127.0.0.1 with a throwaway host key and client
// key when the computer has one (Windows' own OpenSSH sshd as this user, or /usr/sbin/sshd), and
// skips otherwise. Docker is not on the build PC: its transport is only checked for its argv.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { JobManager, type Job } from '../src/jobs.ts';
import { SshManager } from '../src/ssh.ts';
import { OwnerAuth } from '../src/auth.ts';
import { createSaraServer } from '../src/server.ts';
import type { AddressInfo } from 'node:net';
import { timelineOf } from '../src/timeline.ts';
import { BUILTIN_TOOLS, editFileTool, listDir, readFileTool, searchTool, shellTool, writeFileTool } from '../src/tools/builtin.ts';
import { findFilesTool } from '../src/tools/find-files.ts';
import { createCodingTools } from '../src/tools/coding.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { windowsShell } from '../src/tools/sandbox.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { Vault } from '../src/vault.ts';
import { cleanHostConfig, cleanHostDir, dockerTransport, hostFor, readHosts, registerWorkspaceHosts, saveHost, setWorkspaceHost, untar, unregisterWorkspaceHosts, workspaceHostsView, type HostTransport } from '../src/workspace-host.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const SH = process.platform === 'win32' ? windowsShell().file : '/bin/sh';
// The "folder there" may not be a system folder (cleanHostDir); a suite whose temp folder is under
// /dev/shm (the server's gentle suite) puts the stand-in machine's folders in /tmp instead.
const THERE_BASE = /^\/(dev|proc|sys|run)\//.test(tmpdir()) ? '/tmp' : tmpdir();
const SETSID = process.platform === 'linux' ? ['/usr/bin/setsid', '/bin/setsid'].find((p) => existsSync(p)) : undefined;
const HAVE_SH = process.platform !== 'win32' || /bash\.exe$/i.test(SH);
/** A Windows folder as the POSIX shell there names it (C:\x → /c/x). */
const posix = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);
const START = new Date('2026-11-30T12:00:00Z');

interface Remote {
  app: TestApp;
  dir: string;
  /** The workspace folder on "the other machine" (a path here, for checking). */
  there: string;
  /** The workspace folder on this computer (must stay empty). */
  local: string;
  calls: string[];
  ctx: ToolContext;
}

function setup(t: { after: (fn: () => void | Promise<void>) => void }, ws = 'proj'): Remote {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: START });
  const machine = mkdtempSync(join(THERE_BASE, 't122-there-'));
  const home = join(machine, 'home');
  const there = join(machine, 'srv', ws);
  mkdirSync(home, { recursive: true });
  mkdirSync(there, { recursive: true });
  const calls: string[] = [];
  const transport = (): HostTransport => ({
    kind: 'ssh',
    label: 'test box',
    argv: (cmdline) => {
      calls.push(cmdline);
      // Like a real ssh session, the stand-in machine runs in a session of its own (Linux: setsid), so
      // a stop that ends its process group there never reaches this test process.
      return { ...(SETSID ? { file: SETSID, args: [SH, '-c', cmdline] } : { file: SH, args: ['-c', cmdline] }), env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), HOME: home } };
    },
  });
  registerWorkspaceHosts(dir, { transport });
  saveHost(dir, ws, { kind: 'ssh', server: 'srv1', dir: posix(there) });
  const local = workspaceDir(dir, ws);
  resetEditGuard();
  const conv = app.store.createConversation({ workspace: ws, mode: 'coding' });
  t.after(() => {
    unregisterWorkspaceHosts(dir);
    app.store.close();
    cleanup();
  });
  return { app, dir, there, local, calls, ctx: { workspaceDir: local, signal: new AbortController().signal, sandbox: { mode: 'none', network: false, detail: 'test' }, conversationId: conv.id } as ToolContext };
}

/** A small node project with a bug (add subtracts) and a test that finds it, as a git repository. */
function project(there: string) {
  mkdirSync(join(there, 'src'), { recursive: true });
  mkdirSync(join(there, 'test'), { recursive: true });
  mkdirSync(join(there, 'dist'), { recursive: true });
  writeFileSync(join(there, 'package.json'), JSON.stringify({ name: 'calc', scripts: { test: 'node --test' } }));
  writeFileSync(join(there, 'src', 'calc.js'), 'exports.add = (a, b) => a - b;\nexports.sub = (a, b) => a - b;\n');
  writeFileSync(join(there, 'test', 'calc.test.js'), "const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../src/calc.js');\ntest('add', () => assert.equal(add(1, 2), 3));\n");
  writeFileSync(join(there, '.gitignore'), 'dist/\n');
  writeFileSync(join(there, 'dist', 'out.test.js'), '// built\n');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: there, stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Owner');
  g('config', 'user.email', 'owner@example.com');
  g('add', '.');
  g('commit', '-q', '-m', 'start');
}

const skip = !HAVE_SH ? 'no POSIX shell on this computer (Git Bash on Windows)' : undefined;

test('G15: the file tools work on the other machine; nothing is written here', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  const { ctx } = r;
  assert.ok(hostFor(r.local), 'the workspace runs elsewhere');
  const c0 = r.calls.length;
  assert.match(await listDir.run({ path: '.' }, ctx), /^src\/$/m);
  assert.equal(r.calls.length - c0, 1, 'a folder listing is one call there');
  assert.match(await listDir.run({ path: '.' }, ctx), /^package\.json {2}\(\d+ bytes\)$/m);
  const read = await readFileTool.run({ path: 'src/calc.js' }, ctx);
  assert.equal(read, '1| exports.add = (a, b) => a - b;\n2| exports.sub = (a, b) => a - b;\n3| ');

  // edit_file, one replacement.
  const one = await editFileTool.run({ path: 'src/calc.js', old_string: 'exports.add = (a, b) => a - b;', new_string: 'exports.add = (a, b) => a + b;' }, ctx);
  assert.match(one, /^Edited src\/calc\.js \(1 replacement\)\./);
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /a \+ b;\nexports\.sub/);

  // edit_file, a list across two files: all land together.
  const many = await editFileTool.run({ edits: [{ path: 'src/calc.js', old_string: 'exports.sub = (a, b) => a - b;', new_string: 'exports.sub = (a, b) => a - b;\nexports.mul = (a, b) => a * b;' }, { path: 'package.json', old_string: '"name":"calc"', new_string: '"name":"calc2"' }] }, ctx);
  assert.match(many, /^Edited 2 files \(2 replacements\)/m);
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /exports\.mul/);
  assert.match(readFileSync(join(r.there, 'package.json'), 'utf8'), /"calc2"/);
  // …and a list with one miss leaves both files as they were.
  const before = [readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), readFileSync(join(r.there, 'package.json'), 'utf8')];
  await assert.rejects(editFileTool.run({ edits: [{ path: 'src/calc.js', old_string: 'exports.mul', new_string: 'exports.times' }, { path: 'package.json', old_string: 'not there', new_string: 'x' }] }, ctx));
  assert.deepEqual([readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), readFileSync(join(r.there, 'package.json'), 'utf8')], before);

  // write_file makes folders there; the syntax check reads a copy here.
  const w = await writeFileTool.run({ path: 'lib/deep/new.js', content: 'module.exports = (;\n' }, ctx);
  assert.match(w, /^Wrote 20 bytes to lib\/deep\/new\.js\./);
  assert.match(w, /SYNTAX ERROR/, 'the syntax line works for a file on the other machine');
  assert.equal(readFileSync(join(r.there, 'lib', 'deep', 'new.js'), 'utf8'), 'module.exports = (;\n');

  // find_files follows the .gitignore there; search reads every file in one call.
  assert.equal(await findFilesTool.run({ pattern: '**/*.test.js' }, ctx), 'test/calc.test.js\n[1 file]');
  const calls = r.calls.length;
  const found = await searchTool.run({ pattern: 'exports\\.(add|mul)' }, ctx);
  assert.equal(found, 'src/calc.js:1: exports.add = (a, b) => a + b;\nsrc/calc.js:3: exports.mul = (a, b) => a * b;');
  assert.ok(r.calls.length - calls <= 3, `search took ${r.calls.length - calls} calls`);

  // Paths stay inside the workspace on both sides.
  await assert.rejects(readFileTool.run({ path: '../other/x' }, ctx), /outside the workspace/);

  // Nothing was written in the folder on this computer.
  assert.deepEqual(readdirSync(r.local), []);
});

test('G15: the stale-write guard sees a change made there behind her back', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  await readFileTool.run({ path: 'src/calc.js' }, r.ctx);
  // A command there changes the file (a formatter, another person).
  const out = await shellTool.run({ command: "printf 'exports.add = 0;\\n' > src/calc.js" }, r.ctx);
  assert.match(out, /^\[exit code 0, [\d.]+s, on test box\]/);
  await assert.rejects(editFileTool.run({ path: 'src/calc.js', old_string: 'exports.add = 0;', new_string: 'exports.add = 1;' }, r.ctx), /changed since you last read it/);
});

test('G15: shell and start_job run there, in the workspace folder, with stdin and stop', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  const { app, ctx } = r;
  const pwd = await shellTool.run({ command: 'pwd' }, ctx);
  assert.match(pwd, /on test box\]/);
  assert.match(pwd.split('\n')[1] ?? '', /\/t122-there-[^/]+\/srv\/proj$/, 'in the workspace folder there');
  const tests = await shellTool.run({ command: 'node --test 2>&1 | grep -E "(pass|fail) [0-9]+$"' }, ctx);
  assert.match(tests, /fail 1/, 'the test there found the bug');

  app.now = () => new Date();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString() });
  app.jobs = new JobManager(app, app.store.db);
  const done: Promise<Job>[] = [];
  const start = app.jobs.start.bind(app.jobs);
  app.jobs.start = (spec) => {
    const x = start(spec);
    done.push(x.done);
    return x;
  };
  t.after(async () => {
    await app.jobs!.stopAll();
    await Promise.allSettled(done);
  });
  const tools = Object.fromEntries(createCodingTools(app).map((x) => [x.spec.name, x]));
  writeFileSync(join(r.there, 'two.js'), "const rl = require('readline').createInterface({ input: process.stdin }); const got = []; console.log('ready ' + process.cwd()); rl.on('line', (l) => { got.push(l); if (got.length === 2) { console.log('both: ' + got.join(',')); process.exit(0); } }); setTimeout(() => process.exit(4), 20000);\n");
  const id = Number(/#(\d+)/.exec(await tools.start_job!.run({ command: 'node two.js', label: 'reader' }, ctx))![1]);
  for (let i = 0; i < 200 && !/ready/.test(app.jobs.get(id)!.tail); i++) await new Promise((res) => setTimeout(res, 50));
  assert.match(app.jobs.get(id)!.tail, /ready/);
  assert.match(await tools.job_input!.run({ job: id, text: 'first' }, ctx), /^Sent\./);
  assert.match(await tools.job_input!.run({ job: id, text: 'second' }, ctx), /^Sent\./);
  const job = await done[0]!;
  assert.equal(job.status, 'ok', job.tail);
  assert.match(job.tail, /both: first,second/);

  // A kept job stops with stop_job.
  writeFileSync(join(r.there, 'forever.js'), "console.log('up'); setTimeout(() => process.exit(5), 30000);\n");
  const keep = Number(/#(\d+)/.exec(await tools.start_job!.run({ command: 'node forever.js', keep: true }, ctx))![1]);
  for (let i = 0; i < 200 && !/up/.test(app.jobs.get(keep)!.tail); i++) await new Promise((res) => setTimeout(res, 50));
  const asked = Date.now();
  assert.equal(await tools.stop_job!.run({ job: keep }, ctx), 'Stopping it.');
  const stopped = await done[1]!;
  assert.equal(stopped.status, 'stopped');
  assert.ok(Date.now() - asked < 15_000, `stopped in ${Date.now() - asked} ms`);
});

test('G15: a coding chat reads, edits, runs the tests and commits there, and the timeline Undo works there', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  const { app } = r;
  for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
  for (const tool of createCodingTools(app)) app.tools.add(tool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString(), toolPermissions: { shell: 'auto', edit_file: 'auto', git_commit: 'auto' } });
  const conv = app.store.createConversation({ title: 'Fix add', workspace: 'proj', mode: 'coding' });
  app.script.push(
    [call('c1', 'read_file', { path: 'src/calc.js' })],
    [call('c2', 'edit_file', { path: 'src/calc.js', old_string: 'exports.add = (a, b) => a - b;', new_string: 'exports.add = (a, b) => a + b;' })],
    [call('c3', 'shell', { command: 'node --test' })],
    [call('c4', 'git_commit', { message: 'Fix add' })],
    text('Fixed add on test box: the test passes and it is committed.'),
  );
  const evs: ChatEvent[] = [];
  for await (const e of runTurn(app, conv.id, 'The add test fails. Fix it, run the tests and commit.')) evs.push(e);
  const results = evs.filter((e): e is Extract<ChatEvent, { type: 'tool_result' }> => e.type === 'tool_result');
  assert.deepEqual(results.map((x) => [x.name, x.status]), [['read_file', 'ok'], ['edit_file', 'ok'], ['shell', 'ok'], ['git_commit', 'ok']], JSON.stringify(results.map((x) => x.output.slice(0, 300))));
  assert.match(results[0]!.output, /a - b/);
  // The steps that change or run something say where ("runs on" chip words in the step and its card).
  const steps = evs.filter((e): e is Extract<ChatEvent, { type: 'tool_call' }> => e.type === 'tool_call').map((e) => e.summary);
  assert.deepEqual(steps.map((x) => x.endsWith(' · on test box')), [false, true, true, true], JSON.stringify(steps));
  assert.match(results[2]!.output, /^\[exit code 0, [\d.]+s, on test box\]/);
  assert.match(results[2]!.output, /(ℹ|#) fail 0/);
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /^exports\.add = \(a, b\) => a \+ b;/);
  const log = execFileSync('git', ['log', '--format=%s%n%an', '-n', '1'], { cwd: r.there, encoding: 'utf8' });
  assert.match(log, /^Fix add\n/, 'committed there');
  assert.deepEqual(readdirSync(r.local), [], 'nothing in the folder on this computer');

  // The edit has its snapshot (taken there, in a coding chat too) and its Undo.
  const rows = timelineOf(app).list({ limit: 10 });
  const edit = rows.find((x) => x.tool === 'edit_file')!;
  assert.equal(edit.kind, 'files');
  assert.equal(edit.canRevert, true, JSON.stringify(edit));
  const snaps = app.snapshots.list('proj');
  assert.ok(snaps.length >= 2 && snaps.every((s) => s.host === 'test box'), JSON.stringify(snaps));
  // Undo puts src/calc.js back there (git history stays as it is).
  await timelineOf(app).revert(edit.id);
  assert.equal(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), 'exports.add = (a, b) => a - b;\nexports.sub = (a, b) => a - b;\n');
  assert.match(execFileSync('git', ['log', '--format=%s', '-n', '1'], { cwd: r.there, encoding: 'utf8' }), /^Fix add/);
  // And the undo of the undo (the safety snapshot) restores the fix, removing nothing else.
  const safety = app.snapshots.list('proj')[0]!;
  assert.match(safety.label, /^Before restoring/);
  const back = await app.snapshots.restoreAny('proj', r.local, safety.id);
  assert.equal(back.restored, 1);
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /a \+ b/);
  // A file made after a snapshot is removed by restoring to it; a link out is never followed.
  writeFileSync(join(r.there, 'later.txt'), 'later\n');
  const r2 = await app.snapshots.restoreAny('proj', r.local, safety.id);
  assert.equal(r2.removed, 1);
  assert.equal(existsSync(join(r.there, 'later.txt')), false);
  assert.ok(existsSync(join(r.there, '.git', 'HEAD')), '.git is never touched by an Undo');
});

test('G15: where a workspace runs: checked folders, saved settings, the view and the docker argv', { skip }, async (t) => {
  for (const bad of ['', 'app', '/', '/home', '~', '~/', '/etc/app', '/usr/local/app', '/home/../etc', 'C:/x', '/proc/1']) assert.throws(() => cleanHostDir(bad), Error, bad);
  for (const good of ['/home/me/app', '~/app', '/srv/shop', '/root/app', '/var/www/site']) assert.equal(cleanHostDir(good), good);
  assert.throws(() => cleanHostConfig({ kind: 'docker', container: 'bad name', dir: '/app/x' }));
  assert.deepEqual(cleanHostConfig({ kind: 'docker', container: 'dev-box', dir: '/work/app' }), { kind: 'docker', container: 'dev-box', dir: '/work/app' });
  const d = dockerTransport('dev-box').argv("echo 'hi'");
  assert.deepEqual([d.file, ...d.args], ['docker', 'exec', '-i', 'dev-box', 'sh', '-c', "echo 'hi'"]);
  assert.equal(dockerTransport('dev-box', 'podman').argv('x').file, 'podman');

  const r = setup(t);
  // Another workspace with no line stays on this computer, exactly as before.
  const mainDir = workspaceDir(r.dir, 'main');
  assert.equal(hostFor(mainDir), undefined);
  await writeFileTool.run({ path: 'here.txt', content: 'local\n' }, { ...r.ctx, workspaceDir: mainDir });
  assert.equal(readFileSync(join(mainDir, 'here.txt'), 'utf8'), 'local\n');
  assert.equal(readHosts(r.dir).proj?.kind, 'ssh');
  // The dialog's save tries the machine first (the folder is made there when missing).
  const made = posix(join(r.there, '..', 'second'));
  const res = await setWorkspaceHost(r.dir, 'other', { kind: 'ssh', server: 'srv1', dir: made });
  assert.equal(res.host?.label, 'test box');
  assert.ok(existsSync(join(r.there, '..', 'second')), 'made there');
  assert.equal(workspaceHostsView(r.dir).hosts.other?.dir, made);
  // Back to this computer.
  assert.deepEqual(await setWorkspaceHost(r.dir, 'other', { kind: 'local' }), { host: null });
  assert.equal(readHosts(r.dir).other, undefined);
  assert.equal(hostFor(workspaceDir(r.dir, 'other')), undefined);
});

test('G15: the routes: where each workspace runs, the dialog save, and the project page tree and file read there', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  r.app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: START.toISOString() } as never);
  const auth = new OwnerAuth(r.dir, () => START);
  const token = auth.newToken!;
  const server = createSaraServer({ app: r.app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
  t.after(() => new Promise<void>((res) => server.close(() => res())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const api = async (path: string, method = 'GET', body?: unknown) => {
    const x = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: x.status, body: (await x.json()) as Record<string, any> };
  };
  const view = await api('/workspace-hosts');
  assert.equal(view.status, 200);
  assert.deepEqual({ kind: view.body.hosts.proj.kind, label: view.body.hosts.proj.label }, { kind: 'ssh', label: 'srv1' });
  const tree = await api('/workspaces/proj/tree');
  assert.equal(tree.status, 200);
  assert.ok(tree.body.entries.some((e: { path: string }) => e.path === 'src/calc.js'), JSON.stringify(tree.body));
  const file = await api('/workspaces/proj/file?path=src/calc.js');
  assert.equal(file.status, 200);
  assert.match(file.body.text, /a - b/);
  const saved = await api('/workspaces/proj/file', 'PUT', { path: 'src/calc.js', text: 'exports.add = (a, b) => a + b;\n', hash: file.body.hash });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), 'exports.add = (a, b) => a + b;\n');
  // A folder that is not allowed is refused with words; back to this computer works.
  const bad = await api('/workspaces/proj/host', 'PUT', { kind: 'ssh', server: 'srv1', dir: '/etc/app' });
  assert.equal(bad.status, 400);
  assert.match(String(bad.body.error), /system or top-level folder/);
  const local = await api('/workspaces/proj/host', 'PUT', { kind: 'local' });
  assert.deepEqual(local.body, { host: null });
  assert.equal(hostFor(r.local), undefined);
});

test('G15: untar reads ustar and GNU long names', { skip: !existsSync('/usr/bin/tar') && !HAVE_SH ? 'no tar' : undefined }, () => {
  const { dir, cleanup } = tempDir();
  try {
    const long = `${'d'.repeat(60)}/${'f'.repeat(70)}.txt`;
    mkdirSync(join(dir, 'd'.repeat(60)), { recursive: true });
    writeFileSync(join(dir, long), 'long\n');
    writeFileSync(join(dir, 'a.txt'), 'A\n');
    const buf = execFileSync(SH, ['-c', `tar -cf - ./a.txt ./${long}`], { cwd: dir });
    const files = untar(buf);
    assert.deepEqual(files.map((f) => [f.name.replace(/^\.\//, ''), f.data.toString()]), [['a.txt', 'A\n'], [long, 'long\n']]);
  } finally {
    cleanup();
  }
});

// ------------------------------------------------------------------ a real sshd on 127.0.0.1

const WIN_SSH = 'C:\\Windows\\System32\\OpenSSH';
function sshBins(): { sshd: string; ssh: string; keygen: string; keyscan: string } | undefined {
  if (process.platform === 'win32') {
    const b = (n: string) => join(WIN_SSH, `${n}.exe`);
    return existsSync(b('sshd')) && existsSync(b('ssh')) && existsSync(b('ssh-keyscan')) ? { sshd: b('sshd'), ssh: b('ssh'), keygen: b('ssh-keygen'), keyscan: b('ssh-keyscan') } : undefined;
  }
  return existsSync('/usr/sbin/sshd') && spawnSync('ssh', ['-V']).status === 0 ? { sshd: '/usr/sbin/sshd', ssh: 'ssh', keygen: 'ssh-keygen', keyscan: 'ssh-keyscan' } : undefined;
}
const BINS = sshBins();
/** A service user with no login shell (nologin/false) can't run commands over ssh: that test is skipped. */
function noLoginShell(): boolean {
  if (process.platform === 'win32') return false;
  try {
    const name = userInfo().username;
    const line = readFileSync('/etc/passwd', 'utf8').split('\n').find((l) => l.startsWith(`${name}:`));
    return Boolean(line && /\/(nologin|false)$/.test(line.trim()));
  } catch {
    return false;
  }
}

/** Only this user may read a key file (Windows' OpenSSH refuses keys others can read). */
function privateFile(f: string) {
  if (process.platform === 'win32') spawnSync('icacls', [f, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:F`], { stdio: 'ignore' });
  else spawnSync('chmod', ['600', f]);
}

test('G15: through a real sshd: approved host key, her own key, files, commands and Undo', { skip: skip ?? (BINS ? (noLoginShell() ? 'this user has no login shell' : undefined) : 'no sshd on this computer') }, async (t) => {
  const { dir, cleanup } = tempDir();
  const keys = mkdtempSync(join(THERE_BASE, 't122-sshd-'));
  const home = join(keys, 'home');
  const there = join(keys, 'srv', 'proj');
  mkdirSync(home, { recursive: true });
  mkdirSync(there, { recursive: true });
  const fwd = (p: string) => p.replace(/\\/g, '/');
  for (const [name, comment] of [['host', 't122-host'], ['client', 't122-client']]) {
    execFileSync(BINS!.keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', join(keys, name)], { stdio: 'ignore' });
    privateFile(join(keys, name));
  }
  writeFileSync(join(keys, 'authorized_keys'), readFileSync(join(keys, 'client.pub')));
  privateFile(join(keys, 'authorized_keys'));
  const port = 22000 + Math.floor(Math.random() * 2000);
  // On Windows the session runs Git Bash (as it would on a Linux server's login shell), with its own HOME.
  const force = process.platform === 'win32' ? `ForceCommand "${fwd(SH)}" -c "export HOME='${posix(home)}'; eval \\"$SSH_ORIGINAL_COMMAND\\""\n` : `SetEnv HOME=${home}\n`;
  writeFileSync(join(keys, 'sshd_config'), `Port ${port}\nListenAddress 127.0.0.1\nHostKey ${fwd(join(keys, 'host'))}\nAuthorizedKeysFile ${fwd(join(keys, 'authorized_keys'))}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPubkeyAuthentication yes\nStrictModes no\nPidFile ${fwd(join(keys, 'sshd.pid'))}\n${force}`);
  const sshd: ChildProcess = spawn(BINS!.sshd, ['-f', fwd(join(keys, 'sshd_config')), '-D', '-e'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST'))) });
  let log = '';
  sshd.stderr?.on('data', (b: Buffer) => (log += b.toString()));
  sshd.stdout?.on('data', (b: Buffer) => (log += b.toString()));
  t.after(() => {
    sshd.kill();
    unregisterWorkspaceHosts(dir);
    cleanup();
  });
  for (let i = 0; i < 100 && !/listening/i.test(log) && sshd.exitCode === null; i++) await new Promise((res) => setTimeout(res, 50));
  if (!/listening/i.test(log)) return t.skip(`sshd did not start here: ${log.slice(0, 200)}`);

  // Her server list: the owner's flow (the host key read by ssh-keyscan and approved, her key given).
  const vault = new Vault(dir);
  mkdirSync(join(dir, 'ssh'), { recursive: true });
  writeFileSync(join(dir, 'ssh', 'servers.json'), JSON.stringify({ servers: [{ id: 'abcdefghij', name: 'test server', host: '127.0.0.1', port, user: process.env.USERNAME ?? process.env.USER ?? 'me', createdAt: START.toISOString(), auth: 'key', key: { path: join(keys, 'client'), publicLine: readFileSync(join(keys, 'client.pub'), 'utf8').trim(), source: 'imported', createdAt: START.toISOString() } }] }));
  const ssh = new SshManager({ dir, vault, bins: { ssh: BINS!.ssh, keygen: BINS!.keygen, keyscan: BINS!.keyscan } });
  const pending = (await ssh.scan('abcdefghij')).pending!;
  ssh.trust('abcdefghij', pending.fingerprint);
  assert.equal(ssh.view(ssh.get('abcdefghij')).ready, true);

  const app = makeApp(dir, { now: START });
  t.after(() => app.store.close());
  registerWorkspaceHosts(dir, { ssh: () => ssh });
  const res = await setWorkspaceHost(dir, 'proj', { kind: 'ssh', server: 'abcdefghij', dir: posix(there) }, ssh);
  assert.equal(res.host?.label, 'test server');
  project(there);
  const local = workspaceDir(dir, 'proj');
  resetEditGuard();
  const conv = app.store.createConversation({ workspace: 'proj', mode: 'coding' });
  const ctx = { workspaceDir: local, signal: new AbortController().signal, sandbox: { mode: 'none', network: false, detail: 'test' }, conversationId: conv.id } as ToolContext;
  assert.match(await readFileTool.run({ path: 'src/calc.js' }, ctx), /a - b/);
  await editFileTool.run({ path: 'src/calc.js', old_string: 'exports.add = (a, b) => a - b;', new_string: 'exports.add = (a, b) => a + b;' }, ctx);
  assert.match(readFileSync(join(there, 'src', 'calc.js'), 'utf8'), /a \+ b/);
  const out = await shellTool.run({ command: 'node --test 2>&1 | grep -E "(pass|fail) [0-9]+$"' }, ctx);
  assert.match(out, /^\[exit code 0, [\d.]+s, on test server\]/);
  assert.match(out, /fail 0/);
  // A snapshot there and an Undo there.
  const snap = await app.snapshots.takeAny('proj', local, 'before the second edit', conv.id);
  await editFileTool.run({ path: 'src/calc.js', old_string: 'a + b', new_string: 'b + a' }, { ...ctx, conversationId: undefined });
  await app.snapshots.restoreAny('proj', local, snap.id);
  assert.match(readFileSync(join(there, 'src', 'calc.js'), 'utf8'), /a \+ b/);
  assert.deepEqual(readdirSync(local), []);
});
