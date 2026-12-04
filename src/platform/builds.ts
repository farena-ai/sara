// T208 D items 23 and 41: builds for every platform and installers. A recipe per project says where a
// build runs (this computer, or one of the owner's SSH servers: his Mac for iOS and Mac builds, a Linux
// box), the commands, and which files are the result. Each run is a background job (the jobs strip,
// Stop, her report) with its output and its result files kept under <data>/platform. A run on another
// computer waits for the owner's OK on an approval card first; her tool asks first too. Signing steps
// list what needs the owner's own identity (certificates, keychain profiles, keystores): Sara never
// asks for, stores or types a password of his. Installer recipes (MSIX, MSI, a notarized DMG,
// AppImage, .deb) are recipes of kind 'installer' on the same runner.
import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { clip } from '../tools/types.ts';
import { artifactDir, clean, needWorkspace, platformDb, platformDeps, PlatformError, platformProject, projectConversation, sh } from './common.ts';
import { projectEnv } from './secrets.ts';
import type { StackFacts } from './stack.ts';

export const TARGETS = ['windows', 'mac', 'linux', 'android', 'ios', 'web'] as const;
export type Target = (typeof TARGETS)[number];
export type RecipeKind = 'build' | 'installer';
export const RECIPES_MAX = 20;
export const COMMANDS_MAX = 20;
const ARTIFACTS_MAX = 10;
const ARTIFACT_BYTES = 2 * 1024 * 1024 * 1024;

export interface Recipe {
  id: number;
  projectId: number;
  kind: RecipeKind;
  name: string;
  target: Target;
  place: 'local' | 'ssh';
  server: string | null;
  /** The folder on the server the code is unpacked into (ssh recipes). */
  remoteDir: string | null;
  commands: string[];
  /** Result files, relative to the project (or the remote folder): `dist/*.exe`, `**\/*.apk`. */
  artifacts: string[];
  createdAt: string;
  updatedAt: string;
}

export type BuildStatus = 'waiting' | 'running' | 'ok' | 'failed' | 'stopped' | 'declined';
export interface Build {
  id: number;
  projectId: number;
  recipeId: number | null;
  kind: RecipeKind;
  title: string;
  status: BuildStatus;
  output: string;
  artifacts: { name: string; bytes: number }[];
  jobId: number | null;
  startedAt: string;
  endedAt: string | null;
}

interface RecipeRow { id: number; project_id: number; kind: string; name: string; target: string; place: string; server: string | null; remote_dir: string | null; commands: string; artifacts: string; created_at: string; updated_at: string }
interface BuildRow { id: number; project_id: number; recipe_id: number | null; kind: string; title: string; status: string; output: string; artifacts: string; job_id: number | null; started_at: string; ended_at: string | null }

const recipeOf = (r: RecipeRow): Recipe => ({ id: r.id, projectId: r.project_id, kind: r.kind === 'installer' ? 'installer' : 'build', name: r.name, target: r.target as Target, place: r.place === 'ssh' ? 'ssh' : 'local', server: r.server, remoteDir: r.remote_dir, commands: JSON.parse(r.commands) as string[], artifacts: JSON.parse(r.artifacts) as string[], createdAt: r.created_at, updatedAt: r.updated_at });
const buildOf = (r: BuildRow): Build => ({ id: r.id, projectId: r.project_id, recipeId: r.recipe_id, kind: r.kind === 'installer' ? 'installer' : 'build', title: r.title, status: r.status as BuildStatus, output: r.output, artifacts: JSON.parse(r.artifacts) as Build['artifacts'], jobId: r.job_id, startedAt: r.started_at, endedAt: r.ended_at });

export function recipes(app: AppContext, projectId: number, kind?: RecipeKind): Recipe[] {
  const rows = platformDb(app).prepare('SELECT * FROM platform_recipes WHERE project_id = ? ORDER BY id').all(projectId) as unknown as RecipeRow[];
  return rows.map(recipeOf).filter((r) => !kind || r.kind === kind);
}
export function recipe(app: AppContext, projectId: number, id: number): Recipe {
  const r = platformDb(app).prepare('SELECT * FROM platform_recipes WHERE id = ? AND project_id = ?').get(id, projectId) as RecipeRow | undefined;
  if (!r) throw new PlatformError('That recipe is gone.', 404);
  return recipeOf(r);
}

function lines(raw: unknown, what: string, max: number, maxLen = 2000): string[] {
  const list = (Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
  if (list.length > max) throw new PlatformError(`At most ${max} ${what}.`);
  if (list.some((l) => l.length > maxLen || /[\0]/.test(l))) throw new PlatformError(`One of the ${what} is too long.`);
  return list;
}
const SAFE_GLOB = /^(?![/\\])(?!.*\.\.)[\w.*?\-/\\ @+()[\]{},]+$/;

/** Adds (no id) or changes a recipe, checked. */
export function saveRecipe(app: AppContext, projectId: number, body: Record<string, unknown>, id?: number): Recipe {
  const p = platformProject(app, projectId);
  const cur = id ? recipe(app, p.id, id) : undefined;
  if (!cur && recipes(app, p.id).length >= RECIPES_MAX) throw new PlatformError(`A project can have ${RECIPES_MAX} recipes.`);
  const kind: RecipeKind = (body.kind ?? cur?.kind) === 'installer' ? 'installer' : 'build';
  const name = clean(body.name ?? cur?.name, 60);
  if (!name) throw new PlatformError('Name the recipe (like “Windows app”).');
  const target = String(body.target ?? cur?.target ?? '') as Target;
  if (!TARGETS.includes(target)) throw new PlatformError('Pick what it builds for: Windows, Mac, Linux, Android, iOS or web.');
  const place = (body.place ?? cur?.place) === 'ssh' ? 'ssh' : 'local';
  let server: string | null = null;
  let remoteDir: string | null = null;
  if (place === 'ssh') {
    const s = app.ssh?.find(String(body.server ?? cur?.server ?? ''));
    if (!s) throw new PlatformError('Pick one of your SSH servers for a build on another computer.');
    server = s.id;
    remoteDir = String(body.remoteDir ?? cur?.remoteDir ?? '').trim() || `sara-builds/${p.workspace ?? `project-${p.id}`}`;
    if (!/^[\w./~-]{1,200}$/.test(remoteDir) || remoteDir.includes('..')) throw new PlatformError('The folder on the server may use letters, digits, dots, dashes, slashes and ~.');
  }
  if ((target === 'ios' || target === 'mac') && place === 'local' && process.platform !== 'darwin') throw new PlatformError('iOS and Mac builds run on a Mac: pick your Mac (an SSH server) for this recipe.');
  const commands = body.commands === undefined && cur ? cur.commands : lines(body.commands, 'commands', COMMANDS_MAX);
  if (!commands.length) throw new PlatformError('Give at least one command.');
  const artifacts = body.artifacts === undefined && cur ? cur.artifacts : lines(body.artifacts, 'result files', ARTIFACTS_MAX, 200);
  for (const a of artifacts) if (!SAFE_GLOB.test(a)) throw new PlatformError(`“${a}” isn’t a file pattern inside the project (like dist/*.exe).`);
  const at = app.now().toISOString();
  const db = platformDb(app);
  if (cur) {
    db.prepare('UPDATE platform_recipes SET kind = ?, name = ?, target = ?, place = ?, server = ?, remote_dir = ?, commands = ?, artifacts = ?, updated_at = ? WHERE id = ?').run(kind, name, target, place, server, remoteDir, JSON.stringify(commands), JSON.stringify(artifacts), at, cur.id);
    return recipe(app, p.id, cur.id);
  }
  const newId = Number(db.prepare('INSERT INTO platform_recipes (project_id, kind, name, target, place, server, remote_dir, commands, artifacts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(p.id, kind, name, target, place, server, remoteDir, JSON.stringify(commands), JSON.stringify(artifacts), at, at).lastInsertRowid);
  return recipe(app, p.id, newId);
}

export function removeRecipe(app: AppContext, projectId: number, id: number): boolean {
  return platformDb(app).prepare('DELETE FROM platform_recipes WHERE id = ? AND project_id = ?').run(id, projectId).changes > 0;
}

// ---------------------------------------------------------------- templates

export interface RecipeTemplate {
  key: string;
  kind: RecipeKind;
  name: string;
  target: Target;
  place: 'local' | 'ssh';
  commands: string[];
  artifacts: string[];
}

/** Recipes that fit the project's stacks (the page's "Add from a template", her suggestion). */
export function recipeTemplates(f: StackFacts, host: { tauriMobile?: boolean } = {}): RecipeTemplate[] {
  const has = (s: string) => f.stacks.includes(s as never);
  const run = (script: string) => (f.pm === 'yarn' ? `yarn ${script}` : f.pm === 'pnpm' ? `pnpm ${script}` : f.pm === 'bun' ? `bun run ${script}` : `npm run ${script}`);
  const install = f.pm === 'yarn' ? 'yarn install --frozen-lockfile' : f.pm === 'pnpm' ? 'pnpm install --frozen-lockfile' : f.pm === 'bun' ? 'bun install' : 'npm ci';
  const out: RecipeTemplate[] = [];
  const t = (key: string, kind: RecipeKind, name: string, target: Target, place: 'local' | 'ssh', commands: string[], artifacts: string[]) => out.push({ key, kind, name, target, place, commands, artifacts });
  if (has('electron')) {
    t('electron-win', 'build', 'Windows app (Electron)', 'windows', 'local', [install, 'npx electron-builder --win'], ['dist/*.exe']);
    t('electron-mac', 'build', 'Mac app (Electron)', 'mac', 'ssh', [install, 'npx electron-builder --mac'], ['dist/*.dmg', 'dist/*.zip']);
    t('electron-linux', 'build', 'Linux app (Electron)', 'linux', 'local', [install, 'npx electron-builder --linux AppImage deb'], ['dist/*.AppImage', 'dist/*.deb']);
  }
  if (has('tauri')) {
    t('tauri-win', 'build', 'Windows app (Tauri)', 'windows', 'local', [install, 'npx tauri build'], ['src-tauri/target/release/bundle/msi/*.msi', 'src-tauri/target/release/bundle/nsis/*.exe']);
    t('tauri-mac', 'build', 'Mac app (Tauri)', 'mac', 'ssh', [install, 'npx tauri build'], ['src-tauri/target/release/bundle/dmg/*.dmg']);
    t('tauri-linux', 'build', 'Linux app (Tauri)', 'linux', 'local', [install, 'npx tauri build'], ['src-tauri/target/release/bundle/appimage/*.AppImage', 'src-tauri/target/release/bundle/deb/*.deb']);
    // T212 C10: Tauri mobile only on a host with WebKitGTK 4.1 (src/langs/mobile.ts tauriMobile).
    if (host.tauriMobile) t('tauri-android', 'build', 'Android app (Tauri mobile)', 'android', 'local', [install, 'npx tauri android init --ci', 'npx tauri android build --apk'], ['src-tauri/gen/android/app/build/outputs/apk/**/*.apk']);
  }
  if (has('expo')) {
    t('expo-android', 'build', 'Android app (Expo, built here)', 'android', 'local', [install, 'npx expo prebuild --platform android --no-install', 'cd android && ./gradlew assembleRelease'], ['android/app/build/outputs/apk/release/*.apk']);
    t('expo-ios', 'build', 'iOS app (Expo, on your Mac)', 'ios', 'ssh', [install, 'npx expo prebuild --platform ios', 'cd ios && pod install', 'cd ios && xcodebuild -workspace *.xcworkspace -scheme "$(ls *.xcworkspace | sed s/.xcworkspace//)" -configuration Release -sdk iphoneos -archivePath build/App.xcarchive archive'], ['ios/build/App.xcarchive']);
  } else if (has('react-native') || (has('android') && f.files.gradlew)) {
    const root = existsGradleRoot(f) ? 'android' : '.';
    t('gradle-android', 'build', 'Android app (Gradle)', 'android', 'local', [...(has('node') ? [install] : []), `cd ${root} && ./gradlew assembleRelease`], [`${root === '.' ? '' : 'android/'}app/build/outputs/apk/release/*.apk`]);
  }
  if (has('ios') && !has('expo') && f.files.xcode) {
    const x = f.files.xcode;
    const scheme = basename(x).replace(/\.(xcodeproj|xcworkspace)$/, '');
    t('xcode-ios', 'build', 'iOS app (Xcode, on your Mac)', 'ios', 'ssh', [`xcodebuild ${x.endsWith('.xcworkspace') ? '-workspace' : '-project'} ${sh(x)} -scheme ${sh(scheme)} -configuration Release -sdk iphoneos -archivePath build/App.xcarchive archive`], ['build/App.xcarchive']);
  }
  if (has('dotnet') || has('wpf') || has('winui')) {
    t('dotnet-win', 'build', 'Windows app (.NET)', 'windows', 'local', ['dotnet publish -c Release -r win-x64 --self-contained false -o publish'], ['publish/*.exe']);
    t('msix', 'installer', 'MSIX installer', 'windows', 'local', ['dotnet publish -c Release -r win-x64 -o publish', 'makeappx pack /d publish /p installer/App.msix /o'], ['installer/*.msix']);
    t('wix-msi', 'installer', 'MSI installer (WiX)', 'windows', 'local', ['dotnet publish -c Release -r win-x64 -o publish', 'wix build installer/Product.wxs -o installer/App.msi'], ['installer/*.msi']);
  }
  if (has('rust') && !has('tauri')) t('cargo', 'build', 'Release build (Cargo)', 'windows', 'local', ['cargo build --release'], ['target/release/*']);
  if (has('go')) t('go', 'build', 'Release build (Go)', 'windows', 'local', ['go build -o dist/ ./...'], ['dist/*']);
  if (has('flutter')) {
    t('flutter-android', 'build', 'Android app (Flutter)', 'android', 'local', ['flutter build apk --release'], ['build/app/outputs/flutter-apk/*.apk']);
    t('flutter-ios', 'build', 'iOS app (Flutter, on your Mac)', 'ios', 'ssh', ['flutter build ipa --release'], ['build/ios/ipa/*.ipa']);
  }
  if (has('web') || has('pwa') || (has('node') && !out.length)) t('web', 'build', 'Web build', 'web', 'local', [install, run('build')], ['dist/**', 'build/**']);
  if (has('extension')) t('extension', 'build', 'Browser extension zip', 'web', 'local', [...(has('node') ? [install, run('build')] : []), 'git archive --format=zip -o extension.zip HEAD'], ['extension.zip']);
  // Installers that need no particular stack (the app's own files go in).
  if (has('electron') || has('tauri') || has('dotnet') || has('swift') || has('macos')) t('dmg', 'installer', 'Notarized DMG (on your Mac)', 'mac', 'ssh', ['hdiutil create -volname "App" -srcfolder dist/mac/App.app -ov -format UDZO dist/App.dmg', 'codesign --sign "Developer ID Application" --timestamp dist/App.dmg', 'xcrun notarytool submit dist/App.dmg --keychain-profile "notary" --wait', 'xcrun stapler staple dist/App.dmg'], ['dist/*.dmg']);
  if (has('electron') || has('tauri') || has('rust') || has('go') || has('dotnet')) {
    t('appimage', 'installer', 'AppImage (Linux)', 'linux', 'local', ['appimagetool packaging/AppDir dist/App.AppImage'], ['dist/*.AppImage']);
    t('deb', 'installer', 'Debian package (.deb)', 'linux', 'local', ['dpkg-deb --build --root-owner-group packaging/deb dist/app.deb'], ['dist/*.deb']);
  }
  return out;
}
const existsGradleRoot = (f: StackFacts): boolean => f.why.android?.startsWith('android/') === true;

/** What a recipe needs from the owner's own identity: he does these himself; Sara never handles his passwords. */
export function signingSteps(r: Pick<Recipe, 'target' | 'kind' | 'commands'>): string[] {
  const all = r.commands.join('\n');
  const out: string[] = [];
  if (r.target === 'windows') {
    out.push('A code signing certificate in your name (or your company’s), installed in your Windows certificate store. Signing then runs signtool with the certificate’s thumbprint (/sha1), never a password typed by Sara.');
    if (/makeappx|msix/i.test(all)) out.push('For MSIX: the Publisher in the package manifest must match the certificate’s subject.');
  }
  if (r.target === 'mac' || /notarytool|codesign/.test(all)) {
    out.push('A Developer ID Application certificate in your Mac’s login keychain (Xcode → Settings → Accounts → Manage Certificates).');
    out.push('A notarytool keychain profile you make once on the Mac yourself: xcrun notarytool store-credentials "notary". Sara only names the profile.');
  }
  if (r.target === 'ios') out.push('Your Apple Developer account signed in to Xcode on the Mac (automatic signing), or your distribution certificate and provisioning profile in its keychain. Uploading to App Store Connect is yours to do.');
  if (r.target === 'android') out.push('An upload keystore you keep yourself (keytool -genkeypair). Point Gradle at it with signing settings you keep outside the repository; its passwords go in your own keychain or the project’s Secrets, typed by you, never by Sara.');
  if (r.target === 'linux' && /\.deb|dpkg/.test(all)) out.push('Optional: a GPG key of yours to sign the package or your apt repository.');
  return out;
}

// ---------------------------------------------------------------- runs

function addBuild(app: AppContext, p: Project, r: Recipe, status: BuildStatus): Build {
  const id = Number(platformDb(app).prepare('INSERT INTO platform_builds (project_id, recipe_id, kind, title, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, r.id, r.kind, `${r.name}`, status, app.now().toISOString()).lastInsertRowid);
  return build(app, id)!;
}
export function build(app: AppContext, id: number): Build | undefined {
  const r = platformDb(app).prepare('SELECT * FROM platform_builds WHERE id = ?').get(id) as BuildRow | undefined;
  return r ? buildOf(r) : undefined;
}
export function builds(app: AppContext, projectId: number, limit = 20): Build[] {
  return (platformDb(app).prepare('SELECT * FROM platform_builds WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as unknown as BuildRow[]).map(buildOf);
}
function updateBuild(app: AppContext, id: number, patch: Partial<Pick<Build, 'status' | 'title' | 'output' | 'artifacts' | 'jobId'>> & { ended?: boolean }): Build {
  const cur = build(app, id)!;
  const n = { ...cur, ...patch };
  platformDb(app).prepare('UPDATE platform_builds SET status = ?, title = ?, output = ?, artifacts = ?, job_id = ?, ended_at = ? WHERE id = ?').run(n.status, clip(n.title, 300), app.redactor.redact(n.output).slice(-60_000), JSON.stringify(n.artifacts), n.jobId, patch.ended ? app.now().toISOString() : cur.endedAt, id);
  return build(app, id)!;
}

/** Simple file patterns: `*` and `?` inside one name, `**` for any folders. */
export function globRe(pattern: string): RegExp {
  const p = pattern.replace(/\\/g, '/').replace(/\/+$/, '');
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      re += p[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += p[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

const SKIP = new Set(['node_modules', '.git', '.sara-worktrees']);
/** Files in `dir` matching any pattern (at most `max`). A matched folder counts as one file (an .app or .xcarchive). */
export function matchFiles(dir: string, patterns: string[], max = ARTIFACTS_MAX): string[] {
  const res = patterns.map(globRe);
  const out: string[] = [];
  let seen = 0;
  const walk = (d: string) => {
    let entries: import('node:fs').Dirent[] = [];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max || ++seen > 50_000) return;
      const abs = join(d, e.name);
      const rel = relative(dir, abs).split(sep).join('/');
      if (res.some((r) => r.test(rel))) {
        out.push(abs);
        continue;
      }
      if (e.isDirectory() && !SKIP.has(e.name)) walk(abs);
    }
  };
  walk(dir);
  return out;
}

const live = new Map<number, AbortController>();

/** Runs a recipe now (the owner pressed Build, or allowed the card). Returns the build when it has ended. */
async function execute(app: AppContext, p: Project, r: Recipe, b: Build, signal: AbortSignal, progress: (line: string) => void): Promise<Build> {
  const dir = needWorkspace(app, p);
  const out: string[] = [];
  const say = (t: string) => {
    out.push(t);
    progress(t.split('\n').filter(Boolean).at(-1) ?? t);
    updateBuild(app, b.id, { output: out.join('\n') });
  };
  updateBuild(app, b.id, { status: 'running' });
  let ok = true;
  let failedAt: string | null = null;
  const files: { name: string; bytes: number }[] = [];
  const keep = artifactDir(app, p.id, b.id);
  try {
    if (r.place === 'local') {
      const env = projectEnv(app, p.id);
      for (const cmd of r.commands) {
        if (signal.aborted) break;
        say(`$ ${cmd}`);
        const res = await platformDeps.run(app, dir, cmd, { env, signal, timeoutMs: 60 * 60_000 });
        say(res.output.trimEnd() + (res.code === 0 ? '' : `\n(exit ${res.code ?? (res.timedOut ? 'timeout' : 'none')})`));
        if (res.code !== 0) {
          ok = false;
          failedAt = cmd;
          break;
        }
      }
      if (ok && !signal.aborted) {
        for (const f of matchFiles(dir, r.artifacts)) {
          const st = statSync(f);
          if (st.isFile() && st.size <= ARTIFACT_BYTES) {
            copyFileSync(f, join(keep, basename(f)));
            files.push({ name: basename(f), bytes: st.size });
          } else if (st.isDirectory()) say(`(${basename(f)} is a folder: it stays in the project at ${relative(dir, f)})`);
        }
      }
    } else {
      const server = r.server!;
      const rd = r.remoteDir!;
      // The code goes over as one archive of the last commit (no dependencies, no secret files, no .git).
      const tar = '.sara-build.tar';
      say('Packing the last commit (git archive)…');
      const pack = await platformDeps.run(app, dir, `git archive --format=tar -o ${tar} HEAD`, { signal, timeoutMs: 10 * 60_000, network: false });
      if (pack.code !== 0) throw new PlatformError(`Could not pack the code (commit it first): ${clip(pack.output, 300)}`);
      try {
        say(`Copying it to ${app.ssh?.find(server)?.name ?? server}:${rd}…`);
        await platformDeps.remote(app, server, `mkdir -p ${sh(rd)}`, { signal, timeoutMs: 60_000 });
        await platformDeps.copy(app, server, 'up', join(dir, tar), `${rd}/${tar}`, { signal });
        await platformDeps.remote(app, server, `cd ${sh(rd)} && tar -xf ${tar} && rm -f ${tar}`, { signal, timeoutMs: 10 * 60_000 });
      } finally {
        rmSync(join(dir, tar), { force: true });
      }
      for (const cmd of r.commands) {
        if (signal.aborted) break;
        say(`$ ${cmd}`);
        const res = await platformDeps.remote(app, server, `cd ${sh(rd)} && ${cmd}`, { signal, timeoutMs: 60 * 60_000 });
        say(res.output.trimEnd() + (res.code === 0 ? '' : `\n(exit ${res.code ?? 'timeout'})`));
        if (res.code !== 0) {
          ok = false;
          failedAt = cmd;
          break;
        }
      }
      if (ok && !signal.aborted && r.artifacts.length) {
        const ls = await platformDeps.remote(app, server, `cd ${sh(rd)} && for f in ${r.artifacts.map((a) => a.replace(/[^\w.*?\-/@+]/g, '')).join(' ')}; do [ -e "$f" ] && echo "$f"; done | head -${ARTIFACTS_MAX}`, { signal, timeoutMs: 60_000 });
        for (const rel of ls.output.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.includes('..'))) {
          const name = basename(rel);
          await platformDeps.copy(app, server, 'down', join(keep, name), `${rd}/${rel}`, { signal });
          const local = join(keep, name);
          files.push({ name, bytes: existsSync(local) ? statSync(local).size : 0 });
        }
      }
    }
  } catch (err) {
    ok = false;
    say((err as Error).message);
  }
  const stopped = signal.aborted;
  const title = stopped ? `${r.name}: stopped` : ok ? `${r.name}: done${files.length ? `, ${files.length} file${files.length === 1 ? '' : 's'} kept` : ''}` : failedAt ? `${r.name}: stopped at “${clip(failedAt, 60)}”` : `${r.name}: failed`;
  const done = updateBuild(app, b.id, { status: stopped ? 'stopped' : ok ? 'ok' : 'failed', title, artifacts: files, output: out.join('\n'), ended: true });
  await app.push?.notifyOwner(ok ? 'Build done' : 'Build failed', title, projectConversation(app, p), `build-${b.id}`).catch(() => {});
  return done;
}

/**
 * Starts a recipe (only after the owner's OK: he pressed Build for one on this computer, or allowed
 * the card or her tool's card). With the jobs manager it runs as a background job and this returns at
 * once; `wait` returns when it ended.
 */
export function startBuild(app: AppContext, projectId: number, recipeId: number, o: { buildId?: number } = {}): { build: Build; done: Promise<Build> } {
  const p = platformProject(app, projectId);
  const r = recipe(app, p.id, recipeId);
  needWorkspace(app, p);
  if (r.place === 'ssh' && !app.ssh?.find(r.server ?? '')) throw new PlatformError('The SSH server of this recipe is gone. Pick another one.', 409);
  const b = o.buildId ? build(app, o.buildId)! : addBuild(app, p, r, 'running');
  if (o.buildId) updateBuild(app, b.id, { status: 'running' });
  const conv = projectConversation(app, p);
  if (app.jobs && p.workspace) {
    let resolveDone!: (b: Build) => void;
    const done = new Promise<Build>((res) => (resolveDone = res));
    const { job } = app.jobs.startTask({
      conversationId: conv,
      workspace: p.workspace,
      label: `${r.kind === 'installer' ? 'Installer' : 'Build'}: ${r.name}`,
      run: async (signal, progress) => {
        const fin = await execute(app, p, r, b, signal, progress);
        resolveDone(fin);
        return { ok: fin.status === 'ok', output: `${fin.title}\n${fin.output.slice(-3000)}`, result: { build: fin.id, files: fin.artifacts.map((a) => a.name) } };
      },
    });
    updateBuild(app, b.id, { jobId: job.id });
    return { build: build(app, b.id)!, done };
  }
  const ac = new AbortController();
  live.set(b.id, ac);
  const done = execute(app, p, r, b, ac.signal, () => {}).finally(() => live.delete(b.id));
  return { build: build(app, b.id)!, done };
}

/** A waiting build (the approval card is up). */
export function waitingBuild(app: AppContext, projectId: number, recipeId: number): Build {
  const p = platformProject(app, projectId);
  return addBuild(app, p, recipe(app, p.id, recipeId), 'waiting');
}
export function declineBuild(app: AppContext, id: number, why: string): void {
  if (build(app, id)?.status === 'waiting') updateBuild(app, id, { status: 'declined', title: why, ended: true });
}

export function stopBuild(app: AppContext, id: number): boolean {
  const b = build(app, id);
  if (!b || b.status !== 'running') return false;
  if (b.jobId && app.jobs) return app.jobs.stop(b.jobId);
  const ac = live.get(id);
  ac?.abort();
  return Boolean(ac);
}

/** The approval card's line for a run on another computer. */
export function buildSummary(app: AppContext, r: Recipe): string {
  const where = r.place === 'ssh' ? `on ${app.ssh?.find(r.server ?? '')?.name ?? r.server} in ${r.remoteDir}` : 'on this computer';
  return `${r.kind === 'installer' ? 'Make the installer' : 'Build'} “${r.name}” ${where}: copy the last commit there, then ${r.commands.length} command${r.commands.length === 1 ? '' : 's'}, first: ${clip(r.commands[0], 80)}`;
}

/** A kept result file (the download route): its full path, or undefined. */
export function artifactPath(app: AppContext, b: Build, name: string): string | undefined {
  if (!b.artifacts.some((a) => a.name === name) || name.includes('/') || name.includes('\\') || name.startsWith('.')) return undefined;
  const f = join(app.dataDir, 'platform', String(b.projectId), String(b.id), name);
  return existsSync(f) ? f : undefined;
}

/** Her words for the recipes and the latest builds. */
export function buildsText(app: AppContext, projectId: number): string {
  const rs = recipes(app, projectId);
  const bs = builds(app, projectId, 8);
  if (!rs.length) return 'No build or installer recipes yet. Suggest one from the templates (build_recipes action "templates").';
  return [
    'Recipes:',
    ...rs.map((r) => `- #${r.id} ${r.kind} “${r.name}” for ${r.target}, ${r.place === 'ssh' ? `on ${app.ssh?.find(r.server ?? '')?.name ?? r.server}:${r.remoteDir}` : 'here'}: ${r.commands.join(' && ')}${r.artifacts.length ? ` → ${r.artifacts.join(', ')}` : ''}`),
    'Latest builds:',
    ...(bs.length ? bs.map((b) => `- #${b.id} ${b.title} (${b.status}, ${b.startedAt.slice(0, 16)})${b.artifacts.length ? `: ${b.artifacts.map((a) => a.name).join(', ')}` : ''}`) : ['- none yet']),
  ].join('\n');
}
