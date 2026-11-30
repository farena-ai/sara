// T162 (C31): the whole screen on a Linux desktop the person paired with `sara hands --desktop`.
// The same rules as the Windows and Mac apps and the fixture desktop (src/hands-desktop.ts): sensitive windows are
// blacked out of pictures and listed only by kind, Sara's own terminal never shows, a look is good for 20 seconds,
// input goes only to the window in front of that look, after the person at this computer said yes in the terminal.
//
// What it drives (found on PATH, never installed by Sara):
// - X11: `xdotool` (windows, pointer, keys, typing) and ImageMagick `import` (pictures).
// - Wayland: `grim` (wlroots desktops such as Sway) or the desktop portal's Screenshot (GNOME, KDE) for pictures,
//   `ydotool` with its `ydotoold` service for pointer and keys. Wayland does not let an app list windows, so a
//   picture or an action is refused while a blocked app (a password manager...) is running at all.
// Text to type goes to xdotool / ydotool on stdin, never on a command line other users could read.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopActionVerdict, looksSecret } from '../../src/computer-policy.ts';
import { BROWSER_APP, DESKTOP_INPUT_OPS, DESKTOP_LIMITS, blockedKind, changedWhy, encodePng, maskDesktopText, type DesktopHands, type DesktopShot } from '../../src/hands-desktop.ts';
import { cropScale, decodePng, fillRect, parsePpm, type Rgb } from './pixels.ts';
import { BRAND } from '../../src/identity.ts';

export type RunResult = { code: number; stdout: Buffer; stderr: string };
export type Run = (cmd: string, args: string[], opts?: { input?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<RunResult>;

/** Runs a program directly (no shell), with a time limit and a size cap on what it prints. */
export const runProgram: Run = (cmd, args, opts = {}) => new Promise((done) => {
  const child = spawn(cmd, args, { env: opts.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] });
  const out: Buffer[] = []; let size = 0; let err = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 15_000);
  child.stdout.on('data', (b: Buffer) => { size += b.length; if (size > 400 * 1024 * 1024) child.kill('SIGKILL'); else out.push(b); });
  child.stderr.on('data', (b: Buffer) => { if (err.length < 4000) err += b.toString('utf8'); });
  child.once('error', (e) => { clearTimeout(timer); done({ code: 127, stdout: Buffer.alloc(0), stderr: e.message }); });
  child.once('close', (code) => { clearTimeout(timer); done({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }); });
  child.stdin.on('error', () => {});
  child.stdin.end(opts.input ?? '');
});

/** Is this program on PATH (an executable file)? */
export function onPath(cmd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  for (const dir of String(env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    try { const st = statSync(join(dir, cmd)); if (st.isFile() && (st.mode & 0o111)) return true; } catch { /* not here */ }
  }
  return false;
}

export type Session = 'x11' | 'wayland' | 'none';
export interface LinuxDesktopCaps {
  session: Session;
  /** Where pictures come from. */
  capture: 'import' | 'grim' | 'portal' | 'none';
  /** What moves the pointer and presses keys. */
  input: 'xdotool' | 'ydotool' | 'none';
  /** Whether windows can be listed (X11 with xdotool only). */
  windows: boolean;
  /** How an installed app is opened. */
  launch: 'gio' | 'gtk-launch' | 'none';
  /** Plain words for what is missing (empty: all there). */
  missing: string[];
  /** One install line for the missing programs (Sara never runs it). */
  install: string;
}

export interface DetectDeps {
  env?: NodeJS.ProcessEnv;
  has?: (cmd: string) => boolean;
  exists?: (path: string) => boolean;
  uid?: number;
}

const PKG: Record<string, { cmd: string; names: Record<string, string> }> = {
  apt: { cmd: 'sudo apt install', names: { xdotool: 'xdotool', import: 'imagemagick', grim: 'grim', ydotool: 'ydotool' } },
  dnf: { cmd: 'sudo dnf install', names: { xdotool: 'xdotool', import: 'ImageMagick', grim: 'grim', ydotool: 'ydotool' } },
  pacman: { cmd: 'sudo pacman -S', names: { xdotool: 'xdotool', import: 'imagemagick', grim: 'grim', ydotool: 'ydotool' } },
  zypper: { cmd: 'sudo zypper install', names: { xdotool: 'xdotool', import: 'ImageMagick', grim: 'grim', ydotool: 'ydotool' } },
};

/** Which of the desktop's tools are here. Nothing is installed or started. */
export function detectLinuxDesktop(deps: DetectDeps = {}): LinuxDesktopCaps {
  const env = deps.env ?? process.env;
  const has = deps.has ?? ((c: string) => onPath(c, env));
  const exists = deps.exists ?? existsSync;
  const uid = deps.uid ?? process.getuid?.() ?? 0;
  const session: Session = env.XDG_SESSION_TYPE === 'wayland' || (env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11') ? 'wayland' : env.DISPLAY ? 'x11' : 'none';
  const need: string[] = [];
  const missing: string[] = [];
  let capture: LinuxDesktopCaps['capture'] = 'none';
  let input: LinuxDesktopCaps['input'] = 'none';
  let windows = false;
  if (session === 'x11') {
    if (has('import')) capture = 'import'; else { need.push('import'); missing.push('pictures of the screen need ImageMagick (import)'); }
    if (has('xdotool')) { input = 'xdotool'; windows = true; } else { need.push('xdotool'); missing.push('the window list, mouse and keyboard need xdotool'); }
  } else if (session === 'wayland') {
    const desk = String(env.XDG_CURRENT_DESKTOP ?? '').toLowerCase();
    const portalDesk = /gnome|kde|plasma|unity|cinnamon|budgie|pantheon|cosmic/.test(desk);
    if (has('grim') && !portalDesk) capture = 'grim';
    else if (env.DBUS_SESSION_BUS_ADDRESS || exists(`/run/user/${uid}/bus`)) capture = 'portal';
    else { need.push('grim'); missing.push('pictures of the screen need the desktop portal or grim'); }
    if (has('ydotool')) {
      const socket = env.YDOTOOL_SOCKET || [`/run/user/${uid}/.ydotool_socket`, '/tmp/.ydotool_socket'].find((p) => exists(p));
      if (socket && exists(socket)) input = 'ydotool';
      else missing.push('ydotool is installed but its service is not running: start ydotoold (for example: systemctl --user enable --now ydotool)');
    } else { need.push('ydotool'); missing.push('the mouse and keyboard need ydotool (Wayland lets only it, or the portal, send input)'); }
    missing.push('Wayland does not let apps list windows: Sara sees the whole screen only, and nothing while a password manager is running');
  } else missing.push('no desktop session (DISPLAY or WAYLAND_DISPLAY) in this terminal');
  const launch: LinuxDesktopCaps['launch'] = has('gio') ? 'gio' : has('gtk-launch') ? 'gtk-launch' : 'none';
  const pm = Object.keys(PKG).find((k) => has(k === 'apt' ? 'apt-get' : k));
  const install = need.length ? pm ? `${PKG[pm].cmd} ${[...new Set(need.map((n) => PKG[pm].names[n]))].join(' ')}` : `Install ${need.map((n) => (n === 'import' ? 'ImageMagick' : n)).join(' and ')} with your package manager.` : '';
  return { session, capture, input, windows, launch, missing, install };
}

/** One plain status line for the terminal. */
export function describeCaps(c: LinuxDesktopCaps): string {
  const seen = c.capture === 'none' ? 'no pictures' : `pictures by ${c.capture === 'portal' ? 'the desktop portal' : c.capture}`;
  const hands = c.input === 'none' ? 'no mouse or keyboard' : `mouse and keyboard by ${c.input}`;
  return `Linux desktop (${c.session === 'none' ? 'none found' : c.session === 'x11' ? 'X11' : 'Wayland'}): ${seen}, ${hands}.${c.missing.length ? ` Missing: ${c.missing.join('; ')}.` : ''}${c.install ? ` Install: ${c.install}` : ''}`;
}

export interface LinuxWindow { id: string; title: string; app: string; bounds: [number, number, number, number]; root?: boolean; own?: boolean }
interface View { id: string; at: number; ox: number; oy: number; scale: number; width: number; height: number; window?: string; signature?: string }

export interface LinuxDesktopDeps {
  caps: LinuxDesktopCaps;
  run?: Run;
  env?: NodeJS.ProcessEnv;
  /** The person's own list of windows to hide (one name per line). */
  extra?: string[];
  /** The portal's Screenshot (a file:// address of a PNG it wrote). */
  portalShot?: () => Promise<{ uri: string }>;
  /** The accessibility list (AT-SPI), when the accessibility bus answers. */
  accessible?: () => Promise<{ items: { ref: string; role: string; name: string; secret?: boolean }[]; partial: boolean }>;
  /** Whether the focused control is a password field (AT-SPI; undefined: can't tell). */
  focusedSecret?: () => Promise<boolean | undefined>;
  /** Process names running for this user (Wayland: a blocked app anywhere stops pictures and input). */
  processes?: () => string[];
  /** A process: its name and owner. */
  proc?: (pid: number) => { comm: string; uid: number } | undefined;
  readFile?: (path: string) => Buffer;
  removeFile?: (path: string) => void;
  /** XDG data folders that hold applications/<id>.desktop. */
  appDirs?: string[];
  now?: () => number;
  /** Closes what the desktop opened (its bus connections) when the hands stop. */
  close?: () => void;
  /** How often the pointer is checked for the person's own movement during a task (X11). */
  pollMs?: number;
}

const fail = (code: string, message: string): never => { throw Object.assign(new Error(message), { code }); };

/** X11 key names / Linux input key codes for the allowed desktop keys (the same list as the apps). */
const KEYS: Record<string, { x: string; codes: number[] }> = {
  enter: { x: 'Return', codes: [28] }, tab: { x: 'Tab', codes: [15] }, 'shift+tab': { x: 'shift+Tab', codes: [42, 15] }, escape: { x: 'Escape', codes: [1] },
  arrowleft: { x: 'Left', codes: [105] }, arrowright: { x: 'Right', codes: [106] }, arrowup: { x: 'Up', codes: [103] }, arrowdown: { x: 'Down', codes: [108] },
  home: { x: 'Home', codes: [102] }, end: { x: 'End', codes: [107] }, pageup: { x: 'Prior', codes: [104] }, pagedown: { x: 'Next', codes: [109] },
  backspace: { x: 'BackSpace', codes: [14] }, 'ctrl+a': { x: 'ctrl+a', codes: [29, 30] },
};

export function procInfo(pid: number): { comm: string; uid: number } | undefined {
  try { return { comm: readFileSync(`/proc/${pid}/comm`, 'utf8').trim(), uid: statSync(`/proc/${pid}`).uid }; } catch { return undefined; }
}
export function userProcesses(): string[] {
  const uid = process.getuid?.();
  const out: string[] = [];
  try {
    for (const d of readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      const p = procInfo(Number(d));
      if (p && p.uid === uid) out.push(p.comm);
    }
  } catch { /* no /proc */ }
  return out;
}

export class LinuxDesktop implements DesktopHands {
  readonly caps: LinuxDesktopCaps;
  readonly screen = { id: 's1', w: 0, h: 0, scale: 1, primary: true };
  ownOrigin = '';
  transportSecure = true;
  paused = false;
  stopped = false;
  /** Called when the person moves the pointer during a task (the hands pause, like on Windows and Mac). */
  onOwnerInput?: () => void;
  readonly #d: LinuxDesktopDeps;
  readonly #run: Run;
  readonly #env: NodeJS.ProcessEnv;
  readonly #views = new Map<string, View>();
  #viewN = 0;
  #lastShot = 0;
  #poll?: NodeJS.Timeout;
  #pointer?: [number, number];
  #acting = false;
  #taskActive = false;
  #lastOp = 'd.click';
  #asking = false;
  /** X11 windows that are Sara's own (the terminal the person answered in). */
  readonly #ownIds = new Set<string>();

  constructor(deps: LinuxDesktopDeps) {
    this.#d = deps;
    this.caps = deps.caps;
    this.#run = deps.run ?? runProgram;
    this.#env = deps.env ?? process.env;
  }
  get #now(): number { return (this.#d.now ?? Date.now)(); }
  get #extra(): string[] { return this.#d.extra ?? []; }

  // ---------- task, takeover, stop ----------
  beginTask(_walkAway: boolean): void {
    this.#taskActive = true;
    if (this.caps.session !== 'x11' || this.caps.input !== 'xdotool' || this.#poll || this.stopped) return;
    this.#poll = setInterval(() => { void this.checkOwnerMoved(); }, this.#d.pollMs ?? 300);
    this.#poll.unref?.();
  }
  endTask(): void {
    this.#taskActive = false;
    if (this.#poll) clearInterval(this.#poll);
    this.#poll = undefined;
    this.#pointer = undefined;
  }
  ownerInput(): void { if (!this.paused && !this.stopped) this.paused = true; }
  resume(): void { if (!this.stopped) { this.paused = false; this.#pointer = undefined; } }
  stop(): void { this.endTask(); this.stopped = true; this.paused = false; try { this.#d.close?.(); } catch { /* already closed */ } }

  /** While the terminal asks, the person reaching for it is answering, not taking over. */
  asking(open: boolean): void { this.#asking = open; if (!open) this.#pointer = undefined; }

  /** X11: the pointer moved and Sara did not move it: the person took over. */
  async checkOwnerMoved(): Promise<boolean> {
    if (this.#acting || this.#asking || this.paused || this.stopped || !this.#taskActive) return false;
    const at = await this.#pointerAt();
    if (!at || this.#acting || this.#asking) return false;
    const before = this.#pointer;
    this.#pointer = at;
    if (before && Math.abs(before[0] - at[0]) + Math.abs(before[1] - at[1]) > 3) {
      this.ownerInput();
      this.onOwnerInput?.();
      return true;
    }
    return false;
  }
  async #pointerAt(): Promise<[number, number] | undefined> {
    const r = await this.#run('xdotool', ['getmouselocation', '--shell'], { timeoutMs: 2000 });
    if (r.code !== 0) return undefined;
    const x = /X=(-?\d+)/.exec(r.stdout.toString()), y = /Y=(-?\d+)/.exec(r.stdout.toString());
    return x && y ? [Number(x[1]), Number(y[1])] : undefined;
  }

  // ---------- reading the desktop ----------
  async #out(cmd: string, args: string[]): Promise<string> {
    const r = await this.#run(cmd, args, { timeoutMs: 5000 });
    if (r.code !== 0) fail('perm_missing', `${cmd} failed: ${maskDesktopText(r.stderr.trim()).slice(0, 160) || `exit ${r.code}`}`);
    return r.stdout.toString('utf8');
  }
  #own(title: string, id: string): boolean {
    // The terminal running `sara hands` (it shows codes and activity): by its WINDOWID or by its title.
    return this.#ownIds.has(id) || (Boolean(this.#env.WINDOWID) && String(Number(this.#env.WINDOWID)) === id) || /\b(?:sara|noetrel) hands\b/i.test(title);
  }
  /** X11: the visible named windows (xdotool), with their app (the process name) and whether root owns them. */
  async windows(): Promise<{ all: LinuxWindow[]; active?: string }> {
    if (!this.caps.windows) return { all: [] };
    const ids = (await this.#out('xdotool', ['search', '--onlyvisible', '--name', '.']).catch(() => '')).split(/\s+/).filter((s) => /^\d+$/.test(s)).slice(0, DESKTOP_LIMITS.windows);
    const active = (await this.#out('xdotool', ['getactivewindow']).catch(() => '')).trim();
    const proc = this.#d.proc ?? procInfo;
    const all = await Promise.all(ids.map(async (id): Promise<LinuxWindow | undefined> => {
      const title = (await this.#out('xdotool', ['getwindowname', id]).catch(() => '')).replace(/[\r\n]+$/, '');
      const g = await this.#out('xdotool', ['getwindowgeometry', '--shell', id]).catch(() => '');
      const num = (k: string) => Number(new RegExp(`^${k}=(-?\\d+)`, 'm').exec(g)?.[1] ?? NaN);
      const bounds: [number, number, number, number] = [num('X'), num('Y'), num('WIDTH'), num('HEIGHT')];
      if (!bounds.every(Number.isFinite) || bounds[2] < 2 || bounds[3] < 2) return undefined;
      const pid = Number((await this.#out('xdotool', ['getwindowpid', id]).catch(() => '')).trim());
      const p = pid > 0 ? proc(pid) : undefined;
      return { id, title, app: p?.comm ?? '', bounds, ...(p?.uid === 0 ? { root: true } : {}), ...(this.#own(title, id) ? { own: true } : {}) };
    }));
    return { all: all.filter((w): w is LinuxWindow => Boolean(w)), ...(/^\d+$/.test(active) ? { active } : {}) };
  }
  /** X11: the window in front now is the terminal the person just answered in: it is Sara's own from now on. */
  async markOwnActive(): Promise<void> {
    if (!this.caps.windows) return;
    const id = (await this.#out('xdotool', ['getactivewindow']).catch(() => '')).trim();
    if (/^\d+$/.test(id)) this.#ownIds.add(id);
  }
  #hidden(w: LinuxWindow): string | undefined { return blockedKind(w.title, w.app, this.#extra); }
  /** Wayland: a blocked app running anywhere (its window can't be found to black it out). */
  #blockedRunning(): string | undefined {
    const names = (this.#d.processes ?? userProcesses)();
    for (const n of names) { const k = blockedKind('', n, this.#extra); if (k) return k; }
    return undefined;
  }

  /** X11: the screen's size before the first picture (Wayland learns it from the first picture). */
  async #ensureScreen(): Promise<void> {
    if (this.screen.w || !this.caps.windows) return;
    const m = /^(\d+)\s+(\d+)/.exec((await this.#out('xdotool', ['getdisplaygeometry']).catch(() => '')).trim());
    if (m) { this.screen.w = Number(m[1]); this.screen.h = Number(m[2]); }
  }
  async screens(): Promise<Record<string, unknown>> { await this.#ensureScreen(); return { screens: [this.screen] }; }

  async list(): Promise<Record<string, unknown>> {
    if (!this.caps.windows) return { windows: [], note: this.caps.session === 'wayland' ? 'This Wayland desktop does not let apps list windows: look at the whole screen instead.' : 'Windows cannot be listed here (xdotool is missing).' };
    const { all, active } = await this.windows();
    const out: Record<string, unknown>[] = [];
    for (const w of all) {
      if (w.own) continue;
      const k = this.#hidden(w);
      if (k) out.push({ hidden: k });
      else out.push({ id: w.id, title: maskDesktopText(w.title), app: w.app, bounds: w.bounds, ...(w.id === active ? { focused: true } : {}), screen: this.screen.id });
    }
    return { windows: out };
  }

  /** Reading other browsers' tab strips is not done on Linux (the hands announce no d.tabs). */
  tabs(): Record<string, unknown> { return fail('unsupported', 'Listing your browser tabs is not available on Linux yet.'); }

  async elements(a: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.#ensureScreen();
    const { all, active } = await this.windows();
    const front = all.find((w) => w.id === (a.window ? String(a.window) : active));
    if (a.window && !front) fail('not_found', 'No such window (pc_windows lists them).');
    if (front && (this.#hidden(front) || front.own)) fail('blocked_window', `That window is hidden from Sara (${this.#hidden(front) ?? BRAND}).`);
    const v: View = { id: `v${++this.#viewN}`, at: this.#now, ox: 0, oy: 0, scale: 1, width: this.screen.w, height: this.screen.h, ...(front ? { window: front.id, signature: sig(front) } : {}) };
    this.#views.set(v.id, v);
    const base = { viewId: v.id, ...(front ? { window: { id: front.id, title: maskDesktopText(front.title), app: front.app } } : {}), coords: 'screen' };
    if (!this.#d.accessible) return { ...base, items: [], total: 0, note: 'The accessibility list is not available on this desktop: use points from a picture.' };
    let got: Awaited<ReturnType<NonNullable<LinuxDesktopDeps['accessible']>>>;
    try { got = await this.#d.accessible(); } catch { return { ...base, items: [], total: 0, note: 'The accessibility bus did not answer: use points from a picture.' }; }
    const limit = Math.max(1, Math.min(DESKTOP_LIMITS.elements, Number(a.limit) || DESKTOP_LIMITS.elements));
    const items = got.items.slice(0, limit).map((i) => ({ ref: i.ref, role: i.role, ...(i.secret ? { secret: true } : { name: maskDesktopText(i.name) }) }));
    return { ...base, items, total: got.items.length, ...(got.partial || got.items.length > items.length ? { more: true } : {}), note: 'Names only (no positions on Linux yet): act on points from a picture.' };
  }

  // ---------- pictures ----------
  async #capture(): Promise<Rgb> {
    if (this.caps.capture === 'import') {
      const r = await this.#run('import', ['-silent', '-window', 'root', 'ppm:-'], { timeoutMs: 15_000 });
      if (r.code !== 0) fail('perm_missing', `ImageMagick could not take the picture: ${r.stderr.trim().slice(0, 160)}`);
      return parsePpm(r.stdout);
    }
    if (this.caps.capture === 'grim') {
      const r = await this.#run('grim', ['-t', 'ppm', '-'], { timeoutMs: 15_000 });
      if (r.code !== 0) fail('perm_missing', `grim could not take the picture: ${r.stderr.trim().slice(0, 160)}`);
      return parsePpm(r.stdout);
    }
    if (this.caps.capture === 'portal' && this.#d.portalShot) {
      let uri: string;
      try { ({ uri } = await this.#d.portalShot()); } catch (e) { return fail('perm_missing', `The desktop did not give a picture (${(e as Error).message}). If it asked, allow screenshots for Sara.`); }
      const path = fileURLToPath(uri);
      try { return decodePng((this.#d.readFile ?? readFileSync)(path)); }
      finally { try { (this.#d.removeFile ?? ((p: string) => rmSync(p, { force: true })))(path); } catch { /* the portal's own file */ } }
    }
    return fail('perm_missing', `No way to take a picture of this screen here.${this.caps.install ? ` Install: ${this.caps.install}` : ''}`);
  }

  async shot(a: Record<string, unknown>): Promise<DesktopShot> {
    if (this.stopped) fail('stopped', 'Stopped on the computer.');
    const t = this.#now;
    if (t - this.#lastShot < DESKTOP_LIMITS.pictureEveryMs) fail('rate_limited', 'At most one picture every 500 ms.');
    this.#lastShot = t;
    if (!this.caps.windows) {
      const k = this.#blockedRunning();
      if (k) fail('blocked_window', `No picture: a ${k} app is running, and this desktop does not tell Sara where its window is, so it can't be blacked out. Close it first (or use an X11 session).`);
      if (a.window) fail('not_found', 'Windows cannot be listed on this desktop: look at the whole screen.');
    }
    const { all, active } = await this.windows();
    const img = await this.#capture();
    this.screen.w = img.w; this.screen.h = img.h;
    let blacked = 0;
    for (const w of all) if (w.own || this.#hidden(w)) { fillRect(img, ...w.bounds, [0, 0, 0]); if (!w.own) blacked++; }
    let [ox, oy, cw, ch] = [0, 0, img.w, img.h];
    let win: LinuxWindow | undefined;
    if (a.window) {
      win = all.find((w) => w.id === String(a.window));
      if (!win || win.own) fail('not_found', 'No such window (pc_windows lists them).');
      const k = this.#hidden(win!);
      if (k) fail('blocked_window', `That window is hidden from Sara (${k}).`);
      [ox, oy, cw, ch] = win!.bounds;
    } else if (Array.isArray(a.area) && a.area.length === 4) [ox, oy, cw, ch] = (a.area as unknown[]).map((n) => Math.round(Number(n) || 0)) as [number, number, number, number];
    ox = Math.max(0, Math.min(img.w - 1, ox)); oy = Math.max(0, Math.min(img.h - 1, oy));
    cw = Math.max(1, Math.min(img.w - ox, cw)); ch = Math.max(1, Math.min(img.h - oy, ch));
    const maxEdge = Math.max(64, Math.min(DESKTOP_LIMITS.maxEdge, Number(a.maxEdge) || DESKTOP_LIMITS.maxEdge));
    const out = cropScale(img, ox, oy, cw, ch, maxEdge);
    const target = win ?? all.find((w) => w.id === active);
    const viewId = `v${++this.#viewN}`;
    this.#views.set(viewId, { id: viewId, at: t, ox, oy, scale: out.scale, width: out.w, height: out.h, ...(target && !target.own && !this.#hidden(target) ? { window: target.id, signature: sig(target) } : {}) });
    for (const [k, old] of this.#views) if (t - old.at > DESKTOP_LIMITS.viewTtlMs * 3) this.#views.delete(k);
    const result: Record<string, unknown> = { viewId, w: out.w, h: out.h, scale: out.scale, blackedOut: blacked, masked: 0, ...(win ? { window: { id: win.id, title: maskDesktopText(win.title), app: win.app } } : { screen: this.screen.id }) };
    if (a.marks === true && target && !target.own && !this.#hidden(target)) Object.assign(result, { items: [], total: 0, marksOf: { id: target.id, title: maskDesktopText(target.title), app: target.app } });
    return { png: encodePng(out.w, out.h, out.rgb), w: out.w, h: out.h, viewId, result };
  }

  // ---------- acting ----------
  #view(a: Record<string, unknown>): View {
    const v = this.#views.get(String(a.viewId ?? ''));
    if (!v || this.#now - v.at > DESKTOP_LIMITS.viewTtlMs) fail('stale_view', 'That look is older than 20 seconds: look again before acting.');
    return v!;
  }
  async #locked(): Promise<boolean> {
    const id = this.#env.XDG_SESSION_ID;
    if (!id) return false;
    const r = await this.#run('loginctl', ['show-session', id, '-p', 'LockedHint', '--value'], { timeoutMs: 3000 });
    return r.code === 0 && r.stdout.toString().trim() === 'yes';
  }
  #appFile(id: string): string | undefined {
    const dirs = this.#d.appDirs ?? [join(this.#env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'applications'), ...String(this.#env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean).map((d) => join(d, 'applications'))];
    for (const d of dirs) { const f = join(d, `${id}.desktop`); if (this.#readText(f) !== undefined) return f; }
    return undefined;
  }
  #readText(f: string): string | undefined { try { return (this.#d.readFile ?? readFileSync)(f).toString('utf8'); } catch { return undefined; } }

  async inspect(op: string, a: Record<string, unknown>): Promise<{ window?: LinuxWindow; element?: { role?: string; name?: string; secure?: boolean }; point?: [number, number]; once?: boolean; raise?: boolean }> {
    if (!DESKTOP_INPUT_OPS.has(op) || op === 'd.tabswitch') fail('unsupported', 'Unsupported desktop action.');
    if (this.stopped) fail('stopped', 'Stopped on the computer.');
    if (!this.transportSecure) fail('denied_local', 'Desktop input is refused over an unencrypted connection unless it is loopback.');
    if (this.paused) fail('takeover', 'Paused: the owner took over the computer. Type resume in the sara hands terminal.');
    if (op === 'd.launch') {
      const id = String(a.app ?? '').replace(/\.desktop$/, '');
      if (!/^[A-Za-z0-9][\w.+-]{0,120}$/.test(id)) fail('denied_local', 'Only an installed, allowed app may be opened (its name, like org.gnome.TextEditor); no paths or commands.');
      if (this.caps.launch === 'none') fail('perm_missing', 'Opening apps needs gio or gtk-launch on this computer.');
      const file = this.#appFile(id);
      if (!file) fail('not_found', `No installed app called "${id.slice(0, 60)}" here.`);
      const text = this.#readText(file!) ?? '';
      const name = /^Name=(.*)$/m.exec(text)?.[1]?.trim() ?? id;
      if (/^(?:Hidden|NoDisplay)=true$/m.test(text)) fail('denied_local', 'That app is not one you can open from the app menu.');
      const k = blockedKind(name, id, this.#extra);
      if (k || /terminal|console|konsole|xterm|sudo|pkexec/i.test(`${id} ${name}`)) fail('denied_local', k ? `That app is blocked for Sara (${k}).` : 'Sara does not open terminals or admin tools on the desktop.');
      return { element: { role: 'app', name } };
    }
    if (this.caps.input === 'none') fail('perm_missing', `Mouse and keyboard are not available here.${this.caps.install ? ` Install: ${this.caps.install}` : ` ${this.caps.missing.join('; ')}`}`);
    if (await this.#locked()) fail('denied_local', 'The screen is locked; Sara cannot control it.');
    const v = this.#view(a);
    if (a.window && a.window !== v.window) fail('stale_view', 'That window is not the one in this look.');
    if (typeof a.ref === 'string' && a.ref) fail('denied_local', 'On Linux, act on a point from the picture (x and y from pc_look), not a ref.');
    const hasPoint = a.x !== undefined || a.y !== undefined;
    let point: [number, number] | undefined;
    if (hasPoint) {
      const x = Number(a.x), y = Number(a.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= v.width || y >= v.height) fail('denied_local', 'The point is outside this picture.');
      point = [Math.round(v.ox + x / v.scale), Math.round(v.oy + y / v.scale)];
    } else if (op !== 'd.keys' && op !== 'd.type') fail('denied_local', 'Give a point from the picture (x and y).');
    let window: LinuxWindow | undefined;
    let raise = false;
    const toPoint = (): [number, number] => {
      const tx = Number(a.toX), ty = Number(a.toY);
      if (![tx, ty].every(Number.isFinite) || tx < 0 || ty < 0 || tx >= v.width || ty >= v.height) fail('denied_local', 'The drag endpoint is outside this picture.');
      return [v.ox + tx / v.scale, v.oy + ty / v.scale];
    };
    if (this.caps.windows) {
      const { all, active } = await this.windows();
      if (!v.window) fail('denied_local', 'No window was in front in that look: look at the window you mean.');
      window = all.find((w) => w.id === v.window);
      if (!window) fail('stale_view', changedWhy('That window is not there any more'));
      const k = this.#hidden(window!);
      if (k || window!.own) fail('denied_local', `That window is blocked on the computer (${k ?? BRAND}).`);
      if (sig(window!) !== v.signature) fail('stale_view', changedWhy('The window moved, resized or changed its title'));
      if (window!.root) fail('denied_local', "I can't control windows running as administrator");
      if (BROWSER_APP.test(window!.app) || /firefox|chrom|brave|vivaldi|opera|epiphany|falkon/i.test(window!.app)) fail('denied_local', 'Sara cannot check the address of a browser window on Linux, so she does not act in it. Use her own browser (pc_browser_*) for web pages.');
      // Answering in the terminal puts it in front: then the look's window is raised again before acting. Any other
      // window in front means the person moved on: look again.
      const front = all.find((w) => w.id === active);
      if (front && front.id !== window!.id) { if (front.own) raise = true; else fail('denied_local', 'The target window is not in front: look again.'); }
      if (point && !inside(point, window!.bounds)) fail('denied_local', 'Another window covers that point, or it is outside the window in front: look again.');
      if (op === 'd.drag' && !inside(toPoint(), window!.bounds)) fail('denied_local', 'The drag endpoint is outside the window in front.');
    } else {
      // Wayland: no window list, so Sara can't tell which window has the keyboard: she clicks a point first, always.
      if (!point) fail('denied_local', 'On this desktop, give a point from the picture (x and y) for the field: Sara clicks it first so the keys go there.');
      const k = this.#blockedRunning();
      if (k) fail('denied_local', `A ${k} app is running and this desktop does not tell Sara where its window is: close it first.`);
      if (op === 'd.drag') toPoint();
    }
    const element = { role: op === 'd.type' ? 'edit' : 'point', name: window ? maskDesktopText(window.title) : 'the screen' };
    const verdict = desktopActionVerdict({ site: window?.app ?? 'desktop', target: element, level: 'always', text: typeof a.text === 'string' ? a.text : undefined, ...(window ? { window: { app: window.app, title: window.title } } : {}) });
    if (verdict.act === 'block') fail('denied_local', verdict.why);
    if (op === 'd.type' && (String(a.text ?? '').length > 2000 || looksSecret(String(a.text ?? '')))) fail('denied_local', 'Text is too long or looks like a secret.');
    if (op === 'd.keys' && !KEYS[String(a.combo ?? '').toLowerCase()]) fail('denied_local', 'That key combination is not an allowed desktop key.');
    this.#lastOp = op;
    return { ...(window ? { window } : {}), element, ...(point ? { point } : {}), ...(raise ? { raise } : {}) };
  }

  /** A local decision may take time; re-check the same action on the same look before refreshing its age. */
  async refreshApproved(a: Record<string, unknown>): Promise<void> {
    const v = this.#views.get(String(a.viewId));
    if (!v) fail('stale_view', 'That approved look is no longer available.');
    const at = v!.at;
    v!.at = this.#now;
    try { await this.inspect(this.#lastOp, a); } catch (e) { v!.at = at; throw e; }
  }

  async act(op: string, a: Record<string, unknown>): Promise<Record<string, unknown>> {
    const t = await this.inspect(op, a); // Re-check right before acting.
    this.#acting = true;
    try {
      if (op === 'd.launch') {
        const id = String(a.app).replace(/\.desktop$/, '');
        const r = this.caps.launch === 'gio' ? await this.#run('gio', ['launch', this.#appFile(id)!], { timeoutMs: 10_000 }) : await this.#run('gtk-launch', [id], { timeoutMs: 10_000 });
        if (r.code !== 0) fail('not_found', `The app did not open: ${r.stderr.trim().slice(0, 160)}`);
        return { changed: true, launched: id, after: await this.list() };
      }
      if (t.raise && t.window) {
        await this.#do('xdotool', ['windowactivate', '--sync', t.window.id]);
        const now = (await this.#out('xdotool', ['getactivewindow']).catch(() => '')).trim();
        if (now !== t.window.id) fail('denied_local', 'The window could not be brought to the front: click it yourself, then ask again.');
      }
      if (this.caps.input === 'xdotool') await this.#x11(op, a, t.point);
      else await this.#ydo(op, a, t.point);
      return { changed: true, op, ...(t.window ? { window: t.window.id } : {}) };
    } finally {
      if (this.caps.input === 'xdotool' && this.#taskActive) this.#pointer = await this.#pointerAt().catch(() => undefined);
      this.#acting = false;
    }
  }

  async #do(cmd: string, args: string[], input?: string): Promise<void> {
    const env = cmd === 'ydotool' ? { ...this.#env, ...(this.#socket() ? { YDOTOOL_SOCKET: this.#socket() } : {}) } : this.#env;
    const r = await this.#run(cmd, args, { input, env, timeoutMs: 20_000 });
    if (r.code !== 0) fail('perm_missing', `${cmd} did not do it: ${maskDesktopText(r.stderr.trim()).slice(0, 160) || `exit ${r.code}`}`);
  }
  /** After the focusing click: when the accessibility bus says the focus is a password field, nothing is typed. */
  async #noSecretFocus(): Promise<void> {
    if (!this.#d.focusedSecret) return;
    if ((await this.#d.focusedSecret().catch(() => undefined)) === true) fail('denied_local', 'That is a password field: Sara never types or presses keys into those.');
  }
  #socket(): string | undefined {
    const uid = process.getuid?.() ?? 0;
    return this.#env.YDOTOOL_SOCKET || [`/run/user/${uid}/.ydotool_socket`, '/tmp/.ydotool_socket'].find((p) => existsSync(p));
  }

  async #x11(op: string, a: Record<string, unknown>, p?: [number, number]): Promise<void> {
    const move = p ? ['mousemove', '--sync', String(p[0]), String(p[1])] : [];
    if (op === 'd.click') return this.#do('xdotool', [...move, 'click', ...(a.double === true ? ['--repeat', '2', '--delay', '80'] : []), a.button === 'right' ? '3' : '1']);
    if (op === 'd.type') {
      if (p) await this.#do('xdotool', [...move, 'click', '1']);
      await this.#noSecretFocus();
      return this.#do('xdotool', ['type', '--clearmodifiers', '--delay', '12', '--file', '-'], String(a.text ?? ''));
    }
    if (op === 'd.keys') {
      if (p) await this.#do('xdotool', [...move, 'click', '1']);
      await this.#noSecretFocus();
      return this.#do('xdotool', ['key', '--clearmodifiers', KEYS[String(a.combo).toLowerCase()].x]);
    }
    if (op === 'd.scroll') {
      const dy = Number(a.dy ?? 0), dx = Number(a.dx ?? 0);
      const steps = (n: number) => String(Math.max(1, Math.min(40, Math.round(Math.abs(n) / 120))));
      if (dy) await this.#do('xdotool', [...move, 'click', '--repeat', steps(dy), '--delay', '30', dy > 0 ? '5' : '4']);
      if (dx) await this.#do('xdotool', [...move, 'click', '--repeat', steps(dx), '--delay', '30', dx > 0 ? '7' : '6']);
      return;
    }
    if (op === 'd.drag') {
      const v = this.#view(a);
      const to = [Math.round(v.ox + Number(a.toX) / v.scale), Math.round(v.oy + Number(a.toY) / v.scale)];
      return this.#do('xdotool', [...move, 'mousedown', '1', 'mousemove', '--sync', String(to[0]), String(to[1]), 'mouseup', '1']);
    }
  }

  /** ydotool 1.x: absolute moves, 0xC0 = left down+up, 0x40/0x80 = left down/up, keys as Linux input codes. */
  async #ydo(op: string, a: Record<string, unknown>, p?: [number, number]): Promise<void> {
    const move = async (q: [number, number]) => this.#do('ydotool', ['mousemove', '--absolute', '-x', String(q[0]), '-y', String(q[1])]);
    if (p) await move(p);
    if (op === 'd.click') return this.#do('ydotool', ['click', ...(a.double === true ? ['--repeat', '2', '--next-delay', '80'] : []), a.button === 'right' ? '0xC1' : '0xC0']);
    if (op === 'd.type') {
      if (p) await this.#do('ydotool', ['click', '0xC0']);
      await this.#noSecretFocus();
      return this.#do('ydotool', ['type', '--key-delay', '12', '--file', '-'], String(a.text ?? ''));
    }
    if (op === 'd.keys') {
      if (p) await this.#do('ydotool', ['click', '0xC0']);
      await this.#noSecretFocus();
      const codes = KEYS[String(a.combo).toLowerCase()].codes;
      return this.#do('ydotool', ['key', ...codes.map((c) => `${c}:1`), ...[...codes].reverse().map((c) => `${c}:0`)]);
    }
    if (op === 'd.scroll') {
      const dy = Number(a.dy ?? 0), dx = Number(a.dx ?? 0);
      const steps = (n: number) => Math.max(1, Math.min(40, Math.round(Math.abs(n) / 120)));
      // A positive wheel value scrolls up (Linux REL_WHEEL), so "down" is negative.
      if (dy || dx) await this.#do('ydotool', ['mousemove', '--wheel', '-x', String(dx ? Math.sign(dx) * steps(dx) : 0), '-y', String(dy ? -Math.sign(dy) * steps(dy) : 0)]);
      return;
    }
    if (op === 'd.drag') {
      const v = this.#view(a);
      await this.#do('ydotool', ['click', '0x40']);
      await move([Math.round(v.ox + Number(a.toX) / v.scale), Math.round(v.oy + Number(a.toY) / v.scale)]);
      return this.#do('ydotool', ['click', '0x80']);
    }
  }
}

const sig = (w: LinuxWindow): string => JSON.stringify([w.id, w.bounds, w.title.replace(/\d+/g, '#')]);
const inside = (p: [number, number] | number[], b: [number, number, number, number]): boolean => p[0] >= b[0] && p[0] < b[0] + b[2] && p[1] >= b[1] && p[1] < b[1] + b[3];
