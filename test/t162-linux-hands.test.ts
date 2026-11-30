// T162 (C31): Linux desktop hands. Everything here runs against fakes of xdotool / ImageMagick / grim / ydotool /
// the portal (their outputs simulated), so it runs on any OS; a real Linux desktop is the owner's check.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { LinuxDesktop, describeCaps, detectLinuxDesktop, type LinuxDesktopCaps, type Run } from '../desktop/linux/desktop.ts';
import { LinuxHands } from '../desktop/linux/hands.ts';
import { PrivateStore } from '../desktop/linux/secrets.ts';
import { desktopAsk } from '../desktop/linux/cli.ts';
import { decodePng, parsePpm } from '../desktop/linux/pixels.ts';
import { encodePng, readPng } from '../src/hands-desktop.ts';
import { OwnerAuth } from '../src/auth.ts';
import { HandsHub } from '../src/hands.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { crc32, deflateSync } from 'node:zlib';

type Win = { id: string; title: string; pid: number; bounds: [number, number, number, number]; color: [number, number, number] };
const X11: LinuxDesktopCaps = { session: 'x11', capture: 'import', input: 'xdotool', windows: true, launch: 'gio', missing: [], install: '' };

/** A fake X11 desktop: answers xdotool and `import` the way they print, and records every command. */
function fakeX11(opts: { windows?: Win[]; active?: string; w?: number; h?: number } = {}) {
  const W = opts.w ?? 300, H = opts.h ?? 100;
  const state = {
    windows: opts.windows ?? [
      { id: '11', title: 'notes.txt - Text Editor', pid: 101, bounds: [0, 0, 100, 100], color: [200, 220, 240] },
      { id: '12', title: 'Passwords.kdbx - KeePassXC', pid: 102, bounds: [100, 0, 100, 100], color: [250, 250, 0] },
      { id: '13', title: 'alex@pc: ~', pid: 103, bounds: [200, 0, 100, 100], color: [0, 250, 0] },
    ] as Win[],
    active: opts.active ?? '13',
    pointer: [5, 5] as [number, number],
    calls: [] as { cmd: string; args: string[]; input?: string }[],
  };
  const procs: Record<number, { comm: string; uid: number }> = { 101: { comm: 'gnome-text-editor', uid: 1000 }, 102: { comm: 'keepassxc', uid: 1000 }, 103: { comm: 'gnome-terminal-', uid: 1000 }, 104: { comm: 'gparted', uid: 0 }, 105: { comm: 'firefox', uid: 1000 } };
  const ok = (s: string | Buffer) => ({ code: 0, stdout: Buffer.isBuffer(s) ? s : Buffer.from(s), stderr: '' });
  const run: Run = async (cmd, args, o = {}) => {
    state.calls.push({ cmd, args, ...(o.input !== undefined ? { input: o.input } : {}) });
    if (cmd === 'import') {
      const rgb = Buffer.alloc(W * H * 3, 90);
      for (const w of state.windows) for (let y = w.bounds[1]; y < w.bounds[1] + w.bounds[3]; y++) for (let x = w.bounds[0]; x < w.bounds[0] + w.bounds[2]; x++) rgb.set(w.color, (y * W + x) * 3);
      return ok(Buffer.concat([Buffer.from(`P6\n# fake\n${W} ${H}\n255\n`), rgb]));
    }
    if (cmd === 'loginctl') return ok('no\n');
    if (cmd === 'gio') return ok('');
    if (cmd !== 'xdotool') return { code: 127, stdout: Buffer.alloc(0), stderr: `${cmd}: not found` };
    const win = (id: string) => state.windows.find((w) => w.id === id);
    switch (args[0]) {
      case 'search': return ok(state.windows.map((w) => w.id).join('\n') + '\n');
      case 'getactivewindow': return ok(`${state.active}\n`);
      case 'getdisplaygeometry': return ok(`${W} ${H}\n`);
      case 'getwindowname': return win(args[1]) ? ok(`${win(args[1])!.title}\n`) : { code: 1, stdout: Buffer.alloc(0), stderr: 'BadWindow' };
      case 'getwindowgeometry': { const w = win(args[2])!; return ok(`WINDOW=${w.id}\nX=${w.bounds[0]}\nY=${w.bounds[1]}\nWIDTH=${w.bounds[2]}\nHEIGHT=${w.bounds[3]}\nSCREEN=0\n`); }
      case 'getwindowpid': return ok(`${win(args[1])!.pid}\n`);
      case 'getmouselocation': return ok(`X=${state.pointer[0]}\nY=${state.pointer[1]}\nSCREEN=0\nWINDOW=${state.active}\n`);
      case 'windowactivate': state.active = args[2]; return ok('');
      default: {
        const i = args.indexOf('mousemove');
        if (i >= 0) state.pointer = [Number(args[i + 2]), Number(args[i + 3])];
        return ok('');
      }
    }
  };
  return { state, run, proc: (pid: number) => procs[pid] };
}

const pixel = (png: Buffer, x: number, y: number) => { const p = readPng(png)!; const i = (y * p.w + x) * 3; return [...p.rgb.subarray(i, i + 3)]; };

test('T162 detection: says what is there and one install line for what is missing, never installs', () => {
  const has = (list: string[]) => (c: string) => list.includes(c);
  const full = detectLinuxDesktop({ env: { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }, has: has(['xdotool', 'import', 'gio', 'apt-get']) });
  assert.deepEqual([full.session, full.capture, full.input, full.windows, full.launch, full.install], ['x11', 'import', 'xdotool', true, 'gio', '']);
  assert.deepEqual(full.missing, []);
  const bare = detectLinuxDesktop({ env: { DISPLAY: ':0' }, has: has(['apt-get']) });
  assert.equal(bare.install, 'sudo apt install imagemagick xdotool');
  assert.equal(bare.capture, 'none'); assert.equal(bare.input, 'none');
  assert.match(describeCaps(bare), /Missing: .*ImageMagick.*xdotool.*Install: sudo apt install imagemagick xdotool/);
  assert.equal(detectLinuxDesktop({ env: { DISPLAY: ':0' }, has: has(['dnf', 'import']) }).install, 'sudo dnf install xdotool');
  // GNOME Wayland: the portal for pictures; ydotool installed but its service not running is said plainly.
  const gnome = detectLinuxDesktop({ env: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'GNOME', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' }, has: has(['ydotool', 'grim', 'apt-get']), exists: () => false, uid: 1000 });
  assert.deepEqual([gnome.session, gnome.capture, gnome.input, gnome.windows], ['wayland', 'portal', 'none', false]);
  assert.ok(gnome.missing.some((m) => /ydotoold/.test(m)));
  assert.ok(gnome.missing.some((m) => /list windows/.test(m)));
  assert.equal(gnome.install, '', 'nothing to install: only a service to start');
  // Sway: grim and a running ydotoold.
  const sway = detectLinuxDesktop({ env: { WAYLAND_DISPLAY: 'wayland-1', XDG_CURRENT_DESKTOP: 'sway' }, has: has(['grim', 'ydotool', 'pacman']), exists: (p) => p === '/run/user/1000/.ydotool_socket', uid: 1000 });
  assert.deepEqual([sway.capture, sway.input], ['grim', 'ydotool']);
  const none = detectLinuxDesktop({ env: {}, has: () => false });
  assert.equal(none.session, 'none');
});

test('T162 pictures: PPM and PNG (all filters, RGBA) decode to the same pixels', () => {
  const rgb = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
  assert.deepEqual([...parsePpm(Buffer.concat([Buffer.from('P6 2 2 255\n'), Buffer.from(rgb)])).rgb], [...rgb]);
  assert.deepEqual([...decodePng(encodePng(2, 2, rgb)).rgb], [...rgb]);
  // An RGBA PNG with Sub/Up/Average/Paeth lines (what a portal may write).
  const w = 2, h = 4, rgba = Buffer.from([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 0, 100, 110, 120, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 8, 7, 6, 5, 4, 3, 2]);
  const raw: number[] = [];
  for (let y = 0; y < h; y++) {
    const f = y + 1; raw.push(f);
    for (let x = 0; x < w * 4; x++) {
      const cur = rgba[y * 8 + x], a = x >= 4 ? rgba[y * 8 + x - 4] : 0, up = y ? rgba[(y - 1) * 8 + x] : 0, c = x >= 4 && y ? rgba[(y - 1) * 8 + x - 4] : 0;
      const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c);
      const pred = f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      raw.push((cur - pred) & 0xff);
    }
  }
  const png = encodePng(w, h, new Uint8Array(w * h * 3));
  const ihdr = Buffer.from(png.subarray(0, 33)); ihdr[25] = 6;
  ihdr.writeUInt32BE(crc32(ihdr.subarray(12, 29)) >>> 0, 29);
  const data = deflateSync(Buffer.from(raw));
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td) >>> 0); return Buffer.concat([l, td, c]); };
  const out = decodePng(Buffer.concat([ihdr, chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]));
  const expect: number[] = []; for (let i = 0; i < w * h; i++) expect.push(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  assert.deepEqual([...out.rgb], expect);
});

test('T162 X11 look: password manager and its own terminal blacked out, listed by kind only, never by title', async () => {
  const x = fakeX11();
  const d = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {} });
  assert.deepEqual((await d.screens()).screens, [{ id: 's1', w: 300, h: 100, scale: 1, primary: true }]);
  await d.markOwnActive(); // The person answered yes in terminal 13.
  x.state.active = '11';
  const list = await d.list();
  assert.deepEqual(list.windows, [{ id: '11', title: 'notes.txt - Text Editor', app: 'gnome-text-editor', bounds: [0, 0, 100, 100], focused: true, screen: 's1' }, { hidden: 'password manager' }]);
  assert.ok(!JSON.stringify(list).includes('KeePassXC') && !JSON.stringify(list).includes('alex@pc'));
  const shot = await d.shot({ maxEdge: 1280, marks: true });
  assert.deepEqual([shot.w, shot.h], [300, 100]);
  assert.deepEqual(pixel(shot.png, 50, 50), [200, 220, 240], 'the editor is seen');
  assert.deepEqual(pixel(shot.png, 150, 50), [0, 0, 0], 'the password manager is black');
  assert.deepEqual(pixel(shot.png, 250, 50), [0, 0, 0], 'the hands terminal is black');
  assert.equal(shot.result.blackedOut, 1);
  assert.deepEqual(shot.result.marksOf, { id: '11', title: 'notes.txt - Text Editor', app: 'gnome-text-editor' });
  await assert.rejects(d.shot({}), (e: Error & { code?: string }) => e.code === 'rate_limited');
  // A window picture of the hidden one is refused with its kind only.
  const later = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {} });
  await assert.rejects(later.shot({ window: '12' }), (e: Error & { code?: string }) => e.code === 'blocked_window' && /password manager/.test(e.message) && !/KeePass/.test(e.message));
  // A big screen is scaled to 1280 px on the long side.
  const big = fakeX11({ w: 2560, h: 1440, windows: [], active: '0' });
  const wide = await new LinuxDesktop({ caps: X11, run: big.run, proc: big.proc, env: {} }).shot({});
  assert.deepEqual([wide.w, wide.h, wide.result.scale], [1280, 720, 0.5]);
});

test('T162 X11 input: a click lands on the screen point of a fresh look, after re-checks; refusals before acting', async () => {
  let now = 1_000_000;
  const x = fakeX11({ active: '11' });
  const d = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {}, now: () => now });
  const big = fakeX11({ w: 600, h: 200, active: '11', windows: [{ id: '11', title: 'Editor', pid: 101, bounds: [0, 0, 600, 200], color: [1, 2, 3] }] });
  const scaled = new LinuxDesktop({ caps: X11, run: big.run, proc: big.proc, env: {}, now: () => now });
  const sv = await scaled.shot({ maxEdge: 300 });
  await scaled.act('d.click', { viewId: sv.viewId, x: 100, y: 50 });
  assert.deepEqual(big.state.calls.find((c) => c.args.includes('click'))?.args.slice(0, 5), ['mousemove', '--sync', '200', '100', 'click'], 'picture point maps back to the screen');

  const v = (await d.shot({})).viewId;
  await d.act('d.click', { viewId: v, x: 50, y: 40 });
  assert.deepEqual(x.state.calls.filter((c) => c.cmd === 'xdotool' && c.args.includes('click')).at(-1)?.args, ['mousemove', '--sync', '50', '40', 'click', '1']);
  await d.act('d.click', { viewId: v, x: 50, y: 40, button: 'right', double: true });
  assert.deepEqual(x.state.calls.filter((c) => c.args.includes('click')).at(-1)?.args, ['mousemove', '--sync', '50', '40', 'click', '--repeat', '2', '--delay', '80', '3']);
  // Typing goes on stdin, never on the command line.
  await d.act('d.type', { viewId: v, x: 50, y: 40, text: 'Hello Jordan' });
  const typed = x.state.calls.find((c) => c.args[0] === 'type')!;
  assert.equal(typed.input, 'Hello Jordan');
  assert.ok(!typed.args.includes('Hello Jordan'));
  await d.act('d.keys', { viewId: v, combo: 'Ctrl+A' });
  assert.deepEqual(x.state.calls.filter((c) => c.args[0] === 'key').at(-1)?.args, ['key', '--clearmodifiers', 'ctrl+a']);
  await d.act('d.scroll', { viewId: v, x: 50, y: 40, dy: 360 });
  assert.deepEqual(x.state.calls.filter((c) => c.args.includes('click')).at(-1)?.args.slice(4), ['click', '--repeat', '3', '--delay', '30', '5']);
  const refuse = async (a: Record<string, unknown>, code: string, re: RegExp, op = 'd.click') => assert.rejects(d.act(op, { viewId: v, ...a }), (e: Error & { code?: string }) => e.code === code && re.test(e.message));
  await refuse({ x: 150, y: 40 }, 'denied_local', /covers that point|outside the window/);
  await refuse({ x: 400, y: 40 }, 'denied_local', /outside this picture/);
  await refuse({ ref: 'e1', x: 1, y: 1 }, 'denied_local', /point from the picture/);
  await refuse({ x: 10, y: 10, text: 'sk-abcdefghijklmnopqrstuvwxyz123456' }, 'denied_local', /secret|key/i, 'd.type');
  await refuse({ combo: 'Alt+F4' }, 'denied_local', /not an allowed desktop key/, 'd.keys');
  // Another app took the front: look again. The window moved: stale.
  x.state.active = '12';
  await refuse({ x: 10, y: 10 }, 'denied_local', /blocked|not in front/);
  x.state.active = '11'; x.state.windows[0].bounds = [5, 0, 100, 100];
  await refuse({ x: 10, y: 10 }, 'stale_view', /changed|moved/);
  x.state.windows[0].bounds = [0, 0, 100, 100];
  now += 21_000;
  await refuse({ x: 10, y: 10 }, 'stale_view', /older than 20 seconds/);
  const calls = x.state.calls.length;
  // Root-owned windows and browsers (whose address can't be checked here) are refused.
  for (const [pid, re] of [[104, /administrator/], [105, /browser/]] as const) {
    const y = fakeX11({ active: '21', windows: [{ id: '21', title: 'App', pid, bounds: [0, 0, 300, 100], color: [1, 1, 1] }] });
    const dd = new LinuxDesktop({ caps: X11, run: y.run, proc: y.proc, env: {} });
    const vv = (await dd.shot({})).viewId;
    await assert.rejects(dd.act('d.click', { viewId: vv, x: 5, y: 5 }), (e: Error) => re.test(e.message));
    assert.ok(!y.state.calls.some((c) => c.args.includes('click')), 'nothing was clicked');
  }
  assert.equal(x.state.calls.length, calls);
  // A locked screen refuses input.
  const locked = fakeX11({ active: '11' });
  const lrun: Run = async (cmd, args, o) => (cmd === 'loginctl' ? { code: 0, stdout: Buffer.from('yes\n'), stderr: '' } : locked.run(cmd, args, o));
  const ld = new LinuxDesktop({ caps: X11, run: lrun, proc: locked.proc, env: { XDG_SESSION_ID: '2' } });
  await assert.rejects(ld.act('d.click', { viewId: (await ld.shot({})).viewId, x: 5, y: 5 }), /locked/);
});

test('T162 X11: answering in the terminal raises the look\'s window again; a password field in focus is never typed into', async () => {
  const x = fakeX11({ active: '11' });
  let secret = false;
  const d = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {}, focusedSecret: async () => secret });
  x.state.active = '13'; await d.markOwnActive(); x.state.active = '11';
  const v = (await d.shot({})).viewId;
  x.state.active = '13'; // The person typed "once" in the hands terminal.
  await d.act('d.click', { viewId: v, x: 20, y: 20 });
  assert.deepEqual(x.state.calls.find((c) => c.args[0] === 'windowactivate')?.args, ['windowactivate', '--sync', '11']);
  secret = true;
  await assert.rejects(d.act('d.type', { viewId: v, x: 20, y: 20, text: 'hello' }), /password field/);
  assert.ok(!x.state.calls.some((c) => c.args[0] === 'type'), 'nothing typed');
});

test('T162 takeover: the person moving the pointer during a task pauses the hands; resume continues', async () => {
  const x = fakeX11({ active: '11' });
  const d = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {}, pollMs: 60_000 });
  let told = 0; d.onOwnerInput = () => { told++; };
  d.beginTask(false);
  assert.equal(await d.checkOwnerMoved(), false, 'first reading');
  const v = (await d.shot({})).viewId;
  await d.act('d.click', { viewId: v, x: 40, y: 40 }); // Sara's own move is not the person's.
  assert.equal(await d.checkOwnerMoved(), false);
  // Reaching for the terminal to answer is not a takeover.
  d.asking(true); x.state.pointer = [250, 50];
  assert.equal(await d.checkOwnerMoved(), false);
  d.asking(false);
  assert.equal(await d.checkOwnerMoved(), false, 'a new starting point after the answer');
  x.state.pointer = [90, 90];
  assert.equal(await d.checkOwnerMoved(), true);
  assert.equal(told, 1);
  await assert.rejects(d.act('d.click', { viewId: v, x: 40, y: 40 }), (e: Error & { code?: string }) => e.code === 'takeover');
  d.resume();
  await d.act('d.click', { viewId: v, x: 40, y: 40 });
  d.stop();
  await assert.rejects(d.act('d.click', { viewId: v, x: 40, y: 40 }), (e: Error & { code?: string }) => e.code === 'stopped');
  await assert.rejects(d.shot({}), (e: Error & { code?: string }) => e.code === 'stopped');
});

test('T162 Wayland: portal or grim pictures, ydotool input, nothing while a password manager runs', async () => {
  const calls: { cmd: string; args: string[]; input?: string }[] = [];
  const W = 40, H = 20;
  const run: Run = async (cmd, args, o = {}) => {
    calls.push({ cmd, args, ...(o.input !== undefined ? { input: o.input } : {}) });
    if (cmd === 'grim') return { code: 0, stdout: Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), Buffer.alloc(W * H * 3, 77)]), stderr: '' };
    return { code: 0, stdout: Buffer.alloc(0), stderr: '' };
  };
  let procs = ['sway', 'foot', 'node'];
  const caps: LinuxDesktopCaps = { session: 'wayland', capture: 'grim', input: 'ydotool', windows: false, launch: 'none', missing: [], install: '' };
  const d = new LinuxDesktop({ caps, run, env: { YDOTOOL_SOCKET: '/run/user/1000/.ydotool_socket' }, processes: () => procs });
  assert.deepEqual((await d.list()).windows, []);
  const s = await d.shot({});
  assert.deepEqual([s.w, s.h], [W, H]);
  await d.act('d.click', { viewId: s.viewId, x: 10, y: 5 });
  assert.deepEqual(calls.filter((c) => c.cmd === 'ydotool').map((c) => c.args), [['mousemove', '--absolute', '-x', '10', '-y', '5'], ['click', '0xC0']]);
  await d.act('d.type', { viewId: s.viewId, x: 10, y: 5, text: 'hi there' });
  assert.equal(calls.find((c) => c.args[0] === 'type')?.input, 'hi there');
  await d.act('d.keys', { viewId: s.viewId, x: 10, y: 5, combo: 'Shift+Tab' });
  assert.deepEqual(calls.filter((c) => c.args[0] === 'key').at(-1)?.args, ['key', '42:1', '15:1', '15:0', '42:0']);
  await d.act('d.scroll', { viewId: s.viewId, x: 10, y: 5, dy: 240 });
  assert.deepEqual(calls.at(-1)?.args, ['mousemove', '--wheel', '-x', '0', '-y', '-2']);
  // No window list: keys need a point so they can't land in some other window (the hands terminal included).
  await assert.rejects(d.act('d.keys', { viewId: s.viewId, combo: 'Enter' }), /give a point/);
  procs = [...procs, 'keepassxc'];
  await new Promise((r) => setTimeout(r, 510));
  await assert.rejects(d.shot({}), (e: Error & { code?: string }) => e.code === 'blocked_window' && /password manager/.test(e.message));
  await assert.rejects(d.act('d.click', { viewId: s.viewId, x: 10, y: 5 }), /password manager/);

  // The portal (GNOME/KDE): its PNG file is read, then removed.
  let removed = '';
  const portal = new LinuxDesktop({ caps: { ...caps, capture: 'portal', input: 'none', install: 'sudo apt install ydotool' }, run, env: {}, processes: () => [], portalShot: async () => ({ uri: process.platform === 'win32' ? 'file:///C:/tmp/Screenshot.png' : 'file:///tmp/Screenshot.png' }), readFile: () => encodePng(4, 2, new Uint8Array(24).fill(200)), removeFile: (p) => { removed = p; } });
  const ps = await portal.shot({});
  assert.deepEqual([ps.w, ps.h], [4, 2]);
  assert.match(removed, /Screenshot\.png$/);
  await assert.rejects(portal.act('d.click', { viewId: ps.viewId, x: 1, y: 1 }), (e: Error & { code?: string }) => e.code === 'perm_missing' && /Install: sudo apt install ydotool/.test(e.message));
});

test('T162 open an app: installed menu apps only, never paths, terminals or blocked apps', async () => {
  const x = fakeX11({ active: '11' });
  const files: Record<string, string> = { '/apps/org.gnome.TextEditor.desktop': '[Desktop Entry]\nName=Text Editor\nExec=gnome-text-editor\n', '/apps/org.keepassxc.KeePassXC.desktop': '[Desktop Entry]\nName=KeePassXC\n', '/apps/org.gnome.Terminal.desktop': '[Desktop Entry]\nName=Terminal\n', '/apps/hidden.desktop': '[Desktop Entry]\nName=Hidden\nNoDisplay=true\n' };
  const readFile = (p: string) => { const k = p.replaceAll('\\', '/').replace(/^[A-Za-z]:/, ''); if (!(k in files)) throw new Error('ENOENT'); return Buffer.from(files[k]); };
  const d = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {}, appDirs: ['/apps'], readFile });
  const r = await d.act('d.launch', { app: 'org.gnome.TextEditor' });
  assert.equal(r.launched, 'org.gnome.TextEditor');
  const gio = x.state.calls.find((c) => c.cmd === 'gio')!;
  assert.equal(gio.args[0], 'launch'); assert.match(gio.args[1].replaceAll('\\', '/'), /\/apps\/org\.gnome\.TextEditor\.desktop$/);
  for (const [app, re] of [['/usr/bin/xterm', /no paths/], ['rm -rf ~', /no paths/], ['org.keepassxc.KeePassXC', /blocked/], ['org.gnome.Terminal', /terminals/], ['hidden', /app menu/], ['nothing.here', /No installed app/]] as const) {
    await assert.rejects(d.act('d.launch', { app }), re, app);
  }
});

test('T162 the hands announce the desktop only when it is switched on, with the terminal as the approval surface', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sara-t162-'));
  try {
    const store = new PrivateStore(join(dir, 'store'), () => {});
    const plain = new LinuxHands({ server: 'http://127.0.0.1:7982', token: 'fixture', dir, store, info: { found: false, how: 'x' } });
    assert.ok(!(plain.hello().ops as string[]).some((o) => o.startsWith('d.')), 'no --desktop: no desktop ops (as before)');
    const x = fakeX11({ active: '11' });
    const desktop = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {} });
    const h = new LinuxHands({ server: 'http://127.0.0.1:7982', token: 'fixture', dir, store, info: { found: false, how: 'x' }, desktop, desktopConsent: async () => 'once' });
    const hello = h.hello() as { ops: string[]; perms: Record<string, boolean>; approvalsHere: boolean; optIn: { desktop: boolean } };
    for (const op of ['d.screens', 'd.windows', 'd.shot', 'd.elements', 'd.click', 'd.type', 'd.keys', 'd.scroll', 'd.drag', 'd.launch']) assert.ok(hello.ops.includes(op), op);
    assert.ok(!hello.ops.includes('d.tabs') && !hello.ops.includes('d.tabswitch'), 'browser tab strips are not read on Linux');
    assert.deepEqual(hello.perms, { capture: true, input: true, ax: false });
    assert.equal(hello.approvalsHere, true);
    assert.equal(hello.optIn.desktop, true);
    // The person moving the mouse pauses the whole device, browser included.
    desktop.onOwnerInput!();
    assert.throws(() => h.gate.check(), /takeover/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('T162 the terminal yes: once / task / refuse, and an answer within half a second is not taken', async () => {
  let t = 0;
  const term = (answer: string, after: number) => ({ ask: async (prompt: string) => { assert.match(prompt, /Sara wants to click in "Editor"/); t += after; return answer; } });
  const p = { op: 'd.click', task: 'k1', target: { name: 'Editor' }, choices: ['once', 'task'] as ('once' | 'task')[] };
  assert.equal(await desktopAsk(term('once', 2000), p, () => t), 'once');
  assert.equal(await desktopAsk(term('task', 2000), p, () => t), 'task');
  assert.equal(await desktopAsk(term('task', 2000), { ...p, choices: ['once'] }, () => t), 'deny');
  assert.equal(await desktopAsk(term('', 2000), p, () => t), 'deny');
  assert.equal(await desktopAsk(term('once', 100), p, () => t), 'deny', 'keys that arrive at once are not the person');
});

test('T162 through the real hands channel: a look, a local yes, a click; a refusal on this computer is final', async () => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  const auth = new OwnerAuth(dir);
  const hub = new HandsHub({ events: app.events!, known: () => auth.devices().filter((d) => d.kind === 'hands') });
  app.hands = hub;
  app.settings.update({ disclosureAcceptedAt: new Date().toISOString() });
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/api/hands/pair`, { method: 'POST', headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Fixture Linux', token: auth.newToken }) });
  const pair = await res.json() as { token: string; id: string };
  const x = fakeX11({ active: '11' });
  const desktop = new LinuxDesktop({ caps: X11, run: x.run, proc: x.proc, env: {} });
  let cards = 0; let answer: 'once' | 'deny' = 'once';
  const h = new LinuxHands({ server: base, token: pair.token, dir: join(dir, 'hands'), store: new PrivateStore(join(dir, 'store'), () => {}), info: { found: false, how: 'x' }, desktop, desktopConsent: async () => { cards++; return answer; } });
  h.opts.reconnect = false;
  try {
    await h.start();
    for (let i = 0; !hub.hello(pair.id) && i < 100; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hub.hello(pair.id)?.approvalsHere, true);
    const wins = await hub.request(pair.id, 'd.windows', {});
    assert.ok(JSON.stringify(wins.result).includes('"hidden":"password manager"'));
    const look = await hub.request(pair.id, 'd.shot', { maxEdge: 1280 });
    await hub.request(pair.id, 'd.click', { viewId: look.result.viewId, x: 30, y: 30, task: 't1' });
    assert.equal(cards, 1);
    assert.ok(x.state.calls.some((c) => c.args.join(' ') === 'mousemove --sync 30 30 click 1'));
    answer = 'deny';
    await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(hub.request(pair.id, 'd.click', { viewId: look.result.viewId, x: 60, y: 30, task: 't2', forceOnce: true }), (e: Error & { code?: string }) => e.code === 'denied_local');
    assert.ok(!x.state.calls.some((c) => c.args.join(' ').startsWith('mousemove --sync 60 30')), 'a refused action never runs');
  } finally {
    await h.stop(); hub.closeAll();
    await new Promise<void>((r) => server.close(() => r()));
    server.closeAllConnections(); app.store.close(); cleanup();
  }
});
