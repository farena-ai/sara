// Phase 87 (computer use, CU1; docs/design/COMPUTER_USE.md §2–§3): Sara's hands on your computer.
// The brain stays here; the hands live in the paired desktop app (or the reference hands in
// src/hands-ref.ts). A hands device opens its own WebSocket to /api/hands with a `hands` token and
// then only runs small typed operations ("ops") the server asks for, enforcing its own limits
// whatever the server says. This file is the server side of that channel: the connected devices,
// requests with deadlines and cancel, the pictures that come back, the live-view frames (memory
// only, never stored), events for the chat, one computer task per device at a time, and the
// per-task budget of computer actions.
//
// Protocol version 1 (text frames are JSON; binary frames carry pictures):
//   device → server  {t:'hello', v:1, app, os, screens, browser, perms, optIn, approvalsHere, logins, busy, localOnly, ops}
//   server → device  {t:'req', id, op, args, runId, deadlineMs}
//   device → server  {t:'res', id, ok:true, result} | {t:'res', id, ok:false, error:{code, message}}
//   server → device  {t:'cancel', id} | {t:'cancel', all:true}
//   device → server  {t:'ev', kind, ...}   (stopped by:'user' ends the task at once)
//   device → server  binary: 4-byte big-endian header length, JSON header {id | frame, kind, mime, w, h, viewId}, bytes
// Phase 88 (CU2) adds, all optional for older devices:
//   server → device  req.what: one plain line for the device's "Sara is working" badge
//   device → server  hello.takeover 'pause' | 'keep', hello.hotkey, hello.paused, hello.renew
//   device → server  {t:'ev', kind:'takeover' | 'resumed'}  (the person took over / pressed Resume there)
//   device → server  {t:'renew'}  →  server → device {t:'token', token, expiresAt}  (a fresh hands token)
// Phase 89 (CU3) adds the dev tunnel (src/tunnel.ts): req c.tunnel / c.untunnel, {t:'s', ev, sid}
// stream control both ways, and binary stream frames both ways (header {s: sid}, then bytes).
// Phase 90 (CU4, §8): saved logins that live only on the computer (src/hands-logins.ts):
//   device → server  hello.logins [{name, sites}] (names and sites only, never a username or password),
//                    hello.vault {kind: 'dpapi' | 'keychain' | 'test', verify} (Windows Hello / Touch ID first)
//   server → device  req b.login {name, submit?} → {outcome: 'filled' | 'not_found' | 'site_mismatch'}
//                    req b.saveLogin {name?} → the device's own consent window → {outcome: 'saved' | 'cancelled', name, sites}
//                    req b.logins → {logins: [{name, sites, created, lastUsed}]}; req b.forgetLogin {name | all} → {removed}
//                    req b.yourTurn {what} → "Your turn" on the device until the person presses Continue → {continued}
//   device → server  {t:'ev', kind:'logins', logins} (saved or removed there, e.g. in the app's Settings)
// Phase 91 (CU4b, src/hands-managers.ts): the owner's own password managers, used only on the computer:
//   device → server  hello.managers [{id, name, installed, on, state: off | missing | locked | unlocked}],
//                    hello.relockMinutes ("lock again after … idle minutes"); never an entry or a session
//   server → device  req b.login {name, managers: true} → also {outcome: 'locked', managers: [names]} and
//                    {outcome: 'filled', source: 'saved' | 'bitwarden' | '1password' | 'keepassxc'}
//                    req b.unlock {managers, site} → the manager's OWN prompt on the computer, the person
//                    unlocks it (or closes it) → {unlocked, manager}; up to 10 minutes
//                    req b.relock → every manager there locks again → {locked: [ids]}  (after the task)
//   device → server  {t:'ev', kind:'managers', managers, relockMinutes} (locked, unlocked, turned on or off there)
// A {t:'cancel', all:true} (Stop) and Stop on the computer lock them again too.
// Phase 92 (CU5, src/hands-desktop.ts): desktop LOOK, only on a computer whose "The whole screen"
// switch is on (hello.optIn.desktop); never input (CU6):
//   device → server  hello.perms {capture, ax} (Mac: Screen Recording / Accessibility granted), hello.screens
//   server → device  req d.screens → {screens}; req d.windows → {windows: [{id, title, app, bounds, …} | {hidden: kind}]}
//                    req d.shot {window | screen | area, maxEdge, marks} → binary picture (kind 'shot') + {viewId, w, h, scale, items?}
//                    req d.elements {window?, viewId?, limit} → {window, items: [{ref, role, name, value | secret, box}], total}
//   Blocked windows are black in pictures and absent from lists; Sara's own windows never appear;
//   secure fields are boxed out and never give a value: all on the device, before anything is sent.
import { HandsFree } from './handsfree.ts';
import { randomUUID } from 'node:crypto';
import type { EventHub } from './events.ts';
import { CU5_OPS, CU6_OPS, DESKTOP_INPUT_OPS, TAB_OPS, TAB_SWITCH_OPS } from './hands-desktop.ts';
import { fileRootsOf, FILE_SCOPES, type FileScope } from './hands-files.ts';
import { FILE_OPS, FILE_OPS_SET } from './hands-files.ts';
import { RUN_OPS, RUN_OPS_SET } from './hands-run.ts';
import { CU7_OPS } from './hands-checkup.ts';
import { managerViews, relockMinutes, type ManagerView } from './hands-managers.ts';
import { Tunnels } from './tunnel.ts';
import type { WsConnection } from './ws.ts';
import { en, enf } from './i18n.ts';
import { BRAND } from './identity.ts';

export const HANDS_PROTOCOL = 1;
/** CU1's command set: look, read, navigate, pictures and logs. */
export const CU1_OPS = ['b.start', 'b.tabs', 'b.open', 'b.navigate', 'b.snapshot', 'b.read', 'b.screenshot', 'b.logs', 'b.request', 'b.close', 'c.ping'] as const;
/** Phase 88 (CU2): acting in the Sara browser (b.find only says what a target is, for the approval card). */
export const CU2_OPS = ['b.find', 'b.click', 'b.type', 'b.select', 'b.keys', 'b.scroll', 'b.upload', 'b.downloads'] as const;
/** Phase 89 (CU3): the dev tunnel (a loopback listener on the computer, streams over this connection). */
export const CU3_OPS = ['c.tunnel', 'c.untunnel'] as const;
/** Phase 90 (CU4): saved logins filled on the device, its consent window, and the sign-in pause (§8.1). */
export const CU4_OPS = ['b.login', 'b.saveLogin', 'b.logins', 'b.forgetLogin', 'b.yourTurn'] as const;
/** Phase 91 (CU4b): the owner's password managers: the person unlocks one in its own prompt; Sara locks them again. */
export const CU4B_OPS = ['b.unlock', 'b.relock'] as const;
export { CU5_OPS, CU7_OPS, FILE_OPS, RUN_OPS, TAB_OPS, TAB_SWITCH_OPS };
/** CU6: typed browser and desktop operations; no scripts or password-reading operation. */
export const HANDS_OPS = [...CU1_OPS, ...CU2_OPS, ...CU3_OPS, ...CU4_OPS, ...CU4B_OPS, ...CU5_OPS, ...CU6_OPS, ...CU7_OPS, 'c.endTask', ...TAB_OPS, ...FILE_OPS, ...RUN_OPS, ...TAB_SWITCH_OPS] as const;
/** Phase 92: the desktop ops (need "The whole screen" on that computer). */
export const DESKTOP_OPS: ReadonlySet<string> = new Set([...CU5_OPS, ...CU6_OPS, ...CU7_OPS, ...TAB_OPS, ...TAB_SWITCH_OPS]);
/** Ops that wait for the person at the computer (the consent window, "Your turn", a manager's unlock prompt): up to 10 minutes. */
// d.tabswitch waits for the person's approval on that computer like the other desktop actions.
export const WAITING_OPS: ReadonlySet<string> = new Set(['b.saveLogin', 'b.yourTurn', 'b.unlock', ...CU6_OPS, 'd.tabswitch', 's.apply', ...RUN_OPS]);
export const WAITING_DEADLINE_MS = 10 * 60_000;
/** Ops only the server itself sends (never from the owner's "try one op" route): the tunnel checks port ownership first. */
export const SERVER_ONLY_OPS: ReadonlySet<string> = new Set([...CU3_OPS, 'c.endTask', ...RUN_OPS]);
export type HandsOp = (typeof HANDS_OPS)[number];
/** Ops that act (they count against the device's input rate limit and stop on takeover). */
export const ACTING_OPS: ReadonlySet<string> = new Set(['b.click', 'b.type', 'b.select', 'b.keys', 'b.scroll', 'b.upload', 'b.login', ...DESKTOP_INPUT_OPS, 's.apply', ...RUN_OPS]);
export const HANDS_ERROR_CODES = ['denied_local', 'blocked_window', 'takeover', 'stopped', 'stale_view', 'not_found', 'timeout', 'perm_missing', 'rate_limited', 'unsupported'] as const;
/** Default deadline of an op (b.open waits for a whole page). */
export const DEFAULT_DEADLINE_MS = 30_000;
export const OPEN_DEADLINE_MS = 60_000;
/** Live-view frames kept per device (memory only). */
const FRAMES_KEPT = 4;
/** §7.3/§6.4: a computer task's budget (actions and minutes) before she summarizes and stops. */
export const COMPUTER_BUDGET = { steps: 60, minutes: 15 };
/**
 * A computer's connection reached Sara as a plain request: the web server in front of her (a reverse
 * proxy: Apache, nginx, a tunnel) didn't pass the WebSocket upgrade for /api/hands. The app shows this,
 * and pc_devices and the Computer use page say it, so it is never a silent "connecting…".
 */
export const PROXY_BLOCKED_MESSAGE =
  `The web server in front of this ${BRAND} server (a reverse proxy such as Apache or nginx) did not pass the computer\u2019s connection (a WebSocket to /api/hands), so the computer can\u2019t connect. Whoever runs the server turns on WebSocket forwarding for all of ${BRAND} (Apache 2.4.47 or newer: add upgrade=websocket to the ProxyPass "/" line; nginx: the Upgrade and Connection headers), then the app connects by itself. See docs/INSTALL.md (Behind a proxy).`;
/** How long a blocked attempt is shown after the last one (the app tries again every 30 seconds). */
export const BLOCKED_SHOWN_MS = 15 * 60_000;

export class HandsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HandsError';
    this.code = code;
  }
}

export interface HandsHello {
  v: number;
  app: string;
  os?: string;
  /** The computer's name as the device reports it ("Alex's laptop"). */
  computer?: string;
  screens?: { id: string; w: number; h: number; scale: number; primary: boolean }[];
  browser?: { found: boolean; kind?: string; name?: string };
  perms?: { capture?: boolean; input?: boolean; ax?: boolean };
  /** 3.4.x: files = "Files" on that computer (read Desktop, Documents and Downloads; off by default; older apps never send it). */
  /** N5: `tabs` only from the Mac app ("Let Sara see my tabs": AppleScript reads the browsers' tabs); absent means no separate switch. */
  optIn: { browser: boolean; desktop: boolean; files?: boolean; run?: boolean; tabs?: boolean };
  /** 3.5 (PC tools): simple read-only commands run there without asking (the owner's choice there). */
  runReadOnly?: boolean;
  /** 3.5.x: the NAMES of the places "Files" may read there ("desktop", "Projects", "home", "drive C"; never paths) and the owner's choice. Older apps: the three folders. */
  fileRoots?: string[];
  fileScope?: FileScope;
  /** Desktop approval cards are answered on the computer, never in the phone/web chat. */
  approvalsHere?: boolean;
  /** N4: its desktop card shows a form fill's whole review list (d.type with its review list), always asked. */
  reviewCards?: boolean;
  /** Phase 93: the person's separate walk-away choice on this computer. */
  walkAway?: boolean;
  /** Phase 90: the saved logins there, names and sites only. */
  logins?: HandsLoginView[];
  /** Phase 90: where they are kept, and whether Windows Hello / Touch ID is asked before each use. */
  vault?: { kind: string; verify: boolean };
  busy?: boolean;
  /** "Screenshots only to models on this computer" (§7.6): pictures never go to a cloud model. */
  localOnly?: boolean;
  /** The ops this device runs (its own allowlist). */
  ops?: string[];
  /** Phase 88: "When you move the mouse" on that computer: pause Sara (default) or let her keep control. */
  takeover?: 'pause' | 'keep';
  /** Phase 88: the stop shortcut there ("Ctrl+Alt+Esc"), for the page to show. */
  hotkey?: string;
  /** Phase 88: paused there because the person took over. */
  paused?: boolean;
  /** Phase 88: the device can take a fresh token over this connection. */
  renew?: boolean;
  /** Phase 91: the password managers there (names, on/off, locked/unlocked; never an entry). */
  managers?: ManagerView[];
  /** Phase 91: "lock again after … idle minutes" there. */
  relockMinutes?: number;
}

/** Phase 90: what the server knows of a saved login on a computer. */
export interface HandsLoginView {
  name: string;
  sites: string[];
}

/** Names and sites only, whatever a device sends (a string is a name with no site: older devices). */
export function loginViews(raw: unknown): HandsLoginView[] {
  if (!Array.isArray(raw)) return [];
  const out: HandsLoginView[] = [];
  for (const x of raw.slice(0, 100)) {
    if (typeof x === 'string') {
      if (plain(x, 60)) out.push({ name: plain(x, 60), sites: [] });
      continue;
    }
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const name = plain(o.name, 60).trim();
    if (!name) continue;
    const sites = Array.isArray(o.sites) ? (o.sites as unknown[]).slice(0, 10).map((s) => plain(s, 200)).filter((s) => /^https?:\/\/[^\s/]+$/i.test(s)) : [];
    out.push({ name, sites });
  }
  return out;
}

export interface HandsImage {
  kind: string;
  mime: string;
  data: Buffer;
  w?: number;
  h?: number;
  viewId?: string;
}

export interface HandsReply {
  result: Record<string, unknown>;
  images: HandsImage[];
}

export interface HandsFrame {
  n: number;
  at: string;
  mime: string;
  data: Buffer;
  w?: number;
  h?: number;
}

export interface HandsDeviceView {
  id: string;
  label: string;
  connected: boolean;
  app?: string;
  os?: string;
  computer?: string;
  browser?: HandsHello['browser'];
  optIn?: HandsHello['optIn'];
  runReadOnly?: boolean;
  /** 3.5.x: the names of the places "Files" may read there. */
  fileRoots?: string[];
  fileScope?: FileScope;
  localOnly?: boolean;
  ops?: string[];
  connectedAt?: string;
  lastSeen?: string;
  /** A conversation is using this computer right now. */
  busy: boolean;
  frames: number;
  takeover?: 'pause' | 'keep';
  hotkey?: string;
  paused?: boolean;
  /** Phase 90: saved logins there (names and sites only) and whether it asks Windows Hello / Touch ID first. */
  logins?: HandsLoginView[];
  vault?: { kind: string; verify: boolean };
  /** Phase 91: the password managers there and when they lock again. */
  managers?: ManagerView[];
  relockMinutes?: number;
  /** Phase 92: what the computer may do for desktop look (Mac: Screen Recording, Accessibility). */
  perms?: HandsHello['perms'];
  approvalsHere?: boolean;
  /** N4: the app shows a form fill's review list on its card. */
  reviewCards?: boolean;
  walkAway?: boolean;
  screens?: number;
  /** Not connected because the web server in front of Sara blocks the connection (the last attempt). */
  blocked?: { why: 'proxy'; at: string };
}

interface Pending {
  id: string;
  deviceId: string;
  op: string;
  images: HandsImage[];
  promise: Promise<HandsReply>;
  resolve: (r: HandsReply) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  off: () => void;
}

interface Device {
  id: string;
  label: string;
  ws?: WsConnection;
  hello?: HandsHello;
  connectedAt?: string;
  lastSeen?: string;
  frames: HandsFrame[];
  frameN: number;
  lease?: { conversationId: string; until: number };
  heartbeat?: NodeJS.Timeout;
  helloWaiters: (() => void)[];
  /** Phase 88: makes a fresh token for this device (set by the upgrade route). */
  renew?: () => { token: string; expiresAt: string } | undefined;
  lastRenew?: number;
  /** The last attempt that a proxy turned into a plain request (cleared when it connects). */
  blocked?: { why: 'proxy'; at: string };
}

/** Splits a binary frame into its JSON header and the picture bytes (undefined when malformed). */
export function parseBinary(buf: Buffer): { header: Record<string, unknown>; data: Buffer } | undefined {
  if (buf.length < 4) return undefined;
  const n = buf.readUInt32BE(0);
  if (n <= 0 || n > 4096 || buf.length < 4 + n) return undefined;
  try {
    const header = JSON.parse(buf.subarray(4, 4 + n).toString('utf8')) as Record<string, unknown>;
    return header && typeof header === 'object' ? { header, data: Buffer.from(buf.subarray(4 + n)) } : undefined;
  } catch {
    return undefined;
  }
}

/** Builds a binary frame (used by the reference hands and tests). */
export function packBinary(header: Record<string, unknown>, data: Buffer): Buffer {
  const h = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(h.length, 0);
  return Buffer.concat([len, h, data]);
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png']);
const plain = (s: unknown, n = 300) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);

/** The server's side of every hands device of one person (one hub per space). */
export class HandsHub {
  readonly #devices = new Map<string, Device>();
  readonly #pending = new Map<string, Pending>();
  readonly #frameWaiters = new Set<() => void>();
  /** Where the chat hears about live frames, stops and devices coming and going. */
  events?: EventHub;
  /** Computer use may run in this space (the owner: always; a member: the owner's switch). */
  allowed: () => boolean;
  /** The hands devices signed in here (from the device list), connected or not. */
  known: () => { id: string; label: string; lastSeen?: string }[];
  heartbeatMs = 20_000;
  leaseMs = 2 * 60_000;
  budget = { ...COMPUTER_BUDGET };
  readonly #desktopUse = new Map<string, Set<string>>();
  desktopUsed(conversationId: string, deviceId: string): void {
    let set = this.#desktopUse.get(conversationId);
    if (!set) this.#desktopUse.set(conversationId, (set = new Set()));
    set.add(deviceId);
  }
  readonly #tasks = new Map<string, { steps: number; startedAt: number }>();
  /** Phase 89: the dev tunnels to this person's computers (src/tunnel.ts). */
  readonly tunnels: Tunnels;
  /** HANDSFREE: "Let her finish this task" per conversation (src/handsfree.ts). */
  readonly handsFree = new HandsFree();

  constructor(opts: { events?: EventHub; allowed?: () => boolean; known?: () => { id: string; label: string; lastSeen?: string }[]; tunnels?: ConstructorParameters<typeof Tunnels>[1] } = {}) {
    if (opts.events) this.events = opts.events;
    this.allowed = opts.allowed ?? (() => true);
    this.known = opts.known ?? (() => []);
    this.handsFree.onStart = (st) => this.#publish({ deviceId: '', conversationId: st.conversationId, handsFree: true, until: new Date(st.until).toISOString() });
    // HANDSFREE: when a stretch ends, every computer drops its one hands-free grant at once.
    this.handsFree.onEnd = (st) => {
      for (const d of this.#devices.values()) if (d.ws && d.hello?.ops?.includes('c.endTask')) void this.request(d.id, 'c.endTask', { endHandsFree: st.task }, { deadlineMs: 30_000 }).catch(() => {});
      this.#publish({ deviceId: '', conversationId: st.conversationId, handsFree: false, ...(st.ended ? { why: st.ended.why } : {}) });
    };
    this.tunnels = new Tunnels(
      {
        connected: (id) => this.connected(id),
        ops: (id) => this.hello(id)?.ops,
        request: (id, op, args, o) => this.request(id, op, args, o),
        send: (id, data) => {
          const ws = this.#devices.get(id)?.ws;
          if (!ws?.open) return false;
          ws.send(data);
          return true;
        },
        buffered: (id) => this.#devices.get(id)?.ws?.buffered ?? 0,
        publish: (ev) => this.#publish(ev),
      },
      opts.tunnels,
    );
  }

  #device(id: string, label = ''): Device {
    let d = this.#devices.get(id);
    if (!d) {
      d = { id, label, frames: [], frameN: 0, helloWaiters: [] };
      this.#devices.set(id, d);
    }
    if (label) d.label = label;
    return d;
  }

  #publish(ev: Record<string, unknown>): void {
    this.events?.publish({ type: 'computer', deviceId: String(ev.deviceId ?? ''), ...ev } as import('./events.ts').HubEvent);
  }

  /** A device connected (a second connection for the same device replaces the first). */
  attach(id: string, label: string, ws: WsConnection, opts: { renew?: () => { token: string; expiresAt: string } | undefined } = {}): void {
    const d = this.#device(id, label);
    if (opts.renew) d.renew = opts.renew;
    const old = d.ws;
    if (old && old !== ws) {
      this.#dropConnection(d, 'replaced by a new connection');
      try {
        old.close(4000, 'replaced');
      } catch {
        /* gone */
      }
    }
    d.ws = ws;
    d.hello = undefined;
    d.blocked = undefined;
    d.connectedAt = new Date().toISOString();
    d.lastSeen = d.connectedAt;
    ws.onMessage = (data) => {
      if (d.ws !== ws) return;
      d.lastSeen = new Date().toISOString();
      if (typeof data === 'string') this.#text(d, data);
      else this.#binary(d, data);
    };
    ws.onClose = () => {
      if (d.ws !== ws) return;
      this.#dropConnection(d, 'The computer disconnected.');
      d.ws = undefined;
      this.#publish({ deviceId: id, state: 'offline' });
    };
    clearInterval(d.heartbeat);
    d.heartbeat = setInterval(() => {
      if (d.ws !== ws || !ws.open) return clearInterval(d.heartbeat);
      // No answer for three heartbeats: the connection is dead (the device reconnects by itself).
      if (ws.lastSeen !== undefined && Date.now() - ws.lastSeen > this.heartbeatMs * 3) return ws.close(4001, 'no heartbeat');
      ws.ping?.();
    }, this.heartbeatMs);
    d.heartbeat.unref?.();
  }

  /** A signed-in computer tried to connect but its WebSocket upgrade never arrived (a proxy in front of Sara). */
  noteBlocked(id: string, label: string): void {
    const d = this.#device(id, label);
    if (d.ws?.open) return;
    const first = !d.blocked;
    d.blocked = { why: 'proxy', at: new Date().toISOString() };
    if (first) this.#publish({ deviceId: id, state: 'blocked', why: 'proxy' });
  }

  #dropConnection(d: Device, why: string): void {
    clearInterval(d.heartbeat);
    // Phase 89: the dev tunnels there end with the connection (the device closes its listeners too).
    this.tunnels.closeDevice(d.id, 'the computer disconnected', false);
    for (const p of [...this.#pending.values()]) if (p.deviceId === d.id) this.#settle(p, new HandsError('offline', why));
  }

  #text(d: Device, raw: string): void {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      const optIn = (m.optIn ?? {}) as Record<string, unknown>;
      d.hello = {
        v: Number(m.v) || 0,
        app: plain(m.app, 80),
        ...(m.os ? { os: plain(m.os, 80) } : {}),
        ...(m.computer ? { computer: plain(m.computer, 80) } : {}),
        ...(Array.isArray(m.screens) ? { screens: (m.screens as HandsHello['screens'])!.slice(0, 8) } : {}),
        ...(m.browser && typeof m.browser === 'object' ? { browser: { found: Boolean((m.browser as Record<string, unknown>).found), ...((m.browser as Record<string, unknown>).kind ? { kind: plain((m.browser as Record<string, unknown>).kind, 20) } : {}), ...((m.browser as Record<string, unknown>).name ? { name: plain((m.browser as Record<string, unknown>).name, 60) } : {}) } } : {}),
        ...(m.perms && typeof m.perms === 'object' ? { perms: { capture: (m.perms as Record<string, unknown>).capture === true, input: (m.perms as Record<string, unknown>).input === true, ax: (m.perms as Record<string, unknown>).ax === true } } : {}),
        optIn: { browser: optIn.browser === true, desktop: optIn.desktop === true, ...(optIn.files === true ? { files: true } : {}), ...(optIn.run === true ? { run: true } : {}), ...(typeof optIn.tabs === 'boolean' ? { tabs: optIn.tabs } : {}) },
        ...(m.runReadOnly === true ? { runReadOnly: true } : {}),
        fileRoots: fileRootsOf(m.fileRoots),
        ...(FILE_SCOPES.includes(m.fileScope as FileScope) ? { fileScope: m.fileScope as FileScope } : {}),
        approvalsHere: m.approvalsHere === true,
        ...(m.reviewCards === true ? { reviewCards: true } : {}),
        walkAway: m.walkAway === true,
        logins: loginViews(m.logins),
        ...(m.vault && typeof m.vault === 'object' ? { vault: { kind: plain((m.vault as Record<string, unknown>).kind, 20), verify: (m.vault as Record<string, unknown>).verify === true } } : {}),
        busy: m.busy === true,
        localOnly: m.localOnly === true,
        ...(Array.isArray(m.ops) ? { ops: (m.ops as unknown[]).slice(0, 80).map((x) => plain(x, 40)) } : {}),
        ...(m.takeover === 'keep' || m.takeover === 'pause' ? { takeover: m.takeover } : {}),
        ...(m.hotkey ? { hotkey: plain(m.hotkey, 30) } : {}),
        paused: m.paused === true,
        renew: m.renew === true,
        managers: managerViews(m.managers),
        ...(m.relockMinutes !== undefined ? { relockMinutes: relockMinutes(m.relockMinutes) } : {}),
      };
      for (const w of d.helloWaiters.splice(0)) w();
      this.#publish({ deviceId: d.id, state: 'online' });
      return;
    }
    if (m.t === 'res') {
      const p = this.#pending.get(String(m.id ?? ''));
      if (!p || p.deviceId !== d.id) return;
      if (m.ok === true) this.#settle(p, undefined, { result: (m.result && typeof m.result === 'object' ? m.result : {}) as Record<string, unknown>, images: p.images });
      else {
        const e = (m.error ?? {}) as Record<string, unknown>;
        this.#settle(p, new HandsError(plain(e.code, 40) || 'error', plain(e.message, 600) || en('The computer refused that.')));
      }
      return;
    }
    if (m.t === 's') {
      // Phase 89: a dev tunnel stream's control message.
      this.tunnels.text(d.id, m);
      return;
    }
    if (m.t === 'renew') {
      // Phase 88: the app renews its own token before the 90 days end (at most once per 10 minutes).
      const now = Date.now();
      if (!d.renew || (d.lastRenew && now - d.lastRenew < 10 * 60_000)) return;
      d.lastRenew = now;
      const r = d.renew();
      if (r) d.ws?.send(JSON.stringify({ t: 'token', token: r.token, expiresAt: r.expiresAt }));
      return;
    }
    if (m.t === 'ev') {
      const kind = plain(m.kind, 30);
      if ((kind === 'takeover' || kind === 'resumed') && d.hello) {
        // Phase 88: the person moved the mouse or typed in the Sara browser (or pressed Resume there).
        d.hello.paused = kind === 'takeover';
        // HANDSFREE: the person typed or clicked there themselves: hands-free ends (the pause stays as before).
        if (kind === 'takeover' && d.lease) this.handsFree.stop(d.lease.conversationId, 'takeover');
        this.#publish({ deviceId: d.id, paused: d.hello.paused, ...(d.lease ? { conversationId: d.lease.conversationId } : {}) });
        return;
      }
      if (kind === 'run') {
        // 3.5 (PC tools): a command's live state and output there (masked there; the listener masks again).
        const p = this.#pending.get(String(m.id ?? ''));
        if (p && p.deviceId === d.id) for (const fn of this.#runListeners) fn(d.id, String(m.id), m);
        return;
      }
      if (kind === 'stopped') {
        // Stop on the computer (its button, tray or hotkey) ends the task at once.
        for (const p of [...this.#pending.values()]) if (p.deviceId === d.id) this.#settle(p, new HandsError('stopped', en('Stopped on the computer.')));
        const conv = d.lease?.conversationId;
        d.lease = undefined;
        // Stop ends her dev tunnels on that computer too.
        this.tunnels.closeDevice(d.id, 'stopped on the computer');
        if (conv) this.handsFree.stop(conv, 'you');
        this.#publish({ deviceId: d.id, stopped: true, by: m.by === 'user' ? 'user' : 'device', ...(conv ? { conversationId: conv } : {}) });
        if (conv && m.by === 'user') for (const fn of this.#stopListeners) fn(conv, d.id);
        return;
      }
      if (kind === 'logins' && d.hello) {
        // Phase 90: a login was saved or removed there (names and sites only).
        d.hello.logins = loginViews(m.logins);
        if (m.vault && typeof m.vault === 'object') d.hello.vault = { kind: plain((m.vault as Record<string, unknown>).kind, 20) || d.hello.vault?.kind || '', verify: (m.vault as Record<string, unknown>).verify === true };
        this.#publish({ deviceId: d.id, logins: d.hello.logins.length });
        return;
      }
      if (kind === 'managers' && d.hello) {
        // Phase 91: a manager was locked, unlocked, turned on or off there (names and states only).
        d.hello.managers = managerViews(m.managers);
        if (m.relockMinutes !== undefined) d.hello.relockMinutes = relockMinutes(m.relockMinutes);
        this.#publish({ deviceId: d.id, managers: d.hello.managers.map((x) => `${x.id}:${x.state}`).join(' ') });
        return;
      }
      if (kind === 'optin' && d.hello) {
        const o = (m.optIn ?? {}) as Record<string, unknown>;
        d.hello.optIn = { browser: o.browser === true, desktop: o.desktop === true, ...(o.files === true ? { files: true } : {}), ...(o.run === true ? { run: true } : {}), ...(typeof o.tabs === 'boolean' ? { tabs: o.tabs } : {}) };
        if (typeof m.runReadOnly === 'boolean') d.hello.runReadOnly = m.runReadOnly;
        if (Array.isArray(m.fileRoots)) d.hello.fileRoots = fileRootsOf(m.fileRoots);
        if (FILE_SCOPES.includes(m.fileScope as FileScope)) d.hello.fileScope = m.fileScope as FileScope;
        if (typeof m.localOnly === 'boolean') d.hello.localOnly = m.localOnly;
        if (typeof m.walkAway === 'boolean') d.hello.walkAway = m.walkAway;
        if (m.takeover === 'keep' || m.takeover === 'pause') d.hello.takeover = m.takeover;
        // Phase 92: the Mac's Screen Recording / Accessibility permission was granted or lost there.
        if (m.perms && typeof m.perms === 'object') {
          const p = m.perms as Record<string, unknown>;
          d.hello.perms = { capture: p.capture === true, input: p.input === true, ax: p.ax === true };
        }
      }
      this.#publish({ deviceId: d.id, ev: kind, ...(d.lease ? { conversationId: d.lease.conversationId } : {}) });
    }
  }

  readonly #runListeners = new Set<(deviceId: string, id: string, ev: Record<string, unknown>) => void>();
  /** 3.5 (PC tools): live c.run events (asking / running + output chunks) of a pending request. */
  onRun(fn: (deviceId: string, id: string, ev: Record<string, unknown>) => void): () => void {
    this.#runListeners.add(fn);
    return () => this.#runListeners.delete(fn);
  }

  readonly #stopListeners = new Set<(conversationId: string, deviceId: string) => void>();
  /** Each companion's server: a Stop pressed on the computer stops that conversation's running turn. */
  onStop(fn: (conversationId: string, deviceId: string) => void): () => void {
    this.#stopListeners.add(fn);
    return () => this.#stopListeners.delete(fn);
  }

  /** After sign-outs: computers no longer signed in lose their connection at once. */
  forgetMissing(): void {
    const ids = new Set(this.known().map((k) => k.id));
    for (const id of [...this.#devices.keys()]) if (!ids.has(id)) this.disconnect(id);
  }

  #binary(d: Device, buf: Buffer): void {
    const b = parseBinary(buf);
    if (!b) return;
    // Phase 89: bytes of a dev tunnel stream (from the Sara browser on that computer).
    if (b.header.s !== undefined) return this.tunnels.data(d.id, Number(b.header.s), b.data);
    const mime = String(b.header.mime ?? '');
    if (!IMAGE_MIMES.has(mime) || b.data.length > 8 * 1024 * 1024) return;
    const w = Number(b.header.w) || undefined;
    const h = Number(b.header.h) || undefined;
    if (b.header.frame !== undefined) {
      const f: HandsFrame = { n: ++d.frameN, at: new Date().toISOString(), mime, data: b.data, ...(w ? { w } : {}), ...(h ? { h } : {}) };
      d.frames.push(f);
      if (d.frames.length > FRAMES_KEPT) d.frames.splice(0, d.frames.length - FRAMES_KEPT);
      for (const fn of [...this.#frameWaiters]) fn();
      this.#publish({ deviceId: d.id, frame: f.n, ...(d.lease ? { conversationId: d.lease.conversationId } : {}) });
      return;
    }
    const p = this.#pending.get(String(b.header.id ?? ''));
    if (!p || p.deviceId !== d.id || p.images.length >= 4) return;
    p.images.push({ kind: plain(b.header.kind, 20) || 'shot', mime, data: b.data, ...(w ? { w } : {}), ...(h ? { h } : {}), ...(b.header.viewId ? { viewId: plain(b.header.viewId, 40) } : {}) });
  }

  #settle(p: Pending, err?: Error, ok?: HandsReply): void {
    if (!this.#pending.has(p.id)) return;
    this.#pending.delete(p.id);
    clearTimeout(p.timer);
    p.off();
    if (err) p.reject(err);
    else p.resolve(ok!);
  }

  /** Waits (a little) for a just-connected device's hello. */
  async #ready(d: Device, ms = 5000): Promise<void> {
    if (d.hello || !d.ws) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      d.helloWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  /**
   * Asks a device to run one op. Resolves with its result (and any pictures that came with it);
   * rejects with a HandsError (the device's own code, or offline / timeout / stopped).
   */
  async request(deviceId: string, op: string, args: Record<string, unknown> = {}, opts: { signal?: AbortSignal; deadlineMs?: number; runId?: number; id?: string; what?: string; who?: string } = {}): Promise<HandsReply> {
    const d = this.#devices.get(deviceId);
    if (!d?.ws?.open) throw new HandsError('offline', enf('That computer is not connected right now (the {brand} app is closed, asleep or offline).', {}));
    await this.#ready(d);
    if (!d.hello) throw new HandsError('offline', enf("That computer didn't say hello: update the {brand} app there.", {}));
    if (op.startsWith('b.') && !d.hello.optIn.browser) throw new HandsError('denied_local', en('"Let Sara use this computer" is off on that computer.'));
    // Phase 92: the whole screen is a second switch on the computer (off by default); the device refuses too.
    if (DESKTOP_OPS.has(op) && d.hello.ops?.includes(op) && !d.hello.optIn.desktop) throw new HandsError('denied_local', enf('"The whole screen" is off on that computer: only the owner can switch it on, in the {brand} app there.', {}));
    // 3.4.x: the owner's own files are a third switch there ("Files", off by default); the device refuses too.
    if (FILE_OPS_SET.has(op) && d.hello.ops?.includes(op) && d.hello.optIn.files !== true) throw new HandsError('denied_local', enf('"Files" is off on that computer: only the owner can switch it on, in the {brand} app there (Settings, Computer use).', {}));
    // 3.5: commands on that computer are a fourth switch there ("Let her run commands", off by default); the device refuses too.
    if (RUN_OPS_SET.has(op) && d.hello.ops?.includes(op) && d.hello.optIn.run !== true) throw new HandsError('denied_local', enf('"Let her run commands on this computer" is off on that computer: only the owner can switch it on, in the {brand} app there (Settings, Computer use).', {}));
    // Phase 88: paused there because the person took over: nothing acts until they press Resume there.
    if (d.hello.paused && ACTING_OPS.has(op)) throw new HandsError('takeover', enf('Paused: the owner took over the {brand} browser on that computer. Wait until they press Resume there.', {}));
    if (opts.signal?.aborted) throw new HandsError('stopped', en('Stopped.'));
    // A retried request with the same id gets the first answer (the device answers it once).
    if (opts.id && this.#pending.has(opts.id)) return this.#pending.get(opts.id)!.promise;
    const id = opts.id ?? randomUUID();
    const deadlineMs = Math.max(1000, Math.min(opts.deadlineMs ?? (op === 'b.open' ? OPEN_DEADLINE_MS : WAITING_OPS.has(op) ? WAITING_DEADLINE_MS : DEFAULT_DEADLINE_MS), WAITING_OPS.has(op) ? WAITING_DEADLINE_MS : 120_000));
    let resolve!: (r: HandsReply) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<HandsReply>((a, b) => {
      resolve = a;
      reject = b;
    });
    const onAbort = () => {
      this.#cancel(d, id);
      this.#settle(p, new HandsError('stopped', en('Stopped.')));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const p: Pending = {
      id,
      deviceId,
      op,
      images: [],
      promise,
      resolve,
      reject,
      timer: setTimeout(() => {
        this.#cancel(d, id);
        this.#settle(p, new HandsError('timeout', enf("The computer didn't finish {op} within {value} seconds.", { op, value: Math.round(deadlineMs / 1000) })));
      }, deadlineMs + 2000),
      off: () => opts.signal?.removeEventListener('abort', onAbort),
    };
    this.#pending.set(id, p);
    const what = opts.what ? plain(opts.what, 120) : '';
    // 3.4.x: who: the companion using the computer (the app's badge says "Fred is working").
    d.ws.send(JSON.stringify({ t: 'req', id, op, args, ...(opts.runId ? { runId: opts.runId } : {}), deadlineMs, ...(what ? { what } : {}), ...(opts.who ? { who: opts.who.replace(/[\u0000-\u001f]/g, ' ').slice(0, 40) } : {}) }));
    // Phase 88: the chat's "Sara is working" badge (what she is doing, on which computer).
    if (op !== 'c.ping') this.#publish({ deviceId, working: true, op, ...(what ? { what } : {}), ...(d.lease ? { conversationId: d.lease.conversationId } : {}) });
    return promise;
  }

  #cancel(d: Device, id?: string): void {
    try {
      d.ws?.send(JSON.stringify(id ? { t: 'cancel', id } : { t: 'cancel', all: true }));
    } catch {
      /* closed */
    }
  }

  /** Stop: everything running on that computer is cancelled (the turn's Stop, a budget, the web Stop). */
  cancelAll(deviceId: string): number {
    const d = this.#devices.get(deviceId);
    if (!d) return 0;
    this.#cancel(d);
    let n = 0;
    for (const p of [...this.#pending.values()]) {
      if (p.deviceId !== deviceId) continue;
      this.#settle(p, new HandsError('stopped', en('Stopped.')));
      n++;
    }
    d.lease = undefined;
    // Stop ends her dev tunnels on that computer too.
    this.tunnels.closeDevice(deviceId, 'stopped');
    return n;
  }

  /** Signing a device out (Devices, or a revoked token): its connection closes now. */
  disconnect(deviceId: string): void {
    const d = this.#devices.get(deviceId);
    if (!d) return;
    this.#dropConnection(d, 'This computer was signed out.');
    try {
      d.ws?.close(4003, 'signed out');
    } catch {
      /* gone */
    }
    d.ws = undefined;
    this.#devices.delete(deviceId);
  }

  connected(deviceId: string): boolean {
    return Boolean(this.#devices.get(deviceId)?.ws?.open);
  }

  hello(deviceId: string): HandsHello | undefined {
    return this.#devices.get(deviceId)?.hello;
  }

  /** Every hands device of this space: signed in (Devices) and/or connected now. */
  devices(): HandsDeviceView[] {
    const now = Date.now();
    const out = new Map<string, HandsDeviceView>();
    for (const k of this.known()) out.set(k.id, { id: k.id, label: k.label, connected: false, busy: false, frames: 0, ...(k.lastSeen ? { lastSeen: k.lastSeen } : {}) });
    for (const d of this.#devices.values()) {
      const h = d.hello;
      const prev = out.get(d.id);
      if (!prev && !d.ws) continue;
      const blocked = !d.ws?.open && d.blocked && now - Date.parse(d.blocked.at) < BLOCKED_SHOWN_MS ? d.blocked : undefined;
      out.set(d.id, {
        id: d.id,
        label: prev?.label || d.label,
        connected: Boolean(d.ws?.open),
        ...(h ? { app: h.app, ...(h.os ? { os: h.os } : {}), ...(h.computer ? { computer: h.computer } : {}), ...(h.browser ? { browser: h.browser } : {}), optIn: h.optIn, ...(h.runReadOnly ? { runReadOnly: true } : {}), ...(h.fileRoots ? { fileRoots: h.fileRoots } : {}), ...(h.fileScope ? { fileScope: h.fileScope } : {}), localOnly: h.localOnly === true, ...(h.ops ? { ops: h.ops } : {}) } : {}),
        ...(d.connectedAt ? { connectedAt: d.connectedAt } : {}),
        ...(d.lastSeen ? { lastSeen: d.lastSeen } : prev?.lastSeen ? { lastSeen: prev.lastSeen } : {}),
        busy: Boolean(d.lease && d.lease.until > now),
        frames: d.frameN,
        ...(h?.takeover ? { takeover: h.takeover } : {}),
        ...(h?.hotkey ? { hotkey: h.hotkey } : {}),
        ...(h?.paused ? { paused: true } : {}),
        ...(h ? { logins: h.logins ?? [] } : {}),
        ...(h?.vault ? { vault: h.vault } : {}),
        ...(h ? { managers: h.managers ?? [] } : {}),
        ...(h?.relockMinutes ? { relockMinutes: h.relockMinutes } : {}),
        ...(h?.perms ? { perms: h.perms } : {}),
        ...(h ? { approvalsHere: h.approvalsHere === true, walkAway: h.walkAway === true } : {}),
        ...(h?.reviewCards ? { reviewCards: true } : {}),
        ...(h?.screens ? { screens: h.screens.length } : {}),
        ...(blocked ? { blocked } : {}),
      });
    }
    return [...out.values()];
  }

  /** §7.7: one computer task per device. True when this conversation may use it now (and holds it). */
  claim(deviceId: string, conversationId: string): boolean {
    const d = this.#devices.get(deviceId);
    if (!d) return false;
    const now = Date.now();
    if (d.lease && d.lease.until > now && d.lease.conversationId !== conversationId) return false;
    d.lease = { conversationId, until: now + this.leaseMs };
    return true;
  }

  release(deviceId: string, conversationId: string): void {
    const d = this.#devices.get(deviceId);
    if (d?.lease?.conversationId === conversationId) d.lease = undefined;
  }

  /** The conversation using a computer now (for the live view), if any. */
  usedBy(deviceId: string): string | undefined {
    const d = this.#devices.get(deviceId);
    return d?.lease && d.lease.until > Date.now() ? d.lease.conversationId : undefined;
  }

  /** The newest live-view frame after `after` (memory only). */
  frame(deviceId: string, after = 0): HandsFrame | undefined {
    const f = this.#devices.get(deviceId)?.frames.at(-1);
    return f && f.n > after ? f : undefined;
  }

  /** Long-poll for a newer frame (resolves undefined after `ms`). */
  waitFrame(deviceId: string, after: number, ms: number, signal?: AbortSignal): Promise<HandsFrame | undefined> {
    const now = this.frame(deviceId, after);
    if (now || ms <= 0) return Promise.resolve(now);
    return new Promise((resolve) => {
      const done = () => {
        const f = this.frame(deviceId, after);
        if (!f) return;
        finish(f);
      };
      const finish = (f: HandsFrame | undefined) => {
        clearTimeout(t);
        this.#frameWaiters.delete(done);
        signal?.removeEventListener('abort', onAbort);
        resolve(f);
      };
      const onAbort = () => finish(undefined);
      const t = setTimeout(() => finish(undefined), ms);
      this.#frameWaiters.add(done);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * §6.4: one more computer action in a task (a turn: its conversation + the owner's message it
   * answers). Throws once the task used its actions or minutes: she summarizes and stops.
   */
  spend(task: string): { steps: number; minutes: number } {
    const now = Date.now();
    for (const [k, v] of this.#tasks) if (now - v.startedAt > 6 * 3600_000) this.#tasks.delete(k);
    let t = this.#tasks.get(task);
    if (!t) {
      t = { steps: 0, startedAt: now };
      this.#tasks.set(task, t);
    }
    const minutes = (now - t.startedAt) / 60_000;
    if (t.steps >= this.budget.steps || minutes >= this.budget.minutes) {
      throw new HandsError('budget', `This task has used its computer budget (${this.budget.steps} actions or ${this.budget.minutes} minutes). Stop using the computer now: summarize what you found for the owner, and say they can tell you to continue.`);
    }
    t.steps++;
    return { steps: t.steps, minutes };
  }

  readonly #managerUse = new Map<string, Set<string>>();
  /** Phase 91: a password manager was asked during this conversation's turn on that computer. */
  managerUsed(deviceId: string, conversationId: string): void {
    let set = this.#managerUse.get(conversationId);
    if (!set) this.#managerUse.set(conversationId, (set = new Set()));
    set.add(deviceId);
  }
  /**
   * Phase 91: the task (the turn) ended: every computer whose password manager it used locks it again
   * now (the computer also does after its idle minutes, on Stop and when the manager is turned off).
   */
  turnEnded(conversationId: string): void {
    const desktops = this.#desktopUse.get(conversationId);
    this.#desktopUse.delete(conversationId);
    for (const id of desktops ?? []) if (this.connected(id) && this.hello(id)?.ops?.includes('c.endTask')) void this.request(id, 'c.endTask', {}, { deadlineMs: 30_000 }).catch(() => {});
    const set = this.#managerUse.get(conversationId);
    if (!set) return;
    this.#managerUse.delete(conversationId);
    for (const id of set) if (this.connected(id) && (this.hello(id)?.ops ?? []).includes('b.relock')) void this.request(id, 'b.relock', {}, { deadlineMs: 30_000 }).catch(() => {});
  }

  /** Closes every connection (server shutdown). */
  closeAll(): void {
    this.tunnels.closeAll();
    for (const d of this.#devices.values()) {
      clearInterval(d.heartbeat);
      try {
        d.ws?.close(1001, 'server stopping');
      } catch {
        /* gone */
      }
    }
  }
}
