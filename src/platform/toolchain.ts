// T208 D item 22: the toolchain doctor. Per project (its kind, its brief's stack and its files) what is
// needed to build it: Node, Python, the .NET SDK, Rust, Java and the Android SDK, Xcode on the owner's
// Mac (over SSH), Expo, the Tauri prerequisites, signing and packaging tools. Each is checked where it
// runs and shown as a step-by-step checklist. Installs go through the existing program installer
// (src/prereqs: winget, Homebrew, the Linux package manager; the approval card; nothing paid); what
// Sara can't install is a link and the exact lines to run. `toolchainStatus(app, projectId)` is the
// export group C's previews use for "you need X first".
import type { AppContext } from '../chat.ts';
import { DEVTOOLS_PROGRAMS, devtoolsInfo, DevtoolsError, devtoolsHow, requestDevtools, type DevToolsInfo, type LangPackId } from '../devtools.ts';
import { packsView, type PacksView } from '../langs/packs.ts';
import { getBrief } from '../project-brief.ts';
import type { Program, ProgramId } from '../prereqs/catalog.ts';
import type { Detection } from '../prereqs/detect.ts';
import { prereqService } from '../routes/prereqs.ts';
import { clean, getConfig, platformDeps, platformProject, PlatformError, setConfig, workspaceOf } from './common.ts';
import { projectStacks, type StackFacts, type StackId } from './stack.ts';
import { existsSync } from 'node:fs';
import { ADAPTER_INSTALL } from '../devloop/adapters.ts';
import { join } from 'node:path';

export type ToolState = 'ok' | 'missing' | 'old' | 'unchecked' | 'project';
/** T212 C2: 'debug' holds the debug adapters a stack can use (optional, like signing). */
/** T212 group G: 'extra' holds optional language and game tools (kotlinc, luacheck, busted). */
export type ToolGroup = 'build' | 'mac' | 'signing' | 'debug' | 'extra';
export type ToolInstall =
  | { kind: 'program'; program: ProgramId }
  | { kind: 'manual'; url: string; lines?: string[] }
  | { kind: 'command'; command: string }
  | { kind: 'mac' }
  /** T212 C17: a language pack, installed like the developer tools (the root updater on a Linux server). */
  | { kind: 'pack'; pack: LangPackId };

export interface ToolchainItem {
  id: string;
  name: string;
  group: ToolGroup;
  state: ToolState;
  version?: string;
  /** For her (English); the page has its own words per id. */
  why: string;
  /** Only needed for signed releases or installers (not counted in "ready"). */
  optional?: boolean;
  install?: ToolInstall;
}

export interface MacCheck {
  at: string;
  server: string;
  serverName?: string;
  ok: boolean;
  macos?: string;
  xcode?: string;
  pods?: string;
  notarytool?: boolean;
  /** How many code-signing identities the Mac's keychain has (never their names). */
  identities?: number;
  error?: string;
}

export interface ToolchainStatus {
  projectId: number;
  kind: string;
  stacks: StackId[];
  why: StackFacts['why'];
  /** Where Sara runs (the local checks are for this computer). */
  platform: string;
  items: ToolchainItem[];
  ready: boolean;
  missing: string[];
  mac: { server: string | null; last: MacCheck | null };
  /** No toolchain needed (a document or plan project). */
  nothing: boolean;
  /** T209: the developer tools of this server (installed with Noetrel or the update, or why not). */
  devtools: DevToolsInfo;
  /** T212 C17: the language packs (Go, Java, Kotlin, PHP, Python) and how they install here. */
  packs: PacksView;
}

/** T212 C17: the language pack a program belongs to (on a Linux server it installs through the root updater). */
const PACK_OF: Partial<Record<ProgramId, LangPackId>> = { go: 'go', jdk: 'java', kotlin: 'kotlin', php: 'php', python: 'python' };

export interface PlatformServers {
  macServer: string | null;
  linuxServer: string | null;
}
export function platformServers(app: AppContext): PlatformServers {
  const s = getConfig<Partial<PlatformServers>>(app, 0, 'servers') ?? {};
  return { macServer: s.macServer ?? null, linuxServer: s.linuxServer ?? null };
}
export function setPlatformServers(app: AppContext, patch: Record<string, unknown>): PlatformServers {
  const cur = platformServers(app);
  for (const k of ['macServer', 'linuxServer'] as const) {
    if (patch[k] === undefined) continue;
    const v = patch[k] === null || patch[k] === '' ? null : String(patch[k]);
    if (v && !app.ssh?.find(v)) throw new PlatformError('Pick one of your SSH servers (Settings → Projects & building → Servers over SSH).');
    cur[k] = v ? app.ssh!.find(v)!.id : null;
  }
  setConfig(app, 0, 'servers', cur);
  return cur;
}

/** A check-only program (not in the installer's catalog): how to find it. */
const look = (id: string, name: string, detect: Program['detect']): Program => ({ id: id as ProgramId, name, url: '', detect });

export const CHECKS = {
  androidSdk: look('android-sdk', 'Android SDK', { commands: ['adb'], paths: { win32: ['{LOCALAPPDATA}\\Android\\Sdk\\platform-tools\\adb.exe'], darwin: ['{HOME}/Library/Android/sdk/platform-tools/adb'], linux: ['{HOME}/Android/Sdk/platform-tools/adb'] } }),
  msvc: look('msvc', 'Visual Studio C++ Build Tools', { commands: [], paths: { win32: ['{ProgramFiles(x86)}\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC', '{ProgramFiles}\\Microsoft Visual Studio\\2022\\*\\VC\\Tools\\MSVC'] } }),
  webview2: look('webview2', 'Microsoft Edge WebView2', { commands: [], paths: { win32: ['{ProgramFiles(x86)}\\Microsoft\\EdgeWebView\\Application\\*\\msedgewebview2.exe', '{ProgramFiles}\\Microsoft\\EdgeWebView\\Application\\*\\msedgewebview2.exe'] } }),
  signtool: look('signtool', 'Windows SDK signing tools', { commands: ['signtool'], paths: { win32: ['{ProgramFiles(x86)}\\Windows Kits\\10\\bin\\*\\x64\\signtool.exe'] } }),
  makeappx: look('makeappx', 'Windows SDK MSIX packer', { commands: ['makeappx'], paths: { win32: ['{ProgramFiles(x86)}\\Windows Kits\\10\\bin\\*\\x64\\makeappx.exe'] } }),
  wix: look('wix', 'WiX Toolset', { commands: ['wix'], paths: { win32: ['{USERPROFILE}\\.dotnet\\tools\\wix.exe'] } }),
  xcodeClt: look('xcode-clt', 'Xcode command line tools', { commands: [], paths: { darwin: ['/Library/Developer/CommandLineTools/usr/bin/clang', '/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild'] } }),
  webkitgtk: look('webkitgtk', 'WebKitGTK (Tauri on Linux)', { commands: [], paths: { linux: ['/usr/include/webkitgtk-4.1', '/usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0', '/usr/lib64/libwebkit2gtk-4.1.so.0', '/usr/lib/libwebkit2gtk-4.1.so.0'] } }),
  appimagetool: look('appimagetool', 'appimagetool', { commands: ['appimagetool'], paths: { linux: ['{HOME}/.local/bin/appimagetool'] } }),
  dpkg: look('dpkg-deb', 'dpkg-deb', { commands: ['dpkg-deb'], paths: { linux: ['/usr/bin/dpkg-deb'] } }),
  // T212 C2: the debug adapters (src/devloop/adapters.ts); node needs none (its own inspector).
  debugpy: look('debugpy', 'debugpy (Python debugger)', { commands: ['debugpy-adapter', 'debugpy'], paths: { linux: ['{HOME}/.local/bin/debugpy-adapter'], darwin: ['{HOME}/.local/bin/debugpy-adapter'] } }),
  netcoredbg: look('netcoredbg', 'netcoredbg (.NET debugger)', { commands: ['netcoredbg'], paths: { linux: ['{HOME}/.local/bin/netcoredbg', '/usr/local/bin/netcoredbg'], win32: ['{USERPROFILE}\\netcoredbg\\netcoredbg.exe'] } }),
  lldbDap: look('lldb-dap', 'lldb-dap (Rust debugger)', { commands: ['lldb-dap', 'lldb-vscode'], paths: { linux: ['/usr/bin/lldb-dap', '/usr/bin/lldb-vscode'], win32: ['{ProgramFiles}\\LLVM\\bin\\lldb-dap.exe'], darwin: ['/Applications/Xcode.app/Contents/Developer/usr/bin/lldb-dap'] } }),
  flutter: look('flutter', 'Flutter', { commands: ['flutter'], paths: { win32: ['{USERPROFILE}\\flutter\\bin\\flutter.bat'], darwin: ['{HOME}/flutter/bin/flutter', '/opt/homebrew/bin/flutter'], linux: ['{HOME}/flutter/bin/flutter', '/snap/bin/flutter'] } }),
  // T212 C18: game projects (Godot's headless export; the WoW addon lint and test harness).
  godot: look('godot', 'Godot', { commands: ['godot', 'godot4', 'godot-headless'], paths: { win32: ['{LOCALAPPDATA}\\Programs\\Godot\\godot.exe'], darwin: ['/Applications/Godot.app/Contents/MacOS/Godot'], linux: ['/usr/local/bin/godot', '/usr/bin/godot', '/snap/bin/godot', '{HOME}/.local/bin/godot'] } }),
  lua: look('lua', 'Lua 5.1', { commands: ['lua5.1', 'luajit', 'lua'], paths: { linux: ['/usr/bin/lua5.1', '/usr/bin/luajit'] } }),
  luacheck: look('luacheck', 'luacheck (Lua lint)', { commands: ['luacheck'], paths: { linux: ['/usr/local/bin/luacheck', '/usr/bin/luacheck', '{HOME}/.luarocks/bin/luacheck'] } }),
  busted: look('busted', 'busted (Lua tests)', { commands: ['busted'], paths: { linux: ['/usr/local/bin/busted', '{HOME}/.luarocks/bin/busted'] } }),
  // T212 C19: notebooks (her own Jupyter comes from the Notebooks and charts card on the Build tab).
  jupyter: look('jupyter', 'Jupyter', { commands: ['jupyter'], paths: { linux: ['{HOME}/tools/jupyter/bin/jupyter', '/usr/bin/jupyter', '{HOME}/.local/bin/jupyter'] } }),
};

/** The programs a project needs, from its stacks and where Sara runs. */
function plan(stacks: StackId[], os: string, hasGit: boolean): { kind: 'program' | 'check' | 'expo' | 'mac'; id: string; why: string; optional?: boolean; debug?: true; extra?: true }[] {
  const has = (...s: StackId[]) => s.some((x) => stacks.includes(x));
  const out: { kind: 'program' | 'check' | 'expo' | 'mac'; id: string; why: string; optional?: boolean; debug?: true; extra?: true }[] = [];
  const add = (x: (typeof out)[number]) => {
    if (!out.some((o) => o.id === x.id)) out.push(x);
  };
  const code = stacks.some((s) => s !== 'document');
  if (code && hasGit) add({ kind: 'program', id: 'git', why: 'version control for the project' });
  if (has('node', 'web', 'pwa', 'expo', 'react-native', 'electron', 'tauri', 'extension')) add({ kind: 'program', id: 'node', why: 'runs the project’s scripts and builds' });
  if (has('expo')) add({ kind: 'expo', id: 'expo', why: 'Expo runs the phone app (npx expo)' });
  if (has('python')) add({ kind: 'program', id: 'python', why: 'runs the Python code' });
  if (has('dotnet', 'wpf', 'winui', 'maui')) add({ kind: 'program', id: 'dotnet', why: 'builds the .NET project' });
  if (has('rust', 'tauri')) add({ kind: 'program', id: 'rust', why: has('tauri') ? 'Tauri builds its app with Rust' : 'builds the Rust code' });
  if (has('go')) add({ kind: 'program', id: 'go', why: 'builds the Go code' });
  if (has('flutter')) add({ kind: 'check', id: 'flutter', why: 'builds the Flutter app' });
  if (has('android', 'react-native') || (has('expo') && has('android'))) {
    add({ kind: 'program', id: 'jdk', why: 'Gradle needs a Java JDK for Android builds' });
    add({ kind: 'check', id: 'androidSdk', why: 'the Android SDK builds and runs the Android app' });
  }
  // T212 C17: the language packs' programs (a plain Java or Kotlin project needs no Android SDK).
  if (has('java', 'kotlin')) add({ kind: 'program', id: 'jdk', why: has('kotlin') ? 'Kotlin builds with Gradle and a Java JDK' : 'builds the Java code (javac, Gradle or Maven)' });
  if (has('kotlin')) add({ kind: 'program', id: 'kotlin', why: 'runs Kotlin scripts and small programs (projects build with Gradle)', optional: true, extra: true });
  if (has('php')) add({ kind: 'program', id: 'php', why: 'runs the PHP code and Composer' });
  // T212 C18: game projects.
  if (has('godot')) add({ kind: 'check', id: 'godot', why: 'exports the Godot game (headless, with its export templates)' });
  if (has('wow-addon')) {
    add({ kind: 'check', id: 'lua', why: 'runs the addon’s tests (tests/run.lua)' });
    add({ kind: 'check', id: 'luacheck', why: 'the full Lua lint with the WoW API (without it: syntax and light checks)', optional: true, extra: true });
    add({ kind: 'check', id: 'busted', why: 'runs spec/ tests (busted)', optional: true, extra: true });
  }
  // T212 C19: notebooks.
  if (has('notebook')) {
    add({ kind: 'program', id: 'python', why: 'runs the notebooks’ code' });
    add({ kind: 'check', id: 'jupyter', why: 'runs the notebooks on this server (the Notebooks and charts card installs her own)' });
  }
  if (has('tauri')) {
    if (os === 'win32') {
      add({ kind: 'check', id: 'msvc', why: 'Rust on Windows needs the C++ build tools' });
      add({ kind: 'check', id: 'webview2', why: 'Tauri apps show their window with WebView2' });
    }
    if (os === 'darwin') add({ kind: 'check', id: 'xcodeClt', why: 'Rust on a Mac needs the command line tools' });
    if (os === 'linux') add({ kind: 'check', id: 'webkitgtk', why: 'Tauri apps on Linux show their window with WebKitGTK' });
  }
  if (has('ios', 'swift', 'macos') || has('react-native') || (has('expo') && has('ios'))) add({ kind: 'mac', id: 'xcode', why: 'iOS and Mac apps are built with Xcode on a Mac' });
  if (has('react-native') || (has('expo') && has('ios'))) add({ kind: 'mac', id: 'cocoapods', why: 'iOS builds of React Native install their pods with CocoaPods' });
  // Signing and packaging (only for signed releases and installers).
  const desktop = has('electron', 'tauri', 'wpf', 'winui', 'maui', 'dotnet');
  if (desktop && os === 'win32') {
    add({ kind: 'check', id: 'signtool', why: 'signs Windows apps and installers', optional: true });
    if (has('wpf', 'winui', 'maui', 'dotnet', 'electron', 'tauri')) add({ kind: 'check', id: 'makeappx', why: 'packs MSIX installers', optional: true });
    if (has('dotnet', 'wpf', 'winui')) add({ kind: 'check', id: 'wix', why: 'makes MSI installers', optional: true });
  }
  if (desktop && os === 'linux') {
    add({ kind: 'check', id: 'appimagetool', why: 'makes AppImage packages', optional: true });
    add({ kind: 'check', id: 'dpkg', why: 'makes .deb packages', optional: true });
  }
  if (has('ios', 'swift', 'macos', 'electron', 'tauri', 'react-native') || (has('expo') && has('ios'))) {
    add({ kind: 'mac', id: 'notarytool', why: 'notarizes Mac apps and installers', optional: true });
    add({ kind: 'mac', id: 'identity', why: 'a code signing identity in the Mac’s keychain (yours, set up in Xcode)', optional: true });
  }
  // T212 C2: the debuggers (breakpoints and stepping on the Build tab); only needed for debugging.
  if (has('python')) add({ kind: 'check', id: 'debugpy', why: 'debugs the Python code with breakpoints', optional: true, debug: true });
  if (has('dotnet', 'wpf', 'winui', 'maui')) add({ kind: 'check', id: 'netcoredbg', why: 'debugs the .NET code with breakpoints', optional: true, debug: true });
  if (has('rust', 'tauri')) add({ kind: 'check', id: 'lldbDap', why: 'debugs the Rust code with breakpoints', optional: true, debug: true });
  return out;
}

const MANUAL: Record<string, { url: string; lines?: Partial<Record<string, string[]>> }> = {
  androidSdk: { url: 'https://developer.android.com/studio', lines: { any: ['Install Android Studio, open it once and let it download the Android SDK.'] } },
  msvc: { url: 'https://visualstudio.microsoft.com/visual-cpp-build-tools/', lines: { win32: ['winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"'] } },
  webview2: { url: 'https://developer.microsoft.com/microsoft-edge/webview2/' },
  signtool: { url: 'https://developer.microsoft.com/windows/downloads/windows-sdk/' },
  makeappx: { url: 'https://developer.microsoft.com/windows/downloads/windows-sdk/' },
  wix: { url: 'https://wixtoolset.org/docs/intro/', lines: { any: ['dotnet tool install --global wix'] } },
  xcodeClt: { url: 'https://developer.apple.com/xcode/resources/', lines: { darwin: ['xcode-select --install'] } },
  webkitgtk: { url: 'https://v2.tauri.app/start/prerequisites/', lines: { linux: ['sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev'] } },
  appimagetool: { url: 'https://github.com/AppImage/appimagetool/releases' },
  dpkg: { url: 'https://wiki.debian.org/dpkg', lines: { linux: ['sudo apt install dpkg-dev'] } },
  flutter: { url: 'https://docs.flutter.dev/get-started/install' },
  debugpy: ADAPTER_INSTALL.python,
  netcoredbg: ADAPTER_INSTALL.dotnet,
  lldbDap: ADAPTER_INSTALL.rust,
  // T212 C18 and C19.
  godot: { url: 'https://godotengine.org/download', lines: { linux: ['Download Godot (Linux, the standard build) and its export templates of the same version from godotengine.org.', 'sudo install -m 755 Godot_v4*_linux.x86_64 /usr/local/bin/godot', 'Unpack the templates into ~/.local/share/godot/export_templates/<version>/ (for her own user).'], win32: ['winget install --id GodotEngine.GodotEngine --exact'], darwin: ['brew install --cask godot'] } },
  lua: { url: 'https://www.lua.org/download.html', lines: { linux: ['sudo apt install lua5.1   (or: sudo dnf install compat-lua)'], win32: ['winget install --id DEVCOM.Lua --exact'], darwin: ['brew install lua@5.1'] } },
  luacheck: { url: 'https://github.com/lunarmodules/luacheck', lines: { any: ['sudo apt install luarocks   (or: sudo dnf install luarocks)', 'sudo luarocks install luacheck'] } },
  busted: { url: 'https://lunarmodules.github.io/busted/', lines: { any: ['sudo luarocks install busted'] } },
  jupyter: { url: 'https://jupyter.org/install', lines: { any: ['Use "Install Jupyter" on the Notebooks and charts card of the project’s Build tab (it asks you first).'] } },
};

function manualFor(id: string, os: string): ToolInstall {
  const m = MANUAL[id];
  const lines = m?.lines?.[os] ?? m?.lines?.any;
  return { kind: 'manual', url: m?.url ?? '', ...(lines ? { lines } : {}) };
}

/** Is a dependency of the workspace's package.json installed (node_modules)? */
function expoState(dir: string | undefined, pm = 'npm'): { state: ToolState; install?: ToolInstall } {
  if (!dir) return { state: 'unchecked' };
  if (existsSync(join(dir, 'node_modules', 'expo', 'package.json'))) return { state: 'ok' };
  return { state: 'project', install: { kind: 'command', command: `${pm} install` } };
}

const stateOf = (d: Detection): ToolState => (!d.found ? 'missing' : d.old ? 'old' : 'ok');

/**
 * What the project needs and what is there. Local checks look at this computer (cached a few seconds
 * by the installer service); the Mac's are the last "Check my Mac" (never run from here).
 */
export function toolchainStatus(app: AppContext, projectId: number): ToolchainStatus {
  const p = platformProject(app, projectId);
  const dir = workspaceOf(app, p);
  const brief = (() => {
    try {
      return getBrief(app, p.id);
    } catch {
      return undefined;
    }
  })();
  const facts = projectStacks(dir, { kind: brief?.kind ?? '', stack: { choice: brief?.stack.choice ?? '' } });
  const svc = prereqService(app);
  const os = svc.d.platform ?? process.platform;
  const servers = platformServers(app);
  const last = getConfig<MacCheck>(app, 0, 'mac') ?? null;
  const macLast = last && last.server === servers.macServer ? last : null;
  const items: ToolchainItem[] = [];
  const helper = devtoolsHow() === 'helper';
  for (const need of plan(facts.stacks, os, Boolean(dir))) {
    if (need.kind === 'program') {
      const id = need.id as ProgramId;
      const d = svc.detect(id);
      const st = svc.status([id])[0];
      const pack = helper ? PACK_OF[id] : undefined;
      if (pack && stateOf(d) !== 'ok') {
        items.push({ id, name: st.name, group: need.extra ? 'extra' : 'build', state: stateOf(d), ...(d.version ? { version: d.version } : {}), why: need.why, ...(need.optional ? { optional: true } : {}), install: { kind: 'pack', pack } });
        continue;
      }
      items.push({ id, name: st.name, group: need.extra ? 'extra' : 'build', state: stateOf(d), ...(d.version ? { version: d.version } : {}), why: need.why, ...(need.optional ? { optional: true } : {}), ...(stateOf(d) !== 'ok' ? { install: st.method === 'manual' && st.manual ? { kind: 'manual' as const, url: st.manual.url, ...(st.manual.lines.length ? { lines: st.manual.lines } : {}) } : { kind: 'program' as const, program: id } } : {}) });
    } else if (need.kind === 'check') {
      const spec = CHECKS[need.id as keyof typeof CHECKS];
      const d = svc.detectOther(spec);
      const state = stateOf(d);
      // The Android SDK comes with Android Studio (an install Sara can do on Windows and a Mac).
      const install: ToolInstall | undefined = state === 'ok' ? undefined : need.id === 'androidSdk' && os !== 'linux' && !svc.detect('androidstudio').found ? { kind: 'program', program: 'androidstudio' } : manualFor(need.id, os);
      items.push({ id: spec.id, name: spec.name, group: need.debug ? 'debug' : need.extra ? 'extra' : need.optional ? 'signing' : 'build', state, ...(d.version ? { version: d.version } : {}), why: need.why, ...(need.optional ? { optional: true } : {}), ...(install ? { install } : {}) });
    } else if (need.kind === 'expo') {
      const e = expoState(dir, facts.pm);
      items.push({ id: 'expo', name: 'Expo', group: 'build', state: e.state, why: need.why, ...(e.install ? { install: e.install } : {}) });
    } else {
      const names: Record<string, string> = { xcode: 'Xcode (on your Mac)', cocoapods: 'CocoaPods (on your Mac)', notarytool: 'notarytool (on your Mac)', identity: 'Signing identity (on your Mac)' };
      let state: ToolState = 'unchecked';
      let version: string | undefined;
      if (macLast?.ok) {
        if (need.id === 'xcode') [state, version] = macLast.xcode ? ['ok', macLast.xcode] : ['missing', undefined];
        if (need.id === 'cocoapods') [state, version] = macLast.pods ? ['ok', macLast.pods] : ['missing', undefined];
        if (need.id === 'notarytool') state = macLast.notarytool ? 'ok' : 'missing';
        if (need.id === 'identity') state = (macLast.identities ?? 0) > 0 ? 'ok' : 'missing';
      }
      const install: ToolInstall | undefined = state === 'ok' ? undefined : !servers.macServer || state === 'unchecked' ? { kind: 'mac' } : { kind: 'manual', url: need.id === 'cocoapods' ? 'https://cocoapods.org/' : 'https://developer.apple.com/xcode/', ...(need.id === 'cocoapods' ? { lines: ['brew install cocoapods'] } : need.id === 'identity' ? { lines: ['Xcode → Settings → Accounts → your Apple ID → Manage Certificates'] } : {}) };
      items.push({ id: need.id, name: names[need.id] ?? need.id, group: need.optional ? 'signing' : 'mac', state, ...(version ? { version } : {}), why: need.why, ...(need.optional ? { optional: true } : {}), ...(install ? { install } : {}) });
    }
  }
  const missing = items.filter((i) => !i.optional && i.state !== 'ok').map((i) => i.id);
  return { projectId: p.id, kind: brief?.kind ?? '', stacks: facts.stacks, why: facts.why, platform: os, items, ready: missing.length === 0, missing, mac: { server: servers.macServer, last: macLast }, nothing: !facts.stacks.some((s) => s !== 'document'), devtools: devtoolsInfo(app, app.now()), packs: packsView(app) };
}

/**
 * T209: "Install developer tools" after the owner's OK (the caller shows the card first). On a Linux
 * server the root updater runs deploy/install-devtools.sh in the background; on Windows and macOS the
 * program installer installs what is missing of the .NET SDK and Rust; elsewhere the owner gets the lines.
 */
export async function installDevtools(app: AppContext, who = 'owner'): Promise<string> {
  const how = devtoolsHow();
  if (how === 'helper') {
    try {
      requestDevtools(app, app.now());
    } catch (err) {
      if (err instanceof DevtoolsError) throw new PlatformError(err.message, err.status);
      throw err;
    }
    return 'The developer tools (.NET SDK, Rust, Tauri packages) are installing on the server in the background. The Toolchain card shows the result.';
  }
  if (how === 'manual') return `This server installs the developer tools by hand: ${devtoolsInfo(app, app.now()).lines?.join(' ; ')}`;
  const svc = prereqService(app);
  const out: string[] = [];
  for (const id of DEVTOOLS_PROGRAMS) {
    if (svc.detect(id).found && !svc.detect(id).old) {
      out.push(`${svc.status([id])[0].name}: already there.`);
      continue;
    }
    const card = svc.propose(id, who);
    if (!('id' in card)) {
      out.push(`${card.name}: install by hand${card.manual ? ` (${card.manual.url})` : ''}.`);
      continue;
    }
    const job = svc.approve(card.id, who);
    const end = await svc.settled(job.id);
    out.push(`${card.name}: ${!end ? 'installing' : end.state === 'ok' ? 'installed' : `ended ${end.state}`}.`);
  }
  return out.join(' ');
}

/** A plain line for group C's previews: what is missing for these tools, and where to fix it (undefined: nothing missing). */
export function toolchainMessage(status: ToolchainStatus, ids?: string[]): string | undefined {
  const miss = status.items.filter((i) => i.state !== 'ok' && (ids ? ids.includes(i.id) : !i.optional));
  if (!miss.length) return undefined;
  return `Missing for this: ${miss.map((i) => (i.state === 'unchecked' ? `${i.name} (not checked yet)` : i.state === 'old' ? `${i.name} (too old)` : i.name)).join(', ')}. Open the project page’s Toolchain card to check and install them.`;
}

/** Her words for the doctor's checklist. */
export function toolchainText(s: ToolchainStatus, projectName: string): string {
  if (s.nothing) return `${projectName}: nothing to install. ${s.stacks.includes('document') ? 'Documents use her own built-in writers.' : 'No code stack found yet (no workspace files and no stack in the brief).'}`;
  const lines = [`${projectName}: built with ${s.stacks.join(', ')} (checked on this ${s.platform === 'win32' ? 'Windows' : s.platform === 'darwin' ? 'Mac' : 'Linux'} computer). ${s.ready ? 'Everything needed is there.' : `Missing: ${s.missing.join(', ')}.`}`];
  s.items.forEach((i, n) => {
    const how = !i.install ? '' : i.install.kind === 'program' ? ` Install: toolchain_install ${i.install.program} (asks first).` : i.install.kind === 'command' ? ` Run in the project: ${i.install.command}.` : i.install.kind === 'mac' ? ' Check the Mac first (the owner picks it on the Toolchain card).' : i.install.kind === 'pack' ? ` Install: language_pack install ${i.install.pack} (asks first; the server installs it in the background).` : ` Manual: ${i.install.url}${i.install.lines ? ` — ${i.install.lines.join(' / ')}` : ''}.`;
    lines.push(`${n + 1}. ${i.name}${i.version ? ` ${i.version}` : ''}: ${i.state}${i.group === 'debug' ? ' (only for debugging)' : i.group === 'extra' ? ' (optional)' : i.optional ? ' (only for signed releases)' : ''} — ${i.why}.${i.state === 'ok' ? '' : how}`);
  });
  const packs = s.packs.packs.map((x) => `${x.name} ${x.state === 'ok' ? (x.version ?? 'ok') : x.state}`).join(', ');
  lines.push(`Language packs: ${packs}. Install one: language_pack install (asks first).`);
  lines.push(`${s.devtools.line}${s.devtools.how === 'manual' || s.devtools.record?.state === 'running' || s.devtools.pending ? '' : ' Install or repair them: toolchain_install devtools (asks first).'}`);
  return lines.join('\n');
}

/** The Mac check (one read-only command over SSH on the owner's Mac): Xcode, CocoaPods, notarytool and how many signing identities. */
export const MAC_CHECK_COMMAND = 'xcodebuild -version 2>/dev/null | head -1; echo "--"; pod --version 2>/dev/null; echo "--"; xcrun --find notarytool >/dev/null 2>&1 && echo notarytool; echo "--"; security find-identity -v -p codesigning 2>/dev/null | tail -1; echo "--"; sw_vers -productVersion 2>/dev/null';

export function parseMacCheck(out: string): Omit<MacCheck, 'at' | 'server' | 'ok'> {
  const [xc = '', pods = '', nt = '', ids = '', mac = ''] = out.split(/^--$/m).map((s) => s.trim());
  const r: Omit<MacCheck, 'at' | 'server' | 'ok'> = {};
  const x = /Xcode (\d+(?:\.\d+)*)/.exec(xc)?.[1];
  if (x) r.xcode = x;
  const p = /^(\d+(?:\.\d+)*)/.exec(pods)?.[1];
  if (p) r.pods = p;
  r.notarytool = /notarytool/.test(nt);
  const n = /(\d+) valid identit/.exec(ids)?.[1];
  r.identities = n ? Number(n) : 0;
  const m = /^(\d+(?:\.\d+)*)/.exec(mac)?.[1];
  if (m) r.macos = m;
  return r;
}

/** "Check my Mac": the owner pressed it (or allowed her tool's card). Read only. */
export async function checkMac(app: AppContext, serverRaw?: unknown): Promise<MacCheck> {
  const id = serverRaw ? String(serverRaw) : platformServers(app).macServer;
  const s = id ? app.ssh?.find(id) : undefined;
  if (!s) throw new PlatformError('Pick your Mac first (one of your SSH servers).', 409);
  if (platformServers(app).macServer !== s.id) setPlatformServers(app, { macServer: s.id });
  let check: MacCheck;
  try {
    const r = await platformDeps.remote(app, s.id, MAC_CHECK_COMMAND, { timeoutMs: 60_000 });
    const parsed = parseMacCheck(r.output);
    const isMac = Boolean(parsed.macos || parsed.xcode);
    check = { at: app.now().toISOString(), server: s.id, serverName: s.name, ok: isMac, ...parsed, ...(isMac ? {} : { error: 'That server does not look like a Mac (no macOS version answered).' }) };
  } catch (err) {
    check = { at: app.now().toISOString(), server: s.id, serverName: s.name, ok: false, error: clean((err as Error).message, 300) };
  }
  setConfig(app, 0, 'mac', check);
  return check;
}
