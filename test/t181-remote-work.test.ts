// T181 (G15 left, docs/ROADMAP_AFTER_3.42.md Track G): on a workspace that runs on another machine,
// app previews (the dev server there, reached through a local port forward, with the preview proxy's
// pages, event streams and WebSocket on top), task worktrees there, and delegate_task and team
// helpers running their work there. Plain words when that machine lacks git or the agent.
//
// "The other machine" is the same stand-in as test/t122-remote-workspace.test.ts: a real POSIX shell
// (Git Bash on Windows, /bin/sh elsewhere) in its own temp folder with its own HOME, so every script
// there runs for real. Its port forward is a small TCP relay started the way ssh -N -L would be (a
// program here, ended when the last preview lets go). A "bare" machine has only the basic commands
// (no git, no node, no agents) on its PATH. The last test opens a real ssh -L through a real sshd on
// 127.0.0.1 with throwaway keys when this computer has one.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get as httpGet, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { JobManager, type Job } from '../src/jobs.ts';
import { PreviewManager } from '../src/preview.ts';
import { SshManager } from '../src/ssh.ts';
import { TeamManager } from '../src/team.ts';
import { BUILTIN_TOOLS, shellTool } from '../src/tools/builtin.ts';
import { createCodingTools } from '../src/tools/coding.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { windowsShell } from '../src/tools/sandbox.ts';
import type { Tool, ToolContext } from '../src/tools/types.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { createWorktreeTools } from '../src/tools/worktrees.ts';
import { Vault } from '../src/vault.ts';
import { hostFor, registerWorkspaceHosts, remoteRunOf, saveHost, setWorkspaceHost, unregisterWorkspaceHosts, WorkspaceHost, type HostTransport } from '../src/workspace-host.ts';
import { openForward, openForwards, remoteListener } from '../src/workspace-remote.ts';
import { folderKnown, gitRunner, Worktrees } from '../src/worktrees.ts';
import { call, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const SH = process.platform === 'win32' ? windowsShell().file : '/bin/sh';
const THERE_BASE = /^\/(dev|proc|sys|run)\//.test(tmpdir()) ? '/tmp' : tmpdir();
// The fake-tool tests put small scripts in THERE_BASE; on a server whose /tmp is mounted noexec they can't run.
const BASE_EXECS = (() => {
  if (process.platform === 'win32') return true;
  try {
    const d = mkdtempSync(join(THERE_BASE, 't181-x-'));
    writeFileSync(join(d, 'x.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const ok = spawnSync(join(d, 'x.sh')).status === 0;
    rmSync(d, { recursive: true, force: true });
    return ok;
  } catch {
    return false;
  }
})();
const execSkip = BASE_EXECS ? undefined : 'the temp folder is mounted noexec here (fake tools cannot run)';
const SETSID = process.platform === 'linux' ? ['/usr/bin/setsid', '/bin/setsid'].find((p) => existsSync(p)) : undefined;
const HAVE_SH = process.platform !== 'win32' || /bash\.exe$/i.test(SH);
const posix = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`) : p);
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const START = new Date('2026-11-30T12:00:00Z');
const skip = !HAVE_SH ? 'no POSIX shell on this computer (Git Bash on Windows)' : undefined;
/** Can this computer tell which process listens on a port (Linux /proc)? Else previews use a stand-in check. */
const PROC_NET = existsSync('/proc/net/tcp');

/** A TCP relay 127.0.0.1:<local> → 127.0.0.1:<remote>, run as its own program (what ssh -N -L is). */
const RELAY = `const net=require('net'),fs=require('fs');const [l,r,log]=process.argv.slice(1).map(String);net.createServer((c)=>{fs.appendFileSync(log,'c\\n');const u=net.connect(Number(r),'127.0.0.1');c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());}).listen(Number(l),'127.0.0.1');`;

/** The basic commands a bare machine has (no git, node, claude or grok). */
const BASIC = ['sh', 'readlink', 'stat', 'dirname', 'basename', 'ps', 'tr', 'cat', 'mkdir', 'rm', 'cp', 'mv', 'find', 'xargs', 'sha256sum', 'head', 'tar', 'grep', 'sleep', 'pkill', 'sed', 'awk', 'ls', 'touch', 'env', 'pwd', 'chmod', 'cut', 'uname'];

interface Remote {
  app: TestApp;
  dir: string;
  machine: string;
  home: string;
  there: string;
  local: string;
  relayLog: string;
  ctx: ToolContext;
}

function setup(t: { after: (fn: () => void | Promise<void>) => void }, o: { bare?: boolean } = {}): Remote {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: START });
  const machine = mkdtempSync(join(THERE_BASE, 't181-there-'));
  const home = join(machine, 'home');
  const there = join(machine, 'srv', 'proj');
  mkdirSync(home, { recursive: true });
  mkdirSync(there, { recursive: true });
  const relayLog = join(machine, 'relay.log');
  let path = '';
  if (o.bare) {
    const bin = join(machine, 'bin');
    mkdirSync(bin);
    for (const c of BASIC) {
      const at = spawnSync(SH, ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim();
      if (!at.startsWith('/')) continue;
      writeFileSync(join(bin, c), `#!/bin/sh\nexec ${shq(at)} "$@"\n`);
      chmodSync(join(bin, c), 0o755);
    }
    path = `export PATH=${shq(posix(bin))}; `;
  }
  const transport = (): HostTransport => ({
    kind: 'ssh',
    label: 'test box',
    argv: (cmdline) => {
      const env = { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), HOME: home };
      return { ...(SETSID ? { file: SETSID, args: [SH, '-c', path + cmdline] } : { file: SH, args: ['-c', path + cmdline] }), env };
    },
    forward: (localPort, remotePort) => ({ file: process.execPath, args: ['-e', RELAY, String(localPort), String(remotePort), relayLog] }),
  });
  registerWorkspaceHosts(dir, { transport });
  saveHost(dir, 'proj', { kind: 'ssh', server: 'srv1', dir: posix(there) });
  const local = workspaceDir(dir, 'proj');
  resetEditGuard();
  const conv = app.store.createConversation({ workspace: 'proj', mode: 'coding' });
  t.after(() => {
    unregisterWorkspaceHosts(dir);
    app.store.close();
    cleanup();
  });
  return { app, dir, machine, home, there, local, relayLog, ctx: { workspaceDir: local, signal: new AbortController().signal, sandbox: { mode: 'none', network: false, detail: 'test' }, conversationId: conv.id } as ToolContext };
}

function project(there: string) {
  mkdirSync(join(there, 'src'), { recursive: true });
  writeFileSync(join(there, 'package.json'), JSON.stringify({ name: 'calc' }));
  writeFileSync(join(there, 'src', 'calc.js'), 'exports.add = (a, b) => a - b;\n');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: there, stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Owner');
  g('config', 'user.email', 'owner@example.com');
  g('add', '.');
  g('commit', '-q', '-m', 'start');
}

/** Background jobs for a test app, with every job's end kept. */
function jobsFor(t: { after: (fn: () => void | Promise<void>) => void }, app: TestApp): Promise<Job>[] {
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
  return done;
}

const settings = (app: TestApp, extra: Record<string, unknown> = {}) => {
  app.now = () => new Date();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString(), ...extra } as never);
};

const wait = async (ok: () => boolean, ms = 15_000) => {
  for (const until = Date.now() + ms; !ok() && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50));
  return ok();
};

const knock = (port: number) =>
  new Promise<boolean>((res) => {
    const c = connect({ host: '127.0.0.1', port });
    c.once('connect', () => (c.destroy(), res(true)));
    c.once('error', () => res(false));
  });

/** The dev server there: a page, an event stream that sends twice, and a WebSocket handshake. */
const DEV_SERVER = `const http=require('http'),crypto=require('crypto');const port=Number(process.argv[2]);
const s=http.createServer((q,r)=>{if(q.url==='/events'){r.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});r.write('data: one\\n\\n');setTimeout(()=>{r.write('data: two\\n\\n');r.end();},300);return;}
r.writeHead(200,{'content-type':'text/html'});r.end('<html><head><title>T</title></head><body><script src="/app.js"></script>hello from there '+q.headers.host+'</body></html>');});
s.on('upgrade',(q,sock)=>{const a=crypto.createHash('sha1').update(q.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');sock.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: '+a+'\\r\\n\\r\\n');sock.end();});
s.listen(port,'127.0.0.1',()=>console.log('listening on 127.0.0.1:'+port));setTimeout(()=>process.exit(0),60000);`;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const p = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}

test('T181: an app preview of a dev server there, through a port forward: page, event stream, WebSocket; closed with the job', { skip }, async (t) => {
  const r = setup(t);
  const { app, ctx } = r;
  settings(app);
  const done = jobsFor(t, app);
  writeFileSync(join(r.there, 'server.js'), DEV_SERVER);
  const port = await freePort();
  const tools = Object.fromEntries(createCodingTools(app).map((x) => [x.spec.name, x]));
  const id = Number(/#(\d+)/.exec(await tools.start_job!.run({ command: `node server.js ${port}`, label: 'dev server', keep: true }, ctx))![1]);
  assert.ok(await wait(() => /listening/.test(app.jobs!.get(id)!.tail)), app.jobs!.get(id)!.tail);
  const pid = app.jobs!.pidOf(id)!;
  const run = remoteRunOf(pid);
  assert.ok(run, 'the job is known to run on the other machine');
  assert.equal(run.host.label, 'test box');

  // Which program listens there, checked there: the job's own (Linux /proc), or "can't tell" in plain words.
  const answer = await remoteListener(run, port);
  assert.equal(answer, PROC_NET ? 'own' : 'unknown');
  if (!PROC_NET) {
    const plain = new PreviewManager();
    await assert.rejects(plain.start({ conversationId: ctx.conversationId!, workspace: 'proj', port, jobs: app.jobs }), /I can't tell which program listens on port \d+ on test box: that needs \/proc \(Linux\) or lsof there\./);
  }
  // Where it can't tell, a stand-in check (something listens on the port while the job runs).
  const mgr = new PreviewManager(PROC_NET ? {} : { remoteOwns: async (x, p) => (remoteRunOf(app.jobs!.pidOf(id)) === x && (await knock(p)) ? 'own' : 'free') });
  const p = await mgr.start({ conversationId: ctx.conversationId!, workspace: 'proj', port, jobs: app.jobs });
  assert.equal(p.on, 'test box');
  assert.equal(p.port, port);
  const fw = openForwards();
  assert.equal(fw.length, 1);
  assert.equal(fw[0]!.remotePort, port);
  assert.notEqual(fw[0]!.localPort, port, 'the proxy talks to the local end of the forward');

  const proxy: Server = createServer((q, s) => void mgr.handle(q, s));
  proxy.on('upgrade', (q, sock, head) => void mgr.handleUpgrade(q, sock, head));
  await new Promise<void>((res) => proxy.listen(0, '127.0.0.1', res));
  t.after(() => new Promise<void>((res) => proxy.close(() => res())));
  const at = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/preview/${p.token}/`;
  const page = await (await fetch(at)).text();
  assert.match(page, new RegExp(`<base href="/preview/${p.token}/">`));
  assert.match(page, /src="\/preview\/[0-9a-f]{32}\/app\.js"/);
  assert.match(page, new RegExp(`hello from there 127\\.0\\.0\\.1:${port}`), 'the app sees its own host and port');

  // An event stream passes as it comes.
  const events = await new Promise<{ type: string; body: string }>((res, rej) => {
    httpGet(`${at}events`, (resp) => {
      let body = '';
      resp.on('data', (b: Buffer) => (body += b.toString()));
      resp.on('end', () => res({ type: String(resp.headers['content-type']), body }));
    }).on('error', rej);
  });
  assert.match(events.type, /^text\/event-stream/);
  assert.equal(events.body, 'data: one\n\ndata: two\n\n');

  // A hot-reload WebSocket from the sandboxed page passes to the same port there.
  const hello = await new Promise<string>((res, rej) => {
    const c = connect({ host: '127.0.0.1', port: (proxy.address() as AddressInfo).port });
    let got = '';
    c.on('connect', () => c.write(`GET /preview/${p.token}/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: null\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`));
    c.on('data', (b: Buffer) => {
      got += b.toString('latin1');
      if (got.includes('\r\n\r\n')) (c.destroy(), res(got));
    });
    c.on('error', rej);
  });
  assert.match(hello, /^HTTP\/1\.1 101 /);
  assert.match(hello, /sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/i);
  assert.ok(readFileSync(r.relayLog, 'utf8').split('\n').filter(Boolean).length >= 3, 'every request went through the forward');

  // The job ends: the preview closes and the forward with it.
  assert.equal(await tools.stop_job!.run({ job: id }, ctx), 'Stopping it.');
  await done[0];
  assert.equal(mgr.get(p.token), undefined);
  assert.equal(openForwards().length, 0, 'the forward is ended with the last preview');
});

test('T181: previews there say plainly when nothing or something else listens, and a container cannot forward', { skip }, async (t) => {
  const r = setup(t);
  const { app, ctx } = r;
  settings(app);
  jobsFor(t, app);
  const tools = Object.fromEntries(createCodingTools(app).map((x) => [x.spec.name, x]));
  writeFileSync(join(r.there, 'idle.js'), "console.log('up'); setTimeout(() => {}, 60000);\n");
  const id = Number(/#(\d+)/.exec(await tools.start_job!.run({ command: 'node idle.js', keep: true }, ctx))![1]);
  assert.ok(await wait(() => /up/.test(app.jobs!.get(id)!.tail)));
  const free = new PreviewManager({ remoteOwns: async () => 'free' });
  await assert.rejects(free.start({ conversationId: ctx.conversationId!, workspace: 'proj', port: 5173, jobs: app.jobs }), /Nothing listens on port 5173 on test box yet\. .*start_job/);
  const other = new PreviewManager({ remoteOwns: async () => 'other' });
  await assert.rejects(other.start({ conversationId: ctx.conversationId!, workspace: 'proj', port: 5173, jobs: app.jobs }), /Something else listens on port 5173 on test box, not one of your running background jobs/);
  // Sara's own port here is not the other machine's port: a remote app may use it.
  const own = new PreviewManager({ ownPorts: () => [5173], remoteOwns: async () => 'free' });
  await assert.rejects(own.start({ conversationId: ctx.conversationId!, workspace: 'proj', port: 5173, jobs: app.jobs }), /Nothing listens on port 5173 on test box/);
  if (PROC_NET) assert.equal(await remoteListener(remoteRunOf(app.jobs!.pidOf(id))!, await freePort()), 'free');
  assert.equal(openForwards().length, 0);

  const box = new WorkspaceHost({ kind: 'docker', label: 'dev-box', argv: (c) => ({ file: SH, args: ['-c', c] }) }, r.local, '/work/app', 'proj');
  await assert.rejects(openForward(box, 5173), /Previews of an app on dev-box aren't possible: only a workspace on a server over SSH can forward a port\./);
  // A forward that can't open says why.
  const broken = new WorkspaceHost({ kind: 'ssh', label: 'gone box', argv: (c) => ({ file: SH, args: ['-c', c] }), forward: () => ({ file: SH, args: ['-c', 'echo "connect to host gone port 22: Connection refused" >&2; exit 255'] }) }, r.local, '/work/app', 'proj');
  await assert.rejects(openForward(broken, 5173), /Couldn't open a port forward to gone box: connect to host gone port 22: Connection refused\./);
});

test('T181: task worktrees there: a coding chat starts one, works and commits in it there, merges; discard removes it there', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  const { app } = r;
  settings(app, { toolPermissions: { worktree_start: 'auto', worktree_finish: 'auto', edit_file: 'auto', shell: 'auto' } });
  app.worktrees = new Worktrees(app.store.db, () => new Date(), gitRunner());
  for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
  for (const tool of createCodingTools(app)) app.tools.add(tool);
  for (const tool of createWorktreeTools(app)) app.tools.add(tool);
  const conv = app.store.createConversation({ title: 'Fix add', workspace: 'proj', mode: 'coding' });
  const turn = async (words: string) => {
    const evs: ChatEvent[] = [];
    for await (const e of runTurn(app, conv.id, words)) evs.push(e);
    return evs.filter((e): e is Extract<ChatEvent, { type: 'tool_result' }> => e.type === 'tool_result');
  };

  app.script.push([call('w1', 'worktree_start', { task: 'Fix add' })], text('Started.'));
  const first = await turn('Fix add in its own worktree.');
  assert.deepEqual(first.map((x) => [x.name, x.status]), [['worktree_start', 'ok']], JSON.stringify(first));
  assert.match(first[0]!.output, /Working in \.sara-worktrees\/fix-add on branch sara\/fix-add \(from main\)/);
  assert.ok(existsSync(join(r.there, '.sara-worktrees', 'fix-add', 'src', 'calc.js')), 'the worktree is there');
  assert.match(readFileSync(join(r.there, '.git', 'info', 'exclude'), 'utf8'), /^\/\.sara-worktrees\/$/m);
  const rec = app.worktrees.active(conv.id)!;
  assert.equal(folderKnown(app.worktrees.dirOf(rec, r.local)), true);

  // Her tools in the next turn work in the worktree there.
  app.script.push([call('e1', 'edit_file', { path: 'src/calc.js', old_string: 'a - b', new_string: 'a + b' })], [call('s1', 'shell', { command: 'git commit -qam "Fix add" && pwd' })], text('Fixed and committed.'));
  const second = await turn('Go on.');
  assert.deepEqual(second.map((x) => [x.name, x.status]), [['edit_file', 'ok'], ['shell', 'ok']], JSON.stringify(second.map((x) => x.output.slice(0, 300))));
  assert.match(second[1]!.output, /\/srv\/proj\/\.sara-worktrees\/fix-add\s*$/);
  assert.match(readFileSync(join(r.there, '.sara-worktrees', 'fix-add', 'src', 'calc.js'), 'utf8'), /a \+ b/);
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /a - b/, 'the main checkout stays as it is');
  assert.deepEqual(await app.worktrees.status(rec, r.local), { dirty: [], ahead: 1, commits: ['Fix add'] });

  // Merge: into main there, the worktree and its branch removed there.
  const merged = await app.worktrees.merge(rec, r.local);
  assert.equal(merged.state, 'merged');
  assert.match(readFileSync(join(r.there, 'src', 'calc.js'), 'utf8'), /a \+ b/);
  assert.equal(existsSync(join(r.there, '.sara-worktrees', 'fix-add')), false);
  assert.doesNotMatch(execFileSync('git', ['branch'], { cwd: r.there, encoding: 'utf8' }), /sara\/fix-add/);

  // Discard: uncommitted work there needs the confirm, then the folder and branch are gone.
  const again = await app.worktrees.start({ conversationId: conv.id, workspace: 'proj', wsDir: r.local, task: 'Try another way' });
  writeFileSync(join(r.there, '.sara-worktrees', 'try-another-way', 'scratch.txt'), 'x\n');
  await assert.rejects(app.worktrees.discard(again, r.local), /1 uncommitted file\(s\)/);
  await app.worktrees.discard(again, r.local, { confirm: true });
  assert.equal(existsSync(join(r.there, '.sara-worktrees', 'try-another-way')), false);
  assert.doesNotMatch(execFileSync('git', ['branch'], { cwd: r.there, encoding: 'utf8' }), /try-another-way/);
  assert.deepEqual(readdirSync(r.local), [], 'nothing in the folder on this computer');
});

test('T181: a machine without git says so plainly when a worktree is asked for', { skip: skip ?? execSkip }, async (t) => {
  const r = setup(t, { bare: true });
  const wt = new Worktrees(r.app.store.db, () => new Date(), gitRunner());
  await assert.rejects(wt.start({ conversationId: r.ctx.conversationId!, workspace: 'proj', wsDir: r.local, task: 'Anything' }), /git is not installed on test box\. Install it there/);
  // The shell there still works (only git is missing).
  assert.match(await shellTool.run({ command: 'pwd' }, r.ctx), /^\[exit code 0, [\d.]+s, on test box\]/);
});

test('T181: delegate_task runs the agent there (its own install), with an undo point, the changed files and its report', { skip: skip ?? execSkip }, async (t) => {
  const r = setup(t, { bare: true });
  const { app, ctx } = r;
  settings(app, { toolPermissions: { delegate_task: 'auto' } });
  const done = jobsFor(t, app);
  // No sandbox and no subscription here: offered only because a workspace runs elsewhere.
  app.sandbox = { mode: 'none', network: true, detail: 'tests' };
  const delegate = createCodingTools(app).find((x) => x.spec.name === 'delegate_task')! as Tool;
  assert.equal(delegate.isAvailable!(), true);
  writeFileSync(join(r.there, 'keep.txt'), 'old\n');
  mkdirSync(join(r.there, 'docs'));
  writeFileSync(join(r.there, 'docs', 'gone.txt'), 'gone\n');

  // The machine has no Claude Code yet: plain words, nothing left behind.
  assert.match(await delegate.run({ agent: 'claude', task: 'Add a file that says the agent made it.' }, ctx), /^Claude Code is working on it on test box as background job #\d+/);
  const missing = await done[0]!;
  assert.equal(missing.status, 'failed');
  assert.match(missing.tail, /Claude Code is not installed on test box \(no claude command there\)\. Install it there and sign in once on that machine/);
  assert.deepEqual(readdirSync(r.there).filter((f) => f.startsWith('.sara-task-')), [], 'the task file is removed');

  // Installed for that machine's user (~/.local/bin, not on a plain ssh PATH): found and run there.
  const bin = join(r.home, '.local', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$*" > "$HOME/claude-args.txt"\ncat > "$HOME/claude-task.txt"\nprintf 'made by the agent\\n' > agent-made.txt\nprintf 'new\\n' > keep.txt\nrm -r docs\necho '{"type":"assistant","message":{"id":"m1","usage":{"input_tokens":10,"output_tokens":5}}}'\necho '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"Made agent-made.txt there."}'\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  await delegate.run({ agent: 'claude', task: 'Add a file that says the agent made it.' }, ctx);
  const job = await done[1]!;
  assert.equal(job.status, 'ok', job.tail);
  assert.equal(readFileSync(join(r.there, 'agent-made.txt'), 'utf8'), 'made by the agent\n');
  assert.equal(readFileSync(join(r.home, 'claude-task.txt'), 'utf8'), 'Add a file that says the agent made it.');
  assert.match(readFileSync(join(r.home, 'claude-args.txt'), 'utf8'), /^-p --output-format stream-json --verbose --permission-mode bypassPermissions --max-turns 60/);
  const res = job.result as { files: { added: string[]; changed: string[]; removed: string[] }; summary: string; undo: string; on: string };
  assert.deepEqual(res.files.added, ['agent-made.txt']);
  assert.deepEqual(res.files.changed, ['keep.txt']);
  assert.deepEqual(res.files.removed, ['docs/gone.txt']);
  assert.equal(res.summary, 'Made agent-made.txt there. [2 steps]');
  assert.equal(res.on, 'test box');
  assert.deepEqual(readdirSync(r.there).filter((f) => f.startsWith('.sara-task-')), []);
  // Its undo point puts the files back there.
  await app.snapshots.restoreAny('proj', r.local, res.undo);
  assert.equal(readFileSync(join(r.there, 'keep.txt'), 'utf8'), 'old\n');
  // A removed file comes back with its folder (the folder check there no longer upsets the counts).
  assert.equal(readFileSync(join(r.there, 'docs', 'gone.txt'), 'utf8'), 'gone\n');
  assert.equal(existsSync(join(r.there, 'agent-made.txt')), false);
  assert.deepEqual(readdirSync(r.local), [], 'nothing in the folder on this computer');
});

test('T181: a team task on a workspace there: the plan sees the files there and a helper runs its commands there', { skip }, async (t) => {
  const r = setup(t);
  project(r.there);
  const { app } = r;
  settings(app, { toolPermissions: { shell: 'auto', write_file: 'auto', read_file: 'auto', list_dir: 'auto' } });
  for (const tool of BUILTIN_TOOLS) app.tools.add(tool);
  app.team = new TeamManager(app, app.store.db);
  const conv = app.store.createConversation({ workspace: 'proj', mode: 'coding' });
  app.requests.length = 0;
  app.script.push(
    text(JSON.stringify({ steps: [{ helper: 'tester', title: 'Run it there', instructions: 'Note where you are.' }] })),
    [call('s1', 'shell', { command: 'pwd > where.txt && cat where.txt' })],
    text('Wrote where.txt. VERDICT: PASS'),
    text('Done.'),
  );
  const task = app.team.start(conv.id, 'Find out where the project runs.');
  const end = await app.team.finished(task.id);
  assert.equal(end.status, 'done', JSON.stringify(app.team.log(task.id).map((l) => l.text)));
  const plan = JSON.stringify(app.requests[0]?.messages ?? []);
  assert.match(plan, /package\.json/, 'the lead plans from the files there');
  assert.match(plan, /src\//);
  assert.match(readFileSync(join(r.there, 'where.txt'), 'utf8'), /\/srv\/proj\s*$/);
  const shell = end.steps.flatMap((s) => s.receipts).find((x) => x.name === 'shell')!;
  assert.match(shell.output, /on test box/);
  assert.deepEqual(readdirSync(r.local), []);
});

// ------------------------------------------------------------------ a real ssh -L through a real sshd on 127.0.0.1

const WIN_SSH = 'C:\\Windows\\System32\\OpenSSH';
function sshBins(): { sshd: string; ssh: string; keygen: string; keyscan: string } | undefined {
  if (process.platform === 'win32') {
    const b = (n: string) => join(WIN_SSH, `${n}.exe`);
    return existsSync(b('sshd')) && existsSync(b('ssh')) && existsSync(b('ssh-keyscan')) ? { sshd: b('sshd'), ssh: b('ssh'), keygen: b('ssh-keygen'), keyscan: b('ssh-keyscan') } : undefined;
  }
  return existsSync('/usr/sbin/sshd') && spawnSync('ssh', ['-V']).status === 0 ? { sshd: '/usr/sbin/sshd', ssh: 'ssh', keygen: 'ssh-keygen', keyscan: 'ssh-keyscan' } : undefined;
}
const BINS = sshBins();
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
function privateFile(f: string) {
  if (process.platform === 'win32') spawnSync('icacls', [f, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:F`], { stdio: 'ignore' });
  else spawnSync('chmod', ['600', f]);
}

test('T181: through a real sshd: the forward argv (only this one forward), and a page reached through ssh -L', { skip: skip ?? (BINS ? (noLoginShell() ? 'this user has no login shell' : undefined) : 'no sshd on this computer') }, async (t) => {
  const { dir, cleanup } = tempDir();
  const keys = mkdtempSync(join(THERE_BASE, 't181-sshd-'));
  const home = join(keys, 'home');
  const there = join(keys, 'srv', 'proj');
  mkdirSync(home, { recursive: true });
  mkdirSync(there, { recursive: true });
  const fwd = (p: string) => p.replace(/\\/g, '/');
  for (const name of ['host', 'client']) {
    execFileSync(BINS!.keygen, ['-q', '-t', 'ed25519', '-N', '', '-C', `t181-${name}`, '-f', join(keys, name)], { stdio: 'ignore' });
    privateFile(join(keys, name));
  }
  writeFileSync(join(keys, 'authorized_keys'), readFileSync(join(keys, 'client.pub')));
  privateFile(join(keys, 'authorized_keys'));
  const port = 24000 + Math.floor(Math.random() * 2000);
  const force = process.platform === 'win32' ? `ForceCommand "${fwd(SH)}" -c "export HOME='${posix(home)}'; eval \\"$SSH_ORIGINAL_COMMAND\\""\n` : `SetEnv HOME=${home}\n`;
  writeFileSync(join(keys, 'sshd_config'), `Port ${port}\nListenAddress 127.0.0.1\nHostKey ${fwd(join(keys, 'host'))}\nAuthorizedKeysFile ${fwd(join(keys, 'authorized_keys'))}\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPubkeyAuthentication yes\nStrictModes no\nPidFile ${fwd(join(keys, 'sshd.pid'))}\n${force}`);
  const sshd: ChildProcess = spawn(BINS!.sshd, ['-f', fwd(join(keys, 'sshd_config')), '-D', '-e'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST'))) });
  let log = '';
  sshd.stderr?.on('data', (b: Buffer) => (log += b.toString()));
  sshd.stdout?.on('data', (b: Buffer) => (log += b.toString()));
  const app = makeApp(dir, { now: START });
  const page = createServer((_q, s) => s.end('page from the server side'));
  await new Promise<void>((res) => page.listen(0, '127.0.0.1', res));
  t.after(() => {
    page.close();
    sshd.kill();
    unregisterWorkspaceHosts(dir);
    app.store.close();
    cleanup();
  });
  for (let i = 0; i < 100 && !/listening/i.test(log) && sshd.exitCode === null; i++) await new Promise((res) => setTimeout(res, 50));
  if (!/listening/i.test(log)) return t.skip(`sshd did not start here: ${log.slice(0, 200)}`);

  const vault = new Vault(dir);
  mkdirSync(join(dir, 'ssh'), { recursive: true });
  writeFileSync(join(dir, 'ssh', 'servers.json'), JSON.stringify({ servers: [{ id: 'abcdefghij', name: 'test server', host: '127.0.0.1', port, user: process.env.USERNAME ?? process.env.USER ?? 'me', createdAt: START.toISOString(), auth: 'key', key: { path: join(keys, 'client'), publicLine: readFileSync(join(keys, 'client.pub'), 'utf8').trim(), source: 'imported', createdAt: START.toISOString() } }] }));
  const ssh = new SshManager({ dir, vault, bins: { ssh: BINS!.ssh, keygen: BINS!.keygen, keyscan: BINS!.keyscan } });
  ssh.trust('abcdefghij', (await ssh.scan('abcdefghij')).pending!.fingerprint);

  // The argv: her key, the approved host key, -N and one forward on 127.0.0.1 only.
  const a = ssh.workspaceForwardArgv('abcdefghij', 40001, 5173);
  assert.ok(!a.args.includes('ClearAllForwardings=yes'));
  const tail = a.args.slice(a.args.indexOf('-N'));
  assert.deepEqual(tail.slice(0, 5), ['-N', '-o', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:40001:127.0.0.1:5173']);
  assert.deepEqual(tail.slice(-2), ['--', '127.0.0.1']);
  assert.ok(a.args.includes('StrictHostKeyChecking=yes') && a.args.includes('BatchMode=yes'));
  assert.throws(() => ssh.workspaceForwardArgv('abcdefghij', 0, 5173));

  // A real forward: the page on "the server" (here) through ssh -L.
  registerWorkspaceHosts(dir, { ssh: () => ssh });
  await setWorkspaceHost(dir, 'proj', { kind: 'ssh', server: 'abcdefghij', dir: posix(there) }, ssh);
  const host = hostFor(workspaceDir(dir, 'proj'))!;
  const f = await openForward(host, (page.address() as AddressInfo).port);
  t.after(() => f.release());
  assert.equal(await (await fetch(`http://127.0.0.1:${f.localPort}/`)).text(), 'page from the server side');
  f.release();
  assert.ok(await wait(() => openForwards().length === 0, 2000));
});
