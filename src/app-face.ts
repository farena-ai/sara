// 3.5.2: the companion's face for the desktop apps' icons (window, taskbar, tray, notifications,
// Start-menu shortcut; docs/desktop.md → Her face as the app's icon). /api/session says which
// picture it is and a tag that changes when it changes; the app's quick-ask page draws it (with the
// sign-in) and hands the PNG to the app. 'builtin' = Sara (named Sara) with her own default look: the
// app keeps its built-in icon. Ownicon: a renamed companion without a picture of her own is 'initial'
// (a monogram from /app-icon.png, src/app-icon.ts), never Sara's face.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { aliveVersion } from './alive-manifest.ts';
import { AVATAR_TYPES } from './http.ts';

export type AppFaceKind = 'builtin' | 'look' | 'custom' | 'initial';
export interface AppFace {
  kind: AppFaceKind;
  /** Where the page loads it (same origin, signed in). */
  src: string;
  /** Changes whenever the picture does (a new look, an uploaded picture, a rename). */
  tag: string;
  /** Ownicon: the server-made icon (any size: ?s=16…512; /app-icon.ico), the same picture as an app icon. */
  icon?: string;
}

interface FaceSource {
  dataDir: string;
  companionId?: string;
  persona: { name: string };
  look?: { custom: boolean; fileOrDefault(rel: string): string | undefined };
  settings?: { get(): { companion?: { on?: boolean } } };
}

/** 3.52: a custom look's alive manifest version (look/alive.json), so the tag moves with her loops too. */
const aliveTag = (app: FaceSource): string => {
  if (!app.look?.custom) return '';
  const v = aliveVersion(join(app.dataDir, 'look'));
  return v ? `-v${v.toString(36)}` : '';
};

const stamp = (f: string): string => {
  try {
    const s = statSync(f);
    return `${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}`;
  } catch {
    return '0';
  }
};

/** The owner's own uploaded picture for her (data dir), if any. */
export function uploadedAvatar(dataDir: string): string | undefined {
  for (const ext of Object.keys(AVATAR_TYPES)) {
    const f = join(dataDir, `avatar.${ext}`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

/** Which face the apps show for this companion now (the same picture the page's header shows). */
export function appFaceOf(app: FaceSource): AppFace {
  // T125: companion mode off: no photo of her as the icon either (the page shows the orb); her
  // initial instead. Her picture stays saved, and the icon is her face again when it is on.
  if (app.settings?.get().companion?.on === false) return { kind: 'initial', src: '/app-icon.png?s=256', tag: `o${encodeURIComponent(app.persona.name).slice(0, 60)}` };
  const uploaded = uploadedAvatar(app.dataDir);
  if (uploaded) return { kind: 'custom', src: '/api/sara/avatar', tag: `c${stamp(uploaded)}` };
  // A custom look, or the he/they default look that matches the pronouns (or was picked).
  const look = app.look?.fileOrDefault('sara-avatar.jpg');
  if (look) return { kind: 'look', src: '/sara-avatar.jpg', tag: `l${app.look?.custom ? 'c' : ''}${stamp(look)}${aliveTag(app)}` };
  // Another companion, or Sara renamed, without a look of her own: her initial (a monogram).
  if (!isSaraDefault(app)) return { kind: 'initial', src: '/app-icon.png?s=256', tag: `i${encodeURIComponent(app.persona.name).slice(0, 60)}` };
  return { kind: 'builtin', src: '/sara-avatar.jpg', tag: 'b' };
}

/** Sara herself: the first companion, still named Sara (her own face and the app's own icon fit). */
export function isSaraDefault(app: Pick<FaceSource, 'companionId' | 'persona'>): boolean {
  return (!app.companionId || app.companionId === 'main') && app.persona.name.trim().toLowerCase() === 'sara';
}
