// 3.52 "Alive look" (P4, docs/VIDEO_CALLS.md): what her picture on the video call screen shows, as
// plain logic tested in Node. Her moving loops (idle, listen, greet, laugh and optional idle-<mood>,
// made per look) play while she isn't talking; while she talks the A1 rig (web/avatar.js) takes over
// with its lip-sync from the shared analyser. Without loops (none made for this look), with reduced
// motion or a picture that doesn't move, it is always the rig: exactly the video call of 3.51.
import { faceCrop } from './avatar-rig.js';

/** A switch between two clips (or a clip and the rig) is a crossfade this long. */
export const CROSSFADE_MS = 250;
/** Targets after the call screen opens: her picture (the portrait, frame 0 of every loop), a loop playing. */
export const POSTER_MS = 300;
export const LOOP_MS = 1000;
/** A one-shot (greet, laugh) lasts about this long when the player can't say when it ended. */
export const ONE_SHOT_MS = 3000;
/** While she thinks, the listen loop plays a little slower. */
export const THINK_RATE = 0.8;
/** A laugh plays at most this often. */
export const LAUGH_GAP_MS = 8000;
export const BASE_LOOPS = ['idle', 'listen', 'greet', 'laugh'];
/** Fetched while the call connects, so the first loop starts at once. */
export const PRELOAD = ['idle', 'listen', 'greet'];
// Her moods with their own pictures (web/presence.js EXPRESSIONS): each may have an idle-<mood> loop.
export const MOODS = new Set(['happy', 'caring', 'sleepy', 'hurt', 'playful']);

/**
 * The call's picture as a small state machine. Every input returns the shot to show:
 * `{ clip, rate, ring, once, token }`, clip one of 'rig' | 'poster' | 'idle' | 'idle-<mood>' | 'listen'
 * | 'greet' | 'laugh'. 'rig' and 'poster' both show the A1 portrait (the poster is its first frame).
 */
export class CallStageMachine {
  /** @param {{ loops?: Iterable<string>, reduced?: boolean }} o */
  constructor({ loops = [], reduced = false } = {}) {
    this.loops = new Set(loops);
    this.reduced = Boolean(reduced);
    this.reset();
  }

  reset() {
    this.stage = 'ringing'; // 'ringing' | 'connected'
    this.greeted = false;
    this.speaking = false;
    this.hearing = false;
    this.thinking = false;
    this.oneShot = null;
    this.token = 0;
    this.lastLaugh = -Infinity;
    this.mood = this.mood ?? null;
  }

  /** Loops play only with an idle loop, motion allowed and no reduced motion. */
  get alive() {
    return !this.reduced && this.loops.has('idle');
  }

  has(clip) {
    return this.alive && this.loops.has(clip);
  }

  setLoops(loops) {
    this.loops = new Set(loops ?? []);
    if (this.oneShot && !this.has(this.oneShot.clip)) this.oneShot = null;
    return this.shot();
  }

  setReduced(on) {
    this.reduced = Boolean(on);
    if (this.reduced) this.oneShot = null;
    return this.shot();
  }

  /** The call screen opened, the call is ringing or connecting. */
  ring() {
    this.reset();
    return this.shot();
  }

  /** The call is up: greet once per call, then idle. */
  connect() {
    if (this.stage !== 'connected') {
      this.stage = 'connected';
      if (!this.greeted && this.has('greet')) this.#once('greet');
      this.greeted = true;
    }
    return this.shot();
  }

  /** He is speaking (voice detected / the live call hears him). */
  setHearing(on) {
    this.hearing = Boolean(on);
    if (on) {
      this.thinking = false;
      if (this.oneShot?.clip === 'greet') this.oneShot = null;
    }
    return this.shot();
  }

  /** His words are in, her answer is coming. */
  setThinking(on) {
    this.thinking = Boolean(on);
    if (on) this.hearing = false;
    return this.shot();
  }

  /** Her voice plays (the rig takes over within CROSSFADE_MS) or stopped. */
  setSpeaking(on) {
    this.speaking = Boolean(on);
    if (on) {
      this.thinking = false;
      this.hearing = false;
      // A greeting gives way to her words; a laugh plays out (it is part of what she says).
      if (this.oneShot?.clip === 'greet') this.oneShot = null;
    }
    return this.shot();
  }

  /** A laugh in what she says: one laugh, then the rig if she is still talking, else idle. */
  laugh(now = Date.now()) {
    if (this.stage !== 'connected' || !this.has('laugh') || this.oneShot || now - this.lastLaugh < LAUGH_GAP_MS) return null;
    this.lastLaugh = now;
    this.#once('laugh');
    return this.shot();
  }

  /** A one-shot finished (`token` from its shot; an older one is ignored). */
  ended(token) {
    if (this.oneShot && this.oneShot.token === token) this.oneShot = null;
    return this.shot();
  }

  /** Her mood (or a passing cue): idle-<mood> if that loop exists, else idle with the rig's mood. */
  setMood(mood) {
    this.mood = mood && mood !== 'default' && MOODS.has(mood) ? mood : null;
    return this.shot();
  }

  #once(clip) {
    this.token += 1;
    this.oneShot = { clip, token: this.token };
  }

  idleClip() {
    return this.mood && this.has(`idle-${this.mood}`) ? `idle-${this.mood}` : 'idle';
  }

  shot() {
    const s = (clip, extra = {}) => ({ clip, rate: 1, ring: false, once: false, token: 0, ...extra });
    if (!this.alive) return s('rig');
    if (this.stage === 'ringing') return s('poster');
    if (this.oneShot) return s(this.oneShot.clip, { once: true, token: this.oneShot.token });
    if (this.speaking) return s('rig');
    if (this.hearing) return s(this.has('listen') ? 'listen' : this.idleClip());
    if (this.thinking) return this.has('listen') ? s('listen', { rate: THINK_RATE, ring: true }) : s(this.idleClip(), { ring: true });
    return s(this.idleClip());
  }
}

/** Two shots look the same on screen (no switch needed). */
export const sameShot = (a, b) => Boolean(a && b && a.clip === b.clip && a.rate === b.rate && a.ring === b.ring && a.token === b.token);

/**
 * How call events map onto the machine. `src`: 'live' (the live call's status), 'vad' (a classic
 * call's voice detection) or 'voice' (her voice playing: 'speaking' / 'silent').
 */
export function applyPhase(m, phase, src) {
  switch (phase) {
    case 'connecting':
      return m.shot(); // still ringing (a reconnect later in the call changes nothing)
    case 'listening':
      m.connect();
      m.setHearing(false);
      m.setThinking(false);
      // On a live call "listening" means her turn is over; on a classic call her voice says so.
      return src === 'live' ? m.setSpeaking(false) : m.shot();
    case 'hearing':
      m.connect();
      return m.setHearing(true);
    case 'thinking':
      m.connect();
      return m.setThinking(true);
    case 'speaking':
      m.connect();
      return m.setSpeaking(true);
    case 'silent':
      return m.setSpeaking(false);
    default:
      return m.shot();
  }
}

// A laugh in what she says: words (English, Spanish "jaja", French "mdr", Brazilian "kkkk"/"rsrs",
// Italian "ahah", German "haha"), the live voice's tags and emoji (any other language: tags, emoji).
const LAUGH = /\b(?:ha(?:ha)+|he(?:he)+|hihi+|lol|lmao|ja(?:ja)+|je(?:je)+|js(?:js)+|k{4,}|rs(?:rs)+|mdr|ptdr|ah(?:ah)+h?)\b|\[(?:laugh|laughs|giggle|chuckle)\]|<laugh-speak>|😂|🤣|😆/i;

/** Whether this bit of her words is a laugh. */
export const laughIn = (text) => LAUGH.test(String(text ?? ''));

/**
 * Where a loop's picture sits in its box (CSS object-position, percent) so it matches the rig's
 * crop on the call screen (web/avatar.js: faceCrop 'large', centred on her face; a square box shows
 * all of it). `regions`: the look's landmarks (percent), null for the middle.
 */
export function facePosition(regions, aspect) {
  const a = Number(aspect) > 0 ? Number(aspect) : 1;
  const r = regions ?? { eyes: { x: 50, y: 40 }, mouth: { x: 50, y: 56 } };
  const c = faceCrop(r, a, 'large');
  const pos = (start, size) => (size >= 0.9999 ? 50 : Math.round((start / (1 - size)) * 1000) / 10);
  return { x: pos(c.x, c.w), y: pos(c.y, c.h) };
}
