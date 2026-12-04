// T212 C10 (owner, 2026-12-04): phone apps on the server.
// - The Android emulator is OPT-IN (Settings → Projects & building → Debugging and profiling, "Phone
//   emulator": off by default), one at a time, headless (-no-window, no audio, software GPU), with a
//   time limit, a core cap and a memory cap (src/langs/store.ts), as a job in the jobs strip that its
//   Stop ends. The owner's click (or their OK on her tool's card) starts it. Linux without KVM gets a plain
//   reason instead (an emulator without hardware acceleration is too slow to use).
// - APK builds are the existing build recipes (src/platform/builds.ts: Expo, Gradle/React Native,
//   Flutter); "Install on the emulator" puts the newest APK on the running emulator with adb, and the
//   project's Android preview (src/build/preview-kinds.ts) shows its screen.
// - Expo and React Native starters are in templates/starters (expo-app, react-native-app).
// - Tauri mobile is offered ONLY on a host with WebKitGTK 4.1 (a Linux with the Tauri 2 packages);
//   every other host gets a plain reason (`tauriMobile`). The recipe template appears only then.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { readDevtoolsRecord } from '../devtools.ts';
import { prereqService } from '../routes/prereqs.ts';
import { CHECKS } from '../platform/toolchain.ts';
import { projectConversation } from '../platform/common.ts';
import type { Project } from '../planner.ts';
import { asJob, langDeps, stoppedLine, tail } from './run.ts';
import { langLimits, LangError } from './store.ts';

const exe = (name: string) => (langDeps.platform === 'win32' ? `${name}.exe` : name);

/** The Android SDK folder on this computer (ANDROID_HOME, ANDROID_SDK_ROOT or the usual places), or undefined. */
export function sdkRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const home = env.HOME ?? env.USERPROFILE ?? '';
  const places = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Android', 'Sdk') : undefined, home ? join(home, 'Library', 'Android', 'sdk') : undefined, home ? join(home, 'Android', 'Sdk') : undefined];
  for (const p of places) if (p && langDeps.exists(join(p, 'platform-tools', exe('adb')))) return p;
  return undefined;
}

export interface EmulatorSession {
  avd: string;
  projectId: number;
  startedAt: string;
  endsAt: string;
  jobId: number | null;
}

export interface EmulatorState {
  /** The owner turned the emulator on (Settings). */
  on: boolean;
  sdk: boolean;
  emulator: boolean;
  avds: string[];
  /** Linux: /dev/kvm is there (null elsewhere: the emulator finds its own acceleration). */
  kvm: boolean | null;
  minutes: number;
  cores: number;
  memoryMb: number;
  running: EmulatorSession | null;
  /** Why it can't start now (plain; null when it can). */
  reason: string | null;
  /** The reason points to the toolchain doctor. */
  doctor?: boolean;
  /** Which reason (the page words it): off, sdk, emulator, avd, kvm, running. */
  code?: 'off' | 'sdk' | 'emulator' | 'avd' | 'kvm' | 'running';
}

let session: (EmulatorSession & { stop: () => void; done: Promise<unknown> }) | null = null;

const emulatorBin = (sdk: string | undefined): string | undefined => (sdk && langDeps.exists(join(sdk, 'emulator', exe('emulator'))) ? join(sdk, 'emulator', exe('emulator')) : langDeps.which('emulator'));

/** The virtual phones (AVDs) the SDK has (emulator -list-avds; a few seconds at most). */
export async function listAvds(bin: string, sdk: string | undefined): Promise<string[]> {
  const r = await langDeps.exec(bin, ['-list-avds'], { cwd: sdk ?? process.cwd(), cores: 1, timeoutMs: 15_000, env: sdkEnv(sdk), maxBytes: 20_000 });
  return r.code === 0 ? r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.-]{1,80}$/.test(l)) : [];
}

const sdkEnv = (sdk: string | undefined): Record<string, string> => (sdk ? { ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk, ...(process.env.ANDROID_AVD_HOME ? { ANDROID_AVD_HOME: process.env.ANDROID_AVD_HOME } : {}) } : {});

/** The lines the owner runs once (the SDK's own tools). */
export const SDK_LINE = 'sdkmanager "emulator" "platform-tools" "system-images;android-35;google_apis;x86_64"';
export const AVD_LINE = 'avdmanager create avd -n Pixel -k "system-images;android-35;google_apis;x86_64" -d pixel_7';

export async function emulatorState(app: AppContext): Promise<EmulatorState> {
  const l = langLimits(app.settings.get());
  const sdk = sdkRoot();
  const bin = emulatorBin(sdk);
  const avds = bin ? await listAvds(bin, sdk) : [];
  const kvm = langDeps.platform === 'linux' ? langDeps.exists('/dev/kvm') : null;
  const running = session ? publicSession(session) : null;
  let reason: string | null = null;
  let doctor = false;
  let code: EmulatorState['code'];
  if (!l.emulator) [reason, code] = ['The phone emulator is off. Turn it on in Settings → Projects & building → Debugging and profiling.', 'off'];
  else if (!sdk) [reason, code, doctor] = ['The Android SDK is not on this server. Install it from the Toolchain card.', 'sdk', true];
  else if (!bin) [reason, code] = [`The Android emulator is not installed in the SDK. Run: ${SDK_LINE}`, 'emulator'];
  else if (!avds.length) [reason, code] = [`There is no virtual phone yet. Make one: ${AVD_LINE}`, 'avd'];
  else if (kvm === false) [reason, code] = ['This server has no hardware acceleration (/dev/kvm), so an emulator would be far too slow. Use a real phone with USB debugging, or Expo Go.', 'kvm'];
  else if (running) [reason, code] = ['A virtual phone is running already.', 'running'];
  return { on: l.emulator, sdk: Boolean(sdk), emulator: Boolean(bin), avds, kvm, minutes: l.emulatorMinutes, cores: l.cores, memoryMb: l.emulatorMemoryMb, running, reason, ...(doctor ? { doctor } : {}), ...(code ? { code } : {}) };
}

const publicSession = (s: EmulatorSession): EmulatorSession => ({ avd: s.avd, projectId: s.projectId, startedAt: s.startedAt, endsAt: s.endsAt, jobId: s.jobId });

/** The emulator's command line (headless, capped). */
export function emulatorArgs(avd: string, cores: number, memoryMb: number): string[] {
  return ['-avd', avd, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save', '-gpu', 'swiftshader_indirect', '-cores', String(cores), '-memory', String(memoryMb), '-no-metrics'];
}

/** Starts a virtual phone (after the owner's click or OK). One at a time; it stops by itself at the limit. */
export async function startEmulator(app: AppContext, p: Project, avdRaw?: string): Promise<EmulatorSession> {
  const st = await emulatorState(app);
  if (st.running) throw new LangError('A virtual phone is running already. Stop it first.', 409);
  if (st.reason) throw new LangError(st.reason, 409);
  const avd = avdRaw ? String(avdRaw) : st.avds[0];
  if (!st.avds.includes(avd)) throw new LangError(`There is no virtual phone called "${avd}". There are: ${st.avds.join(', ')}.`, 404);
  const sdk = sdkRoot();
  const bin = emulatorBin(sdk)!;
  const now = app.now();
  const limitMs = st.minutes * 60_000;
  const ac = new AbortController();
  const conv = projectConversation(app, p);
  const s: EmulatorSession = { avd, projectId: p.id, startedAt: now.toISOString(), endsAt: new Date(now.getTime() + limitMs).toISOString(), jobId: null };
  const job = asJob(app, p, conv, `Phone emulator: ${avd}`, limitMs, async (signal, progress) => {
    progress(`Starting ${avd} (at most ${st.minutes} minutes, ${st.cores} cores)`);
    const r = await langDeps.exec(bin, emulatorArgs(avd, st.cores, st.memoryMb), { cwd: sdk ?? process.cwd(), cores: st.cores, timeoutMs: limitMs, signal: AbortSignal.any([signal, ac.signal]), env: sdkEnv(sdk), onLine: progress, maxBytes: 40_000 });
    const why = stoppedLine(r, st.minutes);
    return { ok: r.code === 0 || r.stoppedBy !== undefined, output: why ?? (r.code === 0 ? `The virtual phone ${avd} was closed.` : `The emulator ended: ${tail(r.out)}`) };
  });
  s.jobId = job.jobId;
  const done = job.done.finally(() => {
    if (session?.startedAt === s.startedAt) session = null;
  });
  session = { ...s, stop: () => ac.abort(), done };
  return s;
}

/** Stops the running virtual phone (true when one was running). */
export function stopEmulator(): boolean {
  if (!session) return false;
  session.stop();
  return true;
}

/** Tests and shutdown: the running session's end. */
export async function emulatorEnded(): Promise<void> {
  await session?.done;
}

/** The newest APK the project's builds made (Gradle, Expo prebuild, Flutter, Tauri), or undefined. */
export function newestApk(dir: string): string | undefined {
  const roots = ['android/app/build/outputs/apk', 'app/build/outputs/apk', 'build/app/outputs/flutter-apk', 'src-tauri/gen/android/app/build/outputs/apk'];
  let best: { f: string; t: number } | undefined;
  const walk = (d: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const f = join(d, n);
      let st;
      try {
        st = statSync(f);
      } catch {
        continue;
      }
      if (st.isDirectory() && depth < 4) walk(f, depth + 1);
      else if (n.endsWith('.apk') && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs };
    }
  };
  for (const r of roots) walk(join(dir, r), 0);
  return best?.f;
}

/** Installs the newest APK on the running virtual phone (adb install -r; two minutes at most). */
export async function installApk(app: AppContext, p: Project, dir: string): Promise<string> {
  if (!session) throw new LangError('Start the virtual phone first.', 409);
  const apk = newestApk(dir);
  if (!apk) throw new LangError('No APK yet. Run the Android recipe in Builds and installers (Ship tab) first.', 409);
  const sdk = sdkRoot();
  const adb = sdk ? join(sdk, 'platform-tools', exe('adb')) : 'adb';
  const l = langLimits(app.settings.get());
  const r = await langDeps.exec(adb, ['install', '-r', apk], { cwd: dir, cores: l.cores, timeoutMs: 120_000, env: sdkEnv(sdk), maxBytes: 20_000 });
  if (r.code !== 0) throw new LangError(stoppedLine(r, 2) ?? `adb could not install it: ${tail(r.out)}`, 502);
  return apk.slice(dir.length + 1).replace(/\\/g, '/');
}

export interface TauriMobile {
  ok: boolean;
  /** Plain words: why it is not offered here (null when it is). */
  reason: string | null;
  /** os (not Linux), webkit40 (this Linux has 4.0 only), missing (WebKitGTK 4.1 is not installed). */
  code?: 'os' | 'webkit40' | 'missing';
}

/** Is Tauri mobile offered on this host? Only where WebKitGTK 4.1 is installed. */
export function tauriMobile(app: AppContext): TauriMobile {
  const svc = prereqService(app);
  const os = svc.d.platform ?? langDeps.platform;
  if (os !== 'linux') return { ok: false, code: 'os', reason: `Tauri mobile is only offered on a Linux server with WebKitGTK 4.1. This computer runs ${os === 'win32' ? 'Windows' : os === 'darwin' ? 'macOS' : os}.` };
  if (svc.detectOther(CHECKS.webkitgtk).found) return { ok: true, reason: null };
  if (readDevtoolsRecord(app.now())?.tools?.tauri?.code === 'webkit40') return { ok: false, code: 'webkit40', reason: 'This Linux has WebKitGTK 4.0 only, so Tauri mobile is not offered. It needs WebKitGTK 4.1 (a newer Linux, like AlmaLinux or Rocky 9, or Ubuntu 22.04 and later).' };
  return { ok: false, code: 'missing', reason: 'WebKitGTK 4.1 is not installed here yet. Install developer tools on the Toolchain card, then Tauri mobile is offered.' };
}

/** Her words for the emulator's state. */
export function emulatorText(st: EmulatorState, tm: TauriMobile): string {
  const lines = [`Phone emulator: ${st.on ? 'on' : 'off'} (limit ${st.minutes} minutes, ${st.cores} cores, ${st.memoryMb} MB).`];
  if (st.running) lines.push(`Running: ${st.running.avd} since ${st.running.startedAt}, stops by ${st.running.endsAt}.`);
  else if (st.reason) lines.push(st.reason);
  else lines.push(`Ready to start. Virtual phones: ${st.avds.join(', ')}.`);
  lines.push(tm.ok ? 'Tauri mobile: offered here (WebKitGTK 4.1 is installed).' : `Tauri mobile: ${tm.reason}`);
  return lines.join('\n');
}
