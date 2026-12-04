// T208 D: what a project is built with, read from its files (package.json dependencies, Cargo.toml,
// *.csproj, Gradle, pubspec.yaml, Xcode projects…) and from its brief (kind and stack choice). Pure
// reads of a few small files; the toolchain doctor, the build and installer recipes, the import tour
// and the store helper share it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type StackId =
  | 'node' | 'web' | 'pwa' | 'expo' | 'react-native' | 'electron' | 'tauri' | 'dotnet' | 'wpf' | 'winui' | 'maui'
  | 'rust' | 'go' | 'python' | 'android' | 'ios' | 'macos' | 'swift' | 'flutter' | 'extension' | 'cli' | 'java' | 'document'
  // T212 group G: language packs (C17), game projects (C18) and notebooks (C19).
  | 'php' | 'kotlin' | 'godot' | 'wow-addon' | 'notebook';

export const STACK_WORDS: Record<StackId, string> = {
  node: 'Node.js', web: 'Web app', pwa: 'PWA', expo: 'Expo', 'react-native': 'React Native', electron: 'Electron', tauri: 'Tauri',
  dotnet: '.NET', wpf: 'WPF', winui: 'WinUI', maui: '.NET MAUI', rust: 'Rust', go: 'Go', python: 'Python', android: 'Android',
  ios: 'iOS', macos: 'macOS', swift: 'Swift', flutter: 'Flutter', extension: 'Browser extension', cli: 'Command-line tool', java: 'Java', document: 'Document',
  php: 'PHP', kotlin: 'Kotlin', godot: 'Godot', 'wow-addon': 'WoW addon', notebook: 'Jupyter notebooks',
};

export interface StackFacts {
  stacks: StackId[];
  /** package.json name, Cargo package… (for recipes and listings). */
  name?: string;
  /** Why each stack was found (file or dependency), for the doctor's "why" line. */
  why: Partial<Record<StackId, string>>;
  /** The package manager of a Node project. */
  pm?: 'npm' | 'pnpm' | 'yarn' | 'bun';
  /** The .NET project file, the Xcode project or workspace, the Gradle wrapper. */
  files: { csproj?: string; xcode?: string; gradlew?: boolean };
}

const read = (f: string, max = 200_000): string => {
  try {
    return readFileSync(f, 'utf8').slice(0, max);
  } catch {
    return '';
  }
};
const list = (d: string): string[] => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};

/** The stacks a workspace uses (empty for none or a missing folder). */
export function stackOfDir(dir: string | undefined): StackFacts {
  const out: StackFacts = { stacks: [], why: {}, files: {} };
  if (!dir || !existsSync(dir)) return out;
  const add = (s: StackId, why: string) => {
    if (!out.stacks.includes(s)) out.stacks.push(s);
    out.why[s] ??= why;
  };
  const top = list(dir);
  const pkgText = read(join(dir, 'package.json'));
  if (pkgText) {
    let pkg: { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; bin?: unknown } = {};
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      /* not JSON */
    }
    out.name = typeof pkg.name === 'string' ? pkg.name : undefined;
    add('node', 'package.json');
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const has = (d: string) => Object.prototype.hasOwnProperty.call(deps, d);
    if (has('expo')) add('expo', 'expo in package.json');
    if (has('react-native')) add('react-native', 'react-native in package.json');
    if (has('electron')) add('electron', 'electron in package.json');
    if (has('@tauri-apps/cli') || has('@tauri-apps/api') || existsSync(join(dir, 'src-tauri'))) add('tauri', has('@tauri-apps/cli') ? '@tauri-apps/cli in package.json' : 'src-tauri folder');
    if (['vite', 'next', 'react', 'vue', 'svelte', '@sveltejs/kit', 'astro', 'nuxt', '@angular/core'].some(has)) add('web', 'a web framework in package.json');
    if (has('vite-plugin-pwa') || has('workbox-build') || existsSync(join(dir, 'public', 'manifest.webmanifest'))) add('pwa', 'a web app manifest or PWA plugin');
    if (pkg.bin) add('cli', 'bin in package.json');
    out.pm = existsSync(join(dir, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(dir, 'yarn.lock')) ? 'yarn' : existsSync(join(dir, 'bun.lockb')) || existsSync(join(dir, 'bun.lock')) ? 'bun' : 'npm';
  }
  const app = read(join(dir, 'app.json'));
  if (/"expo"\s*:/.test(app)) add('expo', 'app.json');
  const manifest = read(join(dir, 'manifest.json'));
  if (/"manifest_version"\s*:/.test(manifest)) add('extension', 'manifest.json (manifest_version)');
  if (existsSync(join(dir, 'Cargo.toml'))) {
    add('rust', 'Cargo.toml');
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(read(join(dir, 'Cargo.toml')))?.[1];
    out.name ??= name;
  }
  if (existsSync(join(dir, 'src-tauri', 'Cargo.toml'))) add('rust', 'src-tauri/Cargo.toml');
  if (existsSync(join(dir, 'go.mod'))) add('go', 'go.mod');
  if (existsSync(join(dir, 'pyproject.toml')) || existsSync(join(dir, 'requirements.txt')) || existsSync(join(dir, 'setup.py'))) add('python', top.find((f) => /^(pyproject\.toml|requirements\.txt|setup\.py)$/.test(f)) ?? 'Python files');
  const csproj = top.find((f) => /\.(csproj|fsproj|vbproj)$/i.test(f)) ?? list(join(dir, 'src')).find((f) => /\.csproj$/i.test(f));
  if (csproj || top.some((f) => /\.sln$/i.test(f))) {
    add('dotnet', csproj ?? 'a .sln file');
    if (csproj) out.files.csproj = csproj;
    const proj = csproj ? read(join(dir, csproj)) : '';
    if (/<UseWPF>\s*true/i.test(proj)) add('wpf', 'UseWPF in the project file');
    if (/<UseWinUI>\s*true|Microsoft\.WindowsAppSDK/i.test(proj)) add('winui', 'Windows App SDK in the project file');
    if (/<UseMaui>\s*true/i.test(proj)) add('maui', 'UseMaui in the project file');
  }
  const gradle = ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].find((f) => existsSync(join(dir, f)) || existsSync(join(dir, 'android', f)));
  if (gradle) {
    add('android', existsSync(join(dir, gradle)) ? gradle : `android/${gradle}`);
    add('java', 'Gradle');
    out.files.gradlew = existsSync(join(dir, 'gradlew')) || existsSync(join(dir, 'android', 'gradlew'));
  }
  if (existsSync(join(dir, 'pom.xml'))) add('java', 'pom.xml');
  // T212 group G: PHP, Kotlin, Godot, WoW addons (a .toc at the top or in a folder of the same name), notebooks.
  if (existsSync(join(dir, 'composer.json')) || top.some((f) => /\.php$/i.test(f))) add('php', existsSync(join(dir, 'composer.json')) ? 'composer.json' : 'PHP files');
  if (/kotlin/i.test(read(join(dir, 'build.gradle.kts')) + read(join(dir, 'settings.gradle.kts'))) || existsSync(join(dir, 'src', 'main', 'kotlin')) || top.some((f) => /\.kts?$/i.test(f) && !/\.gradle\.kts$/i.test(f))) add('kotlin', existsSync(join(dir, 'src', 'main', 'kotlin')) ? 'src/main/kotlin' : 'Kotlin files');
  if (existsSync(join(dir, 'project.godot'))) add('godot', 'project.godot');
  const toc = top.find((f) => /\.toc$/i.test(f)) ?? top.filter((d) => !d.startsWith('.') && d !== 'node_modules').map((d) => (list(join(dir, d)).some((f) => /\.toc$/i.test(f) && f.replace(/(_\w+)?\.toc$/i, '') === d) ? `${d}/${d}.toc` : undefined)).find(Boolean);
  if (toc) add('wow-addon', toc);
  const nb = top.find((f) => /\.ipynb$/i.test(f)) ?? (list(join(dir, 'notebooks')).some((f) => /\.ipynb$/i.test(f)) ? 'notebooks/' : undefined);
  if (nb) add('notebook', nb);
  if (existsSync(join(dir, 'pubspec.yaml')) &&/flutter:/.test(read(join(dir, 'pubspec.yaml')))) add('flutter', 'pubspec.yaml');
  const xcode = top.find((f) => /\.(xcodeproj|xcworkspace)$/.test(f)) ?? list(join(dir, 'ios')).find((f) => /\.(xcworkspace|xcodeproj)$/.test(f));
  if (xcode) {
    add('ios', xcode);
    out.files.xcode = top.includes(xcode) ? xcode : `ios/${xcode}`;
  }
  if (existsSync(join(dir, 'Package.swift'))) add('swift', 'Package.swift');
  if (existsSync(join(dir, 'ios')) && (out.stacks.includes('expo') || out.stacks.includes('react-native'))) add('ios', 'ios folder');
  if (existsSync(join(dir, 'android')) && (out.stacks.includes('expo') || out.stacks.includes('react-native'))) add('android', 'android folder');
  return out;
}

/** Stacks named in the brief's stack choice ("Expo + Supabase", "Tauri desktop app"…). */
export function stacksFromWords(text: string): StackId[] {
  const t = ` ${text.toLowerCase()} `;
  const out: StackId[] = [];
  const hit = (re: RegExp, ...s: StackId[]) => {
    if (re.test(t)) for (const x of s) if (!out.includes(x)) out.push(x);
  };
  hit(/\bexpo\b/, 'expo', 'node');
  hit(/react native/, 'react-native', 'node');
  hit(/\belectron\b/, 'electron', 'node');
  hit(/\btauri\b/, 'tauri', 'rust', 'node');
  hit(/\bwpf\b/, 'wpf', 'dotnet');
  hit(/\bwinui\b/, 'winui', 'dotnet');
  hit(/\bmaui\b/, 'maui', 'dotnet');
  hit(/\.net\b|\bdotnet\b|\bc#/, 'dotnet');
  hit(/\bflutter\b/, 'flutter');
  hit(/\bswiftui\b|\bswift\b/, 'swift', 'ios');
  hit(/\bkotlin\b|\bandroid\b/, 'android', 'java');
  hit(/\bkotlin\b|\bktor\b/, 'kotlin');
  hit(/\bphp\b|\blaravel\b|\bsymfony\b|\bwordpress\b/, 'php');
  hit(/\bgodot\b/, 'godot');
  hit(/\bwow addon\b|\bworld of warcraft\b|\bwarcraft addon\b/, 'wow-addon');
  hit(/\bjupyter\b|\bnotebooks?\b|\bdata analysis\b/, 'notebook', 'python');
  hit(/\brust\b/, 'rust');
  hit(/\bgo\b|\bgolang\b/, 'go');
  hit(/\bpython\b|\bdjango\b|\bflask\b|\bfastapi\b/, 'python');
  hit(/\bpwa\b/, 'pwa', 'web', 'node');
  hit(/\bnode\b|\bnext\.?js\b|\bvite\b|\breact\b|\bvue\b|\bsvelte\b|\bastro\b/, 'web', 'node');
  hit(/\bextension\b/, 'extension');
  hit(/\bcli\b|command[- ]line/, 'cli');
  return out;
}

/** What the project's kind says when the files say nothing yet. */
export function stacksFromKind(kind: string): StackId[] {
  if (kind === 'document') return ['document'];
  if (kind === 'web') return ['web', 'node'];
  if (kind === 'extension') return ['extension'];
  return [];
}

/** All together: files first, then the brief's stack words, then its kind. */
export function projectStacks(dir: string | undefined, brief: { kind?: string; stack?: { choice?: string } } = {}): StackFacts {
  const f = stackOfDir(dir);
  for (const s of stacksFromWords(brief.stack?.choice ?? '')) {
    if (!f.stacks.includes(s)) {
      f.stacks.push(s);
      f.why[s] = 'the brief’s stack';
    }
  }
  if (!f.stacks.length) for (const s of stacksFromKind(brief.kind ?? '')) {
    f.stacks.push(s);
    f.why[s] = 'the brief’s kind';
  }
  return f;
}
