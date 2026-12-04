// T212 group G (C10): the Android emulator is opt-in, one at a time, headless, time-limited and capped;
// a server without KVM gets a plain reason; the newest APK installs on it; Tauri mobile is offered only
// where WebKitGTK 4.1 is installed (the recipe template too). Fakes only: `langDeps` answers for the
// SDK, the emulator and adb, and a PrereqService with a fake computer answers for WebKitGTK.
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { emulatorArgs, emulatorEnded, emulatorState, emulatorText, installApk, newestApk, startEmulator, stopEmulator, tauriMobile } from '../src/langs/mobile.ts';
import { langDeps, type CappedOpts, type CappedRun } from '../src/langs/run.ts';
import { cleanLangLimits, LangError, langLimits, LANG_DEFAULTS } from '../src/langs/store.ts';
import { recipeTemplates } from '../src/platform/builds.ts';
import { platformProject } from '../src/platform/common.ts';
import { PrereqService } from '../src/prereqs/service.ts';
import { usePrereqService } from '../src/routes/prereqs.ts';
import { buildRig } from './t208c-rig.ts';

const SDK = '/opt/android-sdk';
type Call = { cmd: string; args: string[]; o: CappedOpts };

/** A Linux server with the Android SDK (and KVM unless `kvm: false`); the emulator runs until stopped. */
function fakeAndroid(t: { after: (fn: () => void | Promise<void>) => void }, o: { avds?: string[]; kvm?: boolean; emulator?: boolean } = {}) {
  const saved = { ...langDeps };
  const env = { ...process.env };
  process.env.ANDROID_HOME = SDK;
  const files = new Set([`${SDK}/platform-tools/adb`, ...(o.emulator === false ? [] : [`${SDK}/emulator/emulator`]), ...(o.kvm === false ? [] : ['/dev/kvm'])]);
  const calls: Call[] = [];
  langDeps.platform = 'linux';
  langDeps.exists = (p) => files.has(p.replace(/\\/g, '/'));
  langDeps.which = () => undefined;
  langDeps.exec = async (cmd, args, opts): Promise<CappedRun> => {
    calls.push({ cmd: cmd.replace(/\\/g, '/'), args, o: opts });
    if (args[0] === '-list-avds') return { code: 0, out: `${(o.avds ?? ['Pixel']).join('\n')}\n` };
    if (args[0] === '-avd') {
      // Runs until its signal (the limit, the strip's Stop or stopEmulator).
      await new Promise<void>((res) => (opts.signal?.aborted ? res() : opts.signal?.addEventListener('abort', () => res())));
      return { code: null, out: 'emulator: INFO: boot completed\n', stoppedBy: 'stop' };
    }
    if (args[0] === 'install') return { code: 0, out: 'Success\n' };
    return { code: 1, out: 'unknown' };
  };
  t.after(async () => {
    stopEmulator();
    await emulatorEnded();
    Object.assign(langDeps, saved);
    process.env.ANDROID_HOME = env.ANDROID_HOME;
    if (env.ANDROID_HOME === undefined) delete process.env.ANDROID_HOME;
  });
  return calls;
}

test('C10 limits: the emulator is off by default; the limits are checked', () => {
  assert.equal(LANG_DEFAULTS.emulator, false);
  assert.deepEqual(langLimits({}), LANG_DEFAULTS);
  assert.deepEqual(cleanLangLimits({ emulator: true, emulatorMinutes: 30, cores: 1 }, {}), { emulator: true, emulatorMinutes: 30, cores: 1 });
  assert.deepEqual(cleanLangLimits({ cores: 3 }, { langs: { kernelMinutes: 4 } }), { kernelMinutes: 4, cores: 3 });
  for (const bad of [{ emulator: 'yes' }, { emulatorMinutes: 500 }, { emulatorMemoryMb: 100 }, { kernelMinutes: 0 }, { cores: 99 }]) assert.throws(() => cleanLangLimits(bad, {}), LangError, JSON.stringify(bad));
});

test('C10 emulator: refused while off; then headless, capped and time-limited, one at a time; stops on demand', async (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  const calls = fakeAndroid(t);
  const off = await emulatorState(r.app);
  assert.equal(off.code, 'off');
  await assert.rejects(startEmulator(r.app, p), /The phone emulator is off/);
  assert.equal(calls.filter((c) => c.args[0] === '-avd').length, 0, 'nothing started');
  r.app.settings.update({ langs: { emulator: true, emulatorMinutes: 7, emulatorMemoryMb: 3072, cores: 1 } } as never);
  const ready = await emulatorState(r.app);
  assert.deepEqual([ready.code, ready.avds, ready.kvm, ready.minutes], [undefined, ['Pixel'], true, 7]);
  assert.match(emulatorText(ready, { ok: false, code: 'os', reason: 'x' }), /Ready to start\. Virtual phones: Pixel/);
  await assert.rejects(startEmulator(r.app, p, 'Galaxy'), (e: unknown) => e instanceof LangError && e.status === 404);
  const s = await startEmulator(r.app, p);
  assert.equal(s.avd, 'Pixel');
  assert.equal(Date.parse(s.endsAt) - Date.parse(s.startedAt), 7 * 60_000);
  await new Promise((res) => setTimeout(res, 20));
  const run = calls.find((c) => c.args[0] === '-avd')!;
  assert.deepEqual(run.args, emulatorArgs('Pixel', 1, 3072));
  for (const flag of ['-no-window', '-no-audio', '-gpu', 'swiftshader_indirect']) assert.ok(run.args.includes(flag), flag);
  assert.equal(run.o.cores, 1);
  assert.equal(run.o.timeoutMs, 7 * 60_000);
  assert.equal(run.cmd, `${SDK}/emulator/emulator`);
  assert.equal((await emulatorState(r.app)).code, 'running');
  await assert.rejects(startEmulator(r.app, p), (e: unknown) => e instanceof LangError && e.status === 409);
  assert.equal(stopEmulator(), true);
  await emulatorEnded();
  assert.equal((await emulatorState(r.app)).running, null);
  assert.equal(stopEmulator(), false);
});

test('C10 emulator: no KVM, no emulator package or no virtual phone each give a plain reason', async (t) => {
  const r = buildRig(t, { git: false });
  r.app.settings.update({ langs: { emulator: true } } as never);
  fakeAndroid(t, { kvm: false });
  const st = await emulatorState(r.app);
  assert.equal(st.code, 'kvm');
  assert.match(st.reason ?? '', /no hardware acceleration \(\/dev\/kvm\).*Expo Go/);
  fakeAndroid(t, { avds: [] });
  assert.equal((await emulatorState(r.app)).code, 'avd');
  fakeAndroid(t, { emulator: false });
  const noEmu = await emulatorState(r.app);
  assert.equal(noEmu.code, 'emulator');
  assert.match(noEmu.reason ?? '', /sdkmanager "emulator"/);
});

test('C10 APK: the newest one installs on the running virtual phone with adb (two minutes at most)', async (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  const calls = fakeAndroid(t);
  r.app.settings.update({ langs: { emulator: true } } as never);
  await assert.rejects(installApk(r.app, p, r.wsDir), /Start the virtual phone first/);
  await startEmulator(r.app, p);
  await assert.rejects(installApk(r.app, p, r.wsDir), /No APK yet/);
  const out = join(r.wsDir, 'android', 'app', 'build', 'outputs', 'apk', 'debug');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'old.apk'), 'a');
  writeFileSync(join(out, 'app-debug.apk'), 'b');
  utimesSync(join(out, 'old.apk'), new Date('2026-01-01'), new Date('2026-01-01'));
  assert.match(newestApk(r.wsDir) ?? '', /app-debug\.apk$/);
  assert.equal(await installApk(r.app, p, r.wsDir), 'android/app/build/outputs/apk/debug/app-debug.apk');
  const adb = calls.find((c) => c.args[0] === 'install')!;
  assert.equal(adb.cmd, `${SDK}/platform-tools/adb`);
  assert.equal(adb.args[1], '-r');
  assert.equal(adb.o.timeoutMs, 120_000);
});

test('C10 Tauri mobile: only with WebKitGTK 4.1; other hosts get the reason and no Android recipe', (t) => {
  const r = buildRig(t, { git: false });
  const files = new Set<string>();
  const svcFor = (platform: string) =>
    new PrereqService({ platform: platform as never, arch: 'x64', env: { PATH: '/usr/bin', HOME: '/home/alex' }, exists: (f) => files.has(f), list: () => [], version: () => undefined, tmpRoot: join(r.dir, 'cache'), setting: () => 'ask', runner: async () => ({ code: 0, out: '' }) as never });
  usePrereqService(r.app, svcFor('win32'));
  const win = tauriMobile(r.app);
  assert.deepEqual([win.ok, win.code], [false, 'os']);
  assert.match(win.reason ?? '', /only offered on a Linux server with WebKitGTK 4\.1.*Windows/);
  usePrereqService(r.app, svcFor('linux'));
  assert.equal(tauriMobile(r.app).code, 'missing');
  files.add('/usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0');
  assert.deepEqual(tauriMobile(r.app), { ok: true, reason: null });
  const facts = { stacks: ['tauri'], pm: 'npm' } as never;
  assert.ok(!recipeTemplates(facts).some((x) => x.key === 'tauri-android'), 'not without the host fact');
  assert.ok(!recipeTemplates(facts, { tauriMobile: false }).some((x) => x.key === 'tauri-android'));
  assert.ok(recipeTemplates(facts, { tauriMobile: true }).some((x) => x.key === 'tauri-android'));
});
