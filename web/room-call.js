// C19 (T186): voice rooms: a hands-free call in a group chat (docs/GROUP_CHATS.md "Voice rooms").
// It is the classic call (web/voice.js Call: the microphone, her hearing, talking over her) with
// the group round: what you say goes to the room like a typed line (sent with `voice: true`), each
// companion's reply is spoken in her own voice (the Speaker switches voice on every `speaker`
// event), and after each reply the page tells the server it was spoken, so the next companion
// starts only then. Talking over whoever is speaking stops her voice and the round; the server
// keeps her line, marked cut off. Plain logic, tested in Node with fakes (test/t186-voice-rooms).
import { Call } from './voice.js';

/** How often the page looks whether her voice has finished, before saying "spoken". */
export const ACK_POLL_MS = 120;

/**
 * T198: the line a screen reader hears on a room call: "{name} is speaking" once each time the voice
 * changes to another companion (not again for her next sentence, not for the call's own listening and
 * hearing, which the person knows). '' when there is nothing new to say. `name(id)` gives her name.
 */
export function speakerLine(prev, next, name, t) {
  if (!next || next === prev) return '';
  const who = name(next);
  return who ? t('{name} is speaking', { name: who }) : '';
}

export class RoomCall {
  /**
   * mic, speaker, transcribe, isSpeech: as for a classic call (web/voice.js Call).
   * send(text): sends your words to the room (app.js send, with `voice: true`); resolves when the round ends.
   * stop(): stops the round (Stop). spoken(): tells the server the newest reply was spoken.
   * onChange(state): { phase, writing, speaking } for the call screen.
   */
  constructor({ mic, speaker, transcribe, isSpeech, send, stop, spoken, onChange, poll = ACK_POLL_MS }) {
    Object.assign(this, { mic, speaker, transcribe, isSpeech, send, stopRound: stop, spoken, onChange, poll });
    this.active = false;
    this.call = null;
    this.ackGen = 0;
    /** listening | hearing | thinking | off (the call's own phase). */
    this.phase = 'off';
    /** The companion whose reply is being written (from the round's `speaker` event). */
    this.writing = null;
    /** The companion whose voice plays now (her id), from the Speaker. */
    this.speaking = null;
    this.prevPlay = null;
  }

  /** T192: mute on the video screen (your microphone sends nothing while muted). */
  get muted() {
    return Boolean(this.call?.muted);
  }

  set muted(on) {
    if (this.call) this.call.muted = Boolean(on);
  }

  get state() {
    return { phase: this.phase, writing: this.writing, speaking: this.speaking };
  }

  async start() {
    this.prevPlay = this.speaker.onPlay ?? null;
    this.speaker.onPlay = (who) => {
      this.speaking = who;
      this.prevPlay?.(who);
      this.#changed();
    };
    this.call = new Call({
      mic: this.mic,
      speaker: this.speaker,
      transcribe: this.transcribe,
      isSpeech: this.isSpeech,
      onUtterance: (text) => this.send(text),
      onInterrupt: () => this.#interrupt(),
      onStatus: (s) => {
        this.phase = s;
        this.#changed();
      },
    });
    try {
      await this.call.start();
    } catch (err) {
      this.speaker.onPlay = this.prevPlay;
      this.call = null;
      throw err;
    }
    this.active = true;
  }

  stop() {
    if (!this.call) return;
    this.active = false;
    this.ackGen++;
    this.call.stop();
    this.call = null;
    this.speaker.stop();
    this.speaker.onPlay = this.prevPlay;
    this.writing = null;
    this.speaking = null;
    this.phase = 'off';
    this.#changed();
  }

  /** One event of the round's stream (app.js runStream calls this for every event on a room call). */
  event(ev) {
    if (!this.active) return;
    if (ev.type === 'speaker') {
      this.writing = ev.speaker ?? null;
      this.#changed();
    } else if (ev.type === 'voice_ahead') {
      // T192: the next companion's first words, while the one before still speaks: her audio is fetched now
      // (nothing plays until her turn; talking over anyone forgets it).
      this.speaker.ahead?.(ev.text, ev.speaker?.id ?? null);
    } else if (ev.type === 'done') {
      // Her whole reply is in: speak the last of it, then say "spoken" once her voice is quiet.
      this.speaker.flush();
      this.#ack();
    } else if (ev.type === 'group_done') {
      this.writing = null;
      this.#changed();
    }
  }

  #ack() {
    const gen = ++this.ackGen;
    const tick = () => {
      if (gen !== this.ackGen || !this.active) return;
      if (this.speaker.speaking) return void setTimeout(tick, this.poll);
      void Promise.resolve(this.spoken()).catch(() => {});
    };
    tick();
  }

  /** You talked over her: her voice stopped already (Call); the round stops and nobody else answers. */
  #interrupt() {
    this.ackGen++;
    this.writing = null;
    void Promise.resolve(this.stopRound()).catch(() => {});
    this.#changed();
  }

  #changed() {
    this.onChange?.(this.state);
  }
}
