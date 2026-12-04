// T209 A: developer tools for app projects (.NET SDK, Rust/Tauri) with the Linux install and, once, in
// the background after an update; the --no-dev-tools opt-out remembered in the settings; a free-disk
// check; never a failed install. The shell parts run the real scripts under bash (git-bash on
// Windows) in their dry-run mode with DT_FAKE_* facts: nothing is installed and nothing needs root.
// The Noetrel side (src/devtools.ts, the toolchain doctor, the route and her tool) uses a scratch
// status folder and a stand-in approval card. Invented owner: Alex.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { devtoolsDeps, devtoolsHow, devtoolsInfo, devtoolsLine, readDevtoolsRecord, requestDevtools, windowsDevtoolsCommands } from '../src/devtools.ts';
import { HttpError } from '../src/http.ts';
import { platformDeps } from '../src/platform/common.ts';
import { toolchainStatus, toolchainText } from '../src/platform/toolchain.ts';
import { createPlatformTools } from '../src/platform/tools.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformRoutes } from '../src/routes/platform.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { Updater } from '../src/updates.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const fwd = (p: string) => p.replace(/\\/g, '/');
function findBash(): string | null {
  const c = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash'];
  for (const x of c) if (existsSync(x)) return x;
  return null;
}
const BASH = findBash();
const skip = BASH ? false : 'bash not found';
const tmp = mkdtempSync(join(tmpdir(), 'sara-t209a-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

function bash(script: string, env: Record<string, string> = {}) {
  const r = spawnSync(BASH!, ['-c', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
  return { code: r.status ?? -1, out: r.stdout ?? '', err: r.stderr ?? '' };
}
/** A scratch place per run: status file, env file, trace. */
function scratch(envFile?: string) {
  const d = join(tmp, `r${++n}`);
  mkdirSync(d, { recursive: true });
  if (envFile !== undefined) writeFileSync(join(d, 'sara.env'), envFile);
  return { d, status: join(d, 'updater', 'devtools.json'), env: join(d, 'sara.env'), trace: join(d, 'trace.txt') };
}
const GB = 1024 * 1024;
const fakes = (s: ReturnType<typeof scratch>, f: Record<string, string> = {}) => ({
  DT_DRY: '1',
  DT_TRACE: fwd(s.trace),
  DT_FAKE_PM: 'apt-get',
  DT_FAKE_FREE_KB: String(40 * GB),
  DT_FAKE_DOTNET: 'none',
  DT_FAKE_RUST: 'none',
  DT_FAKE_PKGS: '',
  DT_FAKE_ARCH: 'x86_64',
  DT_STATUS_FILE: fwd(s.status),
  DT_ENV_FILE: fwd(s.env),
  DT_HOME: '/var/lib/sara',
  DT_APP_DIR: fwd(ROOT),
  DT_NODE: '/opt/sara/node/bin/node',
  ...f,
});
const traceOf = (s: ReturnType<typeof scratch>) => (existsSync(s.trace) ? readFileSync(s.trace, 'utf8') : '');
const statusOf = (s: ReturnType<typeof scratch>) => JSON.parse(readFileSync(s.status, 'utf8'));
const run = (s: ReturnType<typeof scratch>, args: string, f: Record<string, string> = {}) => bash(`bash deploy/install-devtools.sh ${args}`, fakes(s, f));

test('t209a scripts: every changed installer script parses', { skip }, () => {
  for (const f of ['deploy/install.sh', 'deploy/install-devtools.sh', 'deploy/lib-devtools.sh', 'deploy/lib-instance.sh', 'deploy/get-sara.sh', 'deploy/sara']) {
    const r = bash(`bash -n ${f}`);
    assert.equal(r.code, 0, `${f}: ${r.err}`);
  }
});

test('t209a install: a fresh Debian/Ubuntu server gets the Tauri packages, the .NET SDK (LTS) and Rust for her own user', { skip }, () => {
  const s = scratch('SARA_PORT=7860\nSARA_DEV_TOOLS=1\n');
  const r = run(s, '--via install');
  assert.equal(r.code, 0, r.err);
  const tr = traceOf(s);
  assert.match(tr, /apt-get install -y -qq --no-install-recommends libwebkit2gtk-4\.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev/);
  assert.match(tr, /dotnet-install\.sh --channel LTS --install-dir \/opt\/dotnet --no-path/);
  assert.match(tr, /DOTNET_CLI_TELEMETRY_OPTOUT=1/);
  assert.match(tr, /ln -sfn \/opt\/dotnet\/dotnet \/usr\/local\/bin\/dotnet/);
  assert.match(tr, /runuser -u sara -- env HOME=\/var\/lib\/sara TMPDIR=\/var\/lib\/sara\/\.cache\/rustup-tmp CARGO_HOME=\/var\/lib\/sara\/\.cargo RUSTUP_HOME=\/var\/lib\/sara\/\.rustup sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path/);
  assert.match(tr, /https:\/\/sh\.rustup\.rs/);
  // One line per tool.
  for (const l of [/Tauri build packages installed/, /\.NET SDK .* installed in \/opt\/dotnet/, /Rust .* installed for sara/, /Node\.js .* npm and npx ready/]) assert.match(r.out, l);
  const st = statusOf(s);
  assert.equal(st.state, 'installed');
  assert.equal(st.via, 'install');
  assert.deepEqual([st.tools.dotnet.state, st.tools.rust.state, st.tools.tauri.state, st.tools.node.state], ['installed', 'installed', 'installed', 'present']);
});

test('t209a install: idempotent (what is there is skipped), dnf and pacman lists, an unsupported manager skips Tauri only', { skip }, () => {
  const all = 'libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libicu-dev';
  const s = scratch('SARA_DEV_TOOLS=1\n');
  const r = run(s, '--via install', { DT_FAKE_DOTNET: '10.0.100', DT_FAKE_RUST: '1.91.0', DT_FAKE_PKGS: all });
  assert.equal(r.code, 0);
  assert.equal(traceOf(s), '', 'nothing runs when everything is there');
  assert.match(r.out, /\.NET SDK 10\.0\.100 already there/);
  assert.match(r.out, /Rust 1\.91\.0 already there/);
  assert.equal(statusOf(s).state, 'ready');
  // Only the missing packages.
  const p = scratch('');
  run(p, '--via install', { DT_FAKE_DOTNET: '10.0.100', DT_FAKE_RUST: '1.91.0', DT_FAKE_PKGS: all.replace('librsvg2-dev ', '') });
  assert.match(traceOf(p), /apt-get install -y -qq --no-install-recommends librsvg2-dev$/m);
  const f = scratch('');
  run(f, '--via install', { DT_FAKE_PM: 'dnf' });
  assert.match(traceOf(f), /dnf install -y -q webkit2gtk4\.1-devel openssl-devel/);
  const a = scratch('');
  run(a, '--via install', { DT_FAKE_PM: 'pacman' });
  assert.match(traceOf(a), /pacman -S --needed --noconfirm webkit2gtk-4\.1 base-devel/);
  const z = scratch('');
  const rz = run(z, '--via install', { DT_FAKE_PM: 'zypper' });
  assert.match(rz.out, /Tauri build packages skipped/);
  assert.equal(statusOf(z).tools.tauri.state, 'skipped');
  assert.equal(statusOf(z).tools.dotnet.state, 'installed', '.NET and Rust still come');
  // An old .NET 6 is replaced by the LTS; a 32-bit ARM board has no .NET build.
  const o = scratch('');
  run(o, '--via install', { DT_FAKE_DOTNET: '6.0.400' });
  assert.match(traceOf(o), /--channel LTS/);
  const arm = scratch('');
  run(arm, '--via install', { DT_FAKE_ARCH: 'armv7l' });
  assert.equal(statusOf(arm).tools.dotnet.state, 'skipped');
});

test('t209a install: not enough disk skips with a clear line; a failing tool never fails the install (no false failures)', { skip }, () => {
  const s = scratch('');
  const r = run(s, '--via install', { DT_FAKE_FREE_KB: String(2 * GB) });
  assert.equal(r.code, 0);
  assert.match(r.out, /need about 3 GB free and this server has 2 GB/);
  assert.equal(traceOf(s), '');
  assert.deepEqual([statusOf(s).state, statusOf(s).reason, statusOf(s).freeGb], ['skipped', 'disk', 2]);
  const f = scratch('');
  const rf = run(f, '--via install', { DT_FAKE_FAIL: 'dotnet' });
  assert.equal(rf.code, 0, 'still a good install');
  assert.match(rf.err, /the \.NET SDK didn't install\. Noetrel works without it/);
  const st = statusOf(f);
  assert.equal(st.state, 'partial');
  assert.deepEqual([st.tools.dotnet.state, st.tools.rust.state], ['failed', 'installed']);
  const all = scratch('');
  run(all, '--via install', { DT_FAKE_FAIL: 'dotnet rust tauri' });
  assert.equal(statusOf(all).state, 'failed');
});

test('t209a opt-out and update: remembered choice, once after an update, in the background, the doctor turns it back on', { skip }, () => {
  // Switched off: an install records why and runs nothing.
  const off = scratch('SARA_PORT=7860\nSARA_DEV_TOOLS=0\n');
  const r = run(off, '--via install');
  assert.equal(r.code, 0);
  assert.equal(traceOf(off), '');
  assert.deepEqual([statusOf(off).state, statusOf(off).reason], ['skipped', 'opted-out']);
  // An update with the choice off and a record: nothing new.
  const before = readFileSync(off.status, 'utf8');
  run(off, '--via update --background');
  assert.equal(readFileSync(off.status, 'utf8'), before);
  // An update of a server that never had the step (no SARA_DEV_TOOLS line: older installs): background, once.
  const up = scratch('SARA_PORT=7860\n');
  const bg = run(up, '--via update --background');
  assert.equal(bg.code, 0);
  assert.match(bg.out, /would start in the background: .*install-devtools\.sh --via update --force/);
  run(up, '--via update');
  assert.equal(statusOf(up).state, 'installed');
  const again = run(up, '--via update --background');
  assert.match(again.out, /already handled \(installed\)/, 'once: the next update leaves it');
  assert.equal(readFileSync(up.env, 'utf8'), 'SARA_PORT=7860\n', 'an update keeps every setting');
  // The doctor's button (the owner asked): runs even when switched off, and remembers yes.
  const doc = run(off, '--via doctor');
  assert.equal(doc.code, 0);
  assert.match(readFileSync(off.env, 'utf8'), /^SARA_DEV_TOOLS=1$/m);
  assert.match(readFileSync(off.env, 'utf8'), /^SARA_PORT=7860$/m);
  assert.equal(statusOf(off).via, 'doctor');
  assert.equal(statusOf(off).state, 'installed');
  // Bad arguments are refused before anything happens.
  assert.equal(run(scratch(''), '--via nowhere').code, 2);
  assert.equal(run(scratch(''), '--instance Bad!').code, 2);
});

test('t209a install.sh, get-sara.sh, the admin command and the unit wire it in', { skip }, () => {
  const plan = (args: string, env: Record<string, string> = {}) => bash(`bash deploy/install.sh --dry-run ${args}`, { SI_ROOT: fwd(join(tmp, 'empty-root')), ...env }).out;
  assert.match(plan(''), /^dev_tools=yes$/m, 'on by default');
  assert.match(plan('--no-dev-tools'), /^dev_tools=no$/m);
  assert.match(plan('', { SARA_DEV_TOOLS: '0' }), /^dev_tools=no$/m);
  // Remembered from the settings of an existing install.
  const root = join(tmp, 'si-root');
  mkdirSync(join(root, 'etc', 'sara'), { recursive: true });
  writeFileSync(join(root, 'etc', 'sara', 'sara.env'), 'SARA_PORT=7860\nSARA_DEV_TOOLS=0\n');
  assert.match(bash('bash deploy/install.sh --dry-run', { SI_ROOT: fwd(root) }).out, /^dev_tools=no$/m);
  assert.match(bash('bash deploy/install.sh --dry-run --dev-tools', { SI_ROOT: fwd(root) }).out, /^dev_tools=yes$/m);
  const inst = read('deploy/install.sh');
  assert.match(inst, /SARA_DEV_TOOLS=\$\{DEV_TOOLS:-1\}/, 'a fresh settings file records the choice');
  assert.match(inst, /install -m 755 "\$SRC_DIR\/deploy\/install-devtools\.sh" "\$APP_DIR\/install-devtools\.sh"/);
  assert.match(inst, /--via install \|\| warn/, 'a fresh install never fails on it');
  assert.match(inst, /--via update --background \|\| true/, 'an update starts it in the background');
  assert.ok(inst.indexOf('--via update --background') > inst.indexOf('Sara failed to start'), 'only after she is up (health check first)');
  const get = read('deploy/get-sara.sh');
  assert.match(get, /--dev-tools \| --no-dev-tools/);
  assert.match(get, /Install developer tools for app projects \(\.NET, Rust\/Tauri, about 2 GB\)\?" "\$DEF_DEV"/);
  assert.match(get, /SARA_DEV_TOOLS="\$\(\[\[ \$DEVTOOLS == y \]\] && echo 1 \|\| echo 0\)"/);
  const cli = read('deploy/sara');
  assert.match(cli, /devtools\) run_devtools --via doctor --background \|\| true ;;/, 'the updater hands "devtools" to the step, in the background');
  assert.match(cli, /devtools\) need_root devtools; run_devtools --via manual ;;/);
  assert.match(cli, /"\$APP_DIR\/install-devtools\.sh"/, 'only the installed, root-owned copy runs');
  // The unit: her own Rust first on PATH, no .NET telemetry; another instance gets her own home.
  const unit = read('deploy/sara.service');
  assert.match(unit, /^Environment=PATH=\/var\/lib\/sara\/\.cargo\/bin:/m);
  assert.match(unit, /^Environment=DOTNET_CLI_TELEMETRY_OPTOUT=1$/m);
  const team = bash('. deploy/lib-instance.sh; si_set team; si_render_unit /opt/team/node/bin/node 7862 < deploy/sara.service').out;
  assert.match(team, /^Environment=PATH=\/var\/lib\/team\/\.cargo\/bin:/m);
});

test('t209a docker: the default image stays small; the dev image is a build arg, documented', () => {
  const df = read('Dockerfile');
  assert.match(df, /^ARG SARA_DEV_TOOLS=0$/m);
  assert.match(df, /if \[ "\$SARA_DEV_TOOLS" = 1 \]; then/);
  assert.match(df, /libwebkit2gtk-4\.1-dev/);
  assert.match(df, /--channel LTS/);
  assert.match(df, /--profile minimal/);
  assert.match(read('docker-compose.yml'), /SARA_DEV_TOOLS: "\$\{SARA_DEV_TOOLS:-0\}"/);
  assert.match(read('docs/INSTALL.md'), /SARA_DEV_TOOLS=1 docker compose build/);
});

test('t209a windows: the winget step is ready (catalog ids, current .NET LTS) and documented', () => {
  const cmds = windowsDevtoolsCommands();
  assert.deepEqual(cmds.map((c) => c.split(' ')[3]), ['Microsoft.DotNet.SDK.10', 'Rustlang.Rustup']);
  assert.ok(cmds.every((c) => c.startsWith('winget install --id ')));
  const doc = read('docs/INSTALL.md');
  assert.match(doc, /winget install --id Microsoft\.DotNet\.SDK\.10/);
  assert.match(doc, /WebView2/);
});

// ---- Noetrel's side ------------------------------------------------------------------------

function useDeps(t: { after: (fn: () => void) => void }, d: Partial<typeof devtoolsDeps>) {
  const saved = { ...devtoolsDeps };
  Object.assign(devtoolsDeps, d);
  t.after(() => Object.assign(devtoolsDeps, saved));
}
function helperServer(t: { after: (fn: () => void) => void }) {
  const d = join(tmp, `h${++n}`);
  mkdirSync(join(d, 'units'), { recursive: true });
  mkdirSync(join(d, 'status'), { recursive: true });
  writeFileSync(join(d, 'units', 'sara-updater.path'), '');
  useDeps(t, { platform: 'linux', unitDir: join(d, 'units'), statusDir: join(d, 'status'), env: { SARA_INSTANCE: 'sara' } });
  return { status: join(d, 'status', 'devtools.json') };
}

test('t209a doctor: reads the record ("installed with the update", or why not), a stuck run, and the plain lines', (t) => {
  const { status } = helperServer(t);
  assert.equal(devtoolsHow(), 'helper');
  assert.equal(readDevtoolsRecord(), null);
  assert.match(devtoolsLine(null, 'helper', 'on'), /come with the next update/);
  assert.match(devtoolsLine(null, 'helper', 'off'), /switched off/);
  writeFileSync(status, JSON.stringify({ state: 'installed', via: 'update', reason: '', message: 'x', at: '2026-12-03T10:00:00Z', version: '3.79.0', freeGb: 40, tools: { dotnet: { state: 'installed', version: '10.0.100' }, rust: { state: 'installed', version: '1.91.0' }, tauri: { state: 'present' }, node: { state: 'present' }, evil: { state: 'x' } } }));
  const rec = readDevtoolsRecord(new Date('2026-12-03T12:00:00Z'))!;
  assert.equal(rec.state, 'installed');
  assert.equal(rec.tools?.dotnet?.version, '10.0.100');
  assert.ok(!('evil' in (rec.tools ?? {})), 'unknown fields are dropped');
  assert.equal(devtoolsLine(rec, 'helper', 'on'), 'Developer tools: installed with the update (2026-12-03).');
  writeFileSync(status, JSON.stringify({ state: 'skipped', via: 'update', reason: 'disk', message: '', at: '2026-12-03T10:00:00Z', freeGb: 2 }));
  assert.match(devtoolsLine(readDevtoolsRecord(), 'helper', 'on'), /not enough free disk \(about 3 GB needed, 2 GB free\)/);
  writeFileSync(status, JSON.stringify({ state: 'partial', via: 'update', message: '', at: '2026-12-03T10:00:00Z', tools: { dotnet: { state: 'failed' }, rust: { state: 'installed' } } }));
  assert.match(devtoolsLine(readDevtoolsRecord(), 'helper', 'on'), /some not \(\.NET SDK\)/);
  writeFileSync(status, JSON.stringify({ state: 'running', via: 'update', message: '', at: '2026-12-03T10:00:00Z' }));
  assert.equal(readDevtoolsRecord(new Date('2026-12-03T11:00:00Z'))!.state, 'running');
  assert.equal(readDevtoolsRecord(new Date('2026-12-03T18:00:00Z'))!.state, 'failed', 'a run that never ended is not "installing" forever');
  writeFileSync(status, 'not json');
  assert.equal(readDevtoolsRecord(), null);
});

test('t209a doctor: the request goes to the root updater once; an update request is never overwritten; Settings → Updates ignores it', (t) => {
  helperServer(t);
  const data = join(tmp, `data${++n}`);
  mkdirSync(data, { recursive: true });
  const app = { dataDir: data };
  requestDevtools(app);
  assert.equal(readFileSync(join(data, 'update-request'), 'utf8'), 'devtools\n');
  assert.equal(devtoolsInfo(app).pending, true);
  assert.throws(() => requestDevtools(app), /already waiting/);
  // The updater's status: not an update or check waiting.
  const up = new Updater({ dataDir: data, unitDir: devtoolsDeps.unitDir, statusDir: devtoolsDeps.statusDir });
  assert.equal(up.status().pending, undefined);
  // Another request (an update) is there: refused, the file kept.
  writeFileSync(join(data, 'update-request'), 'update\n');
  assert.throws(() => requestDevtools(app), /being handled/);
  assert.equal(readFileSync(join(data, 'update-request'), 'utf8'), 'update\n');
  const old = new Date(Date.now() - 5 * 60_000);
  utimesSync(join(data, 'update-request'), old, old);
  assert.throws(() => requestDevtools(app), /isn't picking up requests/);
  // Docker or a run without the helper: the lines instead.
  useDeps(t, { platform: 'linux', unitDir: join(tmp, 'nowhere'), docker: () => true });
  const info = devtoolsInfo(app);
  assert.equal(info.how, 'manual');
  assert.deepEqual(info.lines, ['SARA_DEV_TOOLS=1 docker compose build', 'docker compose up -d']);
  assert.throws(() => requestDevtools(app), /no root updater/);
});

function project(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  const saved = { ...platformDeps };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(join(ws, 'src-tauri'), { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'weather-desk', devDependencies: { '@tauri-apps/cli': '^2.0.0' } }));
  writeFileSync(join(ws, 'src-tauri', 'Cargo.toml'), '[package]\nname = "weather-desk"\n');
  return { app, pid, dir };
}

test('t209a doctor: the toolchain shows the developer tools and her tool installs them through the root updater', async (t) => {
  const { status } = helperServer(t);
  const { app, pid, dir } = project(t);
  writeFileSync(status, JSON.stringify({ state: 'installed', via: 'update', message: '', at: '2026-12-03T10:00:00Z' }));
  const s = toolchainStatus(app, pid);
  assert.equal(s.devtools.how, 'helper');
  assert.equal(s.devtools.record?.via, 'update');
  assert.match(toolchainText(s, 'Weather Desk'), /Developer tools: installed with the update \(2026-12-03\)\. Install or repair them: toolchain_install devtools \(asks first\)\./);
  const tools = createPlatformTools(() => app);
  const install = tools.find((x) => x.spec.name === 'toolchain_install')!;
  assert.equal(install.defaultPermission, 'ask', 'her tool shows the card first');
  const ctx = { conversationId: 'c1', workspaceDir: '', signal: new AbortController().signal, sandbox: app.sandbox } as unknown as ToolContext;
  assert.match(String(await install.run({ program: 'devtools' }, ctx)), /installing on the server in the background/);
  assert.equal(readFileSync(join(dir, 'update-request'), 'utf8'), 'devtools\n');
  await assert.rejects(install.run({ program: 'devtools' }, ctx), /already waiting/);
  const member = createPlatformTools(() => Object.assign(Object.create(app), { member: { id: 2, name: 'Sam' } }));
  await assert.rejects(member.find((x) => x.spec.name === 'toolchain_install')!.run({ program: 'devtools' }, ctx), /Only the owner/);
});

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean } = {}) {
  const cards: { name: string; summary: string; run: () => Promise<string> }[] = [];
  const ctx = { app, opts, active: new Map(), requestApproval: (_c: string, name: string, summary: string, _a: unknown, run: () => Promise<string>) => cards.push({ name, summary, run }) } as unknown as RouteCtx;
  const handler = createPlatformRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  return { call, cards };
}

test('t209a route: the owner gets the card and the install starts only after Allow; a member is refused', async (t) => {
  helperServer(t);
  const { app, pid, dir } = project(t);
  const { call, cards } = await serve(t, app);
  const v = await call(`/platform/${pid}/toolchain`);
  assert.equal(v.json.toolchain.devtools.how, 'helper');
  const r = await call(`/platform/${pid}/devtools`, 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'platform_devtools');
  assert.match(cards[0].summary, /about 2 GB/);
  assert.equal(existsSync(join(dir, 'update-request')), false, 'nothing before the OK');
  assert.match(await cards[0].run(), /in the background/);
  assert.equal(readFileSync(join(dir, 'update-request'), 'utf8'), 'devtools\n');
  assert.equal((await call(`/platform/${pid}/devtools`, 'POST', {})).status, 409, 'already waiting');
  const m = await serve(t, app, { member: true });
  assert.equal((await m.call(`/platform/${pid}/devtools`, 'POST', {})).status, 403);
  assert.equal(m.cards.length, 0);
});

test('t209a backups leave her own Rust and .NET caches out (they are reinstalled)', () => {
  assert.match(read('src/backup.ts'), /HOME_REBUILDABLE = \/\^\(.*\\\.rustup\|\\\.cargo\|\\\.dotnet\|\\\.nuget\)\$\//);
});
