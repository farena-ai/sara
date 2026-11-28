// 3.52 "Alive look": the clips every look can have (ids, file names, lengths). P1's own constants; the
// manifest itself is P2's src/alive-manifest.ts.

/** The moods that can have their own idle loop (the expressions besides the default face). */
export const ALIVE_MOODS = ['happy', 'caring', 'sleepy', 'hurt', 'playful'] as const;
export type AliveMood = (typeof ALIVE_MOODS)[number];
/** The base set every look gets, and the optional mood idles. */
export const BASE_CLIPS = ['idle', 'listen', 'greet', 'laugh'] as const;
export type ClipId = (typeof BASE_CLIPS)[number] | `idle-${AliveMood}`;
export const MOOD_CLIPS: readonly ClipId[] = ALIVE_MOODS.map((m) => `idle-${m}` as const);
export const ALL_CLIPS: readonly ClipId[] = [...BASE_CLIPS, ...MOOD_CLIPS];
export const isClipId = (v: unknown): v is ClipId => typeof v === 'string' && (ALL_CLIPS as readonly string[]).includes(v);

/** Seconds per clip (design §1). */
export const CLIP_SECONDS: Record<ClipId, number> = { idle: 6, listen: 4, greet: 3, laugh: 3, 'idle-happy': 6, 'idle-caring': 6, 'idle-sleepy': 6, 'idle-hurt': 6, 'idle-playful': 6 };

/** File names agreed with P2 (relative to the look folder). */
export const ALIVE_DIR = 'alive';
export const clipFile = (id: ClipId): string => `${ALIVE_DIR}/${id}.mp4`;
export const posterFile = (id: ClipId): string => `${ALIVE_DIR}/${id}.jpg`;
