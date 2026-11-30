// T89: each companion her own Tailscale device ("each companion should ALWAYS have their own
// settings for any of those connections"). Sara runs one small Tailscale node per companion who
// has it on: tailscaled in userspace networking (no network adapter, no administrator needed) with
// her own state folder, her own control socket and her own machine name (e.g. "stacy-sara"), signed
// in with its own link. The node serves only her: `tailscale serve` sends https://<her name>.<tailnet>
// .ts.net to a door on 127.0.0.1 that belongs to her alone, and the door hands every request to the
// front server marked as hers (DOOR_COMPANION; pickCompanion in src/server.ts honours it first).
//
// Isolation: every command here carries her own `--socket`, so it can only reach her node; never
// the computer's own Tailscale and never another companion's. Her state (keys) lives in
// <her folder>/tailscale-node/ (left out of backups: a restored copy signs in again rather than
// cloning a device). What Sara itself recorded (on/off, machine name, door port) is
// <her folder>/tailscale-node.json.
//
// The main companion keeps using the computer's own Tailscale when it is installed (src/reach.ts,
// unchanged), unless the owner gives her a device of her own too.
//
// Every outside touch (programs, the door's listener, sleeping) is a seam (`setNodeDeps`): the tests
// run a fake tailscaled and a fake CLI and never touch this computer's Tailscale.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Duplex } from 'node:stream';
import { checkReach, type ReachCheck } from './reach.ts';
import { pickServePort } from './sara-windows.ts';
import { ADMIN_LINKS, findTailscaled } from './tailscale-setup.ts';
import { findTailscale } from './tailscale.ts';
import { aliasHeaders } from './header-alias.ts';

/** Set on a request that came in through a companion's own door: the companion it belongs to. */
export const DOOR_COMPANION = Symbol.for('sara.tailscale.door');
/** Her node's state folder and Sara's record of it, inside her own folder. */
export const NODE_DIR = 'tailscale-node';
export const NODE_RECORD = 'tailscale-node.json';

export interface NodeOwner {
  id: string;
  name: string;
  /** Her own folder (the data folder itself for the main companion). */
  dir: string;
  main: boolean;
}

export interface NodeRecord {
  /** Her own device is switched on (Sara starts it with Sara). */
  on?: boolean;
  /** She uses a device of her own (also the main companion, once the owner chose it). */
  own?: boolean;
  hostname?: string;
  doorPort?: number;
  /** She was signed in once (a later "needs login" means her key ran out). */
  signedInAt?: string;
  at?: string;
}

export interface Bg {
  exited: () => boolean;
  output: () => string;
  kill: () => void;
}
export interface Door {
  port: number;
  close: () => Promise<void>;
}
export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export interface NodeDeps {
  platform: string;
  tmp: string;
  cli: () => string | null;
  daemon: () => string | null;
  /** Runs a command and waits. */
  run: (cli: string, args: string[], timeoutMs: number) => Promise<RunResult>;
  /** Starts a program and leaves it running (tailscaled; a sign-in waiting for its link). */
  background: (file: string, args: string[]) => Bg;
  /** Her door on 127.0.0.1 (port 0: any free one). */
  listen: (onRequest: (req: IncomingMessage, res: ServerResponse) => void, onUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void, port: number) => Promise<Door>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Sara asks herself through an address (src/reach.ts checkReach). */
  check: (address: string) => Promise<ReachCheck>;
  /** How long to wait for her tailscaled to answer, and for a sign-in link. */
  startWaitMs: number;
  linkWaitMs: number;
}

const realRun: NodeDeps['run'] = (cli, args, timeoutMs) =>
  new Promise((done) => {
    let p: ReturnType<typeof spawn>;
    let stdout = '';
    let stderr = '';
    try {
      p = spawn(cli, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return done({ status: null, stdout: '', stderr: (err as Error).message });
    }
    p.stdout?.on('data', (d: Buffer) => (stdout = (stdout + d.toString('utf8')).slice(-4 * 1024 * 1024)));
    p.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString('utf8')).slice(-20_000)));
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.on('error', (err) => {
      clearTimeout(timer);
      done({ status: null, stdout, stderr: `${stderr}${err.message}` });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      done({ status: code, stdout, stderr });
    });
  });

const realBackground: NodeDeps['background'] = (file, args) => {
  let out = '';
  let gone = false;
  let p: ReturnType<typeof spawn> | undefined;
  try {
    p = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const take = (d: Buffer) => (out = (out + d.toString('utf8')).slice(-8000));
    p.stdout?.on('data', take);
    p.stderr?.on('data', take);
    p.on('error', (err) => {
      gone = true;
      out += `\n${err.message}`;
    });
    p.on('exit', () => (gone = true));
  } catch (err) {
    gone = true;
    out = (err as Error).message;
  }
  return { exited: () => gone, output: () => out, kill: () => void (gone || p?.kill()) };
};

const realListen: NodeDeps['listen'] = (onRequest, onUpgrade, port) =>
  new Promise((done, fail) => {
    const s = createServer(onRequest);
    s.on('upgrade', onUpgrade);
    s.once('error', fail);
    s.listen(port, '127.0.0.1', () => {
      s.removeListener('error', fail);
      done({
        port: (s.address() as AddressInfo).port,
        close: () =>
          new Promise<void>((r) => {
            s.close(() => r());
            s.closeAllConnections();
          }),
      });
    });
  });

export function defaultNodeDeps(): NodeDeps {
  return {
    platform: process.platform,
    tmp: tmpdir(),
    cli: () => findTailscale(),
    daemon: () => findTailscaled(),
    run: realRun,
    background: realBackground,
    listen: realListen,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: Date.now,
    check: checkReach,
    startWaitMs: 20_000,
    linkWaitMs: 25_000,
  };
}

// ---------------------------------------------------------------- pure parts (tests read them)

/** Her machine name on the tailnet: her name in plain letters, then "-sara" (e.g. "stacy-sara"; Sara herself is "sara"). */
export function machineName(name: string, id: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  if (!slug) return `sara-${id.replace(/[^a-z0-9]/gi, '').slice(0, 12).toLowerCase() || 'companion'}`;
  // "Sara" stays "sara" (never "sara-sara").
  return /(^|-)sara(-|$)/.test(slug) ? slug : `${slug}-sara`;
}

export interface NodePaths {
  stateDir: string;
  record: string;
  socket: string;
}
/** Her own state folder, record and control socket (a named pipe on Windows), never another's. */
export function nodePaths(dir: string, platform: string, tmp: string): NodePaths {
  const stateDir = join(dir, NODE_DIR);
  const hash = createHash('sha256').update(resolve(stateDir)).digest('hex').slice(0, 16);
  const inside = join(stateDir, 'tailscaled.sock');
  // Unix sockets have a short path limit (about 104 characters on macOS).
  const socket = platform === 'win32' ? `\\\\.\\pipe\\sara-tailscale-${hash}` : inside.length <= 100 ? inside : join(tmp, `sara-ts-${hash}.sock`);
  return { stateDir, record: join(dir, NODE_RECORD), socket };
}

/** tailscaled for her: userspace networking (no adapter, no administrator), her folder, her socket, any free port. */
export function daemonArgs(p: NodePaths, platform: string, windowsMode = true): string[] {
  return ['--tun=userspace-networking', `--statedir=${p.stateDir}`, `--socket=${p.socket}`, '--port=0', ...(platform === 'win32' && windowsMode ? ['--windows-mode=dev'] : [])];
}
/** Her sign-in: her machine name; her node never changes this computer's DNS. */
export const upArgs = (p: NodePaths, hostname: string, reauth = false): string[] => [`--socket=${p.socket}`, 'up', `--hostname=${hostname}`, '--accept-dns=false', ...(reauth ? ['--force-reauth'] : []), '--json'];
export const doorTarget = (port: number) => `http://127.0.0.1:${port}`;

export interface NodeStatus {
  answering: boolean;
  /** Running, NeedsLogin, Stopped, Starting, NoState, NeedsMachineAuth … */
  state: string | null;
  dnsName: string | null;
  authUrl: string | null;
  keyExpiry: string | null;
  magicDns: boolean | null;
  https: boolean | null;
  health: string[];
  phones: { total: number; online: number };
}
const NO_STATUS: NodeStatus = { answering: false, state: null, dnsName: null, authUrl: null, keyExpiry: null, magicDns: null, https: null, health: [], phones: { total: 0, online: 0 } };

/** Reads `tailscale status --json` (hers or the computer's): state, name, sign-in link, key expiry, DNS, HTTPS, phones. */
export function parseNodeStatus(json: string): NodeStatus {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return { ...NO_STATUS };
  }
  const self = (j.Self ?? {}) as Record<string, unknown>;
  const tailnet = (j.CurrentTailnet ?? null) as Record<string, unknown> | null;
  const peers = Object.values((j.Peer ?? {}) as Record<string, Record<string, unknown>>);
  const phones = peers.filter((p) => /^(android|ios)$/i.test(String(p.OS ?? '')));
  const state = typeof j.BackendState === 'string' ? j.BackendState : null;
  const dns = typeof self.DNSName === 'string' ? self.DNSName.replace(/\.$/, '') : '';
  return {
    answering: true,
    state,
    dnsName: dns || null,
    authUrl: typeof j.AuthURL === 'string' && /^https:\/\//.test(j.AuthURL) ? j.AuthURL : null,
    keyExpiry: typeof self.KeyExpiry === 'string' ? self.KeyExpiry : null,
    magicDns: tailnet && typeof tailnet.MagicDNSEnabled === 'boolean' ? tailnet.MagicDNSEnabled : null,
    https: state === 'Running' ? Array.isArray(j.CertDomains) && j.CertDomains.length > 0 : null,
    health: Array.isArray(j.Health) ? (j.Health as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 10) : [],
    phones: { total: phones.length, online: phones.filter((p) => p.Online === true).length },
  };
}

export type ProblemCode = 'NOT_INSTALLED' | 'NO_DAEMON' | 'DAEMON_DOWN' | 'NEEDS_LOGIN' | 'KEY_EXPIRED' | 'KEY_EXPIRING' | 'MAGICDNS_OFF' | 'HTTPS_OFF' | 'FIREWALL' | 'OFFLINE' | 'SERVE_OFF' | 'NEEDS_APPROVAL' | 'STOPPED';
export type FixId = 'install' | 'signin' | 'restart' | 'serve' | 'start';
export interface Problem {
  code: ProblemCode;
  /** What "Fix it" does here (none: the link or the words are the fix). */
  fix?: FixId;
  link?: string;
  /** KEY_EXPIRING / KEY_EXPIRED: when. */
  date?: string;
}

const DAY = 86_400_000;
/** The plain problems with a status, worst first (the web says each in plain words). */
export function problemsOf(st: NodeStatus, o: { now: number; signedInBefore?: boolean; serveOk?: boolean | null; approvalLink?: string | null } = { now: Date.now() }): Problem[] {
  const out: Problem[] = [];
  if (!st.answering) return [{ code: 'DAEMON_DOWN', fix: 'restart' }];
  const exp = st.keyExpiry ? Date.parse(st.keyExpiry) : NaN;
  const healthText = st.health.join(' \n ').toLowerCase();
  const expired = (Number.isFinite(exp) && exp <= o.now) || /key (has )?expired|node key.*expired/.test(healthText);
  if (st.state === 'NeedsLogin' || st.state === 'NoState' || st.state === 'NeedsMachineAuth') {
    out.push(expired || o.signedInBefore ? { code: 'KEY_EXPIRED', fix: 'signin', link: ADMIN_LINKS.machines, ...(Number.isFinite(exp) ? { date: new Date(exp).toISOString() } : {}) } : { code: 'NEEDS_LOGIN', fix: 'signin' });
    return out;
  }
  if (st.state === 'Stopped') return [{ code: 'STOPPED', fix: 'start' }];
  if (expired) out.push({ code: 'KEY_EXPIRED', fix: 'signin', link: ADMIN_LINKS.machines });
  else if (Number.isFinite(exp) && exp - o.now < 14 * DAY) out.push({ code: 'KEY_EXPIRING', fix: 'signin', link: ADMIN_LINKS.machines, date: new Date(exp).toISOString() });
  if (/coordination server|control server|login server|unable to connect to|not connected to/.test(healthText)) out.push({ code: 'OFFLINE' });
  if (st.magicDns === false) out.push({ code: 'MAGICDNS_OFF', link: ADMIN_LINKS.dns });
  if (st.state === 'Running' && st.https === false) out.push({ code: 'HTTPS_OFF', link: ADMIN_LINKS.dns });
  if (/firewall|udp.*block|blocked.*udp|no udp/.test(healthText)) out.push({ code: 'FIREWALL' });
  if (o.approvalLink) out.push({ code: 'NEEDS_APPROVAL', link: o.approvalLink, fix: 'serve' });
  else if (st.state === 'Running' && st.https !== false && o.serveOk === false) out.push({ code: 'SERVE_OFF', fix: 'serve' });
  return out;
}

export interface Checklist {
  /** 1. This computer (her device) is on your tailnet. */
  computer: boolean;
  /** 2. Your phone is on your tailnet (seen from her device). */
  phone: 'none' | 'offline' | 'online';
  /** 3. Her address, and whether it answered (null: not tried yet). */
  address: string | null;
  reached: boolean | null;
}

// ---------------------------------------------------------------- the manager

export interface NodeView {
  mode: 'system' | 'own';
  on: boolean;
  hostname: string;
  state: string | null;
  dnsName: string | null;
  /** Her address for your devices (https on the tailnet), once her serve is on. */
  address: string | null;
  authUrl: string | null;
  keyExpiry: string | null;
  problems: Problem[];
  checklist: Checklist;
  /** The programs are here (tailscale and tailscaled). */
  ready: { cli: boolean; daemon: boolean };
}

export interface ActResult {
  ok: boolean;
  code?: ProblemCode | 'OFF' | 'FAILED';
  /** A sign-in link to open (or scan on the phone). */
  authUrl?: string | null;
  link?: string;
  output?: string;
  did?: string[];
}

export class TailscaleNodes {
  deps: NodeDeps;
  readonly #daemons = new Map<string, Bg>();
  readonly #logins = new Map<string, Bg>();
  readonly #doors = new Map<string, Door>();
  readonly #addr = new Map<string, string>();
  readonly #approval = new Map<string, string>();
  readonly #serveTried = new Map<string, number>();
  readonly #reached = new Map<string, boolean>();
  #locks = new Map<string, Promise<unknown>>();
  #front: { request: (req: IncomingMessage, res: ServerResponse) => void; upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void } | undefined;

  constructor(deps: NodeDeps = defaultNodeDeps()) {
    this.deps = deps;
  }

  /** main.ts: where her door hands requests (the front server). */
  attach(front: { request: (req: IncomingMessage, res: ServerResponse) => void; upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void }): void {
    this.#front = front;
  }

  paths(o: NodeOwner): NodePaths {
    return nodePaths(o.dir, this.deps.platform, this.deps.tmp);
  }

  record(o: NodeOwner): NodeRecord {
    try {
      return JSON.parse(readFileSync(this.paths(o).record, 'utf8')) as NodeRecord;
    } catch {
      return {};
    }
  }
  #save(o: NodeOwner, patch: Partial<NodeRecord>): NodeRecord {
    const rec = { ...this.record(o), ...patch, at: new Date(this.deps.now()).toISOString() };
    try {
      writeFileSync(this.paths(o).record, `${JSON.stringify(rec, null, 1)}\n`, { mode: 0o600 });
    } catch {
      /* a read-only folder: it lasts until Sara restarts */
    }
    return rec;
  }

  /** One thing at a time per companion (two presses never start two nodes). */
  #one<T>(o: NodeOwner, f: () => Promise<T>): Promise<T> {
    const key = this.paths(o).stateDir;
    const prev = this.#locks.get(key) ?? Promise.resolve();
    const next = prev.then(f, f);
    this.#locks.set(key, next.catch(() => undefined));
    return next;
  }

  /** Her address, when her device serves her (the pairing QR uses it). */
  addressOf(dir: string): string | null {
    return this.#addr.get(join(dir, NODE_DIR)) ?? null;
  }

  /** Every command for her carries her own socket: it reaches her node only. */
  async #cmd(o: NodeOwner, args: string[], timeoutMs = 10_000): Promise<RunResult> {
    const cli = this.deps.cli();
    if (!cli) return { status: null, stdout: '', stderr: 'tailscale not found' };
    const sock = `--socket=${this.paths(o).socket}`;
    return this.deps.run(cli, args[0] === sock ? args : [sock, ...args], timeoutMs).catch((err: Error) => ({ status: null, stdout: '', stderr: err.message }));
  }

  async status(o: NodeOwner): Promise<NodeStatus> {
    const r = await this.#cmd(o, ['status', '--json'], 8000);
    return r.stdout.trim().startsWith('{') ? parseNodeStatus(r.stdout) : { ...NO_STATUS };
  }

  modeOf(o: NodeOwner, systemInstalled: boolean): 'system' | 'own' {
    const rec = this.record(o);
    return o.main && systemInstalled && !rec.own && !rec.on ? 'system' : 'own';
  }

  async #ensureDaemon(o: NodeOwner): Promise<NodeStatus | ActResult> {
    const p = this.paths(o);
    let st = await this.status(o);
    if (st.answering) return st;
    const file = this.deps.daemon();
    if (!file) return { ok: false, code: 'NO_DAEMON' };
    mkdirSync(p.stateDir, { recursive: true, mode: 0o700 });
    this.#daemons.get(p.stateDir)?.kill();
    let bg = this.deps.background(file, daemonArgs(p, this.deps.platform));
    this.#daemons.set(p.stateDir, bg);
    const until = this.deps.now() + this.deps.startWaitMs;
    for (;;) {
      await this.deps.sleep(300);
      st = await this.status(o);
      if (st.answering) return st;
      if (bg.exited()) {
        // An older tailscaled without --windows-mode: once more without it.
        if (this.deps.platform === 'win32' && /windows-mode/.test(bg.output()) && /not defined|unknown flag/i.test(bg.output())) {
          bg = this.deps.background(file, daemonArgs(p, this.deps.platform, false));
          this.#daemons.set(p.stateDir, bg);
          continue;
        }
        return { ok: false, code: 'DAEMON_DOWN', output: bg.output().trim().slice(-800) };
      }
      if (this.deps.now() >= until) return { ok: false, code: 'DAEMON_DOWN', output: bg.output().trim().slice(-800) };
    }
  }

  async #ensureDoor(o: NodeOwner): Promise<Door> {
    const key = this.paths(o).stateDir;
    const have = this.#doors.get(key);
    if (have) return have;
    const onRequest = (req: IncomingMessage, res: ServerResponse) => {
      (req as unknown as Record<symbol, string>)[DOOR_COMPANION] = o.id;
      aliasHeaders(req); // T128: first, so an x-noetrel-companion can't override her door below
      req.headers['x-sara-companion'] = o.id;
      if (this.#front) return this.#front.request(req, res);
      res.statusCode = 503;
      res.end();
    };
    const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      (req as unknown as Record<symbol, string>)[DOOR_COMPANION] = o.id;
      aliasHeaders(req);
      req.headers['x-sara-companion'] = o.id;
      if (this.#front) return this.#front.upgrade(req, socket, head);
      (socket as Socket).destroy();
    };
    const want = Number(this.record(o).doorPort) || 0;
    const door = await this.deps.listen(onRequest, onUpgrade, want).catch(() => this.deps.listen(onRequest, onUpgrade, 0));
    this.#doors.set(key, door);
    if (door.port !== want) this.#save(o, { doorPort: door.port });
    return door;
  }

  /** Her serve: https on her own name (443) to her door. Her node only, so a reset is safe. */
  async #serve(o: NodeOwner, st: NodeStatus): Promise<ActResult> {
    const key = this.paths(o).stateDir;
    if (!st.dnsName) return { ok: false, code: 'FAILED' };
    const door = await this.#ensureDoor(o);
    const target = doorTarget(door.port);
    const cur = await this.#cmd(o, ['serve', 'status', '--json'], 8000);
    const json = cur.stdout.trim().startsWith('{') ? cur.stdout : '';
    const pick = pickServePort(json, st.dnsName, target);
    if (!(pick.ours && pick.port === 443)) {
      if (json && json.trim() !== '{}') await this.#cmd(o, ['serve', 'reset'], 15_000);
      const r = await this.#cmd(o, ['serve', '--bg', '--https=443', target], 30_000);
      const output = `${r.stdout}${r.stderr}`.trim().slice(0, 1200);
      const link = /https:\/\/login\.tailscale\.com\/\S+/.exec(output)?.[0];
      if (r.status !== 0) {
        if (link) {
          this.#approval.set(key, link);
          return { ok: false, code: 'NEEDS_APPROVAL', link, output };
        }
        if (/https|certificate|cert/i.test(output)) return { ok: false, code: 'HTTPS_OFF', link: ADMIN_LINKS.dns, output };
        return { ok: false, code: 'FAILED', output };
      }
    }
    this.#approval.delete(key);
    this.#addr.set(key, `https://${st.dnsName}`);
    return { ok: true };
  }

  async #waitLink(o: NodeOwner, bg: Bg, reauth: boolean): Promise<string | null> {
    const until = this.deps.now() + this.deps.linkWaitMs;
    for (;;) {
      const fromOut = /https:\/\/login\.tailscale\.com\/[^\s"']+/.exec(bg.output())?.[0];
      if (fromOut) return fromOut;
      const st = await this.status(o);
      if (st.authUrl) return st.authUrl;
      if ((st.state === 'Running' && !reauth) || bg.exited() || this.deps.now() >= until) return null;
      await this.deps.sleep(500);
    }
  }

  async #login(o: NodeOwner, reauth: boolean): Promise<ActResult> {
    const p = this.paths(o);
    const cli = this.deps.cli();
    if (!cli) return { ok: false, code: 'NOT_INSTALLED' };
    this.#logins.get(p.stateDir)?.kill();
    const hostname = this.record(o).hostname || machineName(o.name, o.id);
    // `up` waits until the sign-in is done; it stays in the background meanwhile.
    const bg = this.deps.background(cli, upArgs(p, hostname, reauth));
    this.#logins.set(p.stateDir, bg);
    const link = await this.#waitLink(o, bg, reauth);
    const st = await this.status(o);
    if (st.state === 'Running' && !link) {
      this.#save(o, { signedInAt: new Date(this.deps.now()).toISOString() });
      const s = await this.#serve(o, st);
      return { ...s, ok: s.ok, authUrl: null };
    }
    if (!link) return { ok: false, code: 'FAILED', output: bg.output().trim().slice(-800) };
    return { ok: true, code: 'NEEDS_LOGIN', authUrl: link };
  }

  /** "Give her her own device": starts her node and her door; a sign-in link when she isn't signed in yet. */
  turnOn(o: NodeOwner): Promise<ActResult> {
    return this.#one(o, async () => {
      if (!this.deps.cli()) return { ok: false, code: 'NOT_INSTALLED' };
      if (!this.deps.daemon()) return { ok: false, code: 'NO_DAEMON' };
      const rec = this.#save(o, { on: true, own: true, hostname: this.record(o).hostname || machineName(o.name, o.id) });
      const d = await this.#ensureDaemon(o);
      if ('ok' in d) return d;
      await this.#ensureDoor(o);
      if (d.state === 'Running') {
        if (!rec.signedInAt) this.#save(o, { signedInAt: new Date(this.deps.now()).toISOString() });
        return this.#serve(o, d);
      }
      return this.#login(o, false);
    });
  }

  /** Sign her in again (a new link): her key ran out, or another account. */
  signIn(o: NodeOwner): Promise<ActResult> {
    return this.#one(o, async () => {
      if (!this.record(o).on) return { ok: false, code: 'OFF' };
      const d = await this.#ensureDaemon(o);
      if ('ok' in d) return d;
      await this.#ensureDoor(o);
      return this.#login(o, d.state === 'Running');
    });
  }

  /** Switches her device off (her sign-in is kept; Turn on brings it back). */
  turnOff(o: NodeOwner): Promise<ActResult> {
    return this.#one(o, async () => {
      this.#save(o, { on: false });
      await this.#stopOne(o);
      return { ok: true };
    });
  }

  /** Signs her device out and deletes its state (her folder's tailscale-node only). */
  forget(o: NodeOwner): Promise<ActResult> {
    return this.#one(o, async () => {
      const p = this.paths(o);
      if ((await this.status(o)).answering) await this.#cmd(o, ['logout'], 20_000);
      await this.#stopOne(o);
      rmSync(p.stateDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      rmSync(p.record, { force: true });
      return { ok: true };
    });
  }

  /** Stops her device without changing her record (a companion put aside keeps it as it was). */
  stop(o: NodeOwner): Promise<void> {
    return this.#one(o, () => this.#stopOne(o));
  }

  async #stopOne(o: NodeOwner): Promise<void> {
    const key = this.paths(o).stateDir;
    this.#logins.get(key)?.kill();
    this.#logins.delete(key);
    const ours = this.#daemons.get(key);
    // A tailscaled left from before Sara restarted is asked to stop through her own socket.
    if (!ours && (await this.status(o)).answering) await this.#cmd(o, ['down'], 15_000);
    ours?.kill();
    this.#daemons.delete(key);
    await this.#doors.get(key)?.close();
    this.#doors.delete(key);
    this.#addr.delete(key);
    this.#approval.delete(key);
    this.#reached.delete(key);
  }

  /** "Fix it": the common breakages, in order (her device only; the computer's Tailscale is never touched). */
  fix(o: NodeOwner): Promise<ActResult> {
    return this.#one(o, async () => {
      const did: string[] = [];
      if (!this.record(o).on) return { ok: false, code: 'OFF', did };
      let st = await this.status(o);
      if (!st.answering) {
        const d = await this.#ensureDaemon(o);
        if ('ok' in d) return { ...d, did: ['restart'] };
        did.push('restart');
        st = d;
      }
      await this.#ensureDoor(o);
      if (st.state === 'Stopped') {
        const r = await this.#login(o, false);
        return { ...r, did: [...did, 'start'] };
      }
      if (st.state !== 'Running') {
        const r = await this.#login(o, false);
        return { ...r, did: [...did, 'signin'] };
      }
      const s = await this.#serve(o, st);
      did.push('serve');
      return { ...s, did };
    });
  }

  /** Her device as the Tailscale page shows it. `check` also asks her address (step 3). */
  async view(o: NodeOwner, x: { systemInstalled: boolean; check?: boolean }): Promise<NodeView> {
    const rec = this.record(o);
    const key = this.paths(o).stateDir;
    const hostname = rec.hostname || machineName(o.name, o.id);
    const ready = { cli: Boolean(this.deps.cli()), daemon: Boolean(this.deps.daemon()) };
    const base: NodeView = { mode: this.modeOf(o, x.systemInstalled), on: Boolean(rec.on), hostname, state: null, dnsName: null, address: null, authUrl: null, keyExpiry: null, problems: [], checklist: { computer: false, phone: 'none', address: null, reached: null }, ready };
    if (!ready.cli) return { ...base, problems: [{ code: 'NOT_INSTALLED', fix: 'install' }] };
    if (base.mode === 'system') return base;
    if (!ready.daemon) return { ...base, problems: [{ code: 'NO_DAEMON' }] };
    if (!rec.on) return base;
    const st = await this.status(o);
    let serveOk: boolean | null = null;
    if (st.state === 'Running') {
      if (!rec.signedInAt) this.#save(o, { signedInAt: new Date(this.deps.now()).toISOString() });
      // She signed in since: her serve comes on by itself (tried at most every 30 s).
      const last = this.#serveTried.get(key) ?? 0;
      if (!this.#addr.get(key) && this.deps.now() - last > 30_000) {
        this.#serveTried.set(key, this.deps.now());
        await this.#one(o, () => this.#serve(o, st));
      }
      serveOk = Boolean(this.#addr.get(key));
    } else this.#addr.delete(key);
    const address = this.#addr.get(key) ?? null;
    if (x.check && address) {
      const c = await this.deps.check(address).catch(() => ({ ok: false }) as ReachCheck);
      this.#reached.set(key, c.ok);
    }
    const problems = problemsOf(st, { now: this.deps.now(), signedInBefore: Boolean(rec.signedInAt), serveOk, approvalLink: this.#approval.get(key) ?? null });
    return {
      ...base,
      state: st.answering ? st.state : null,
      dnsName: st.dnsName,
      address,
      authUrl: st.state === 'Running' ? null : st.authUrl,
      keyExpiry: st.keyExpiry,
      problems,
      checklist: { computer: st.state === 'Running', phone: st.phones.online ? 'online' : st.phones.total ? 'offline' : 'none', address, reached: address ? (this.#reached.get(key) ?? null) : null },
    };
  }

  /** Sara starts: every companion whose device is on gets it back (tailscaled keeps her sign-in). */
  async startAll(list: NodeOwner[]): Promise<void> {
    for (const o of list) {
      if (!this.record(o).on || !this.deps.cli() || !this.deps.daemon()) continue;
      await this.#one(o, async () => {
        const d = await this.#ensureDaemon(o);
        if ('ok' in d) return;
        await this.#ensureDoor(o);
        if (d.state === 'Running') await this.#serve(o, d);
      }).catch(() => undefined);
    }
  }

  /** Sara stops: her devices stop with her (their sign-in is kept). */
  async stopAll(): Promise<void> {
    for (const bg of [...this.#logins.values(), ...this.#daemons.values()]) bg.kill();
    this.#logins.clear();
    this.#daemons.clear();
    await Promise.all([...this.#doors.values()].map((d) => d.close().catch(() => undefined)));
    this.#doors.clear();
    this.#addr.clear();
  }

  /** After a Tailscale update: her devices start again on the new version. */
  async restartAll(list: NodeOwner[]): Promise<void> {
    for (const o of list) if (this.record(o).on) await this.#one(o, () => this.#stopOne(o));
    await this.startAll(list);
  }

  /** The companions whose device Sara runs right now (tests). */
  runningDirs(): string[] {
    return [...this.#daemons.keys()];
  }
}

/** The one manager of this Sara (the routes, main.ts and the pairing QR use it). */
export const tailnodes = new TailscaleNodes();

/** Tests: fake programs and doors. Pass {} to go back to the real ones. */
export function setNodeDeps(d: Partial<NodeDeps>): void {
  tailnodes.deps = { ...defaultNodeDeps(), ...d };
}

/** Is there a folder of her own device (any state)? */
export const hasNodeState = (dir: string): boolean => existsSync(join(dir, NODE_DIR));
