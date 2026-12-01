// C19 part two (T192): the video call screen for a voice room. Every companion in the room is on the
// screen with her own face; whoever you hear now is highlighted, whoever is answering is marked, and
// each face follows what she herself is saying for a moment (the same face cues as a one-to-one video
// call, web/video-logic.js expressionFromText, kept per companion). Plain logic, tested in Node; the
// drawing is in web/video-call.js.
import { expressionFromText } from './video-logic.js';

/** How long a face cue stays (as on a one-to-one video call). */
export const CUE_MS = 6000;

export class RoomFaces {
  /**
   * @param {{ members: { id: string, name: string, color?: number, face?: string }[], onChange?: () => void,
   *   cueMs?: number, timers?: { set: Function, clear: Function } }} o
   */
  constructor({ members, onChange = null, cueMs = CUE_MS, timers = { set: setTimeout, clear: clearTimeout } }) {
    this.members = members.map((m, i) => ({ id: m.id, name: m.name, color: Number(m.color ?? i) % 4, face: m.face ?? '' }));
    this.onChange = onChange;
    this.cueMs = cueMs;
    this.timers = timers;
    this.speaking = null;
    this.writing = null;
    /** What each companion has said in her current reply (the end of it), for her face cue. */
    this.said = new Map();
    /** id → { cue, timer } */
    this.cues = new Map();
    /** Whose words the captions show now. */
    this.captionOf = null;
  }

  /** The call's state (web/room-call.js): whose voice plays, who is answering. */
  state({ speaking = null, writing = null } = {}) {
    const w = writing?.id ?? writing ?? null;
    if (w !== this.writing && w) this.said.delete(w);
    this.speaking = speaking;
    this.writing = w;
    this.onChange?.();
  }

  /** A piece of a companion's reply: her face may follow it. */
  her(id, piece) {
    if (!id) return;
    const text = `${this.said.get(id) ?? ''}${piece ?? ''}`.slice(-400);
    this.said.set(id, text);
    const cue = expressionFromText(text.slice(-120));
    if (!cue || cue === this.cues.get(id)?.cue) return;
    const old = this.cues.get(id);
    if (old) this.timers.clear(old.timer);
    const timer = this.timers.set(() => {
      if (this.cues.get(id)?.timer !== timer) return;
      this.cues.delete(id);
      this.onChange?.();
    }, this.cueMs);
    this.cues.set(id, { cue, timer });
    this.onChange?.();
  }

  /** The face to show behind everyone: whoever speaks, else whoever answers, else the first. */
  get backdrop() {
    const id = this.speaking ?? this.writing ?? this.members[0]?.id;
    return this.members.find((m) => m.id === id)?.face ?? '';
  }

  /** What to draw: one tile per companion. */
  tiles() {
    return this.members.map((m) => ({
      ...m,
      speaking: m.id === this.speaking,
      writing: m.id === this.writing && m.id !== this.speaking,
      cue: this.cues.get(m.id)?.cue ?? null,
    }));
  }

  /** The caption prefix for a piece: her name when the captions move to her. */
  captionHead(id) {
    if (id === this.captionOf) return '';
    this.captionOf = id;
    const name = this.members.find((m) => m.id === id)?.name;
    return name ? `${name}: ` : '';
  }

  close() {
    for (const c of this.cues.values()) this.timers.clear(c.timer);
    this.cues.clear();
    this.said.clear();
    this.captionOf = null;
  }
}
