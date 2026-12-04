// T210 (3.80): the developer tools step after its first real run (AlmaLinux 8 with cPanel, 3.79):
//   - Rust: rustup-init runs the program it downloads, and a /tmp mounted noexec stopped it with no
//     reason logged. Its scratch folder is now in her own home, and a failure keeps its last line.
//   - Tauri: one package the system doesn't have (WebKitGTK 4.1 on EL8) failed the whole dnf line.
//     Now each package is checked, a stand-in is used where there is one (WebKitGTK 4.0: Tauri 1 apps),
//     and the rest are named, never a failure of the others.
//   - A run stopped by the 2-hour limit says so instead of "installing" until it looks stuck.
//   - An update tries again, once per newer version, what an older version left out.
// The shell parts run the real scripts in their dry-run mode with DT_FAKE_* facts (nothing installs).
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { devtoolsDeps, devtoolsLine, readDevtoolsRecord } from '../src/devtools.ts';
import { ROOT } from './helpers.ts';

const fwd = (p: string) => p.replace(/\\/g, '/');
function findBash(): string | null {
  const c = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash'];
  for (const x of c) if (existsSync(x)) return x;
  return null;
}
const BASH = findBash();
const skip = BASH ? false : 'bash not found';
const tmp = mkdtempSync(join(tmpdir(), 'sara-t210-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const GB = 1024 * 1024;

function scratch(envFile = '') {
  const d = join(tmp, `r${++n}`);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'sara.env'), envFile);
  return { d, status: join(d, 'updater', 'devtools.json'), env: join(d, 'sara.env'), trace: join(d, 'trace.txt') };
}
type S = ReturnType<typeof scratch>;
const fakes = (s: S, f: Record<string, string> = {}) => ({
  DT_DRY: '1',
  DT_TRACE: fwd(s.trace),
  DT_FAKE_PM: 'dnf',
  DT_FAKE_FREE_KB: String(40 * GB),
  DT_FAKE_DOTNET: 'none',
  DT_FAKE_RUST: 'none',
  DT_FAKE_PKGS: '',
  DT_FAKE_UNAVAIL: '',
  DT_FAKE_ARCH: 'x86_64',
  DT_STATUS_FILE: fwd(s.status),
  DT_ENV_FILE: fwd(s.env),
  DT_HOME: '/var/lib/sara',
  DT_APP_DIR: fwd(ROOT),
  DT_NODE: '/opt/sara/node/bin/node',
  ...f,
});
function bash(script: string, env: Record<string, string>) {
  const r = spawnSync(BASH!, ['-c', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}
const run = (s: S, args: string, f: Record<string, string> = {}) => bash(`bash deploy/install-devtools.sh ${args}`, fakes(s, f));
const traceOf = (s: S) => (existsSync(s.trace) ? readFileSync(s.trace, 'utf8') : '');
const statusOf = (s: S) => JSON.parse(readFileSync(s.status, 'utf8'));
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;

test('t210 rust: rustup gets a scratch folder in her home (a noexec /tmp stopped it), and a failure keeps its reason', { skip }, () => {
  const s = scratch();
  assert.equal(run(s, '--via install').code, 0);
  const tr = traceOf(s);
  assert.match(tr, /install -d -m 700 -o sara -g \S+ \/var\/lib\/sara\/\.cache \/var\/lib\/sara\/\.cache\/rustup-tmp/);
  assert.match(tr, /runuser -u sara -- env HOME=\/var\/lib\/sara TMPDIR=\/var\/lib\/sara\/\.cache\/rustup-tmp CARGO_HOME=/);
  assert.ok(tr.indexOf('rustup-tmp\n') < tr.indexOf('runuser'), 'the folder is made first');
  const f = scratch();
  const r = run(f, '--via install', { DT_FAKE_FAIL: 'rust', DT_FAKE_ERR: 'error: could not execute rustup-init: Permission denied' });
  assert.equal(r.code, 0, 'never a failed install');
  assert.match(r.err, /Rust didn't install \(error: could not execute rustup-init: Permission denied\)/);
  assert.equal(statusOf(f).tools.rust.note, "rustup didn't finish: error: could not execute rustup-init: Permission denied");
  // No reason printed: the old plain line, no empty colon.
  const q = scratch();
  run(q, '--via install', { DT_FAKE_FAIL: 'rust' });
  assert.equal(statusOf(q).tools.rust.note, "rustup didn't finish");
});

test('t210 tauri on AlmaLinux/Rocky 8: WebKitGTK 4.0 stands in (Tauri 1), the rest install, nothing fails', { skip }, () => {
  const s = scratch();
  const r = run(s, '--via update --force', { DT_FAKE_UNAVAIL: 'webkit2gtk4.1-devel' });
  assert.equal(r.code, 0);
  assert.match(traceOf(s), /^would run: dnf install -y -q webkit2gtk3-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel gcc gcc-c\+\+ make$/m);
  assert.doesNotMatch(traceOf(s), /webkit2gtk4\.1-devel/, 'never asks for what the system lacks');
  const st = statusOf(s);
  assert.equal(st.state, 'installed');
  assert.equal(st.tools.tauri.state, 'installed');
  assert.equal(st.tools.tauri.code, 'webkit40');
  assert.match(st.tools.tauri.note, /Tauri 1 apps build here; Tauri 2 needs 4\.1/);
  // Without EPEL too: libxdo-devel is named, the others still install.
  const e = scratch();
  run(e, '--via install', { DT_FAKE_UNAVAIL: 'webkit2gtk4.1-devel libxdo-devel' });
  assert.equal(statusOf(e).tools.tauri.state, 'installed');
  assert.match(statusOf(e).tools.tauri.note, /Not available here: libxdo-devel \(EPEL or CRB\/PowerTools has them\)\.$/);
  assert.doesNotMatch(traceOf(e), /libxdo-devel/);
  // The stand-in already installed: nothing to add for it.
  const p = scratch();
  run(p, '--via install', { DT_FAKE_UNAVAIL: 'webkit2gtk4.1-devel', DT_FAKE_PKGS: 'webkit2gtk3-devel' });
  assert.match(traceOf(p), /^would run: dnf install -y -q openssl-devel /m);
  assert.equal(statusOf(p).tools.tauri.code, 'webkit40');
});

test('t210 tauri elsewhere: Debian 11 gets WebKitGTK 4.0; a missing extra is named; no WebKitGTK at all is a failure', { skip }, () => {
  const d = scratch();
  run(d, '--via install', { DT_FAKE_PM: 'apt-get', DT_FAKE_UNAVAIL: 'libwebkit2gtk-4.1-dev libayatana-appindicator3-dev' });
  assert.match(traceOf(d), /apt-get install -y -qq --no-install-recommends libwebkit2gtk-4\.0-dev build-essential curl wget file libxdo-dev libssl-dev libappindicator3-dev librsvg2-dev/);
  assert.equal(statusOf(d).tools.tauri.code, 'webkit40');
  // A missing extra with no stand-in (pacman's appmenu module): installed, named, its own code.
  const a = scratch();
  run(a, '--via install', { DT_FAKE_PM: 'pacman', DT_FAKE_UNAVAIL: 'appmenu-gtk-module' });
  const ta = statusOf(a).tools.tauri;
  assert.deepEqual([ta.state, ta.code], ['installed', 'some-missing']);
  assert.match(ta.note, /^Not available here: appmenu-gtk-module$/);
  // Neither WebKitGTK: no Tauri app builds, so that one is a failure (the others still came).
  const x = scratch();
  const rx = run(x, '--via install', { DT_FAKE_UNAVAIL: 'webkit2gtk4.1-devel webkit2gtk3-devel' });
  assert.equal(rx.code, 0);
  const tx = statusOf(x).tools.tauri;
  assert.equal(tx.state, 'failed');
  assert.match(tx.note, /webkit2gtk4\.1-devel/);
  assert.equal(statusOf(x).state, 'partial');
  // Everything there: unchanged from 3.79 (nothing runs).
  const all = 'webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel gcc gcc-c++ make libicu';
  const r = scratch();
  run(r, '--via install', { DT_FAKE_PKGS: all, DT_FAKE_DOTNET: '10.0.100', DT_FAKE_RUST: '1.91.0' });
  assert.equal(traceOf(r), '');
  assert.equal(statusOf(r).tools.tauri.state, 'present');
});

test('t210 stopped: the 2-hour limit (a TERM) leaves "failed, stopped" with what finished, never "installing"', { skip }, () => {
  const s = scratch();
  const env = fakes(s, { DT_FAKE_HANG: 'rust' });
  const r = bash('bash deploy/install-devtools.sh --via update --force & p=$!; sleep 2; kill -TERM $p; wait $p; echo "exit=$?"', env);
  assert.match(r.out, /exit=0/, 'a stop is never an error of the update');
  const st = statusOf(s);
  assert.deepEqual([st.state, st.reason], ['failed', 'stopped']);
  assert.match(st.message, /stopped before it finished/);
  assert.equal(st.tools.dotnet.state, 'installed', 'what finished before the stop is kept');
  const unit = readFileSync(join(ROOT, 'deploy/install-devtools.sh'), 'utf8');
  assert.match(unit, /-p RuntimeMaxSec=7200/);
  assert.match(unit, /timeout --kill-after=10m 2h nice -n 15/);
});

test('t210 update: what an older version left out is tried again once per newer version; a good run is left alone', { skip }, () => {
  const rec = (state: string, version: string) => `{"state":"${state}","via":"update","reason":"","message":"x","at":"2026-12-03T13:39:22Z","version":"${version}","freeGb":20,"tools":{}}\n`;
  const put = (s: S, body: string) => {
    mkdirSync(join(s.d, 'updater'), { recursive: true });
    writeFileSync(s.status, body);
  };
  const p = scratch('SARA_PORT=7860\n');
  put(p, rec('partial', '3.79.0-old'));
  const r = run(p, '--via update --background');
  assert.match(r.out, /trying again what didn't install with 3\.79\.0-old/);
  assert.match(r.out, /would start in the background: .*--via update --force/);
  // The same version already tried: left alone (no retry on every restart or reinstall).
  const same = scratch();
  put(same, rec('partial', VERSION));
  assert.match(run(same, '--via update --background').out, /already handled \(partial\)/);
  for (const st of ['installed', 'ready', 'skipped']) {
    const g = scratch();
    put(g, rec(st, '3.0.0'));
    assert.match(run(g, '--via update --background').out, new RegExp(`already handled \\(${st}\\)`), st);
  }
  const f = scratch();
  put(f, rec('failed', '3.79.0-old'));
  assert.match(run(f, '--via update --background').out, /trying again/);
  // The owner's "off" still wins over a retry.
  const off = scratch('SARA_DEV_TOOLS=0\n');
  put(off, rec('partial', '3.79.0-old'));
  assert.doesNotMatch(run(off, '--via update --background').out, /trying again|would start/);
});

test('t210 doctor: the Tauri code is read (unknown ones dropped), a stopped run has its own line, the page shows why', (t) => {
  const d = join(tmp, `h${++n}`);
  mkdirSync(d, { recursive: true });
  const saved = { ...devtoolsDeps };
  t.after(() => Object.assign(devtoolsDeps, saved));
  Object.assign(devtoolsDeps, { platform: 'linux', statusDir: d, env: { SARA_INSTANCE: 'sara' } });
  const f = join(d, 'devtools.json');
  writeFileSync(f, JSON.stringify({ state: 'installed', via: 'update', message: '', at: '2026-12-04T10:00:00Z', tools: { tauri: { state: 'installed', note: 'WebKitGTK 4.0', code: 'webkit40' }, rust: { state: 'failed', note: "rustup didn't finish: x", code: 'evil' } } }));
  const rec = readDevtoolsRecord(new Date('2026-12-04T11:00:00Z'))!;
  assert.equal(rec.tools?.tauri?.code, 'webkit40');
  assert.ok(!('code' in (rec.tools?.rust ?? {})), 'an unknown code is dropped');
  writeFileSync(f, JSON.stringify({ state: 'failed', via: 'update', reason: 'stopped', message: '', at: '2026-12-04T10:00:00Z' }));
  assert.equal(devtoolsLine(readDevtoolsRecord(), 'helper', 'on'), 'Developer tools: the install with the update was stopped before it finished. Try again.');
  // A "running" the trap never got to write (power cut): failed and stopped after 2.5 hours, not 3.
  writeFileSync(f, JSON.stringify({ state: 'running', via: 'update', message: '', at: '2026-12-04T10:00:00Z' }));
  assert.equal(readDevtoolsRecord(new Date('2026-12-04T12:00:00Z'))!.state, 'running');
  const late = readDevtoolsRecord(new Date('2026-12-04T12:40:00Z'))!;
  assert.deepEqual([late.state, late.reason], ['failed', 'stopped']);
  const web = readFileSync(join(ROOT, 'web/platform.js'), 'utf8');
  assert.match(web, /x\.code === 'webkit40' \? t\('Tauri 1 apps build here\. Tauri 2 needs a newer Linux \(WebKitGTK 4\.1\), like AlmaLinux or Rocky 9\.'\)/);
  assert.match(web, /x\.state === 'failed' \? x\.note : ''/, 'a failure shows the server\'s own reason');
  assert.match(web, /r\.reason === 'stopped' \? t\('The last install was stopped before it finished/);
});
