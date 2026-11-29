// T89: Tailscale under Apps and services, each companion her own Tailscale device.
// Nothing here runs the real Tailscale: a fake tailscaled and a fake CLI (one small simulated
// tailnet, one node per control socket) answer every command, and every command is recorded.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OwnerAuth } from '../src/auth.ts';
import { setReachDeps } from '../src/reach.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { daemonArgs, DOOR_COMPANION, machineName, nodePaths, NODE_DIR, parseNodeStatus, problemsOf, setNodeDeps, TailscaleNodes, tailnodes, type Bg, type NodeDeps, type NodeOwner } from '../src/tailscale-nodes.ts';
import { detectTailscale, findTailscaled, installJob, installPlan, installSettled, latestTailscale, newerVersion, officialTailscaleUrl, parseFeed, parseVersion, resetInstallJob, setSetupDeps, updateOutcome, type SetupDeps } from '../src/tailscale-setup.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const CLI = 'C:\\fake\\Tailscale\\tailscale.exe';
const DAEMON = 'C:\\fake\\Tailscale\\tailscaled.exe';
/** A fetch Response that says where it came from (after redirects). */
const at = (r: Response, url: string) => Object.defineProperty(r, 'url', { value: url });
const FEED = JSON.stringify({ Version: '1.104.7', TarballsVersion: '1.104.7', MSIs: { amd64: 'tailscale-setup-1.104.7-amd64.msi', arm64: 'tailscale-setup-1.104.7-arm64.msi', x86: 'tailscale-setup-1.104.7-x86.msi' }, MacZips: { universal: 'Tailscale-1.104.7-macos.zip', 'universal-package': 'Tailscale-1.104.7-macos.pkg' } });

// ---------------------------------------------------------------- a fake tailnet

interface FakeNode {
  state: string;
  host: string;
  dns: string;
  serve: Record<string, unknown>;
  signedIn: boolean;
}
/** tailscaled and the CLI, simulated: one node per --socket; the "system" node answers without --socket. */
class FakeTailnet {
  nodes = new Map<string, FakeNode>();
  /** What tailscaled keeps on disk while it is not running (her state folder). */
  disk = new Map<string, FakeNode>();
  calls: { file: string; args: string[] }[] = [];
  system: FakeNode | null = null;
  phones = [{ OS: 'android', Online: true }];
  https = true;
  magicDns = true;
  keyExpiry: string | null = null;
  health: string[] = [];
  serveFails: string | null = null;
  daemonDies = false;

  sock(args: string[]): string | null {
    const s = args.find((a) => a.startsWith('--socket='));
    return s ? s.slice('--socket='.length) : null;
  }
  status(n: FakeNode): string {
    return JSON.stringify({
      BackendState: n.state,
      AuthURL: n.state === 'NeedsLogin' && n.host ? `https://login.tailscale.com/a/${n.host}` : '',
      CertDomains: n.state === 'Running' && this.https ? [n.dns] : [],
      CurrentTailnet: { Name: 'you@example.com', MagicDNSEnabled: this.magicDns },
      Health: this.health,
      Self: { DNSName: n.state === 'Running' ? `${n.dns}.` : '', HostName: n.host, ...(this.keyExpiry ? { KeyExpiry: this.keyExpiry } : {}) },
      Peer: Object.fromEntries(this.phones.map((p, i) => [`p${i}`, p])),
    });
  }
  run: NodeDeps['run'] = async (file, args) => {
    this.calls.push({ file, args });
    const s = this.sock(args);
    const rest = s ? args.filter((a) => !a.startsWith('--socket=')) : args;
    const n = s ? this.nodes.get(s) : this.system;
    if (!n) return { status: 1, stdout: '', stderr: 'failed to connect to local tailscaled; it does not appear to be running' };
    if (rest[0] === 'status') return { status: n.state === 'Running' ? 0 : 1, stdout: this.status(n), stderr: '' };
    if (rest[0] === 'version') return { status: 0, stdout: '1.104.5\n  tailscale commit: x\n', stderr: '' };
    if (rest[0] === 'serve' && rest[1] === 'status') return { status: 0, stdout: JSON.stringify(n.serve), stderr: '' };
    if (rest[0] === 'serve' && rest[1] === 'reset') return ((n.serve = {}), { status: 0, stdout: '', stderr: '' });
    if (rest[0] === 'serve' && rest[1] === '--bg') {
      if (this.serveFails) return { status: 1, stdout: this.serveFails, stderr: '' };
      n.serve = { TCP: { 443: { HTTPS: true } }, Web: { [`${n.dns}:443`]: { Handlers: { '/': { Proxy: rest[3] } } } } };
      return { status: 0, stdout: '', stderr: '' };
    }
    if (rest[0] === 'logout') return ((n.state = 'NeedsLogin'), (n.signedIn = false), { status: 0, stdout: '', stderr: '' });
    if (rest[0] === 'down') return ((n.state = 'Stopped'), { status: 0, stdout: '', stderr: '' });
    return { status: 1, stdout: '', stderr: `unknown: ${rest.join(' ')}` };
  };
  background: NodeDeps['background'] = (file, args) => {
    this.calls.push({ file, args });
    const s = this.sock(args)!;
    let gone = false;
    let out = '';
    if (file === DAEMON) {
      if (this.daemonDies) return { exited: () => true, output: () => 'listen: address in use', kill: () => undefined };
      const had = this.nodes.get(s) ?? this.disk.get(s);
      this.nodes.set(s, had ?? { state: 'NeedsLogin', host: '', dns: '', serve: {}, signedIn: false });
      if (had && had.signedIn && had.state !== 'Stopped') had.state = 'Running';
      return { exited: () => gone, output: () => out, kill: () => ((gone = true), this.crash(s)) } satisfies Bg;
    }
    // `tailscale up`: waits for the sign-in and says where.
    const n = this.nodes.get(s)!;
    n.host = args.find((a) => a.startsWith('--hostname='))!.split('=')[1];
    n.dns = `${n.host}.tail-1234.ts.net`;
    if (n.signedIn && !args.includes('--force-reauth')) n.state = 'Running';
    else {
      n.state = 'NeedsLogin';
      out = JSON.stringify({ AuthURL: `https://login.tailscale.com/a/${n.host}`, BackendState: 'NeedsLogin' });
    }
    return { exited: () => gone, output: () => out, kill: () => (gone = true) };
  };
  /** tailscaled stopped (killed or crashed): its state stays on disk. */
  crash(socket: string): void {
    const n = this.nodes.get(socket);
    if (n) this.disk.set(socket, n);
    this.nodes.delete(socket);
  }
  /** The person finished the sign-in in the browser. */
  signIn(socket: string): void {
    const n = this.nodes.get(socket)!;
    n.state = 'Running';
    n.signedIn = true;
  }
  forSocket(socket: string) {
    return this.calls.filter((c) => c.args.includes(`--socket=${socket}`));
  }
}

const fast = { sleep: async () => undefined, startWaitMs: 2000, linkWaitMs: 2000 };
function nodesWith(net: FakeTailnet, more: Partial<NodeDeps> = {}): TailscaleNodes {
  const m = new TailscaleNodes();
  m.deps = { ...m.deps, platform: 'win32', cli: () => CLI, daemon: () => DAEMON, run: net.run, background: net.background, ...fast, check: async (a) => ({ ok: true, address: a }), ...more };
  return m;
}
const owner = (root: string, id: string, name: string): NodeOwner => {
  const dir = id === 'main' ? root : join(root, 'companions', id);
  mkdirSync(dir, { recursive: true });
  return { id, name, dir, main: id === 'main' };
};

// ---------------------------------------------------------------- detection and the version feed

afterEach(() => {
  setSetupDeps({});
  setReachDeps({});
});

test('T89 detection: installed or not, its version, and where tailscaled is on each system', async () => {
  const net = new FakeTailnet();
  net.system = { state: 'Running', host: 'pc', dns: 'pc.tail-1234.ts.net', serve: {}, signedIn: true };
  setSetupDeps({ platform: 'win32', cli: () => CLI, daemon: () => DAEMON, run: async (f, a) => {
    const r = await net.run(f, a, 1000);
    return { code: r.status ?? -1, out: r.stdout + r.stderr };
  } });
  assert.deepEqual(await detectTailscale(), { installed: true, cli: CLI, daemon: true, version: '1.104.5', system: 'windows' });
  setSetupDeps({ platform: 'linux', cli: () => null, daemon: () => null });
  assert.deepEqual(await detectTailscale(), { installed: false, cli: null, daemon: false, version: null, system: 'linux' });
  assert.equal(parseVersion('1.104.5-t788384763-gd9218e278'), '1.104.5');
  const has = (...p: string[]) => (x: string) => p.includes(x);
  assert.equal(findTailscaled({ platform: 'win32', env: { ProgramFiles: 'C:\\Program Files', PATH: '' }, exists: has('C:\\Program Files\\Tailscale\\tailscaled.exe') }), 'C:\\Program Files\\Tailscale\\tailscaled.exe');
  assert.equal(findTailscaled({ platform: 'linux', env: { PATH: '' }, exists: has('/usr/sbin/tailscaled') }), '/usr/sbin/tailscaled');
  // The Mac app has no tailscaled: only the open-source one (Homebrew) counts.
  assert.equal(findTailscaled({ platform: 'darwin', env: { PATH: '/usr/bin' }, exists: has('/Applications/Tailscale.app/Contents/MacOS/Tailscale') }), null);
  assert.equal(findTailscaled({ platform: 'darwin', env: { PATH: '' }, exists: has('/opt/homebrew/bin/tailscaled') }), '/opt/homebrew/bin/tailscaled');
});

test('T89 update check: Tailscale\'s own feed, the installer for this system, only official addresses', async () => {
  assert.deepEqual(parseFeed(FEED, 'win32', 'x64'), { version: '1.104.7', file: 'tailscale-setup-1.104.7-amd64.msi', url: 'https://pkgs.tailscale.com/stable/tailscale-setup-1.104.7-amd64.msi' });
  assert.equal(parseFeed(FEED, 'win32', 'arm64').file, 'tailscale-setup-1.104.7-arm64.msi');
  assert.equal(parseFeed(FEED, 'darwin', 'arm64').file, 'Tailscale-1.104.7-macos.pkg');
  assert.deepEqual(parseFeed(FEED, 'linux', 'x64'), { version: '1.104.7', file: null, url: null });
  assert.equal(parseFeed(JSON.stringify({ Version: '1.2.3', MSIs: { amd64: '../../evil.msi' } }), 'win32', 'x64').url, null, 'never a path from the feed');
  assert.equal(newerVersion('1.104.7', '1.104.5'), true);
  assert.equal(newerVersion('1.104.5', '1.104.5'), false);
  assert.equal(newerVersion('1.98.0', '1.104.5'), false);
  for (const u of ['https://pkgs.tailscale.com/stable/x.msi', 'https://tailscale.com/install.sh']) assert.equal(officialTailscaleUrl(u), true, u);
  for (const u of ['http://pkgs.tailscale.com/stable/x.msi', 'https://pkgs.tailscale.com/unstable/x.msi', 'https://evil.example/stable/x.msi', 'https://tailscale.com/x.sh', 'https://u:p@pkgs.tailscale.com/stable/x']) assert.equal(officialTailscaleUrl(u), false, u);
  const asked: string[] = [];
  setSetupDeps({ platform: 'win32', arch: 'x64', fetch: (async (u: string, o?: RequestInit) => {
    asked.push(`${o?.method ?? 'GET'} ${u}`);
    return u.includes('mode=json') ? new Response(FEED) : at(new Response(null, { headers: { 'content-length': String(38 * 1024 * 1024) } }), u);
  }) as unknown as typeof fetch });
  const l = await latestTailscale();
  assert.equal(l?.feed.version, '1.104.7');
  assert.equal(l?.sizeMb, 38);
  await latestTailscale();
  assert.equal(asked.length, 2, 'cached: the feed and the size are asked once');
  assert.deepEqual(asked, ['GET https://pkgs.tailscale.com/stable/?mode=json', 'HEAD https://pkgs.tailscale.com/stable/tailscale-setup-1.104.7-amd64.msi']);
});

test('T89 update: plain outcomes of `tailscale update`', () => {
  assert.deepEqual(updateOutcome(0, 'Updating Tailscale from 1.104.5 to 1.104.7\nSuccess.'), { ok: true });
  assert.deepEqual(updateOutcome(0, 'already running stable version 1.104.7; no update needed'), { ok: true, code: 'current' });
  assert.deepEqual(updateOutcome(1, 'update must be run as Administrator'), { ok: false, code: 'admin' });
  assert.deepEqual(updateOutcome(1, 'This version of Tailscale is from the Mac App Store; update it from the App Store'), { ok: false, code: 'unsupported' });
  assert.deepEqual(updateOutcome(1, 'something odd'), { ok: false, code: 'unknown' });
});

// ---------------------------------------------------------------- the install (consent, official source, signature)

function installDeps(platform: string, o: { signature?: string; redirect?: string; root?: boolean } = {}): { runs: string[][]; fetched: string[] } & Partial<SetupDeps> {
  const runs: string[][] = [];
  const fetched: string[] = [];
  return {
    runs,
    fetched,
    platform,
    arch: 'x64',
    cli: () => null,
    daemon: () => null,
    isRoot: () => Boolean(o.root),
    fetch: (async (u: string, init?: RequestInit) => {
      fetched.push(`${init?.method ?? 'GET'} ${u}`);
      if (u.includes('mode=json')) return new Response(FEED);
      const body = init?.method === 'HEAD' ? null : 'installer-bytes';
      return at(new Response(body, { headers: { 'content-length': init?.method === 'HEAD' ? '1048576' : '15' } }), o.redirect ?? u);
    }) as unknown as typeof fetch,
    run: async (file: string, args: string[]) => {
      runs.push([file, ...args]);
      if (file === 'powershell.exe') return { code: 0, out: o.signature ?? 'Valid|CN=Tailscale Inc., O=Tailscale Inc., L=Toronto, S=Ontario, C=CA' };
      if (file === 'pkgutil') return { code: 0, out: o.signature ?? 'Package "Tailscale.pkg":\n   Status: signed by a developer certificate issued by Apple for distribution\n   Certificate Chain:\n    1. Developer ID Installer: Tailscale Inc. (W5364U7YZB)' };
      return { code: 0, out: '' };
    },
  };
}

test('T89 install: Windows downloads the signed .msi from pkgs.tailscale.com and runs it only when signed by Tailscale', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const d = installDeps('win32');
    setSetupDeps(d);
    const plan = await installPlan();
    assert.equal(plan.how, 'auto');
    assert.equal(plan.source, 'https://pkgs.tailscale.com/stable/tailscale-setup-1.104.7-amd64.msi');
    assert.equal(plan.sizeMb, 1);
    const { startInstall } = await import('../src/tailscale-setup.ts');
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().state, 'done');
    assert.deepEqual(d.runs.map((r) => r[0]), ['powershell.exe', 'msiexec.exe']);
    assert.deepEqual(d.runs[1].slice(1, 2), ['/i']);
    assert.equal(existsSync(join(dir, 'dl', 'tailscale-setup-1.104.7-amd64.msi')), false, 'the installer is removed afterwards');

    // Signed by someone else: never opened.
    const bad = installDeps('win32', { signature: 'Valid|CN=Someone Else, O=Someone Else' });
    setSetupDeps(bad);
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().state, 'failed');
    assert.equal(installJob().failure?.code, 'signature');
    assert.equal(bad.runs.some((r) => r[0] === 'msiexec.exe'), false);

    // Sent somewhere else: not used.
    const moved = installDeps('win32', { redirect: 'https://mirror.example.com/stable/tailscale.msi' });
    setSetupDeps(moved);
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().failure?.code, 'source');
    assert.equal(moved.runs.length, 0);
  } finally {
    resetInstallJob();
    cleanup();
  }
});

test('T89 install: macOS checks the .pkg with pkgutil and opens the Installer; Linux shows the official command without root', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const mac = installDeps('darwin');
    setSetupDeps(mac);
    const { startInstall } = await import('../src/tailscale-setup.ts');
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().state, 'done');
    assert.equal(installJob().opened, true);
    assert.deepEqual(mac.runs.map((r) => r[0]), ['pkgutil', 'open']);

    setSetupDeps(installDeps('linux'));
    const plan = await installPlan();
    assert.deepEqual([plan.how, plan.needsRoot, plan.command], ['command', true, 'curl -fsSL https://tailscale.com/install.sh | sudo sh']);
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().failure?.code, 'root');

    const root = installDeps('linux', { root: true });
    setSetupDeps(root);
    resetInstallJob();
    startInstall(join(dir, 'dl'));
    await installSettled();
    assert.equal(installJob().state, 'done');
    assert.deepEqual(root.fetched, ['GET https://tailscale.com/install.sh']);
    assert.equal(root.runs[0][0], 'sh');
  } finally {
    resetInstallJob();
    cleanup();
  }
});

// ---------------------------------------------------------------- each companion her own device

test('T89 nodes: names, folders and sockets are her own; tailscaled runs in userspace on her socket', () => {
  assert.equal(machineName('Stacy', 'a1b2c3d4'), 'stacy-sara');
  assert.equal(machineName('Zoë Ann!', 'a1b2c3d4'), 'zoe-ann-sara');
  assert.equal(machineName('Sara', 'main'), 'sara');
  assert.equal(machineName('莉莉', 'a1b2c3d4'), 'sara-a1b2c3d4');
  const a = nodePaths('/data', 'linux', '/tmp');
  const b = nodePaths('/data/companions/a1b2c3d4', 'linux', '/tmp');
  assert.notEqual(a.socket, b.socket);
  assert.equal(a.stateDir, join('/data', NODE_DIR));
  const w = nodePaths('C:\\data\\companions\\a1b2c3d4', 'win32', 'C:\\tmp');
  assert.match(w.socket, /^\\\\\.\\pipe\\sara-tailscale-[0-9a-f]{16}$/);
  assert.deepEqual(daemonArgs(w, 'win32').slice(0, 1), ['--tun=userspace-networking']);
  assert.ok(daemonArgs(w, 'win32').includes(`--socket=${w.socket}`));
  assert.ok(daemonArgs(w, 'win32').includes('--port=0'), 'never the computer\'s own Tailscale port');
  // A long data folder: the unix socket goes to the temp folder (path limit), still her own.
  const long = nodePaths(`/x/${'y'.repeat(120)}`, 'darwin', '/tmp');
  assert.match(long.socket, /^[/\\]tmp[/\\]sara-ts-[0-9a-f]{16}\.sock$/);
});

test('T89 nodes: two companions, two devices: own sign-in, own address, own door; never the other\'s or the computer\'s', async () => {
  const { dir, cleanup } = tempDir();
  const net = new FakeTailnet();
  net.system = { state: 'Running', host: 'pc', dns: 'pc.tail-1234.ts.net', serve: {}, signedIn: true };
  const m = nodesWith(net);
  const seen: { id: unknown; header: unknown; url: string }[] = [];
  m.attach({ request: (req, res) => (seen.push({ id: (req as unknown as Record<symbol, unknown>)[DOOR_COMPANION], header: req.headers['x-sara-companion'], url: req.url ?? '' }), res.end('ok')), upgrade: () => undefined });
  try {
    const main = owner(dir, 'main', 'Sara');
    const stacy = owner(dir, 'a1b2c3d4', 'Stacy');
    // The main companion keeps the computer's Tailscale; nothing of hers runs.
    assert.equal((await m.view(main, { systemInstalled: true })).mode, 'system');
    assert.equal(net.calls.length, 0);

    const on = await m.turnOn(stacy);
    assert.equal(on.ok, true);
    assert.equal(on.code, 'NEEDS_LOGIN');
    assert.equal(on.authUrl, 'https://login.tailscale.com/a/stacy-sara');
    const sp = m.paths(stacy);
    net.signIn(sp.socket);
    let v = await m.view(stacy, { systemInstalled: true });
    assert.equal(v.mode, 'own');
    assert.equal(v.address, 'https://stacy-sara.tail-1234.ts.net');
    assert.deepEqual(v.checklist, { computer: true, phone: 'online', address: 'https://stacy-sara.tail-1234.ts.net', reached: null });
    assert.deepEqual(v.problems, []);

    // The main companion gets one of her own too (the owner's choice).
    await m.turnOn(main);
    net.signIn(m.paths(main).socket);
    const mv = await m.view(main, { systemInstalled: true });
    assert.equal(mv.mode, 'own');
    assert.equal(mv.address, 'https://sara.tail-1234.ts.net');

    // Every command carried a socket, and each companion's only her own.
    for (const c of net.calls.filter((x) => x.file === CLI)) assert.equal(c.args.filter((a) => a.startsWith('--socket=')).length, 1, c.args.join(' '));
    const sCalls = net.forSocket(sp.socket);
    const mCalls = net.forSocket(m.paths(main).socket);
    assert.equal(sCalls.length + mCalls.length, net.calls.length, 'nothing ran on the computer\'s own Tailscale');
    // Her own folder, her own name.
    const sDaemon = sCalls.find((c) => c.file === DAEMON)!;
    assert.ok(sDaemon.args.includes(`--statedir=${join(stacy.dir, NODE_DIR)}`));
    assert.ok(sCalls.some((c) => c.args.includes('--hostname=stacy-sara')));
    assert.equal(mCalls.some((c) => c.args.includes('--hostname=stacy-sara')), false);

    // Each serve points at her own door; the door marks every request as hers.
    const target = (n: FakeNode) => Object.values((n.serve.Web as Record<string, { Handlers: Record<string, { Proxy: string }> }>))[0].Handlers['/'].Proxy;
    const sTarget = target(net.nodes.get(sp.socket)!);
    const mTarget = target(net.nodes.get(m.paths(main).socket)!);
    assert.notEqual(sTarget, mTarget);
    for (const [t, id] of [[sTarget, 'a1b2c3d4'], [mTarget, 'main']] as const) {
      const res = await fetch(`${t}/api/session`, { headers: { 'x-sara-companion': 'someone-else' } });
      assert.equal(await res.text(), 'ok');
      assert.deepEqual(seen.at(-1), { id, header: id, url: '/api/session' });
    }

    // Removing Stacy's device leaves the main companion's as it was.
    await m.forget(stacy);
    assert.equal(existsSync(join(stacy.dir, NODE_DIR)), false);
    assert.equal(existsSync(join(main.dir, NODE_DIR)), true);
    v = await m.view(stacy, { systemInstalled: true });
    assert.deepEqual([v.on, v.address], [false, null]);
    assert.equal((await m.view(main, { systemInstalled: true })).address, 'https://sara.tail-1234.ts.net');
    await assert.rejects(fetch(`${sTarget}/x`), 'her door is closed');
  } finally {
    await m.stopAll();
    cleanup();
  }
});

test('T89 nodes: Sara restarts: her device comes back by itself; Fix it restarts it; Turn off keeps her sign-in', async () => {
  const { dir, cleanup } = tempDir();
  const net = new FakeTailnet();
  const m = nodesWith(net);
  const m2 = nodesWith(net);
  try {
    const stacy = owner(dir, 'a1b2c3d4', 'Stacy');
    await m.turnOn(stacy);
    net.signIn(m.paths(stacy).socket);
    assert.ok((await m.view(stacy, { systemInstalled: false })).address);
    await m.stopAll();
    // A new Sara (same folders): her record says on, tailscaled keeps her sign-in.
    await m2.startAll([stacy]);
    assert.equal((await m2.view(stacy, { systemInstalled: false })).address, 'https://stacy-sara.tail-1234.ts.net');
    // Her tailscaled went away: the problem, then Fix it.
    net.crash(m2.paths(stacy).socket);
    const down = await m2.view(stacy, { systemInstalled: false });
    assert.deepEqual(down.problems.map((p) => [p.code, p.fix]), [['DAEMON_DOWN', 'restart']]);
    const fixed = await m2.fix(stacy);
    assert.equal(fixed.ok, true);
    assert.deepEqual(fixed.did, ['restart', 'serve']);
    assert.ok((await m2.view(stacy, { systemInstalled: false })).address);
    // Off: stops, record off, sign-in kept (on again needs no new link).
    await m2.turnOff(stacy);
    assert.equal(m2.record(stacy).on, false);
    assert.equal(m2.runningDirs().length, 0);
    const again = await m2.turnOn(stacy);
    assert.deepEqual([again.ok, again.authUrl ?? null], [true, null]);
  } finally {
    await m2.stopAll();
    await m.stopAll();
    cleanup();
  }
});

test('T89 nodes: no tailscaled (e.g. the Mac app only) or no Tailscale: a plain answer, nothing started', async () => {
  const { dir, cleanup } = tempDir();
  const net = new FakeTailnet();
  try {
    const stacy = owner(dir, 'a1b2c3d4', 'Stacy');
    const noDaemon = nodesWith(net, { daemon: () => null });
    assert.deepEqual(await noDaemon.turnOn(stacy), { ok: false, code: 'NO_DAEMON' });
    assert.deepEqual((await noDaemon.view(stacy, { systemInstalled: true })).problems, [{ code: 'NO_DAEMON' }]);
    const none = nodesWith(net, { cli: () => null, daemon: () => null });
    assert.deepEqual(await none.turnOn(stacy), { ok: false, code: 'NOT_INSTALLED' });
    assert.deepEqual((await none.view(stacy, { systemInstalled: false })).problems, [{ code: 'NOT_INSTALLED', fix: 'install' }]);
    const dies = nodesWith((net.daemonDies = true, net));
    const r = await dies.turnOn(stacy);
    assert.deepEqual([r.ok, r.code], [false, 'DAEMON_DOWN']);
    assert.match(r.output ?? '', /address in use/);
    assert.equal(net.calls.filter((c) => c.file === CLI && !c.args.some((a) => a.startsWith('--socket='))).length, 0);
  } finally {
    cleanup();
  }
});

test('T89 error words: logged out, key expired or expiring, MagicDNS off, HTTPS off, firewall, approval', async () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const st = (o: Record<string, unknown>) => parseNodeStatus(JSON.stringify({ BackendState: 'Running', CertDomains: ['x.ts.net'], CurrentTailnet: { MagicDNSEnabled: true }, Self: { DNSName: 'x.ts.net.' }, ...o }));
  const codes = (s: ReturnType<typeof st>, o: Record<string, unknown> = {}) => problemsOf(s, { now, ...o }).map((p) => p.code);
  assert.deepEqual(codes(st({ BackendState: 'NeedsLogin' })), ['NEEDS_LOGIN']);
  assert.deepEqual(codes(st({ BackendState: 'NeedsLogin' }), { signedInBefore: true }), ['KEY_EXPIRED']);
  assert.deepEqual(codes(st({ Self: { DNSName: 'x.ts.net.', KeyExpiry: '2026-11-20T00:00:00Z' } })), ['KEY_EXPIRED']);
  const soon = problemsOf(st({ Self: { DNSName: 'x.ts.net.', KeyExpiry: '2026-12-04T00:00:00Z' } }), { now });
  assert.deepEqual([soon[0].code, soon[0].fix, soon[0].date], ['KEY_EXPIRING', 'signin', '2026-12-04T00:00:00.000Z']);
  assert.deepEqual(codes(st({ Self: { DNSName: 'x.ts.net.', KeyExpiry: '2027-06-01T00:00:00Z' } })), []);
  assert.deepEqual(codes(st({ CurrentTailnet: { MagicDNSEnabled: false } })), ['MAGICDNS_OFF']);
  assert.deepEqual(codes(st({ CertDomains: [] })), ['HTTPS_OFF']);
  assert.deepEqual(codes(st({ Health: ['Tailscale could not connect to the coordination server'] })), ['OFFLINE']);
  assert.deepEqual(codes(st({ Health: ['A firewall seems to be blocking UDP'] })), ['FIREWALL']);
  assert.deepEqual(codes(st({ BackendState: 'Stopped' })), ['STOPPED']);
  assert.deepEqual(codes(st({}), { serveOk: false }), ['SERVE_OFF']);
  assert.deepEqual(codes(st({}), { approvalLink: 'https://login.tailscale.com/f/serve?x' }), ['NEEDS_APPROVAL']);
  assert.deepEqual(codes(parseNodeStatus('not json')), ['DAEMON_DOWN']);
  // Each code has its own plain words on the page (web/tailscale-words.js).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const web: any = await import(pathToFileURL(join(ROOT, 'web', 'tailscale-words.js')).href);
  const all = ['NOT_INSTALLED', 'NO_DAEMON', 'DAEMON_DOWN', 'NEEDS_LOGIN', 'KEY_EXPIRED', 'KEY_EXPIRING', 'MAGICDNS_OFF', 'HTTPS_OFF', 'FIREWALL', 'OFFLINE', 'SERVE_OFF', 'NEEDS_APPROVAL', 'STOPPED'];
  const words = all.map((code) => web.problemWords({ code, date: '2026-12-04T00:00:00Z' }, { name: 'Stacy' }));
  assert.equal(new Set(words).size, all.length, 'no two problems share words');
  for (const w of words) assert.ok(w.length > 20 && !/[A-Z]{4,}_/.test(w), w);
  assert.match(web.problemWords({ code: 'NO_DAEMON' }, { system: 'mac', commands: { macDaemon: 'brew install tailscale' } }), /brew install tailscale/);
  assert.notEqual(web.problemWords({ code: 'NEEDS_LOGIN' }, { own: false }), web.problemWords({ code: 'NEEDS_LOGIN' }, { own: true }), 'the computer\'s Tailscale is worded as the computer\'s');
  for (const c of ['offline', 'source', 'signature', 'install', 'root', 'private', 'admin', 'unsupported', 'busy', 'current']) assert.notEqual(web.installWords(c), web.installWords('unknown'), c);
});

test('T89 deep links: old links to Use Sara away from home land on the Tailscale page; the tile reads its state', async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const web: any = await import(pathToFileURL(join(ROOT, 'web', 'tailscale-words.js')).href);
  assert.equal(web.tsPageFor('dh-devices', 'reach-away'), 'co-tailscale');
  assert.equal(web.tsPageFor('dh-devices', 'reach-away-h'), 'co-tailscale');
  assert.equal(web.tsPageFor('dh-devices', ''), 'dh-devices', 'Devices and sign-in itself stays');
  assert.equal(web.tsPageFor('dh-devices', 'pair-show'), 'dh-devices');
  assert.equal(web.tsPageFor('co-phone', 'reach-away'), 'co-phone');
  assert.equal(web.tailscaleFact(null), null);
  assert.equal(web.tailscaleFact({ installed: { installed: false } }), null);
  assert.deepEqual(web.tailscaleFact({ installed: { installed: true }, her: { mode: 'own', on: true, address: 'https://x', problems: [] } }), { state: 'on', line: 'Connected' });
  assert.deepEqual(web.tailscaleFact({ installed: { installed: true }, her: { mode: 'own', on: true, address: 'https://x', problems: [{ code: 'KEY_EXPIRED' }] } }), { state: 'warn', line: 'Needs you' });
  assert.deepEqual(web.tailscaleFact({ installed: { installed: true }, her: { mode: 'system' }, system: { running: true, address: 'https://pc' } }), { state: 'on', line: 'Connected' });
  // A request through a companion's door is hers in pickCompanion, whatever cookie or header it has.
  const list = [{ id: 'main' }, { id: 'a1b2c3d4' }];
  const cm = { get: (id: string) => list.find((c) => c.id === id), main: list[0], byConversation: () => undefined, byRing: () => undefined } as unknown as Parameters<typeof pickCompanion>[0];
  const req = { url: '/api/session', headers: { 'x-sara-companion': 'main', cookie: 'sara_companion=main' } } as unknown as IncomingMessage;
  assert.equal(pickCompanion(cm, req).id, 'main');
  (req as unknown as Record<symbol, string>)[DOOR_COMPANION] = 'a1b2c3d4';
  assert.equal(pickCompanion(cm, req).id, 'a1b2c3d4');
});

// ---------------------------------------------------------------- the routes

const srv = tempDir();
const app = makeApp(srv.dir, { now: new Date() });
const auth = new OwnerAuth(srv.dir);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await tailnodes.stopAll();
  setNodeDeps({});
  server.close();
  app.store.close();
  srv.cleanup();
});
const call = async (method: string, path: string, body?: unknown, tok: string | null = token) => {
  const r = await fetch(base + path, { method, headers: { origin: base, ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

test('T89 routes: the owner\'s page; nothing changes without the person\'s OK; her own device through the routes', async () => {
  const net = new FakeTailnet();
  const runs: string[][] = [];
  setReachDeps({ cli: () => null, interfaces: () => ({}) });
  setSetupDeps({ platform: 'win32', arch: 'x64', cli: () => CLI, daemon: () => DAEMON, fetch: (async () => new Response(FEED)) as unknown as typeof fetch, run: async (f, a) => {
    runs.push(a);
    if (a[0] === 'update') return { code: 0, out: 'Success.' };
    const r = await net.run(f, a, 1000);
    return { code: r.status ?? -1, out: r.stdout + r.stderr };
  } });
  setNodeDeps({ platform: 'win32', cli: () => CLI, daemon: () => DAEMON, run: net.run, background: net.background, ...fast });
  assert.equal((await call('GET', '/api/tailscale', undefined, null)).status, 401);
  net.system = { state: 'Running', host: 'pc', dns: 'pc.tail-1234.ts.net', serve: {}, signedIn: true };
  const g = await call('GET', '/api/tailscale');
  assert.equal(g.status, 200);
  assert.deepEqual([g.json.installed.version, g.json.latest.version, g.json.updateAvailable], ['1.104.5', '1.104.7', true]);
  // The computer has Tailscale: the main companion keeps using it (read only here).
  assert.equal(g.json.her.mode, 'system');
  assert.deepEqual(g.json.system.checklist.phone, 'online');
  assert.equal(net.calls.some((c) => c.args.some((a) => /^(up|serve|down|logout|set|update)$/.test(a))), false, 'nothing changed on the computer Tailscale');
  // Without confirm: refused, nothing ran.
  const before = net.calls.length;
  for (const [path, body] of [['/api/tailscale/install', {}], ['/api/tailscale/update', {}], ['/api/tailscale/auto-update', { on: true }], ['/api/tailscale/device', { action: 'on' }]] as const) {
    const r = await call('POST', path, body);
    assert.equal(r.status, 400, path);
    assert.equal(r.json.needsConfirm, true, path);
  }
  assert.equal(net.calls.length, before);
  assert.equal(runs.some((a) => a[0] === 'update' || a[0] === 'set'), false);
  // With it: "Give her a device of her own instead": her device, a sign-in link and its QR.
  const on = await call('POST', '/api/tailscale/device', { action: 'on', confirm: true });
  assert.equal(on.status, 200);
  assert.equal(on.json.authUrl, 'https://login.tailscale.com/a/sara');
  assert.match(on.json.qr, /^data:image\/svg\+xml;base64,/);
  net.signIn(tailnodes.paths({ id: 'main', name: 'Sara', dir: app.dataDir, main: true }).socket);
  const v = await call('POST', '/api/tailscale/check', {});
  assert.equal(v.json.her.address, 'https://sara.tail-1234.ts.net');
  assert.match(v.json.qr.address, /^data:image/);
  assert.equal(v.json.her.mode, 'own');
  // Every command for her device went to her own socket; the computer's Tailscale only answered status and version.
  for (const c of net.calls.filter((x) => !x.args.some((a) => a.startsWith('--socket=')))) assert.match(c.args[0], /^(status|version|debug)$/, c.args.join(' '));
  // The pairing QR uses her own address.
  const pair = await call('POST', '/api/pair', {});
  assert.equal(pair.json.phone?.address, 'https://sara.tail-1234.ts.net');
  // Update (Tailscale's own updater), after the OK.
  const up = await call('POST', '/api/tailscale/update', { confirm: true });
  assert.equal(up.json.ok, true);
  assert.ok(runs.some((a) => a.join(' ') === 'update --yes'));
  const bad = await call('POST', '/api/tailscale/device', { action: 'explode', confirm: true });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/api/tailscale/device', { action: 'forget', confirm: true })).json.ok, true);
});
