// T92 (3.56.1): where the time of one chat-app turn goes (Discord and Telegram), as one debug line
// and on the bridge for tests: before the queue (pictures, the room's name), the wait in the queue,
// the room's context, Sara's own context build, the model's first text, tools, the model's end and
// the after-turn steps, and the posting (with the typing pace the owner chose, if any).
import type { ChatEvent } from '../chat.ts';

export interface TurnTimings {
  /** The message came in (gateway or poll) until it was queued. */
  prepMs: number;
  /** Waiting for an earlier turn of the same chat. */
  queueMs: number;
  /** The keep-up room's "right now" (may wait for its summary). */
  roomMs: number;
  /** Turn start until the model was asked (her instructions, memory, history). */
  contextMs: number;
  /** The model was asked until its first text (includes starting a CLI model). */
  firstTextMs: number;
  /** Tools she ran (their own time). */
  toolsMs: number;
  toolCalls: number;
  /** Model steps (the model was asked this many times). */
  steps: number;
  /** The first text until the turn ended (the rest of the reply, later steps, after-turn checks). */
  restMs: number;
  /** Sending her reply (and the waits of human typing, `paceMs`). */
  postMs: number;
  paceMs: number;
  totalMs: number;
}

/** One turn's stopwatch. `received` is when the message came in (Date.now() then). */
export class TurnTimer {
  readonly #t0: number;
  #queued?: number;
  #start?: number;
  #room?: number;
  #firstContext?: number;
  #firstText?: number;
  #modelDone?: number;
  #posted?: number;
  #tools = 0;
  #toolCalls = 0;
  #steps = 0;
  #pace = 0;
  readonly #now: () => number;

  constructor(received: number | undefined, now: () => number = Date.now) {
    this.#now = now;
    this.#t0 = received ?? now();
  }

  queued(): void {
    this.#queued ??= this.#now();
  }
  started(): void {
    this.#start = this.#now();
    this.#queued ??= this.#start;
  }
  roomReady(): void {
    this.#room = this.#now();
  }
  event(ev: ChatEvent): void {
    if (ev.type === 'context') {
      this.#steps++;
      this.#firstContext ??= this.#now();
    } else if ((ev.type === 'token' || ev.type === 'replace') && this.#firstText === undefined) this.#firstText = this.#now();
    else if (ev.type === 'tool_result') {
      this.#toolCalls++;
      this.#tools += Math.max(0, ev.ms || 0);
    }
  }
  modelDone(): void {
    this.#modelDone = this.#now();
  }
  paced(ms: number): void {
    this.#pace += Math.max(0, ms);
  }
  posted(): void {
    this.#posted = this.#now();
  }

  timings(): TurnTimings {
    const queued = this.#queued ?? this.#t0;
    const start = this.#start ?? queued;
    const room = this.#room ?? start;
    const ctx = this.#firstContext ?? room;
    const first = this.#firstText ?? this.#modelDone ?? ctx;
    const done = this.#modelDone ?? first;
    const posted = this.#posted ?? done;
    return {
      prepMs: queued - this.#t0,
      queueMs: start - queued,
      roomMs: room - start,
      contextMs: ctx - room,
      firstTextMs: first - ctx,
      toolsMs: this.#tools,
      toolCalls: this.#toolCalls,
      steps: this.#steps,
      restMs: done - first,
      postMs: posted - done,
      paceMs: this.#pace,
      totalMs: posted - this.#t0,
    };
  }

  /** The debug line ("discord turn 1a2b3c4d: …"). */
  line(bridge: string, conversationId: string): string {
    const t = this.timings();
    return `${bridge} turn ${conversationId.slice(0, 8)}: ${t.totalMs} ms in all; before the queue ${t.prepMs} ms, queue wait ${t.queueMs} ms, room ${t.roomMs} ms, context ${t.contextMs} ms, model first text ${t.firstTextMs} ms, rest of the turn ${t.restMs} ms (${t.steps} model steps, ${t.toolCalls} tools in ${t.toolsMs} ms), posting ${t.postMs} ms (typing pace ${t.paceMs} ms)`;
  }
}

export const turnTimer = (received?: number): TurnTimer => new TurnTimer(received);
