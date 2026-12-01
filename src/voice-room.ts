// C19 (T186): voice rooms. A hands-free call in a group chat: the person talks, the companions in
// the room answer out loud, each in her own voice, one at a time. The call is the classic call
// pipeline the page already has (its microphone and hearing, the normal group round, her voice per
// companion); this file adds only what a spoken round needs on the server:
// - a note in each companion's room instructions that her words are spoken (short, no lists),
// - the pace: after a reply the round waits until the page says it was spoken before the next
//   companion starts, so a barge-in stops the room before anyone else talks,
// - a cut-off reply keeps what was said, marked as cut off, in every member's copy.
// Who answers, how many, the AI notice, the minors block, crisis help and the adult/exclusivity
// gates are the round's own (src/group-round.ts), exactly as for text.
import type { Speaker } from './group.ts';

/** The page finished speaking the reply ('heard'), or the round was stopped first ('cut'). */
export type Spoken = 'heard' | 'cut';

/** What a round needs on a call (src/group-round.ts RoundOptions.voice). */
export interface VoiceRoomCall {
  /** Added to each companion's room note while the call is on. */
  note: string;
  /** Waits until the page has spoken this reply; 'cut' when the round was stopped first. */
  spoken(speaker: Speaker, text: string, signal: AbortSignal): Promise<Spoken>;
}

/** Each companion's room note on a call (English: instructions, like the room note itself). */
export function voiceRoomNote(owner: string): string {
  return `${owner} is on a voice call with this group: everything you write is read aloud in your own voice, one of you at a time, and ${owner} hears it rather than reads it. Answer in one to three short spoken sentences, with no lists, tables, markdown, links, emoji or code, and never read out names in square brackets. If you need to show something long, say you will put it in the chat after the call.`;
}

/** How long a round waits for the page to say a reply was spoken (it never hangs on a lost page). */
export function spokenWaitMs(text: string): number {
  // About 12 characters a second when spoken, plus room for the voice service to start.
  return Math.min(120_000, 8_000 + Math.ceil(text.length / 12) * 1000);
}

/**
 * The rooms on a call in this server: one wait per room at a time. The page says "spoken" after
 * each reply it finished playing (POST /api/conversations/:id/spoken); Stop (the person talked
 * over her) aborts the round, which ends the wait as 'cut'.
 */
export class VoiceRoomPace {
  readonly #waiting = new Map<string, () => void>();
  /** A "spoken" that came before the round started waiting (a very short reply). */
  readonly #early = new Set<string>();
  readonly #waitMs: (text: string) => number;

  constructor(waitMs: (text: string) => number = spokenWaitMs) {
    this.#waitMs = waitMs;
  }

  /** A new spoken round in this room. */
  call(roomId: string, owner: string): VoiceRoomCall {
    this.#early.delete(roomId);
    return {
      note: voiceRoomNote(owner),
      spoken: (_speaker, text, signal) => this.#wait(roomId, text, signal),
    };
  }

  /** The page finished speaking the newest reply in this room. */
  heard(roomId: string): boolean {
    const done = this.#waiting.get(roomId);
    if (done) {
      done();
      return true;
    }
    this.#early.add(roomId);
    return false;
  }

  /** True while a round in this room waits for the page. */
  waiting(roomId: string): boolean {
    return this.#waiting.has(roomId);
  }

  #wait(roomId: string, text: string, signal: AbortSignal): Promise<Spoken> {
    if (signal.aborted) return Promise.resolve('cut');
    if (this.#early.delete(roomId)) return Promise.resolve('heard');
    return new Promise<Spoken>((resolve) => {
      const finish = (how: Spoken) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (this.#waiting.get(roomId) === heard) this.#waiting.delete(roomId);
        resolve(how);
      };
      const heard = () => finish('heard');
      const onAbort = () => finish('cut');
      // A page that went away never holds the room: the round goes on as if it was heard.
      const timer = setTimeout(heard, this.#waitMs(text));
      timer.unref?.();
      signal.addEventListener('abort', onAbort, { once: true });
      this.#waiting.set(roomId, heard);
    });
  }
}

/** The server's rooms on a call (one per process, like the rooms file). */
export const voiceRooms = new VoiceRoomPace();
