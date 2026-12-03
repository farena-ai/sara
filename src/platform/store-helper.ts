// T208 D item 40: the app store helper. Play Store and App Store listing text drafted from the brief
// (checked against each store's length limits), screenshots in the stores' sizes made from the
// preview, the Android emulator or pictures the owner gives (fitted onto the design system's
// background), a privacy form helper (what data the app seems to collect, read from its code and
// manifests, written into the brief as unconfirmed assumptions for the owner to confirm), and a
// pre-review checklist. She never submits anything: the owner does, in the stores' own sites.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { encodePngRgba } from '../app-icon.ts';
import { browserAddress } from '../browser.ts';
import { addBriefItem, briefItems, getBrief } from '../project-brief.ts';
import type { Project } from '../planner.ts';
import { previewUrl } from '../preview.ts';
import { artifactDir, getConfig, platformDeps, PlatformError, setConfig, workspaceOf } from './common.ts';
import { designOrDefault, decodePicture } from './design.ts';

export const LIMITS = { playTitle: 30, playShort: 80, playFull: 4000, appleName: 30, appleSubtitle: 30, applePromo: 170, appleKeywords: 100, appleDescription: 4000, whatsNew: 500 } as const;
export type ListingField = keyof typeof LIMITS;

export interface Listing {
  playTitle: string;
  playShort: string;
  playFull: string;
  appleName: string;
  appleSubtitle: string;
  applePromo: string;
  appleKeywords: string;
  appleDescription: string;
  whatsNew: string;
  privacyUrl: string;
  supportUrl: string;
  updatedAt: string;
}
const EMPTY: Listing = { playTitle: '', playShort: '', playFull: '', appleName: '', appleSubtitle: '', applePromo: '', appleKeywords: '', appleDescription: '', whatsNew: '', privacyUrl: '', supportUrl: '', updatedAt: '' };

export function getListing(app: AppContext, projectId: number): Listing {
  return { ...EMPTY, ...(getConfig<Partial<Listing>>(app, projectId, 'store') ?? {}) };
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`.slice(0, n));

/** A listing drafted from the brief (goal, audience, must-haves, glossary); nothing saved. */
export function draftListing(app: AppContext, p: Project): Listing {
  const b = getBrief(app, p.id);
  const name = p.name;
  const goal = b.goal.trim();
  const who = b.audience.trim();
  const features = b.mustHave.slice(0, 8);
  const lead = goal ? goal.replace(/\.$/, '') : `${name} helps you get things done`;
  const full = [`${lead}.`, who ? `Made for ${who}.` : '', features.length ? `\nWhat you can do:\n${features.map((f) => `• ${f}`).join('\n')}` : '', b.niceToHave.length ? `\nAlso:\n${b.niceToHave.slice(0, 4).map((f) => `• ${f}`).join('\n')}` : ''].filter(Boolean).join('\n');
  const words = [...b.glossary.map((g) => g.term), ...features.flatMap((f) => f.split(/\W+/))].map((w) => w.toLowerCase()).filter((w) => w.length > 3);
  const keywords: string[] = [];
  for (const w of words) if (!keywords.includes(w) && [...keywords, w].join(',').length <= LIMITS.appleKeywords) keywords.push(w);
  const cur = getListing(app, p.id);
  return {
    ...cur,
    playTitle: cut(name, LIMITS.playTitle),
    playShort: cut(lead, LIMITS.playShort),
    playFull: cut(full, LIMITS.playFull),
    appleName: cut(name, LIMITS.appleName),
    appleSubtitle: cut(features[0] ?? who ?? lead, LIMITS.appleSubtitle),
    applePromo: cut(`${lead}.`, LIMITS.applePromo),
    appleKeywords: keywords.join(','),
    appleDescription: cut(full, LIMITS.appleDescription),
    whatsNew: cur.whatsNew || 'First release.',
  };
}

/** Saves the fields given, checked against the stores' limits. */
export function saveListing(app: AppContext, projectId: number, patch: Record<string, unknown>): Listing {
  const cur = getListing(app, projectId);
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'privacyUrl' || k === 'supportUrl') {
      const s = String(v ?? '').trim();
      if (s && !/^https:\/\/\S+$/.test(s)) throw new PlatformError('The stores need an https address.');
      cur[k] = s;
      continue;
    }
    if (!(k in LIMITS)) continue;
    const s = String(v ?? '').trim();
    const max = LIMITS[k as ListingField];
    if (s.length > max) throw new PlatformError(`${k} is ${s.length} characters; the store allows ${max}.`);
    (cur as unknown as Record<string, string>)[k] = s;
  }
  cur.updatedAt = app.now().toISOString();
  setConfig(app, projectId, 'store', cur);
  return cur;
}

// ---------------------------------------------------------------- privacy

export interface PrivacyFinding {
  /** What kind of data (the stores' words). */
  data: string;
  /** Why she thinks so (the dependency, permission or usage text). */
  evidence: string;
}

const DEP_SIGNS: [RegExp, string][] = [
  [/^(expo-location|react-native-geolocation-service|@react-native-community\/geolocation|geolocator)$/, 'Precise or approximate location'],
  [/^(expo-camera|expo-image-picker|react-native-vision-camera|react-native-image-picker|image_picker|camera)$/, 'Photos or videos (camera, photo library)'],
  [/^(expo-contacts|react-native-contacts|contacts_service)$/, 'Contacts'],
  [/^(expo-av|expo-audio|react-native-audio-recorder-player|record)$/, 'Audio recordings (microphone)'],
  [/^(@react-native-firebase\/analytics|firebase|expo-firebase-analytics|posthog-react-native|posthog-js|mixpanel-react-native|mixpanel-browser|@amplitude\/.*|@segment\/.*|firebase_analytics)$/, 'App activity and analytics'],
  [/^(@sentry\/.*|@bugsnag\/.*|@react-native-firebase\/crashlytics|firebase_crashlytics)$/, 'Crash logs and diagnostics'],
  [/^(react-native-google-mobile-ads|expo-ads-admob|google_mobile_ads|expo-tracking-transparency)$/, 'Device or advertising identifiers'],
  [/^(@react-native-firebase\/auth|firebase_auth|@supabase\/supabase-js|next-auth|expo-auth-session|@clerk\/.*|@auth0\/.*|aws-amplify)$/, 'Email address or user ID (sign-in)'],
  [/^(react-native-purchases|expo-in-app-purchases|react-native-iap|@stripe\/stripe-react-native|stripe|in_app_purchase)$/, 'Purchase history'],
  [/^(react-native-health|react-native-health-connect|expo-health|health)$/, 'Health and fitness'],
  [/^(expo-notifications|@react-native-firebase\/messaging|firebase_messaging)$/, 'Device ID (push notifications)'],
];
const ANDROID_PERMS: [RegExp, string][] = [
  [/ACCESS_(FINE|COARSE)_LOCATION/, 'Precise or approximate location'],
  [/\bCAMERA\b/, 'Photos or videos (camera, photo library)'],
  [/READ_CONTACTS/, 'Contacts'],
  [/RECORD_AUDIO/, 'Audio recordings (microphone)'],
  [/AD_ID/, 'Device or advertising identifiers'],
  [/READ_MEDIA_IMAGES|READ_EXTERNAL_STORAGE/, 'Photos or videos (camera, photo library)'],
];
const IOS_KEYS: [RegExp, string][] = [
  [/NSLocation\w*UsageDescription/, 'Precise or approximate location'],
  [/NSCameraUsageDescription|NSPhotoLibrary\w*UsageDescription/, 'Photos or videos (camera, photo library)'],
  [/NSContactsUsageDescription/, 'Contacts'],
  [/NSMicrophoneUsageDescription/, 'Audio recordings (microphone)'],
  [/NSUserTrackingUsageDescription/, 'Device or advertising identifiers'],
  [/NSHealth\w*UsageDescription/, 'Health and fitness'],
];

const readIf = (f: string): string => {
  try {
    return readFileSync(f, 'utf8').slice(0, 500_000);
  } catch {
    return '';
  }
};

/** What the app's code and manifests say it collects (nothing is sent anywhere; files are only read). */
export function privacyScan(dir: string | undefined): PrivacyFinding[] {
  if (!dir) return [];
  const out: PrivacyFinding[] = [];
  const add = (data: string, evidence: string) => {
    const hit = out.find((f) => f.data === data);
    if (hit) {
      if (!hit.evidence.includes(evidence) && hit.evidence.length < 200) hit.evidence += `, ${evidence}`;
    } else out.push({ data, evidence });
  };
  try {
    const pkg = JSON.parse(readIf(join(dir, 'package.json')) || '{}') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    for (const d of Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })) for (const [re, data] of DEP_SIGNS) if (re.test(d)) add(data, `${d} in package.json`);
  } catch {
    /* not JSON */
  }
  const pub = readIf(join(dir, 'pubspec.yaml'));
  for (const m of pub.matchAll(/^\s{2}([a-z_]+):/gm)) for (const [re, data] of DEP_SIGNS) if (re.test(m[1])) add(data, `${m[1]} in pubspec.yaml`);
  for (const f of ['android/app/src/main/AndroidManifest.xml', 'app/src/main/AndroidManifest.xml']) {
    const x = readIf(join(dir, f));
    for (const [re, data] of ANDROID_PERMS) {
      const m = re.exec(x);
      if (m) add(data, `${m[0]} in ${f}`);
    }
  }
  const appJson = readIf(join(dir, 'app.json'));
  for (const [re, data] of [...ANDROID_PERMS, ...IOS_KEYS]) {
    const m = re.exec(appJson);
    if (m) add(data, `${m[0]} in app.json`);
  }
  for (const f of ['ios/Info.plist', 'Info.plist']) {
    const x = readIf(join(dir, f));
    for (const [re, data] of IOS_KEYS) {
      const m = re.exec(x);
      if (m) add(data, `${m[0]} in ${f}`);
    }
  }
  return out;
}

/** The scan written into the brief as unconfirmed assumptions (each once). Returns the findings and how many were new. */
export function privacyToBrief(app: AppContext, p: Project): { findings: PrivacyFinding[]; added: number } {
  const findings = privacyScan(workspaceOf(app, p));
  const have = new Set(briefItems(app, p.id, 'assumptions').map((a) => a.text));
  let added = 0;
  for (const f of findings) {
    const text = `Privacy: the app collects ${f.data.toLowerCase()} (${f.evidence}).`.slice(0, 500);
    if (have.has(text)) continue;
    addBriefItem(app, p.id, 'assumptions', { text }, 'her');
    added++;
  }
  setConfig(app, p.id, 'privacy', { findings, at: app.now().toISOString() });
  return { findings, added };
}

// ---------------------------------------------------------------- screenshots

export const SHOT_SIZES = {
  'play-phone': { w: 1080, h: 1920, label: 'Google Play phone' },
  'play-tablet': { w: 1600, h: 2560, label: 'Google Play 10-inch tablet' },
  'ios-6.9': { w: 1320, h: 2868, label: 'iPhone 6.9-inch' },
  'ios-6.5': { w: 1242, h: 2688, label: 'iPhone 6.5-inch' },
  'ipad-13': { w: 2064, h: 2752, label: 'iPad 13-inch' },
} as const;
export type ShotSize = keyof typeof SHOT_SIZES;

/** One picture fitted (contained, centred) onto a frame of the given size and background colour. */
export function fitPicture(buf: Buffer, w: number, h: number, bg: string): Buffer {
  const img = decodePicture(buf);
  if (!img) throw new PlatformError('That isn’t a PNG or JPEG picture I can read.');
  const [br, bgG, bb] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = br;
    px[i * 4 + 1] = bgG;
    px[i * 4 + 2] = bb;
    px[i * 4 + 3] = 255;
  }
  const s = Math.min(w / img.w, h / img.h);
  const dw = Math.max(1, Math.round(img.w * s));
  const dh = Math.max(1, Math.round(img.h * s));
  const ox = Math.floor((w - dw) / 2);
  const oy = Math.floor((h - dh) / 2);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(img.h - 1, (y + 0.5) / s - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(img.h - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(img.w - 1, (x + 0.5) / s - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(img.w - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);
      const a = img.rgb(y0 * img.w + x0), b = img.rgb(y0 * img.w + x1), c = img.rgb(y1 * img.w + x0), d = img.rgb(y1 * img.w + x1);
      const o = ((oy + y) * w + ox + x) * 4;
      for (let k = 0; k < 3; k++) px[o + k] = Math.round(a[k] * (1 - fx) * (1 - fy) + b[k] * fx * (1 - fy) + c[k] * (1 - fx) * fy + d[k] * fx * fy);
    }
  }
  return encodePngRgba({ w, h, px });
}

/** How screenshots are taken (tests swap these for stand-ins). */
export const shotDeps = {
  /** The project's running preview at a phone size (Sara's testing browser). */
  preview: async (app: AppContext, p: Project): Promise<Buffer> => {
    const pv = app.previews?.list({ workspace: p.workspace ?? '' })[0];
    if (!pv) throw new PlatformError('Nothing of this project is running in a preview. Start it first (the Live preview).', 409);
    if (!app.browsers) throw new PlatformError('The testing browser isn’t available here.', 409);
    const addr = browserAddress(previewUrl(pv));
    if (!addr) throw new PlatformError('The preview address is not valid.', 409);
    const s = await app.browsers.session(pv.conversationId, false);
    await s.open(addr.address);
    const shot = await s.screenshot({ width: 440, height: 956, mobile: true });
    return Buffer.from(shot.data, 'base64');
  },
  /** The Android emulator's screen (adb, when it is installed and an emulator runs). */
  emulator: async (app: AppContext, p: Project): Promise<Buffer> => {
    const keep = artifactDir(app, p.id, 0);
    const file = join(keep, 'emulator.png');
    const r = await platformDeps.run(app, keep, 'adb exec-out screencap -p > emulator.png', { timeoutMs: 30_000, network: false });
    if (r.code !== 0 || !existsSync(file)) throw new PlatformError(`No emulator screen: ${r.output.slice(0, 200) || 'is adb installed and an emulator running?'}`, 409);
    return readFileSync(file);
  },
};

/**
 * Store screenshots from pictures: each fitted onto each size asked for, on the design system's
 * background, written to store/screenshots/<size>/ in the workspace (or kept with the builds).
 */
export function storeScreenshots(app: AppContext, p: Project, pictures: Buffer[], sizes: ShotSize[]): { files: string[]; folder: string } {
  if (!pictures.length) throw new PlatformError('Give at least one picture.');
  if (pictures.length > 10) throw new PlatformError('At most 10 pictures at a time.');
  const bad = sizes.find((s) => !(s in SHOT_SIZES));
  if (bad || !sizes.length) throw new PlatformError('Pick the store sizes.');
  const bg = designOrDefault(app, p.id).colors.background;
  const ws = workspaceOf(app, p);
  const base = ws ? join(ws, 'store', 'screenshots') : join(artifactDir(app, p.id, 0), 'screenshots');
  const files: string[] = [];
  for (const size of sizes) {
    const { w, h } = SHOT_SIZES[size];
    const dir = join(base, size);
    mkdirSync(dir, { recursive: true });
    pictures.forEach((buf, i) => {
      const name = `${String(i + 1).padStart(2, '0')}.png`;
      writeFileSync(join(dir, name), fitPicture(buf, w, h, bg));
      files.push(ws ? `store/screenshots/${size}/${name}` : join(dir, name));
    });
  }
  return { files, folder: base };
}

// ---------------------------------------------------------------- the checklist

export interface CheckItem {
  id: string;
  store: 'play' | 'apple' | 'both';
  ok: boolean | null;
  /** The owner's own step (an account, a signature, the submission). */
  owner?: boolean;
}

/** The pre-review checklist: what is ready (checked from the files and the listing) and what is the owner's to do. */
export function checklist(app: AppContext, p: Project): CheckItem[] {
  const dir = workspaceOf(app, p);
  const l = getListing(app, p.id);
  const shots = (size: string) => Boolean(dir && existsSync(join(dir, 'store', 'screenshots', size, '02.png')));
  const has = (...f: string[]) => Boolean(dir && f.some((x) => existsSync(join(dir, x))));
  const appJson = dir ? readIf(join(dir, 'app.json')) : '';
  const privacy = getConfig<{ findings: PrivacyFinding[] }>(app, p.id, 'privacy');
  const open = briefItems(app, p.id, 'assumptions').filter((a) => a.text.startsWith('Privacy:') && a.status === 'unconfirmed').length;
  return [
    { id: 'listing-play', store: 'play', ok: Boolean(l.playTitle && l.playShort && l.playFull) },
    { id: 'listing-apple', store: 'apple', ok: Boolean(l.appleName && l.appleDescription && l.appleKeywords) },
    { id: 'privacy-url', store: 'both', ok: Boolean(l.privacyUrl) },
    { id: 'support-url', store: 'apple', ok: Boolean(l.supportUrl) },
    { id: 'privacy-answers', store: 'both', ok: privacy ? open === 0 : false },
    { id: 'shots-play', store: 'play', ok: shots('play-phone') },
    { id: 'shots-apple', store: 'apple', ok: shots('ios-6.9') || shots('ios-6.5') },
    { id: 'icon', store: 'both', ok: dir ? has('assets/icon.png', 'icon.png', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 'ios/AppIcon.appiconset') || /"icon"\s*:/.test(appJson) : null },
    { id: 'version', store: 'both', ok: dir ? /"version"\s*:/.test(appJson) || has('package.json', 'pubspec.yaml') : null },
    { id: 'signed-build', store: 'both', ok: null, owner: true },
    { id: 'accounts', store: 'both', ok: null, owner: true },
    { id: 'content-rating', store: 'both', ok: null, owner: true },
    { id: 'submit', store: 'both', ok: null, owner: true },
  ];
}

const CHECK_WORDS: Record<string, string> = {
  'listing-play': 'Play listing text (title, short and full description)',
  'listing-apple': 'App Store text (name, description, keywords)',
  'privacy-url': 'A privacy policy address (https)',
  'support-url': 'A support address (https)',
  'privacy-answers': 'The privacy answers confirmed (scan done, no unconfirmed privacy assumptions)',
  'shots-play': 'At least 2 phone screenshots for Play',
  'shots-apple': 'At least 2 iPhone screenshots (6.9 or 6.5 inch)',
  icon: 'An app icon',
  version: 'A version number',
  'signed-build': 'A signed release build (your keystore / your Apple certificate)',
  accounts: 'Your Google Play Console and App Store Connect accounts',
  'content-rating': 'The content rating questionnaire (answered by you in each store)',
  submit: 'Submitting for review (you do it in each store)',
};

/** Her words for the listing and the checklist. */
export function storeText(app: AppContext, p: Project): string {
  const l = getListing(app, p.id);
  const c = checklist(app, p);
  return [
    `Store listing of ${p.name}: ${l.updatedAt ? `Play “${l.playTitle}” — ${l.playShort}; App Store “${l.appleName}” — ${l.appleSubtitle}` : 'not written yet (store_helper action "draft")'}.`,
    'Pre-review checklist:',
    ...c.map((x) => `- [${x.ok === true ? 'x' : ' '}] ${CHECK_WORDS[x.id]}${x.owner ? ' (the owner’s step)' : ''}`),
    'She never submits: the owner does, in Play Console and App Store Connect.',
  ].join('\n');
}
