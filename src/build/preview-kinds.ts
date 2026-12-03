// T208 group C item 19 (owner, 2026-12-03): a live preview for every kind of project.
// - web: the existing previews (src/preview.ts) of the project's workspace; none running → "ask her to
//   start it" (her turn: a background job and its preview, as she already does);
// - phone app with Expo: the exp://<this computer's address>:8081 link and its QR code for Expo Go,
//   when expo is in the project (docs/BUILD_LOOP.md has the steps);
// - Android emulator or phone: a screenshot through adb (exec-out screencap -p), when adb is installed;
// - desktop app: a screenshot asked of her (her desktop tools on this computer, or the Mac remote over
//   SSH): those tools ask the owner's consent as always, nothing new is allowed here;
// - documents: the rendered preview of the documents she made in the project's chats (the Library's
//   made-document preview, a self-contained page).
// A missing toolchain (no Expo in the project, no adb) is a plain message pointing to the toolchain doctor.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { onPath } from '../diagnostics.ts';
import { madeDocs } from '../documents/make.ts';
import { en } from '../i18n.ts';
import type { Project } from '../planner.ts';
import { getBrief } from '../project-brief.ts';
import { projectConversations } from '../project-home.ts';
import { previewUrl } from '../preview.ts';
import { qrSvg } from '../qr.ts';
import { workspaceDir, workspacesBase } from '../tools/workspace.ts';
import { buildProject, herTurn, ownerName, projectChat } from './common.ts';
import { BuildError } from './store.ts';
import { uploadsOf } from './common.ts';

export type PreviewKind = 'web' | 'expo' | 'android' | 'desktop' | 'document';
export const EXPO_PORT = 8081;

export interface PreviewOption {
  kind: PreviewKind;
  ready: boolean;
  /** Why it isn't ready, in plain words (English; the app translates it). */
  message?: string;
  /** The message points to the toolchain doctor (a tool is missing on this computer or in the project). */
  doctor?: boolean;
  /** web: the running previews. */
  previews?: { url: string; port: number; label: string }[];
  /** expo: the link Expo Go opens and its QR code (an SVG). */
  expo?: { url: string; qr: string };
  /** document: the documents made in this project. */
  docs?: { id: number; title: string; format: string; version: number; url: string }[];
}

/** What the outside world looks like (tests swap these). */
export const previewDeps = {
  lanIp: (): string | null => {
    for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a.address)) return a.address;
    return null;
  },
  adb: (): string | undefined => {
    const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
    for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : undefined, process.env.HOME ? join(process.env.HOME, 'Library', 'Android', 'sdk') : undefined]) {
      if (root && existsSync(join(root, 'platform-tools', exe))) return join(root, 'platform-tools', exe);
    }
    return onPath('adb') ? 'adb' : undefined;
  },
  exec: (file: string, args: string[]): Promise<{ code: number; out: Buffer; err: string }> =>
    new Promise((done) => {
      execFile(file, args, { encoding: 'buffer', timeout: 30_000, maxBuffer: 30 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        done({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0, out: Buffer.from(stdout ?? []), err: Buffer.from(stderr ?? []).toString('utf8').slice(0, 2000) });
      });
    }),
};

/** The Expo Go link for a dev server on this computer (LAN address, Metro's port). */
export function expoUrl(host: string, port = EXPO_PORT): string {
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  if (!/^[\w.:[\]-]+$/.test(h)) throw new BuildError(en('That is not an address Expo Go can open.'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BuildError(en('That is not an address Expo Go can open.'));
  return `exp://${h}:${port}`;
}

interface Facts {
  deps: Set<string>;
  files: Set<string>;
  hasDir: (p: string) => boolean;
}

function facts(dir: string): Facts {
  const deps = new Set<string>();
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    for (const k of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) deps.add(k);
  } catch {
    /* no package.json */
  }
  let files: string[] = [];
  try {
    files = readdirSync(dir);
  } catch {
    /* empty */
  }
  return { deps, files: new Set(files), hasDir: (p) => existsSync(join(dir, p)) };
}

/** Which preview kinds fit a project (its brief's kind and its files). */
export function kindsFor(p: Pick<Project, 'workspace'>, briefKind: string | null, f?: Facts): PreviewKind[] {
  if (!p.workspace || !f) return ['document'];
  const out = new Set<PreviewKind>();
  const any = (...names: string[]) => names.some((n) => f.deps.has(n));
  const expo = any('expo');
  const android = f.hasDir('android') || f.files.has('build.gradle') || f.files.has('build.gradle.kts') || f.files.has('settings.gradle') || f.files.has('settings.gradle.kts');
  const desktop = any('electron', '@tauri-apps/cli', '@tauri-apps/api') || f.hasDir('src-tauri') || [...f.files].some((x) => /\.(csproj|sln|xcodeproj)$/i.test(x)) || f.files.has('Package.swift');
  const web = f.files.has('index.html') || any('vite', 'next', 'react-scripts', '@angular/core', 'svelte', '@sveltejs/kit', 'nuxt', 'astro', 'express', 'vue', 'parcel', 'webpack');
  if (briefKind === 'mobile' || expo || any('react-native') || android) {
    if (expo) out.add('expo');
    out.add('android');
  }
  if (briefKind === 'desktop' || desktop) out.add('desktop');
  if (briefKind === 'web' || briefKind === 'extension' || web || any('electron')) out.add('web');
  if (briefKind === 'document') out.add('document');
  if (!out.size) out.add('web');
  return [...out];
}

function projectDocs(app: AppContext, p: Project): NonNullable<PreviewOption['docs']> {
  const convs = new Set(projectConversations(app, p.id).map((c) => c.id));
  if (!convs.size) return [];
  return madeDocs(app)
    .recent(200)
    .filter((m) => m.conversationId && convs.has(m.conversationId))
    .slice(0, 12)
    .map((m) => ({ id: m.id, title: m.title, format: m.format, version: m.version, url: `/api/library/made/${m.id}/preview` }));
}

/** Every preview kind of a project, with what can be shown now or what is missing. */
export function previewOptions(app: AppContext, projectId: number): PreviewOption[] {
  const p = buildProject(app, projectId);
  let dir: string | undefined;
  try {
    dir = p.workspace ? workspaceDir(workspacesBase(app), p.workspace) : undefined;
  } catch {
    dir = undefined;
  }
  const f = dir ? facts(dir) : undefined;
  const kinds = kindsFor(p, getBrief(app, p.id).kind, f);
  const docs = projectDocs(app, p);
  if (docs.length && !kinds.includes('document')) kinds.push('document');
  return kinds.map((kind): PreviewOption => {
    if (kind === 'web') {
      const list = p.workspace ? (app.previews?.list({ workspace: p.workspace }) ?? []) : [];
      return list.length ? { kind, ready: true, previews: list.map((x) => ({ url: previewUrl(x), port: x.port, label: x.jobLabel })) } : { kind, ready: false, message: en('Nothing is running yet. Ask her to start the app.') };
    }
    if (kind === 'expo') {
      if (!dir || !existsSync(join(dir, 'node_modules', 'expo', 'package.json'))) return { kind, ready: false, doctor: true, message: en('Expo is not installed in this project yet. The toolchain doctor can set it up.') };
      const host = previewDeps.lanIp();
      if (!host) return { kind, ready: false, message: en('This computer has no home network address, so a phone cannot reach the app.') };
      const url = expoUrl(host);
      return { kind, ready: true, expo: { url, qr: qrSvg(url, { scale: 4 }) } };
    }
    if (kind === 'android') {
      return previewDeps.adb() ? { kind, ready: true } : { kind, ready: false, doctor: true, message: en('adb (the Android tools) is not installed here. The toolchain doctor can set it up.') };
    }
    if (kind === 'desktop') return { kind, ready: Boolean(p.workspace) };
    return docs.length ? { kind, ready: true, docs } : { kind, ready: false, message: en('No document has been made in this project yet.') };
  });
}

/** A screenshot of the connected Android emulator or phone (adb), kept as a picture. */
export async function androidShot(app: AppContext, projectId: number): Promise<{ uploadId: string; device: string }> {
  buildProject(app, projectId);
  const adb = previewDeps.adb();
  if (!adb) throw new BuildError(en('adb (the Android tools) is not installed here. The toolchain doctor can set it up.'), 409);
  const list = await previewDeps.exec(adb, ['devices']);
  const device = list.out
    .toString('utf8')
    .split(/\r?\n/)
    .map((l) => /^(\S+)\s+device$/.exec(l.trim())?.[1])
    .find(Boolean);
  if (!device) throw new BuildError(en('No emulator or phone is connected (adb shows none).'), 409);
  const shot = await previewDeps.exec(adb, ['-s', device, 'exec-out', 'screencap', '-p']);
  if (shot.code !== 0 || !shot.out.length) throw new BuildError(en('The screenshot did not work.'), 502);
  try {
    return { uploadId: uploadsOf(app).saveBytes(shot.out).id, device };
  } catch {
    throw new BuildError(en('The screenshot did not work.'), 502);
  }
}

/** Asks her (her turn in a project chat) to start the app or show a desktop app; her tools ask as usual. */
export async function askPreview(app: AppContext, projectId: number, what: 'web' | 'desktop' | 'mac'): Promise<{ conversationId: string }> {
  const p = buildProject(app, projectId);
  const owner = ownerName(app);
  const prompt =
    what === 'web'
      ? `Start this project's app as a background job (its dev or start command) and open its preview, so ${owner} can look at it. Say the preview link when it is up.`
      : what === 'desktop'
        ? `Run this project's desktop app on this computer and take a screenshot of its window with your desktop tools, so ${owner} can see it. Your desktop tools ask ${owner} first, as always. Show the picture and say what is on it.`
        : `Build and run this project's app on the Mac remote over SSH, take a screenshot there (screencapture -x to a temporary file), and bring the picture back to show ${owner}. Your SSH tools ask ${owner} first, as always.`;
  const conversationId = projectChat(app, p, what === 'web' ? `Preview: ${p.name}` : `Screenshot: ${p.name}`);
  void herTurn(app, conversationId, prompt);
  return { conversationId };
}
