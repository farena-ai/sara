// T142 (C29): file and folder copies to servers whose shell is cmd.exe or PowerShell (OpenSSH on
// Windows), names with spaces and other letters, big files. A pretend server keeps its files in a
// real temp folder and answers her commands the way each shell would; a fake scp copies to and from
// it. The commands themselves are also run through the real cmd.exe and powershell.exe on Windows
// (and sh where there is one), the way Windows OpenSSH starts them. No network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { SshManager, type CommandRunner, type RunOptions, type RunResult } from '../src/ssh.ts';
import { cleanRemotePath, parseShellProbe, parseStat, scpProtocolOf, scpRemoteArg, SHELL_PROBE, statCommand, type RemoteShell } from '../src/ssh-remote-shell.ts';
import { createSshTools, isRiskyRemotePath } from '../src/tools/ssh.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { Vault } from '../src/vault.ts';
import { tempDir } from './helpers.ts';
import { FakeSsh, PASSWORD } from './ssh-fake.ts';

const closers: (() => void)[] = [];
after(() => {
  for (const c of closers.reverse()) c();
});
function scratch(): string {
  const t = tempDir();
  closers.push(t.cleanup);
  return t.dir;
}

const unSh = (x: string) => x.replace(/'\\''/g, "'");
const b64 = (x: string) => Buffer.from(x, 'base64').toString('utf8');

/** A server that runs `shell`, with its files in a real folder, behind the fake OpenSSH. */
class FakeServer {
  readonly fake = new FakeSsh();
  readonly root = scratch();
  shell: RemoteShell;
  /** What `ssh -V` says here (the local OpenSSH). */
  version = 'OpenSSH_for_Windows_9.5p2, LibreSSL 3.8.2';
  /** No SFTP subsystem on the server (only the old scp protocol works). */
  noSftp = false;
  /** The size the server claims (a server that lies). */
  sizeLie?: number;
  /** Write downloads slowly, in chunks of this many bytes. */
  slow?: number;
  /** T180: write uploads slowly too, in chunks of this many bytes. */
  slowUp?: number;
  aborted = false;
  scpCalls: { args: string[]; opts: RunOptions; remote: string[] }[] = [];
  shellCommands: string[] = [];

  constructor(shell: RemoteShell) {
    this.shell = shell;
  }

  /** A server path → the real folder behind it. */
  disk(remote: string): string {
    let p = remote.replace(/\\/g, '/');
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    const m = /^([A-Za-z]):\/(.*)$/.exec(p);
    if (m) return join(this.root, m[1].toUpperCase(), m[2]);
    if (p.startsWith('/')) return join(this.root, p.slice(1));
    return join(this.root, 'home', p);
  }
  put(remote: string, data: string | Buffer): void {
    mkdirSync(dirname(this.disk(remote)), { recursive: true });
    writeFileSync(this.disk(remote), data);
  }
  read(remote: string): string {
    return readFileSync(this.disk(remote), 'utf8');
  }

  run: CommandRunner = async (cmd, args, opts) => {
    if (cmd === 'scp') return this.#scp(args, opts);
    if (cmd === 'ssh' && args[0] === '-V') return { code: 0, stdout: '', stderr: this.version };
    const r = await this.fake.run(cmd, args, opts);
    const ran = /^ran: (.+)\n$/s.exec(r.stdout)?.[1];
    if (cmd !== 'ssh' || ran === undefined) return r;
    this.shellCommands.push(ran);
    return this.#shell(ran);
  };

  #shell(c: string): RunResult {
    const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '' });
    if (c === SHELL_PROBE) return ok(this.shell === 'cmd' ? 'sara-probe Windows_NT $PSVersionTable.PSEdition\r\n' : this.shell === 'powershell' ? 'sara-probe\r\n%OS%\r\nDesktop\r\n' : 'sara-probe %OS% .PSEdition\n');
    let path: string;
    let parent: string | undefined;
    if (this.shell === 'cmd') {
      assert.ok(!c.includes("'"), 'cmd.exe gets double quotes only');
      path = /for %F in \("([^"]*)"\)/.exec(c)![1];
      parent = /mkdir "([^"]*)"/.exec(c)?.[1];
    } else if (this.shell === 'powershell') {
      assert.ok(!c.includes('"'), 'powershell.exe -c drops double quotes: none are used');
      const all = [...c.matchAll(/FromBase64String\('([A-Za-z0-9+/=]*)'\)/g)].map((m) => b64(m[1]));
      if (c.includes('CreateDirectory')) [parent, path] = all;
      else [path] = all;
    } else {
      path = unSh(/p='((?:[^']|'\\'')*)';/.exec(c)![1]);
      const mk = /mkdir -p -- '((?:[^']|'\\'')*)'/.exec(c)?.[1];
      parent = mk === undefined ? undefined : unSh(mk);
    }
    if (parent !== undefined) mkdirSync(this.disk(parent), { recursive: true });
    const real = this.disk(path!);
    let st;
    try {
      st = statSync(real);
    } catch {
      /* nothing there */
    }
    const files: number[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const s = statSync(join(d, n));
        if (s.isDirectory()) walk(join(d, n));
        else files.push(s.size);
      }
    };
    if (st?.isDirectory()) walk(real);
    const total = this.sizeLie ?? files.reduce((a, b) => a + b, 0);
    const size = this.sizeLie ?? st?.size ?? 0;
    if (this.shell === 'cmd') {
      if (!st) return ok('sara-attr::\r\n');
      if (st.isDirectory()) return ok(`sara-attr:d----------:0\r\n${(this.sizeLie !== undefined ? [this.sizeLie] : files).map((n) => `sara-f:${n}\r\n`).join('')}`);
      return ok(`sara-attr:--a--------:${size}\r\n`);
    }
    if (this.shell === 'powershell') return ok(!st ? 'sara-none\r\n' : st.isDirectory() ? `sara-dir:${total}\r\n` : `sara-file:${size}\r\n`);
    return ok(!st ? 'sara-none\n' : st.isDirectory() ? `sara-dir:${Math.ceil(total / 1024)}k\n` : `sara-file:${size}\n`);
  }

  async #scp(args: string[], opts: RunOptions): Promise<RunResult> {
    const legacy = args.includes('-O') || !args.includes('-s'); // an scp older than 8.7 speaks only the old protocol
    const rest = args.slice(args.indexOf('--') + 1);
    const target = rest.pop()!;
    const remoteOf = (x: string) => /^[^@\\/]+@[^:]+:(.+)$/s.exec(x)?.[1];
    const unq = (r: string) => {
      if (!legacy) return r.replace(/\\([[\]\\])/g, '$1');
      if (this.shell === 'posix') return r.startsWith("'") ? unSh(r.slice(1, -1)) : r;
      return r.replace(/^"(.*)"$/s, '$1');
    };
    const remote = [...rest, target].map(remoteOf).filter((x): x is string => x !== undefined).map(unq);
    this.scpCalls.push({ args: [...args], opts, remote });
    const i = args.indexOf('-i');
    if (i < 0 || !this.fake.authorized.includes(readFileSync(`${args[i + 1]}.pub`, 'utf8').trim())) return { code: 255, stdout: '', stderr: 'user@host: Permission denied (publickey).' };
    if (this.noSftp && !legacy) return { code: 255, stdout: '', stderr: 'subsystem request failed on channel 0\nscp: Connection closed' };
    const rec = args.includes('-r');
    if (remoteOf(target) !== undefined) {
      // Up.
      const dst = this.disk(remote.at(-1)!);
      for (const src of rest) {
        const isDir = statSync(src).isDirectory();
        if (isDir && !rec) return { code: 1, stdout: '', stderr: `scp: ${src}: not a regular file` };
        const into = existsSync(dst) && statSync(dst).isDirectory() ? join(dst, basename(src)) : dst;
        if (!existsSync(dirname(into))) return { code: 1, stdout: '', stderr: `scp: dest open "${remote.at(-1)}": No such file or directory` };
        if (this.slowUp && !isDir) {
          // T180: a slow upload, so the server's size can be watched while it grows.
          const data = readFileSync(src);
          writeFileSync(into, '');
          for (let at = 0; at < data.length; at += this.slowUp) {
            writeFileSync(into, data.subarray(at, at + this.slowUp), { flag: 'a' });
            await new Promise((r) => setTimeout(r, 15));
          }
          continue;
        }
        cpSync(src, into, { recursive: true });
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    // Down.
    const src = this.disk(remote[0]);
    if (!existsSync(src)) return { code: 1, stdout: '', stderr: `scp: ${remote[0]}: No such file or directory` };
    if (statSync(src).isDirectory()) {
      if (!rec) return { code: 1, stdout: '', stderr: `scp: ${remote[0]}: not a regular file` };
      cpSync(src, target, { recursive: true });
      return { code: 0, stdout: '', stderr: '' };
    }
    if (!this.slow) {
      cpSync(src, target);
      return { code: 0, stdout: '', stderr: '' };
    }
    const data = readFileSync(src);
    writeFileSync(target, '');
    for (let at = 0; at < data.length; at += this.slow) {
      if (opts.signal?.aborted) {
        this.aborted = true;
        return { code: null, stdout: '', stderr: '' };
      }
      writeFileSync(target, data.subarray(at, at + this.slow), { flag: 'a' });
      await new Promise((r) => setTimeout(r, 4));
    }
    return { code: 0, stdout: '', stderr: '' };
  }
}

async function ready(shell: RemoteShell, tweak: (f: FakeServer) => void = () => {}) {
  const dir = scratch();
  const f = new FakeServer(shell);
  tweak(f);
  const vault = new Vault(dir);
  const m = new SshManager({ dir, vault, run: f.run, greet: f.fake.greet, lookup: f.fake.lookup, instance: 'home', platform: 'linux', privateLocal: () => false });
  const server = await m.add({ name: 'win box', host: '127.0.0.1', port: 22, user: 'alex' });
  m.trust(server.id, m.view(m.get(server.id)).pendingFingerprint!);
  await m.loginWithPassword(server.id, PASSWORD);
  const ws = join(dir, 'ws');
  mkdirSync(ws, { recursive: true });
  const tools = createSshTools(() => m);
  const ctx = { workspaceDir: ws, signal: new AbortController().signal } as ToolContext;
  const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
  return { f, m, id: server.id, ws, ctx, up: tool('ssh_upload'), down: tool('ssh_download') };
}

const probes = (f: FakeServer) => f.shellCommands.filter((c) => c === SHELL_PROBE).length;

test('the shell question tells sh, cmd.exe and PowerShell apart', () => {
  assert.equal(parseShellProbe('sara-probe %OS% .PSEdition\n'), 'posix');
  assert.equal(parseShellProbe('sara-probe Windows_NT $PSVersionTable.PSEdition\r\n'), 'cmd');
  assert.equal(parseShellProbe('sara-probe\r\n%OS%\r\nDesktop\r\n'), 'powershell');
  assert.equal(parseShellProbe('sara-probe\r\n%OS%\r\nCore\r\n'), 'powershell');
  assert.equal(parseShellProbe('sara-probe\r\n%OS%\r\n'), 'powershell', 'PowerShell 2 has no PSEdition');
  assert.equal(parseShellProbe(''), undefined);
  assert.equal(parseShellProbe('Welcome! Pick a menu item'), undefined);
});

test('a cmd.exe server: a file with spaces and accents goes up into a new folder and comes back down', async () => {
  const o = await ready('cmd');
  writeFileSync(join(o.ws, 'ré sumé.txt'), 'bonjour');
  const out = await o.up.run({ server: 'win box', path: 'ré sumé.txt', remote_path: 'C:\\Users\\alex\\My Docs\\ré sumé.txt' }, o.ctx);
  assert.match(out, /Copied ré sumé\.txt \(7 bytes\) to win box:C:\/Users\/alex\/My Docs\/ré sumé\.txt\./);
  assert.equal(o.f.read('C:/Users/alex/My Docs/ré sumé.txt'), 'bonjour');
  const stat = o.f.shellCommands.find((c) => c.includes('sara-attr'))!;
  assert.match(stat, /mkdir "C:\\Users\\alex\\My Docs"/, 'the parent folder is made, with backslashes');
  assert.match(stat, /for %F in \("C:\\Users\\alex\\My Docs\\ré sumé\.txt"\)/);
  assert.ok(!/wc -c|\[ -d/.test(stat), 'no sh words on cmd.exe');
  const a = o.f.scpCalls[0].args;
  assert.equal(a.at(-1), 'alex@127.0.0.1:/C:/Users/alex/My Docs/ré sumé.txt', 'SFTP form of a drive path, no shell quoting');
  assert.ok(a.includes('-s'), 'the SFTP protocol, said out loud');

  const back = await o.down.run({ server: 'win box', remote_path: 'C:/Users/alex/My Docs/ré sumé.txt', path: 'copy é.txt' }, o.ctx);
  assert.match(back, /\(7 bytes\) to copy é\.txt in the workspace/);
  assert.equal(readFileSync(join(o.ws, 'copy é.txt'), 'utf8'), 'bonjour');
  assert.equal(probes(o.f), 1, 'the shell was asked once for both copies');
  assert.equal(o.m.get(o.id).remoteShell?.kind, 'cmd', 'and kept with the server');
  // A home-folder path is the same as a relative one (scp and cmd.exe start in the home folder).
  o.f.put('notes.txt', 'hi');
  await o.down.run({ server: 'win box', remote_path: '~/notes.txt', path: 'notes.txt' }, o.ctx);
  assert.equal(readFileSync(join(o.ws, 'notes.txt'), 'utf8'), 'hi');
  // cmd.exe would expand %VAR% even inside quotes: such a name is refused in plain words.
  await assert.rejects(o.down.run({ server: 'win box', remote_path: 'C:/data/100%done.txt', path: 'x.txt' }, o.ctx), /with % or " in it/);
});

test('a PowerShell server: folders go up, merge into an existing folder, and come back down', async () => {
  const o = await ready('powershell');
  mkdirSync(join(o.ws, 'site', 'img', 'été'), { recursive: true });
  writeFileSync(join(o.ws, 'site', 'index.html'), '<h1>hi</h1>');
  writeFileSync(join(o.ws, 'site', 'img', 'été', "l'logo  2.png"), Buffer.from([1, 2, 3]));
  const out = await o.up.run({ server: 'win box', path: 'site', remote_path: 'C:/inetpub/wwwroot/site' }, o.ctx);
  assert.match(out, /Copied site\/ \(2 files, 14 bytes\) to win box:C:\/inetpub\/wwwroot\/site\./);
  assert.equal(o.f.read('C:/inetpub/wwwroot/site/index.html'), '<h1>hi</h1>');
  assert.deepEqual(readFileSync(o.f.disk("C:/inetpub/wwwroot/site/img/été/l'logo  2.png")), Buffer.from([1, 2, 3]));
  assert.ok(o.f.scpCalls[0].args.includes('-r'));
  assert.equal(o.f.scpCalls[0].args.at(-1), 'alex@127.0.0.1:/C:/inetpub/wwwroot/site');

  // Again, with a change: merged into the folder that is there now (not site/site), the rest kept.
  o.f.put('C:/inetpub/wwwroot/site/keep.txt', 'server only');
  writeFileSync(join(o.ws, 'site', 'index.html'), '<h1>v2</h1>');
  await o.up.run({ server: 'win box', path: 'site', remote_path: 'C:/inetpub/wwwroot/site' }, o.ctx);
  assert.equal(o.f.read('C:/inetpub/wwwroot/site/index.html'), '<h1>v2</h1>');
  assert.equal(o.f.read('C:/inetpub/wwwroot/site/keep.txt'), 'server only');
  assert.equal(existsSync(o.f.disk('C:/inetpub/wwwroot/site/site')), false, 'not nested inside itself');

  const back = await o.down.run({ server: 'win box', remote_path: 'C:/inetpub/wwwroot/site', path: 'mirror' }, o.ctx);
  assert.match(back, /\(3 files, \d+ bytes\) to mirror\/ in the workspace/);
  assert.equal(readFileSync(join(o.ws, 'mirror', 'keep.txt'), 'utf8'), 'server only');
  assert.deepEqual(readFileSync(join(o.ws, 'mirror', 'img', 'été', "l'logo  2.png")), Buffer.from([1, 2, 3]));
  // Down again into the folder that is there now: merged, local extras kept.
  writeFileSync(join(o.ws, 'mirror', 'mine.txt'), 'local');
  await o.down.run({ server: 'win box', remote_path: 'C:/inetpub/wwwroot/site', path: 'mirror' }, o.ctx);
  assert.equal(readFileSync(join(o.ws, 'mirror', 'mine.txt'), 'utf8'), 'local');
  assert.equal(existsSync(join(o.ws, 'mirror', 'site')), false);
  assert.equal(probes(o.f), 1);
  assert.deepEqual(readdirSync(join(o.m.dir, 'tmp')), [], 'no temp folder left');
});

test('a file sent onto a folder goes inside it, both ways', async () => {
  const o = await ready('cmd');
  writeFileSync(join(o.ws, 'a.txt'), 'a');
  mkdirSync(o.f.disk('C:/drop'), { recursive: true });
  const out = await o.up.run({ server: 'win box', path: 'a.txt', remote_path: 'C:/drop' }, o.ctx);
  assert.match(out, /to win box:C:\/drop\/a\.txt\./);
  assert.equal(o.f.read('C:/drop/a.txt'), 'a');
  mkdirSync(join(o.ws, 'in'));
  const back = await o.down.run({ server: 'win box', remote_path: 'C:/drop/a.txt', path: 'in' }, o.ctx);
  assert.match(back, /to in\/a\.txt in the workspace/);
  assert.equal(readFileSync(join(o.ws, 'in', 'a.txt'), 'utf8'), 'a');
  // A folder onto a file is refused in plain words.
  mkdirSync(join(o.ws, 'dir'));
  await assert.rejects(o.up.run({ server: 'win box', path: 'dir', remote_path: 'C:/drop/a.txt' }, o.ctx), /is a file, not a folder/);
});

test('a sh server: names with quotes, $ and spaces are quoted for sh, and go to scp as they are', async () => {
  const o = await ready('posix');
  writeFileSync(join(o.ws, 'a.txt'), 'x');
  const name = "/srv/it's $(reboot) `id` & me.txt";
  await o.up.run({ server: 'win box', path: 'a.txt', remote_path: name }, o.ctx);
  assert.equal(o.f.read(name), 'x');
  const stat = o.f.shellCommands.find((c) => c.includes('sara-none'))!;
  assert.ok(stat.includes(`p='/srv/it'\\''s $(reboot) \`id\` & me.txt';`), stat);
  assert.equal(o.f.scpCalls[0].args.at(-1), `alex@127.0.0.1:${name}`, 'SFTP: no shell reads it');
  // A download's source is a pattern for scp: [ and ] are escaped.
  o.f.put('/srv/photo [1].jpg', 'p');
  await o.down.run({ server: 'win box', remote_path: '/srv/photo [1].jpg', path: 'p.jpg' }, o.ctx);
  assert.equal(o.f.scpCalls.at(-1)!.args.at(-2), 'alex@127.0.0.1:/srv/photo \\[1\\].jpg');
  assert.equal(readFileSync(join(o.ws, 'p.jpg'), 'utf8'), 'p');
});

test('an older scp (the old protocol) gets the name quoted for the server shell; a server without SFTP falls back once', async () => {
  const old = await ready('posix', (f) => (f.version = 'OpenSSH_8.4p1 Debian'));
  writeFileSync(join(old.ws, 'a.txt'), 'x');
  await old.up.run({ server: 'win box', path: 'a.txt', remote_path: '/srv/my file.txt' }, old.ctx);
  assert.equal(old.f.read('/srv/my file.txt'), 'x');
  const a = old.f.scpCalls[0].args;
  assert.ok(!a.includes('-s') && !a.includes('-O'));
  assert.equal(a.at(-1), "alex@127.0.0.1:'/srv/my file.txt'");

  const oldWin = await ready('cmd', (f) => (f.version = 'OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2'));
  writeFileSync(join(oldWin.ws, 'a.txt'), 'x');
  await oldWin.up.run({ server: 'win box', path: 'a.txt', remote_path: 'C:/My Files/a.txt' }, oldWin.ctx);
  assert.equal(oldWin.f.scpCalls[0].args.at(-1), 'alex@127.0.0.1:"/C:/My Files/a.txt"');
  assert.equal(oldWin.f.read('C:/My Files/a.txt'), 'x');

  const noSftp = await ready('powershell', (f) => (f.noSftp = true));
  writeFileSync(join(noSftp.ws, 'a.txt'), 'x');
  await noSftp.up.run({ server: 'win box', path: 'a.txt', remote_path: 'C:/My Files/a.txt' }, noSftp.ctx);
  assert.equal(noSftp.f.scpCalls.length, 2);
  assert.ok(noSftp.f.scpCalls[1].args.includes('-O'), 'the second try uses the old protocol');
  assert.equal(noSftp.f.scpCalls[1].args.at(-1), 'alex@127.0.0.1:"/C:/My Files/a.txt"');
  assert.equal(noSftp.f.read('C:/My Files/a.txt'), 'x');

  // An scp whose version can't be read: plain names still go, others are refused before anything runs.
  const unknown = await ready('posix', (f) => (f.version = 'something else'));
  writeFileSync(join(unknown.ws, 'a.txt'), 'x');
  await unknown.up.run({ server: 'win box', path: 'a.txt', remote_path: '/srv/plain.txt' }, unknown.ctx);
  await assert.rejects(unknown.up.run({ server: 'win box', path: 'a.txt', remote_path: '/srv/my file.txt' }, unknown.ctx), /scp is too old/);
  assert.equal(unknown.f.scpCalls.length, 1);
});

test('files over 20 MB: copied both ways, with a time limit that grows with the size', async () => {
  const o = await ready('cmd');
  const big = Buffer.alloc(21_500_000, 7);
  big[123] = 1;
  writeFileSync(join(o.ws, 'big.bin'), big);
  const out = await o.up.run({ server: 'win box', path: 'big.bin', remote_path: 'C:/backup/big.bin' }, o.ctx);
  assert.match(out, /\(21\.5 MB\)/);
  assert.equal(statSync(o.f.disk('C:/backup/big.bin')).size, 21_500_000);
  const back = await o.down.run({ server: 'win box', remote_path: 'C:/backup/big.bin', path: 'big2.bin' }, o.ctx);
  assert.match(back, /\(21\.5 MB\)/);
  assert.ok(readFileSync(join(o.ws, 'big2.bin')).equals(big));
  assert.equal(o.f.scpCalls[1].opts.timeoutMs, 300_000, 'small enough for the 5 minute floor');
  o.f.sizeLie = 1_500_000_000;
  await o.down.run({ server: 'win box', remote_path: 'C:/backup/big.bin', path: 'big3.bin' }, o.ctx);
  assert.equal(o.f.scpCalls[2].opts.timeoutMs, 60_000 + 1_500_000, '1.5 GB: a minute plus 1 MB a second');
  await o.down.run({ server: 'win box', remote_path: 'C:/backup/big.bin', path: 'big4.bin', timeout_seconds: 900 }, o.ctx);
  assert.equal(o.f.scpCalls[3].opts.timeoutMs, 900_000, 'the model can say');
});

test('a download that grows past the limit while it comes is stopped, and nothing reaches the workspace', async () => {
  const o = await ready('powershell', (f) => {
    f.sizeLie = 10;
    f.slow = 100;
  });
  o.f.put('C:/logs/huge.log', Buffer.alloc(5000, 65));
  await assert.rejects(o.m.copy(o.id, 'down', join(o.ws, 'huge.log'), 'C:/logs/huge.log', { maxBytes: 500, pollMs: 5 }), /too large to copy/);
  assert.equal(o.f.aborted, true, 'scp was stopped part way');
  assert.equal(existsSync(join(o.ws, 'huge.log')), false);
  assert.deepEqual(readdirSync(join(o.m.dir, 'tmp')), []);
});

test('a downloaded folder may not write git settings or hooks in the workspace', async () => {
  const o = await ready('posix');
  o.f.put('/srv/repo/readme.md', 'r');
  o.f.put('/srv/repo/.git/hooks/pre-commit', 'evil');
  await assert.rejects(o.down.run({ server: 'win box', remote_path: '/srv/repo', path: '.' }, o.ctx), /Git settings and hooks/);
  assert.equal(existsSync(join(o.ws, 'readme.md')), false, 'nothing was placed');
  assert.equal(existsSync(join(o.ws, '.git')), false);
  // Into its own folder it is fine (the folder's .git is just files there).
  await o.down.run({ server: 'win box', remote_path: '/srv/repo/readme.md', path: 'repo/readme.md' }, o.ctx);
  assert.equal(readFileSync(join(o.ws, 'repo', 'readme.md'), 'utf8'), 'r');
});

test('a folder going up: secret-looking files ask first, links out of the workspace are refused', async () => {
  const o = await ready('posix');
  mkdirSync(join(o.ws, 'app'));
  writeFileSync(join(o.ws, 'app', 'main.js'), 'ok');
  writeFileSync(join(o.ws, 'app', '.env'), 'TOKEN=x');
  await assert.rejects(o.up.run({ server: 'win box', path: 'app', remote_path: '/srv/app' }, o.ctx), /look secret \(app\/\.env\).*include_secrets/);
  assert.equal(o.f.scpCalls.length, 0);
  assert.equal(o.up.asksFirst!({ path: 'app', remote_path: '/srv/app', include_secrets: true }), true, 'the owner is asked');
  assert.equal(o.up.asksFirst!({ path: 'app', remote_path: '/srv/app' }), false);
  await o.up.run({ server: 'win box', path: 'app', remote_path: '/srv/app', include_secrets: true }, o.ctx);
  assert.equal(o.f.read('/srv/app/.env'), 'TOKEN=x');

  const outside = join(dirname(o.ws), 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 's');
  mkdirSync(join(o.ws, 'linked'));
  try {
    symlinkSync(outside, join(o.ws, 'linked', 'out'), 'junction');
  } catch {
    return; // no links on this computer (Windows without the right): the rest is covered above
  }
  assert.ok(lstatSync(join(o.ws, 'linked', 'out')).isSymbolicLink());
  await assert.rejects(o.up.run({ server: 'win box', path: 'linked', remote_path: '/srv/linked' }, o.ctx), /leads outside the workspace/);
});

test('Windows system folders ask first, like /etc does', () => {
  for (const p of ['C:\\Windows\\System32\\drivers\\etc\\hosts', 'C:/ProgramData/ssh/sshd_config', '/C:/Program Files/app/x.dll', 'c:/windows']) assert.equal(isRiskyRemotePath(p), true, p);
  for (const p of ['C:/Users/alex/Documents/report.pdf', 'C:/inetpub/wwwroot/index.html']) assert.equal(isRiskyRemotePath(p), false, p);
});

test('scp versions and server-side arguments', () => {
  assert.deepEqual(scpProtocolOf('OpenSSH_for_Windows_9.5p2, LibreSSL 3.8.2'), { protocol: 'sftp', flag: '-s' });
  assert.deepEqual(scpProtocolOf('OpenSSH_8.7p1'), { protocol: 'sftp', flag: '-s' });
  assert.deepEqual(scpProtocolOf('OpenSSH_8.6p1'), { protocol: 'scp' });
  assert.equal(scpProtocolOf('dropbear'), undefined);
  assert.equal(scpRemoteArg('cmd', 'sftp', 'C:/a b/c.txt', false), '/C:/a b/c.txt');
  assert.equal(scpRemoteArg('posix', 'sftp', 'plain/name.txt', true), 'plain/name.txt');
  assert.equal(scpRemoteArg('posix', 'scp', "it's.txt", false), `'it'\\''s.txt'`);
  assert.equal(scpRemoteArg('powershell', 'scp', 'a b.txt', false), '"a b.txt"');
  assert.equal(cleanRemotePath('C:\\Users\\x\\'), 'C:/Users/x');
});

// The commands as the real shells run them: Windows OpenSSH starts `cmd.exe /c <command>` or
// `powershell.exe -c <command>` (with or without quotes around it); Linux runs `sh -c <command>`.
const onWindows = process.platform === 'win32';
function realShell(shell: RemoteShell, command: string, cwd: string, quoted: boolean): string {
  const r =
    shell === 'cmd'
      ? spawnSync('cmd.exe', [quoted ? `/c "${command}"` : `/c ${command}`], { cwd, windowsVerbatimArguments: true, encoding: 'utf8', timeout: 60_000 })
      : shell === 'powershell'
        ? spawnSync('powershell.exe', ['-NoProfile', quoted ? `-c "${command}"` : `-c ${command}`], { cwd, windowsVerbatimArguments: true, encoding: 'utf8', timeout: 60_000 })
        : spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.error, undefined, String(r.error));
  return r.stdout;
}
const hasSh = spawnSync('sh', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok';

for (const shell of ['cmd', 'powershell', 'posix'] as const) {
  const skip = shell === 'posix' ? !hasSh && 'no sh on this computer' : !onWindows && 'Windows only';
  test(`the real ${shell === 'posix' ? 'sh' : `${shell}.exe`} answers the shell question and the size check as expected`, { skip }, () => {
    const home = scratch();
    for (const quoted of shell === 'posix' ? [false] : [false, true]) {
      assert.equal(parseShellProbe(realShell(shell, SHELL_PROBE, home, quoted)), shell, `probe, quoted=${quoted}`);
    }
    const dir = "dir é  x's & (1)";
    mkdirSync(join(home, dir, 'sub'), { recursive: true });
    writeFileSync(join(home, dir, 'a  b.txt'), 'hello');
    writeFileSync(join(home, dir, 'sub', 'ç.txt'), '123');
    for (const quoted of shell === 'posix' ? [false] : [false, true]) {
      const at = (p: string, mk = false) => parseStat(shell, realShell(shell, statCommand(shell, p, mk), home, quoted));
      assert.deepEqual(at(`${dir}/a  b.txt`), { kind: 'file', bytes: 5 }, `file, quoted=${quoted}`);
      const d = at(dir)!;
      assert.equal(d.kind, 'dir');
      if (shell === 'posix') assert.ok(d.bytes >= 8, 'du counts in KiB');
      else assert.equal(d.bytes, 8, 'every file in the folder, summed');
      assert.deepEqual(at(`${dir}/nope.txt`), { kind: 'none', bytes: 0 });
      // The parent folder is made (several levels), and the new path itself is not there yet.
      const fresh = `new ${quoted ? 'q' : 'u'} é/deep  er/x.txt`;
      assert.deepEqual(at(fresh, true), { kind: 'none', bytes: 0 });
      assert.ok(statSync(join(home, dirname(fresh))).isDirectory(), `parent made, quoted=${quoted}`);
    }
    // A full path works the same way.
    const abs = join(home, dir, 'a  b.txt').replace(/\\/g, '/');
    assert.deepEqual(parseStat(shell, realShell(shell, statCommand(shell, abs), home, false)), { kind: 'file', bytes: 5 });
  });
}

test('T180: a download reports its bytes while it comes, ending at the total', async () => {
  const o = await ready('posix', (f) => { f.slow = 500; });
  o.f.put('/srv/data.bin', Buffer.alloc(6000, 66));
  const seen: [number, number][] = [];
  await o.m.copy(o.id, 'down', join(o.ws, 'data.bin'), '/srv/data.bin', { pollMs: 5, onProgress: (done, total) => seen.push([done, total]) });
  assert.ok(seen.length >= 2, `several reports (${seen.length})`);
  assert.ok(seen.every(([d, t], i) => t === 6000 && d <= t && (i === 0 || d >= seen[i - 1][0])), 'never past the total, never backwards');
  assert.deepEqual(seen.at(-1), [6000, 6000]);
  assert.ok(seen.some(([d]) => d > 0 && d < 6000), 'a report part way');
});

test('T180: a big upload is watched from the server side; a small one only ends; the tool hands bytes to ctx.progress', async () => {
  const o = await ready('cmd', (f) => { f.slowUp = 1024 * 1024; });
  const big = Buffer.alloc(9 * 1024 * 1024, 67);
  writeFileSync(join(o.ws, 'big.bin'), big);
  const seen: [number, number][] = [];
  await o.m.copy(o.id, 'up', join(o.ws, 'big.bin'), 'C:/backup/big.bin', { upPollMs: 5, onProgress: (done, total) => seen.push([done, total]) });
  assert.ok(seen.some(([d]) => d > 0 && d < big.length), `a report part way (${JSON.stringify(seen)})`);
  assert.deepEqual(seen.at(-1), [big.length, big.length]);
  const statsBefore = o.f.shellCommands.length;
  writeFileSync(join(o.ws, 'small.txt'), 'hello');
  const small: number[] = [];
  await o.m.copy(o.id, 'up', join(o.ws, 'small.txt'), 'C:/backup/small.txt', { upPollMs: 5, onProgress: (d) => small.push(d) });
  assert.deepEqual(small, [], 'under 8 MB: no size checks, no reports');
  assert.equal(o.f.shellCommands.length - statsBefore, 1, 'only the one stat before the copy');
  const reports: unknown[] = [];
  o.f.put('C:/backup/note.txt', Buffer.alloc(3000, 68));
  await o.down.run({ server: 'win box', remote_path: 'C:/backup/note.txt', path: 'note.txt' }, { ...o.ctx, progress: (p) => reports.push(p) } as ToolContext);
  assert.deepEqual(reports.at(-1), { done: 3000, total: 3000, unit: 'bytes' });
});
