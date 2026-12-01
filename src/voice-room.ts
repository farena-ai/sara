// C19 (T186): voice rooms. A hands-free call in a group chat: the person talks, the companions in
// the room answer out loud, each in her own voice, one at a time. The call is the classic call
// pipeline the page already has (its microphone and hearing, the normal group round, her voice per
// companion); this file adds only what a spoken round needs on the server:
// - a note in each companion's room instructions that her words are spoken (short, no lists),
// - the pace: after a reply the round waits until the page says it was spoken before the next
//   companion starts, so a barge-in stops the room before anyone else talks,
// - a cut-off reply keeps what was said, marked as cut off, in every member's copy.
// T192 (shorter pauses): while a reply is being spoken, the next companion's turn already runs
// (AheadTurn below), kept out of sight; her first spoken piece goes to the page ahead (`voice_ahead`)
// so its audio is fetched in time. Nobody is heard over anyone: the page sees her turn only once the
// one before was spoken. A barge-in cancels her too and deletes what her turn saved.
// Who answers, how many, the AI notice, the minors block, crisis help and the adult/exclusivity
// gates are the round's own (src/group-round.ts), exactly as for text.
import type { Speaker } from './group.ts';

/** T192: her first spoken piece, sent before her turn is shown, so the page can fetch its audio early. */
export interface VoiceAheadEvent {
  type: 'voice_ahead';
  speaker: Speaker;
  text: string;
}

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

// ---------- T192: shorter pauses (the next companion is ready when the one before stops) ----------

/**
 * The first piece the page's voice speaks of a reply, worked out the same way as web/voice.js
 * Speaker.feed/flush: the longest run up to a sentence end (with a space after it) once it holds 12
 * characters or more, code blocks left out; or, at the end, whatever is left. The round sends it
 * ahead (`voice_ahead`) so the page can fetch that audio while the companion before is still speaking.
 */
export class SpokenChunker {
  #pending = '';
  #first: string | null = null;

  /** The first chunk, once there is one. */
  get first(): string | null {
    return this.#first;
  }

  feed(text: string): string | null {
    if (this.#first !== null) return this.#first;
    this.#pending += text;
    if ((this.#pending.match(/```/g) ?? []).length % 2 === 1) return null;
    this.#pending = this.#pending.replace(/```[\s\S]*?```/g, ' I put the code in the chat. ');
    const m = this.#pending.match(/^[\s\S]*[.!?…](?=["')\]]?\s)["')\]]?/);
    if (m && m[0].trim().length >= 12) this.#first = m[0];
    return this.#first;
  }

  /** The reply is complete: the first chunk is what was there (null when nothing is said). */
  flush(): string | null {
    if (this.#first === null && this.#pending.trim()) this.#first = this.#pending;
    return this.#first;
  }
}

/**
 * T192: a companion's turn started early, while the companion before her is still being spoken. Her
 * events are kept here and not shown, said or copied to anyone until the round lets her speak
 * (drain); a barge-in cancels her instead (cancel), and the round deletes whatever her turn saved.
 * Her turn runs only up to her first tool call: a tool never starts before it is her turn.
 */
export class AheadTurn<E extends { type: string }, T = unknown> {
  readonly #src: AsyncGenerator<E>;
  readonly #buf: E[] = [];
  readonly #chunker = new SpokenChunker();
  readonly #pump: Promise<void>;
  #done = false;
  #held = false;
  #cancelled = false;
  #failed: { err: unknown } | null = null;
  #wake: (() => void) | null = null;
  #firstSeen!: (text: string | null) => void;
  /** Her first spoken piece, once known (null: her turn ended with nothing to say). */
  readonly firstSpeech: Promise<string | null>;

  /**
   * @param start her turn (called at once with this turn's own signal, aborted by cancel()).
   * @param info what the round keeps about her (who, which mode, where her copy ended before).
   * @param parent the round's signal: stopping the round stops her too.
   */
  constructor(start: (signal: AbortSignal) => AsyncGenerator<E>, info: T, parent: AbortSignal) {
    this.info = info;
    const ctl = new AbortController();
    this.ctl = ctl;
    const stop = () => ctl.abort();
    if (parent.aborted) ctl.abort();
    else parent.addEventListener('abort', stop, { once: true });
    this.unlink = () => parent.removeEventListener('abort', stop);
    this.firstSpeech = new Promise((r) => (this.#firstSeen = r));
    this.#src = start(ctl.signal);
    this.#pump = this.#run();
  }

  readonly info: T;
  readonly ctl: AbortController;
  readonly unlink: () => void;

  async #run(): Promise<void> {
    try {
      while (!this.#cancelled) {
        const r = await this.#src.next();
        if (r.done) break;
        this.#buf.push(r.value);
        const ev = r.value as { type: string; text?: unknown };
        if (ev.type === 'token' && typeof ev.text === 'string' && this.#chunker.feed(ev.text) !== null) this.#firstSeen(this.#chunker.first);
        this.#poke();
        // A tool waits for her turn: stop pulling here (the call has not started yet).
        if (ev.type === 'tool_call' && !this.#cancelled) {
          this.#held = true;
          this.#firstSeen(this.#chunker.first);
          return;
        }
      }
      if (this.#cancelled) return;
      this.#done = true;
    } catch (err) {
      this.#failed = { err };
      this.#done = true;
    }
    this.#firstSeen(this.#chunker.flush());
    this.#poke();
  }

  #poke(): void {
    const w = this.#wake;
    this.#wake = null;
    w?.();
  }

  /** Her turn as it happened (what was kept first), then on live: it is her turn now. */
  async *drain(): AsyncGenerator<E> {
    try {
      for (;;) {
        if (this.#cancelled) return;
        if (this.#buf.length) {
          yield this.#buf.shift()!;
          continue;
        }
        if (this.#failed) throw this.#failed.err;
        if (this.#done) return;
        if (this.#held) {
          yield* this.#src;
          return;
        }
        await new Promise<void>((r) => (this.#wake = r));
      }
    } finally {
      this.unlink();
    }
  }

  /** The person talked over the one before her: her turn stops and nothing of it is shown. */
  async cancel(): Promise<void> {
    this.#cancelled = true;
    this.ctl.abort();
    this.#poke();
    await this.#pump;
    if (!this.#done) await this.#src.return(undefined as never).catch(() => undefined);
    this.#buf.length = 0;
    this.#firstSeen(null);
    this.unlink();
  }
}
