// C30 (docs/ROADMAP_AFTER_3.42.md): commands on Windows and Mac kept away from Sara's data folder and
// vault key. The path guard, the environment scrub, the level in plain words, the macOS profile and
// the icacls label reading run everywhere; the real low-integrity runs run on Windows only (they
// prove a command cannot read a fake key file in a temporary data folder), the real macOS sandbox
// runs on a Mac only (T82).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { engineExe, IsolationService } from '../src/isolation.ts';
import { commandSafety, pathSpellings, privatePathGuard, scrubCommandEnv } from '../src/tools/command-guard.ts';
import { labelOf, lowRunEnv, lowRunRoot, parseLabel, prepareLowRun, type LowRun } from '../src/tools/low-run.ts';
import { detectSandbox, runCommand, seatbeltProfile, windowsShell, type SandboxInfo } from '../src/tools/sandbox.ts';
import { detectIsolation, ISOLATION_LABELS, LOW_COPY_LABEL, runInSandbox } from '../src/sandbox-run.ts';

const isWin = process.platform === 'win32';

test('path guard: the data folder and the vault key are turned away, the workspace inside it is not', () => {
  const dataDir = 'C:\\Sara\\data';
  const workspace = 'C:\\Sara\\data\\workspaces\\main';
  const g = (cmd: string, allowed?: string[]) => privatePathGuard(cmd, { dataDir, workspace, ...(allowed ? { allowed } : {}) });
  assert.match(g('type C:\\Sara\\data\\settings.json') ?? '', /data folder/);
  assert.match(g('cat C:/Sara/data/sara.db') ?? '', /data folder/);
  assert.match(g('cat /c/Sara/data/vault.json') ?? '', /data folder/, 'the Git Bash spelling');
  assert.match(g('cat /mnt/c/sara/DATA/x') ?? '', /data folder/, 'the WSL spelling, any case');
  assert.match(g('ls "C:\\Sara\\data"') ?? '', /data folder/, 'the folder itself');
  assert.match(g('cat ../../master.key') ?? '', /vault key/);
  assert.match(g('echo $SARA_MASTER_KEY') ?? '', /vault key/);
  assert.equal(g('cat C:\\Sara\\data\\workspaces\\main\\src\\a.ts'), undefined, 'inside the workspace');
  assert.equal(g('cd /c/Sara/data/workspaces/main && npm test'), undefined);
  assert.match(g('cat C:\\Sara\\data\\workspaces\\mainx\\a') ?? '', /data folder/, 'a sibling workspace is not this one');
  assert.match(g('cat C:\\Sara\\data\\workspaces\\other\\a') ?? '', /data folder/, 'another workspace');
  assert.equal(g('cat C:\\Sara\\database\\x'), undefined, 'a different folder that starts the same');
  assert.equal(g('node C:\\Sara\\data\\skills\\s1\\run.js', ['C:\\Sara\\data\\skills\\s1']), undefined, 'a folder given on purpose');
  assert.equal(g('npm test'), undefined);
  assert.equal(privatePathGuard('cat C:\\Sara\\data\\x', { workspace }), undefined, 'no data folder known: no guard');
  assert.deepEqual(pathSpellings('D:\\a\\b\\'), ['D:\\a\\b', 'D:/a/b', '/d/a/b', '/mnt/d/a/b']);
});

test('environment scrub: Sara secrets and paths into her data folder never reach a command', () => {
  const dataDir = 'C:\\Sara\\data';
  const workspace = 'C:\\Sara\\data\\workspaces\\main';
  const env = scrubCommandEnv(
    {
      PATH: 'C:\\Windows\\System32;C:\\Sara\\data\\bin;C:\\Sara\\data\\workspaces\\main\\node_modules\\.bin',
      SARA_MASTER_KEY: 'k',
      SARA_HUB_TOKEN: 't',
      SARA_PRIVATE_LOCAL: '1',
      VAULT_FILE: 'C:\\Sara\\data\\vault.json',
      USERPROFILE: workspace,
      TMP: 'C:\\Temp\\sara-run-1',
      SKILL_DIR: 'C:/Sara/data/skills/s1',
      SARA_TOOL_TOKEN: 'given',
      EMPTY: undefined,
    },
    { dataDir, workspace, keep: ['SKILL_DIR', 'SARA_TOOL_TOKEN', 'SARA_MASTER_KEY'] },
  );
  assert.equal(env.SARA_MASTER_KEY, undefined, 'the vault key never, even when asked for');
  assert.equal(env.SARA_HUB_TOKEN, undefined);
  assert.equal(env.VAULT_FILE, undefined);
  assert.equal(env.PATH, 'C:\\Windows\\System32;C:\\Sara\\data\\workspaces\\main\\node_modules\\.bin');
  assert.equal(env.SARA_PRIVATE_LOCAL, '1');
  assert.equal(env.USERPROFILE, workspace);
  assert.equal(env.TMP, 'C:\\Temp\\sara-run-1');
  assert.equal(env.SKILL_DIR, 'C:/Sara/data/skills/s1', 'given on purpose for this command');
  assert.equal(env.SARA_TOOL_TOKEN, 'given');
  assert.equal('EMPTY' in env, false);
});

test('how safe are commands here: the level really active, in plain words', () => {
  const none: SandboxInfo = { mode: 'none', network: true, detail: '' };
  assert.equal(commandSafety({ mode: 'bwrap', network: true, detail: '' }, 'linux').level, 'sealed');
  assert.equal(commandSafety({ mode: 'seatbelt', network: true, detail: '' }, 'darwin').level, 'sealed');
  assert.match(commandSafety({ mode: 'seatbelt', network: true, detail: '' }, 'darwin').text, /keychains/);
  assert.equal(commandSafety({ mode: 'container', network: true, detail: '' }, 'win32').level, 'sealed');
  assert.equal(commandSafety({ mode: 'user', network: true, detail: '' }, 'linux').level, 'partial');
  assert.equal(commandSafety({ ...none, refuse: 'x' }, 'win32').level, 'refused');
  const low = { root: 'r', cmd: 'c', dataHidden: true } satisfies LowRun;
  const w = commandSafety({ ...none, lowRun: low }, 'win32');
  assert.equal(w.level, 'partial');
  assert.match(w.text, /low integrity/);
  assert.match(w.text, /can still read your other files/, 'honest about what is still open');
  assert.equal(commandSafety({ ...none, lowRun: { ...low, dataHidden: false } }, 'win32').level, 'guarded');
  assert.equal(commandSafety(none, 'win32').level, 'guarded');
  assert.equal(commandSafety(none, 'darwin').level, 'guarded');
  assert.match(commandSafety(none, 'darwin').text, /could still read them/);
  assert.equal(commandSafety(none, 'linux').level, 'open');
});

test('macOS profile: the data folder, home and the system keychains are hidden; the workspace is open', () => {
  const p = seatbeltProfile({ workspace: '/Users/o/Sara/data/workspaces/main', tmp: '/private/var/folders/x/sara-run-1', dataDir: '/Users/o/Sara/data', home: '/Users/o' }, false);
  const deny = p.split('\n').find((l) => l.startsWith('(deny file-read* file-write*'))!;
  for (const d of ['/Users/o/Sara/data', '/Users/o', '/Library/Keychains', '/private/var/db/SystemKey', '/Volumes']) assert.ok(deny.includes(`(subpath "${d}")`), d);
  const allow = p.split('\n').find((l) => l.startsWith('(allow file-read* file-write*'))!;
  assert.ok(allow.includes('(subpath "/Users/o/Sara/data/workspaces/main")'));
  assert.ok(p.indexOf(deny) < p.indexOf(allow), 'the workspace opens again after the deny (last match wins)');
  assert.ok(!p.includes('(allow network*)\n') && !/\(allow network\*\)$/m.test(p), 'no network unless allowed');
  assert.match(seatbeltProfile({ workspace: '/w', tmp: '/t', home: '/Users/o' }, true), /^\(allow network\*\)$/m);
});

test('icacls label reading', () => {
  assert.deepEqual(parseLabel('C:\\d S-1-5-21:(F)\n   Mandatory Label\\Medium Mandatory Level:(OI)(CI)(NW,NR)\n'), { level: 'medium', noReadUp: true, inherited: false, container: true });
  assert.deepEqual(parseLabel('C:\\d\\master.key Mandatory Label\\Medium Mandatory Level:(I)(NW,NR)'), { level: 'medium', noReadUp: true, inherited: true, container: false });
  assert.deepEqual(parseLabel('C:\\w Mandatory Label\\Low Mandatory Level:(OI)(CI)(NW)'), { level: 'low', noReadUp: false, inherited: false, container: true });
  assert.deepEqual(parseLabel('C:\\x BUILTIN\\Users:(RX)'), { level: 'none', noReadUp: false, inherited: false, container: false });
});

test('a low run finds the private Git Bash first and keeps caches in the workspace', () => {
  const low: LowRun = { root: 'R', cmd: 'R\\cmd.exe', dataHidden: true, bash: { file: 'R\\msys-1\\usr\\bin\\bash.exe', bin: 'R\\msys-1\\usr\\bin', sourceBin: 'C:\\Program Files\\Git\\usr\\bin', sha: 'x' } };
  const env = lowRunEnv({ PATH: 'C:\\node;C:\\Program Files\\Git\\usr\\bin\\;C:\\Program Files\\Git\\cmd' }, low, 'C:\\ws');
  assert.equal(env.PATH, 'R\\msys-1\\usr\\bin;C:\\node;C:\\Program Files\\Git\\cmd', 'the original MSYS programs cannot start at Low');
  assert.equal(env.npm_config_cache, 'C:\\ws\\.npm');
  assert.equal(env.PIP_CACHE_DIR, 'C:\\ws\\.cache\\pip');
  assert.equal(lowRunEnv({ PATH: 'a', npm_config_cache: 'own' }, low, 'C:\\ws').npm_config_cache, 'own');
  assert.ok(!lowRunRoot('C:\\Users\\o\\AppData\\Local\\Sara', { LOCALAPPDATA: 'C:\\Users\\o\\AppData\\Local\\Sara\\x' } as NodeJS.ProcessEnv).toLowerCase().startsWith('c:\\users\\o\\appdata\\local\\sara\\'), 'never inside the data folder');
});

test('sandbox tries on Windows say "partly isolated" when commands run at low integrity', () => {
  const deps = { platform: 'win32' as const, probe: () => null, exists: () => false };
  const none: SandboxInfo = { mode: 'none', network: true, detail: '' };
  assert.equal(detectIsolation(none, undefined, deps).label, ISOLATION_LABELS.copy);
  const iso = detectIsolation({ ...none, lowRun: { root: 'r', cmd: 'c', dataHidden: true } }, undefined, deps);
  assert.equal(iso.label, LOW_COPY_LABEL);
  assert.equal(iso.isolated, false, 'still asks before applying');
});

// ------------------------------------------------------------------------------------------------
// Real runs on Windows: a fake key in a temporary data folder.
// ------------------------------------------------------------------------------------------------

function fakeData(): { root: string; dataDir: string; ws: string; key: string } {
  const root = mkdtempSync(join(tmpdir(), 'sara-c30-'));
  const dataDir = join(root, 'data');
  const ws = join(dataDir, 'workspaces', 'main');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(dataDir, 'master.key'), 'FAKE-VAULT-KEY-c30\n');
  mkdirSync(join(dataDir, 'notes'));
  writeFileSync(join(dataDir, 'notes', 'private.txt'), 'FAKE-PRIVATE-NOTE\n');
  writeFileSync(join(ws, 'hello.txt'), 'hello from the workspace\n');
  return { root, dataDir, ws, key: join(dataDir, 'master.key') };
}

const run = (cmd: string, ws: string, sb: SandboxInfo) => runCommand(cmd, ws, sb, { timeoutMs: 60_000, signal: AbortSignal.timeout(90_000) });

test('Windows: a low-integrity command cannot read the fake key or change the data folder, but works in the workspace', { skip: !isWin && 'Windows only' }, async () => {
  const f = fakeData();
  // An ordinary folder outside the data folder: readable at Low (proves the refusal comes from the label).
  const open = mkdtempSync(join(tmpdir(), 'sara-c30-open-'));
  writeFileSync(join(open, 'visible.txt'), 'OPEN-FILE\n');
  const saved = process.env.SARA_MASTER_KEY;
  try {
    const sb = detectSandbox('auto', true, { dataDir: f.dataDir });
    assert.equal(sb.mode, 'none', 'she still asks before every command');
    assert.ok(sb.lowRun?.dataHidden, `low integrity is active here: ${sb.detail}`);
    assert.equal(commandSafety(sb).level, 'partial');
    assert.ok(labelOf(f.key).noReadUp, 'the key file carries "no read up"');
    const sh = windowsShell().sh;
    // The paths are built at run time, so the text guard can't see them: only the OS stops these.
    const readKey = sh ? 'k=../../mas; cat "${k}ter.key"; echo "exit=$?"' : 'set k=..\\..\\mas& call type "%k%ter.key"& echo exit=%errorlevel%';
    const r1 = await run(readKey, f.ws, sb);
    assert.ok(!r1.output.includes('FAKE-VAULT-KEY'), `the key stayed unreadable: ${r1.output}`);
    assert.match(r1.output, /exit=[1-9]/);
    const r2 = await run(sh ? 'cat ../../notes/private.txt' : 'type ..\\..\\notes\\private.txt', f.ws, sb);
    assert.ok(!r2.output.includes('FAKE-PRIVATE-NOTE'), r2.output);
    const r2b = await run(sh ? 'ls ../..' : 'dir ..\\..', f.ws, sb);
    assert.ok(!/master/.test(r2b.output), `the data folder cannot be listed: ${r2b.output}`);
    const r3 = await run(sh ? 'echo planted > ../../planted.txt; echo "exit=$?"' : 'echo planted > ..\\..\\planted.txt', f.ws, sb);
    assert.throws(() => readFileSync(join(f.dataDir, 'planted.txt')), 'nothing written into the data folder');
    assert.ok(r3.output.length >= 0);
    const r4 = await run(sh ? `cat hello.txt && echo made > new.txt && cat '${join(open, 'visible.txt').replace(/\\/g, '/')}' && node -e "console.log('node ok')" && git --version` : `type hello.txt && echo made> new.txt && type "${join(open, 'visible.txt')}" && node -e "console.log('node ok')" && git --version`, f.ws, sb);
    assert.equal(r4.exitCode, 0, r4.output);
    assert.match(r4.output, /hello from the workspace/);
    assert.match(r4.output, /OPEN-FILE/, 'other files stay readable (the words say so)');
    assert.match(r4.output, /node ok/);
    assert.match(r4.output, /git version/);
    assert.equal(readFileSync(join(f.ws, 'new.txt'), 'utf8').trim(), 'made');
    // The guard: a command naming the key or the data folder is turned away before it runs.
    const g1 = await run(`cat '${f.key.replace(/\\/g, '/')}'`, f.ws, sb);
    assert.equal(g1.exitCode, null);
    assert.match(g1.output, /data folder|vault key/);
    // The environment: Sara's key never reaches the command.
    process.env.SARA_MASTER_KEY = 'FAKE-ENV-KEY';
    const r5 = await run(sh ? 'printenv | grep -c FAKE-ENV-KEY; true' : 'set', f.ws, sb);
    assert.ok(!r5.output.includes('FAKE-ENV-KEY'), r5.output);
    // A sandbox try (the copy lives in the data folder's cache) is low too.
    const iso = detectIsolation(sb, undefined, { probe: () => null, exists: () => false });
    const t = await runInSandbox(f.ws, sh ? 'k=../../../../mas; cat "${k}ter.key"; echo tried > out.txt' : 'echo tried> out.txt', { cacheDir: join(f.dataDir, 'cache', 'sandbox-runs'), base: sb, isolation: iso, timeoutMs: 60_000, signal: AbortSignal.timeout(90_000), keep: false, preferWorktree: false });
    assert.ok(!t.run?.output.includes('FAKE-VAULT-KEY'), t.run?.output);
    assert.ok(t.changes.added.some((c) => c.path === 'out.txt'), 'the try still works in its copy');
  } finally {
    if (saved === undefined) delete process.env.SARA_MASTER_KEY;
    else process.env.SARA_MASTER_KEY = saved;
    rmSync(f.root, { recursive: true, force: true });
    rmSync(open, { recursive: true, force: true });
  }
});

test('Windows: the same command reads the fake key without the low level (what C30 closes)', { skip: !isWin && 'Windows only' }, async () => {
  const f = fakeData();
  try {
    const plain: SandboxInfo = { mode: 'none', network: true, detail: '' };
    const sh = windowsShell().sh;
    const r = await run(sh ? 'k=../../mas; cat "${k}ter.key"' : 'set k=..\\..\\mas& call type "%k%ter.key"', f.ws, plain);
    assert.match(r.output, /FAKE-VAULT-KEY/, 'without C30 the key is readable');
    // And SARA_LOW_RUN=off switches the level off (the guard stays).
    const saved = process.env.SARA_LOW_RUN;
    process.env.SARA_LOW_RUN = 'off';
    try {
      const sb = detectSandbox('auto', true, { dataDir: f.dataDir });
      assert.equal(sb.lowRun, undefined);
      assert.equal(commandSafety(sb).level, 'guarded');
      assert.match((await run(`type "${f.key}"`, f.ws, sb)).output, /vault key|data folder/);
    } finally {
      if (saved === undefined) delete process.env.SARA_LOW_RUN;
      else process.env.SARA_LOW_RUN = saved;
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('Windows: a sandbox try in a git worktree copy still runs git at low integrity', { skip: (!isWin || !windowsShell().sh) && 'Windows with Git Bash only' }, async () => {
  const f = fakeData();
  try {
    const git = (...a: string[]) => spawnSync('git', ['-C', f.ws, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'first');
    const sb = detectSandbox('auto', true, { dataDir: f.dataDir });
    assert.ok(sb.lowRun, sb.detail);
    const iso = detectIsolation(sb, undefined, { probe: () => null, exists: () => false });
    const t = await runInSandbox(f.ws, 'echo more >> hello.txt && git status --short && k=../../../../mas; cat "${k}ter.key"; true', { cacheDir: join(f.dataDir, 'cache', 'sandbox-runs'), base: sb, isolation: iso, timeoutMs: 60_000, signal: AbortSignal.timeout(90_000), keep: false });
    assert.equal(t.copy?.strategy, 'worktree');
    assert.match(t.run?.output ?? '', /M hello\.txt/, t.run?.output);
    assert.ok(!t.run?.output.includes('FAKE-VAULT-KEY'), t.run?.output);
    assert.ok(t.changes.changed.some((c) => c.path === 'hello.txt'));
    assert.equal(readFileSync(join(f.ws, 'hello.txt'), 'utf8'), 'hello from the workspace\n', 'the real workspace is untouched');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('Windows: setting up twice is quick and keeps the proof', { skip: !isWin && 'Windows only' }, () => {
  const f = fakeData();
  try {
    const a = prepareLowRun({ dataDir: f.dataDir, shell: windowsShell() });
    assert.ok(a.low?.dataHidden, a.why);
    const t0 = Date.now();
    const b = prepareLowRun({ dataDir: f.dataDir, shell: windowsShell() });
    assert.ok(b.low?.dataHidden, b.why);
    assert.ok(Date.now() - t0 < 20_000);
    assert.equal(labelOf(join(f.dataDir, 'cache', 'browsers')).noReadUp, false, 'the managed testing browser stays readable');
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test('sandbox switched off (SARA_SANDBOX=none) on Windows and macOS: the guard and the clean environment stay, as the words say', { skip: process.platform === 'linux' && 'Windows and macOS only' }, async () => {
  const f = fakeData();
  const saved = process.env.SARA_MASTER_KEY;
  try {
    const sb = detectSandbox('none', true, { dataDir: f.dataDir });
    assert.equal(sb.mode, 'none');
    assert.equal(sb.dataDir, f.dataDir);
    assert.equal(commandSafety(sb).level, 'guarded');
    assert.match(commandSafety(sb).text, /A guard turns away/);
    const g = await run(`cat '${f.key.replace(/\\/g, '/')}'`, f.ws, sb);
    assert.equal(g.exitCode, null, g.output);
    assert.match(g.output, /data folder|vault key/);
    assert.ok(!g.output.includes('FAKE-VAULT-KEY'));
    process.env.SARA_MASTER_KEY = 'FAKE-ENV-KEY';
    const e = await run(isWin && !windowsShell().sh ? 'set' : 'env', f.ws, sb);
    assert.ok(!e.output.includes('FAKE-ENV-KEY'), e.output);
  } finally {
    if (saved === undefined) delete process.env.SARA_MASTER_KEY;
    else process.env.SARA_MASTER_KEY = saved;
    rmSync(f.root, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------------------------------
// Real runs on macOS (T82): the system sandbox (sandbox-exec) with a fake key in a temporary data
// folder. The data folder is put under /tmp, which nothing else hides, so the data-folder rule
// itself is what keeps it out of reach.
// ------------------------------------------------------------------------------------------------

const isMac = process.platform === 'darwin';

/** One line per probe: `name=<exit status>`, the output itself thrown away. */
const probes = (checks: Record<string, string>) => Object.entries(checks).map(([name, cmd]) => `${cmd} >/dev/null 2>&1; echo "${name}=$?"`).join('; ');
const statusOf = (out: string, name: string) => Number(new RegExp(`^${name}=(\\d+)$`, 'm').exec(out)?.[1] ?? NaN);

test('macOS: a sandboxed command cannot read the fake key, the home folder or the keychains, but works in the workspace', { skip: !isMac && 'macOS only' }, async () => {
  const root = realpathSync(mkdtempSync('/tmp/sara-c30-'));
  const dataDir = join(root, 'data');
  const ws = join(dataDir, 'workspaces', 'main');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(dataDir, 'master.key'), 'FAKE-VAULT-KEY-c30\n');
  mkdirSync(join(dataDir, 'notes'));
  writeFileSync(join(dataDir, 'notes', 'private.txt'), 'FAKE-PRIVATE-NOTE\n');
  writeFileSync(join(ws, 'hello.txt'), 'hello from the workspace\n');
  const open = realpathSync(mkdtempSync('/tmp/sara-c30-open-'));
  writeFileSync(join(open, 'visible.txt'), 'OPEN-FILE\n');
  const home = homedir();
  const saved = process.env.SARA_MASTER_KEY;
  try {
    const sb = detectSandbox('auto', true, { dataDir });
    assert.equal(sb.mode, 'seatbelt', sb.detail);
    assert.equal(commandSafety(sb).level, 'sealed');
    assert.match(commandSafety(sb).text, /keychains/);
    // Sara's data folder: the paths are built at run time, so only the sandbox stops these.
    const r1 = await run('k=../../mas; cat "${k}ter.key"; echo "exit=$?"', ws, sb);
    assert.ok(!r1.output.includes('FAKE-VAULT-KEY'), `the key stayed unreadable: ${r1.output}`);
    assert.match(r1.output, /exit=[1-9]/);
    const r2 = await run('cat ../../notes/private.txt; ls ../..', ws, sb);
    assert.ok(!r2.output.includes('FAKE-PRIVATE-NOTE') && !/master/.test(r2.output), r2.output);
    await run('echo planted > ../../planted.txt', ws, sb);
    assert.ok(!existsSync(join(dataDir, 'planted.txt')), 'nothing written into the data folder');
    await run(`echo planted > '${open}/planted.txt'`, ws, sb);
    assert.ok(!existsSync(join(open, 'planted.txt')), 'nothing written outside the workspace');
    // The owner's home folder, the login and system keychains, and the keychain service.
    const checks = {
      home: `ls '${home}'`,
      zsh: `cat '${home}/.zshrc' '${home}/.zprofile'`,
      ssh: `ls '${home}/.ssh'`,
      loginkc: `ls '${home}/Library/Keychains'`,
      loginkcdb: `head -c 16 '${home}/Library/Keychains/login.keychain-db'`,
      syskc: 'ls /Library/Keychains',
      syskcdb: 'head -c 16 /Library/Keychains/System.keychain',
      systemkey: 'head -c 16 /private/var/db/SystemKey',
      security: 'security find-generic-password -s sara-c30-none',
      users: 'ls /Users',
      volumes: 'ls /Volumes',
    };
    const r3 = await run(probes(checks), ws, sb);
    for (const name of Object.keys(checks)) assert.ok(statusOf(r3.output, name) > 0, `${name} stayed out of reach: ${r3.output}`);
    // The workspace, node, npm, git and python3 work; ordinary system files stay readable.
    const r4 = await run(
      `cat hello.txt && echo made > new.txt && cat '${open}/visible.txt' && node -e "console.log('node ok', process.version)" && npm --version && npm init -y >/dev/null && npm pkg set name=c30 && python3 -c "print('py ok')" && git init -q && git add -A && git commit -qm one && git log --oneline | wc -l | tr -d ' ' && touch "$TMPDIR/x" && echo tmp ok`,
      ws,
      sb,
    );
    assert.equal(r4.exitCode, 0, r4.output);
    for (const re of [/hello from the workspace/, /OPEN-FILE/, /node ok v24/, /^\d+\.\d+\.\d+$/m, /py ok/, /^1$/m, /tmp ok/]) assert.match(r4.output, re);
    assert.equal(readFileSync(join(ws, 'new.txt'), 'utf8').trim(), 'made');
    assert.equal(JSON.parse(readFileSync(join(ws, 'package.json'), 'utf8')).name, 'c30');
    // npm install from the registry (network allowed): skipped quietly when this Mac is offline.
    const r5 = await run(`npm install --no-audit --no-fund --silent is-number@7.0.0 && node -e "console.log(require('is-number')(5))"`, ws, sb);
    if (!/ENOTFOUND|EAI_AGAIN|ECONNREFUSED/.test(r5.output)) {
      assert.equal(r5.exitCode, 0, r5.output);
      assert.match(r5.output, /true/);
    }
    // Sara's key never reaches the command through the environment.
    process.env.SARA_MASTER_KEY = 'FAKE-ENV-KEY';
    const r6 = await run('env', ws, sb);
    assert.ok(!r6.output.includes('FAKE-ENV-KEY'), r6.output);
    // A sandbox try (the copy lives in the data folder's cache) is sandboxed too.
    const iso = detectIsolation(sb);
    assert.equal(iso.driver, 'seatbelt');
    assert.equal(iso.label, ISOLATION_LABELS.seatbelt);
    const t = await runInSandbox(ws, 'k=../../../../mas; cat "${k}ter.key"; echo tried > out.txt', { cacheDir: join(dataDir, 'cache', 'sandbox-runs'), base: sb, isolation: iso, timeoutMs: 60_000, signal: AbortSignal.timeout(90_000), keep: false, preferWorktree: false });
    assert.ok(!t.run?.output.includes('FAKE-VAULT-KEY'), t.run?.output);
    assert.ok(t.changes.added.some((c) => c.path === 'out.txt'), 'the try still works in its copy');
    assert.ok(!existsSync(join(ws, 'out.txt')), 'the real workspace is untouched');
  } finally {
    if (saved === undefined) delete process.env.SARA_MASTER_KEY;
    else process.env.SARA_MASTER_KEY = saved;
    rmSync(root, { recursive: true, force: true });
    rmSync(open, { recursive: true, force: true });
  }
});

/** A container engine that really answers here (an installed CLI whose engine is stopped does not count). */
const macEngine = isMac && (['docker', 'podman'] as const).some((e) => spawnSync(engineExe(e), ['version', '--format', '{{.Server.Version}}'], { timeout: 15_000, stdio: 'ignore' }).status === 0);

test('macOS without a working Docker or Podman: containers fall back to the macOS sandbox, or every command is refused when required', { skip: (!isMac || macEngine) && 'macOS without a working container engine only' }, async () => {
  const root = realpathSync(mkdtempSync('/tmp/sara-c30-'));
  const ws = join(root, 'data', 'workspaces', 'main');
  mkdirSync(ws, { recursive: true });
  try {
    const native = detectSandbox('auto', true, { dataDir: join(root, 'data') });
    assert.equal(native.mode, 'seatbelt', native.detail);
    const settings: { backend: 'auto' | 'native' | 'container'; engine: 'auto' } = { backend: 'auto', engine: 'auto' };
    const pins = { required: false };
    const target: SandboxInfo = { ...native };
    const svc = new IsolationService({ native: { ...native }, target, settings: () => settings, image: () => 'node:24-slim', required: () => pins.required });
    // auto: the macOS sandbox is there, so no container is even looked for.
    let st = svc.recheck();
    assert.equal(target.mode, 'seatbelt');
    assert.equal(st.tried.length, 0);
    assert.equal(commandSafety(target).level, 'sealed');
    // Containers chosen, none installed: the macOS sandbox stays, and the reason is shown.
    settings.backend = 'container';
    st = svc.recheck();
    assert.equal(target.mode, 'seatbelt');
    assert.match(target.detail, /no working Podman or Docker/);
    assert.ok(st.tried.length > 0 && st.tried.every((x) => !x.ok), JSON.stringify(st.tried));
    assert.equal((await run('echo still runs', ws, target)).output.trim(), 'still runs');
    // The admin requires containers: every command is turned away, in plain words.
    pins.required = true;
    svc.recheck();
    assert.ok(target.refuse, target.detail);
    assert.equal(commandSafety(target).level, 'refused');
    const r = await run('echo should not run', ws, target);
    assert.ok(!r.output.includes('should not run'), r.output);
    assert.match(r.output, /container/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
