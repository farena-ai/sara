// Z7 (docs/TOOL_EVALS.md): tools picked by what a message means, on top of the word lists.
//
// The short tool list (src/lean.ts) offers a tool family when the message has one of the family's
// words. People say it another way ("track my time", "stop sugarcoating things"), and then the tool
// is not in the list: the model has to go looking, or answers without it. Measured: with the tool in
// the list a model used it 53 times of 56; without it, 3 of 11.
//
// With the "Meaning search" job set (the embedding model memory already uses), each tool and each
// tool family gets a vector once, the message gets one per turn, and the nearest few are added to
// what the words found. It only ever adds tools the person may use here, never removes one, and a
// turn never waits long for it: no embedding model, a slow one or an error means the words alone,
// exactly as before.
import { createHash } from 'node:crypto';
import { cosine, embedTexts, prefixed, type EmbedTarget } from './embeddings.ts';
import { familyOf, WHOLE_FAMILY_IDS } from './lean.ts';
import type { ToolVectorStore } from './tool-vectors.ts';
import type { Tool } from './tools/types.ts';

/**
 * How much meaning may add, and how sure it must be. Calibrated on nomic-embed-text with
 * scripts/eval-tools.ts: a right tool scores about 0.58 to 0.74 against the message; unrelated
 * small talk tops out around 0.50 to 0.62, so there is no clean line and the numbers below are a
 * trade: a few tools too many on some turns, against the right tool missing on others.
 */
export const MEANT = {
  /** At most this many single tools. */
  tools: 4,
  toolFloor: 0.55,
  /** A tool must be this close to the best one. */
  margin: 0.06,
  /** The nearest family, when it is at least this near: its best few tools. */
  familyFloor: 0.52,
  familyTools: 5,
  /** The most a turn waits for all of it (ms). */
  waitMs: 1500,
  docChars: 300,
  /**
   * S3: how long the one call for a message's vector may take, whoever is waiting for it. Longer
   * than waitMs on purpose: routing asks first and may give up, and the tools ask a moment later
   * for the same vector.
   */
  queryMs: 8000,
  /**
   * S3: after this many messages in a row whose vector came late or not at all, meaning rests for
   * restMs. A computer that keeps one model loaded at a time (Ollama with OLLAMA_MAX_LOADED_MODELS=1,
   * or a chat model that fills the graphics card) swaps the chat model out for every vector: each
   * turn then pays for two model loads and gets nothing for it.
   */
  lateLimit: 3,
  restMs: 10 * 60_000,
  /**
   * T171: a message nearer to plain talk (SMALL_TALK) than to the best tool by this much gets
   * nothing added. Per model (MEANT_BY_MODEL), just above the most that any message meaning rightly
   * helped came to (of 169 cases): nomic-embed-text 0.065, bge-m3 0.143, embeddinggemma 0.211. A
   * model not measured gets the widest of these, so it holds back the least.
   */
  talkMargin: 0.22,
};

/**
 * The floors are a property of the embedding model, not of the tools: bge-m3 (the one to use for
 * languages other than English) scores everything lower than nomic-embed-text. Measured the same
 * way (docs/TOOL_EVALS.md, "Third run"). T171: embeddinggemma's talk margin is measured, its floors
 * are worked out (`autoFloors`), as they are for every model not listed (mxbai, arctic, OpenAI's);
 * until its vectors are there, a model not listed uses the numbers above.
 */
const MEANT_BY_MODEL: [RegExp, Partial<typeof MEANT>][] = [
  [/nomic-embed/i, { toolFloor: 0.55, familyFloor: 0.52, talkMargin: 0.08 }],
  [/bge-m3/i, { toolFloor: 0.45, familyFloor: 0.42, talkMargin: 0.15 }],
  [/embeddinggemma/i, { talkMargin: 0.22 }],
];
export const meantFor = (model: string): typeof MEANT => ({ ...MEANT, ...(MEANT_BY_MODEL.find(([re]) => re.test(model))?.[1] ?? {}) });
/** T171: are this model's floors measured (else they are worked out from its own scores, `autoFloors`)? */
export const measuredFloors = (model: string): boolean => MEANT_BY_MODEL.some(([re, m]) => re.test(model) && m.toolFloor !== undefined);

/**
 * T171 (B10): floors for an embedding model nobody measured here (mxbai, arctic, OpenAI's, any
 * other). Each model has its own scale: embeddinggemma scores plain talk against the tools at about
 * 0.29 where nomic-embed-text gives 0.59, so nomic's floors let nothing through. The plain-talk lines
 * (SMALL_TALK) and the look-alikes (NOT_RESEARCH) are messages no tool should be picked for; how
 * near the model puts them to the tools is its own noise level. nomic's and bge-m3's measured floors
 * sit just under that level, the same way for both (docs/TOOL_EVALS.md, "Fifth run"):
 *   tool floor   = median best tool of the plain-talk lines - AUTO   (nomic 0.590 - 0.55 = 0.04, bge-m3 0.518 - 0.45 = 0.068)
 *   family floor = median nearest family of all those lines - AUTO (nomic 0.578 - 0.52 = 0.058, bge-m3 0.474 - 0.42 = 0.054)
 */
export const AUTO = 0.055;
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0;
};
export function autoFloors(talkBest: number[], allFamily: number[]): Pick<typeof MEANT, 'toolFloor' | 'familyFloor'> {
  return { toolFloor: +(median(talkBest) - AUTO).toFixed(3), familyFloor: +(median(allFamily) - AUTO).toFixed(3) };
}

/**
 * S1: routing by meaning. A research ask said without the usual words ("look into which air
 * purifiers are worth buying") is nearer to the asks in RESEARCH_ASKS than to anything in
 * NOT_RESEARCH; `margin` is how much nearer it must be. Strict on purpose: a wrong yes sends small
 * talk to the slow, costly research model, a wrong no is what happened before.
 */
export const ROUTE_MEANT = { floor: 0.5, margin: 0.08 };
/**
 * bge-m3 keeps the two apart more cleanly (of 111 messages that are not research asks, the nearest
 * came to +0.02; nomic-embed-text's nearest came to +0.08), so it may be less strict.
 */
const ROUTE_BY_MODEL: [RegExp, Partial<typeof ROUTE_MEANT>][] = [[/bge-m3/i, { margin: 0.05 }]];
export const routeMeantFor = (model: string): typeof ROUTE_MEANT => ({ ...ROUTE_MEANT, ...(ROUTE_BY_MODEL.find(([re]) => re.test(model))?.[1] ?? {}) });
export const RESEARCH_ASKS = [
  'Research the best options for this and tell me which one to get.',
  'Look into which of these products are actually worth buying.',
  'Find out what people are saying about this online.',
  'Dig into this topic and give me a summary of what you find, with sources.',
  'Can you investigate this for me and report back what you learn?',
  'Compare the reviews and prices of these models and recommend one.',
  'I need a thorough overview of the current state of this, check several sources.',
  'Read up on this for me and tell me what the experts say.',
  // S6: two ways of asking the first set missed.
  'What is the general consensus on this these days? Check a few places.',
  'Gather what is out there on the web about this topic for me.',
];
/**
 * T171: plain talk, where meaning should add nothing. A message nearer to one of these than to the
 * best tool (by MEANT.talkMargin) keeps the words' list as it is. Written apart from the eval cases.
 */
export const SMALL_TALK = [
  'Good morning! How did you sleep?',
  'I am so tired today, work was exhausting.',
  'Haha, that is hilarious, tell me more.',
  'Thanks, that helps a lot.',
  'I miss my mom, we used to cook together every weekend.',
  'What is your favorite color?',
  'I am bored, just talk to me about anything.',
  'We watched a movie tonight and ate way too much popcorn.',
  'I feel a bit lonely this evening.',
  'Ok, sounds good.',
  'Do you ever wonder what dreams mean?',
  'You are sweet, I like talking with you.',
  'My kid said the funniest thing at breakfast.',
  'What a beautiful day it was today.',
  'Buenos días, ¿cómo estás?',
  'Je suis un peu triste aujourd’hui.',
  'Ich hatte heute einen langen Tag.',
  'Que saudade de conversar com você!',
  'Che bella serata, sono proprio rilassato.',
];
export const NOT_RESEARCH = [
  'Remind me to do this tomorrow morning.',
  'I had a long day and I am tired, how are you?',
  'I did some reading about this myself over the weekend, it was fun.',
  'My sister works in a research lab.',
  'What is 15 percent of 80?',
  'Write an email to my boss about the meeting.',
  'What is the weather like today?',
  'Add milk to my shopping list.',
  'What do you think, is that rude?',
  'Explain to me in two sentences how this works.',
  'Did my team win last night?',
  'Turn off the lights in the living room.',
  'Make me a document from these notes.',
  'What is on my calendar this week?',
  'Help me decide between these two options, here is what matters most to me.',
  'What do you know about me?',
  'Go through the document I gave you and tell me if anything in it looks off.',
  'Let me know when the price of this drops below a certain amount.',
  'Sum up what we talked about earlier.',
  'Find the note I wrote about this.',
];

const sig = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
const toolDoc = (t: Tool): string => `${t.spec.name.replace(/_/g, ' ')}: ${(t.spec.description ?? '').replace(/\s+/g, ' ').slice(0, MEANT.docChars)}`;
const firstSentence = (d: string): string => d.replace(/\s+/g, ' ').split(/(?<=[.:])\s/)[0]!.slice(0, 140);

interface Fam {
  id: string;
  doc: string;
  members: Tool[];
}

function families(tools: Tool[]): Fam[] {
  const by = new Map<string, { label: string; members: Tool[] }>();
  for (const t of tools) {
    const f = familyOf(t);
    const e = by.get(f.id) ?? { label: f.label, members: [] };
    e.members.push(t);
    by.set(f.id, e);
  }
  return [...by.entries()]
    .filter(([, f]) => f.members.length >= 2)
    .map(([id, f]) => ({ id, members: f.members, doc: `${f.label}. ${f.members.slice(0, 14).map((t) => `${t.spec.name.replace(/_/g, ' ')}: ${firstSentence(t.spec.description ?? '')}`).join(' ')}`.slice(0, 1800) }));
}

export class ToolMeaning {
  readonly #target: () => EmbedTarget | undefined;
  readonly #embed: typeof embedTexts;
  /** model + what + text signature -> vector (a few hundred small rows; T171: also kept in the database). */
  readonly #vecs = new Map<string, Float32Array>();
  /** T171: the database's rows (src/tool-vectors.ts), when there is one. */
  readonly #store: ToolVectorStore | undefined;
  /** T171: the model whose rows were read from the database, and those rows (kind\0sig -> vector) not used yet. */
  #stored: { model: string; rows: Map<string, Float32Array> } | undefined;
  /** T171: the worked-out floors of a model not measured (per model and number of tools). */
  #auto: { key: string; floors: Partial<typeof MEANT> } | undefined;
  /** T171: for measuring only: another talk margin than the model's (Infinity = never hold back). */
  readonly #talkMargin: number | undefined;
  /** Runs making vectors, one per kind of text (tools and families, research asks, small talk). */
  readonly #making = new Map<string, Promise<void>>();
  /** The last message's vector (routing and tool picking of one turn share one call). */
  #last: { key: string; vec: Promise<Float32Array> } | undefined;
  /** Messages in a row whose vector was late, the last one counted, and until when meaning rests. */
  #lateStreak = 0;
  #counted: string | undefined;
  #restUntil = 0;
  lastError: string | undefined;
  /** T171: what the last pick saw (best tool, nearest plain talk, nearest family) and whether it held back as talk. */
  lastPick: { best: number; talk: number; family: number; talking: boolean } = { best: 0, talk: 0, family: 0, talking: false };
  /**
   * T139 (C8): set once the embedding model kept answering late on an Ollama daemon whose owner left
   * the choice on Automatic: from then on (until a restart) it is asked for on the processor, next
   * to the chat model on the graphics card, instead of resting. Late again there: it rests as before.
   * T179: remembered across restarts (`onCpuAuto`, src/meaning-auto.ts restoreCpuAuto).
   */
  cpuAuto = false;
  readonly #cpuFallback: (t: EmbedTarget) => boolean;
  readonly #onCpuAuto: (t: EmbedTarget) => void;

  constructor(target: () => EmbedTarget | undefined, embed: typeof embedTexts = embedTexts, opts: { cpuFallback?: (t: EmbedTarget) => boolean; onCpuAuto?: (t: EmbedTarget) => void; store?: ToolVectorStore; talkMargin?: number } = {}) {
    this.#target = target;
    this.#talkMargin = opts.talkMargin;
    this.#embed = embed;
    this.#cpuFallback = opts.cpuFallback ?? (() => false);
    this.#onCpuAuto = opts.onCpuAuto ?? (() => undefined);
    this.#store = opts.store;
  }

  /**
   * T171: vectors for these texts, from memory, then the database, then the embedding model (only
   * what neither has; in the background, one run per `run` name at a time). New vectors and rows
   * read again are written back, so the next start reads them instead of asking the model.
   */
  #ensure(t: EmbedTarget, run: string, items: { kind: string; text: string }[], as: 'doc' | 'query'): Promise<void> {
    const rows = this.#rowsFor(t.model);
    const need = new Map<string, { kind: string; sig: string; text: string }>();
    const seen: string[] = [];
    for (const it of items) {
      const id = `${it.kind}\0${sig(it.text)}`;
      const key = `${t.model}\0${id}`;
      if (this.#vecs.has(key)) continue;
      const got = rows?.get(id);
      if (got) {
        this.#vecs.set(key, got);
        rows!.delete(id);
        seen.push(id);
      } else need.set(id, { kind: it.kind, sig: sig(it.text), text: it.text });
    }
    if (seen.length) this.#save(t.model, [], seen);
    if (!need.size) return Promise.resolve();
    const running = this.#making.get(run);
    if (running) return running;
    const todo = [...need.values()];
    const p = (async () => {
      try {
        for (let i = 0; i < todo.length; i += 32) {
          const part = todo.slice(i, i + 32);
          const vecs = await this.#embed(t, part.map((n) => prefixed(t.model, as, n.text)));
          part.forEach((n, j) => this.#vecs.set(`${t.model}\0${n.kind}\0${n.sig}`, vecs[j]!));
          this.#save(t.model, part.map((n, j) => ({ kind: n.kind, sig: n.sig, vec: vecs[j]! })));
        }
        this.lastError = undefined;
      } catch (err) {
        this.lastError = (err as Error).message;
      } finally {
        this.#making.delete(run);
      }
    })();
    this.#making.set(run, p);
    return p;
  }

  /** The database's rows for this model not used yet (read once per model; none without a database). */
  #rowsFor(model: string): Map<string, Float32Array> | undefined {
    if (!this.#store) return undefined;
    if (this.#stored?.model !== model) {
      let rows = new Map<string, Float32Array>();
      try {
        rows = this.#store.load(model);
      } catch {
        /* a database that cannot be read: the model makes them, as before */
      }
      this.#stored = { model, rows };
    }
    return this.#stored.rows;
  }

  #save(model: string, put: { kind: string; sig: string; vec: Float32Array }[], seen: string[] = []): void {
    try {
      this.#store?.save(model, put, seen);
    } catch {
      /* kept in memory for this run all the same */
    }
  }

  /**
   * T171: a stored vector of another size than the message's means the model behind the name
   * changed (another model pulled under the same name): everything of it is made again.
   */
  #sizeChanged(model: string, q: Float32Array): boolean {
    const pre = `${model}\0`;
    let other = false;
    for (const [k, v] of this.#vecs) {
      if (!k.startsWith(pre)) continue;
      other = v.length !== q.length;
      break;
    }
    if (!other) return false;
    for (const k of [...this.#vecs.keys()]) if (k.startsWith(pre)) this.#vecs.delete(k);
    this.#stored = { model, rows: new Map() };
    try {
      this.#store?.drop(model);
    } catch {
      /* made again in memory all the same */
    }
    return true;
  }

  /** Vectors for every tool and family that has none yet (in the background; calls share one run). */
  warm(tools: Tool[]): Promise<void> {
    const t = this.#target();
    if (!t) return Promise.resolve();
    return this.#ensure(t, 'tools', [...tools.map((tool) => ({ kind: 't', text: toolDoc(tool) })), ...families(tools).map((f) => ({ kind: 'f', text: f.doc }))], 'doc');
  }

  /** T171: vectors for the plain-talk messages (once per model); for a model not measured, the look-alikes too. */
  #talk(t: EmbedTarget): Promise<void> {
    const talk = this.#ensure(t, 'talk', SMALL_TALK.map((x) => ({ kind: 'c', text: x })), 'query');
    return measuredFloors(t.model) ? talk : Promise.all([talk, this.#asks(t)]).then(() => undefined);
  }

  /**
   * T171: for a model whose floors nobody measured, the floors from its own scores (`autoFloors`),
   * worked out once per model and tool list. Nothing until the vectors are there (MEANT's then).
   */
  #autoFor(t: EmbedTarget, tools: Tool[]): Partial<typeof MEANT> {
    if (measuredFloors(t.model)) return {};
    const key = `${t.model}\0${tools.length}`;
    if (this.#auto?.key === key) return this.#auto.floors;
    const vecOf = (kind: string, text: string) => this.#vecs.get(`${t.model}\0${kind}\0${sig(text)}`);
    const tv = tools.filter((x) => !WHOLE_FAMILY_IDS.has(familyOf(x).id)).map((x) => vecOf('t', toolDoc(x))).filter((v): v is Float32Array => Boolean(v));
    const fv = families(tools).filter((f) => !WHOLE_FAMILY_IDS.has(f.id)).map((f) => vecOf('f', f.doc)).filter((v): v is Float32Array => Boolean(v));
    const lines = [...SMALL_TALK.map((x) => vecOf('c', x)), ...NOT_RESEARCH.map((x) => vecOf('a', x))];
    if (!tv.length || !fv.length || lines.some((v) => !v)) return {};
    const near = (q: Float32Array, vs: Float32Array[]) => Math.max(...vs.map((v) => cosine(q, v)));
    const floors = autoFloors(lines.slice(0, SMALL_TALK.length).map((q) => near(q!, tv)), lines.map((q) => near(q!, fv)));
    this.#auto = { key, floors };
    return floors;
  }

  /** Is meaning resting after too many late answers in a row? */
  get resting(): boolean {
    return Date.now() < this.#restUntil;
  }

  /**
   * The message's vector; one call per message, however many ask for it. The call has MEANT.queryMs
   * whoever is waiting: a caller that gives up early does not cancel it for the next one.
   */
  #query(t: EmbedTarget, text: string): Promise<Float32Array> {
    const key = `${t.model}\0${text}`;
    if (this.#last?.key !== key) {
      const vec = this.#embed(t, [prefixed(t.model, 'query', text.slice(0, 2000))], AbortSignal.timeout(MEANT.queryMs)).then((v) => v[0]!);
      vec.catch(() => {
        if (this.#last?.vec === vec) this.#last = undefined;
      });
      this.#last = { key, vec };
    }
    return this.#last.vec;
  }

  /** The message's vector if it is there within `waitMs`; late or failed is undefined, and is counted. */
  async #within(t: EmbedTarget, text: string, waitMs: number): Promise<Float32Array | undefined> {
    const key = `${t.model}\0${text}`;
    let timer: NodeJS.Timeout | undefined;
    const got = await Promise.race([
      this.#query(t, text).then(
        (v) => v as Float32Array | undefined,
        (err: Error) => ((this.lastError = err.message), undefined),
      ),
      new Promise<undefined>((ok) => {
        timer = setTimeout(() => ok(undefined), Math.max(50, waitMs));
        timer.unref?.();
      }),
    ]);
    clearTimeout(timer);
    if (got) {
      this.#lateStreak = 0;
      this.#counted = key;
    } else if (this.#counted !== key) {
      this.#counted = key;
      if (++this.#lateStreak >= MEANT.lateLimit) {
        this.#lateStreak = 0;
        if (!t.cpu && !this.cpuAuto && this.#cpuFallback(t)) {
          this.cpuAuto = true;
          this.lastError = undefined;
          try {
            this.#onCpuAuto(t);
          } catch {
            /* remembering is a nicety: the switch holds until a restart anyway */
          }
          console.log(`meaning search: ${t.model} answered late ${MEANT.lateLimit} times next to the chat model; asking for it on the processor from now on`);
          return got;
        }
        this.#restUntil = Date.now() + MEANT.restMs;
        this.lastError = `The embedding model answered too slowly ${MEANT.lateLimit} times in a row, so picking by meaning rests for ${Math.round(MEANT.restMs / 60_000)} minutes. If it shares a graphics card with the chat model, let Ollama keep two models loaded.`;
      }
    }
    return got;
  }

  /** Vectors for the research asks and their opposites (once per model). */
  #asks(t: EmbedTarget): Promise<void> {
    // Asks are short messages themselves: made the way a message's vector is made.
    return this.#ensure(t, 'asks', [...RESEARCH_ASKS, ...NOT_RESEARCH].map((x) => ({ kind: 'a', text: x })), 'query');
  }

  /**
   * Is this message a research ask by what it means? False when there is no embedding model, it is
   * slow, or anything fails (the words decide alone, as before).
   */
  async research(text: string, waitMs = MEANT.waitMs): Promise<boolean> {
    const t = this.#target();
    if (!t || text.trim().length < 12 || this.resting) return false;
    // The message's vector and the asks' vectors are made side by side; both within waitMs.
    const mine = this.#within(t, text, waitMs);
    let late = false;
    await Promise.race([this.#asks(t), new Promise<void>((ok) => setTimeout(() => ((late = true), ok()), waitMs).unref?.())]);
    const q = await mine;
    if (late || !q || this.#sizeChanged(t.model, q)) return false;
    const near = (list: string[]) => Math.max(0, ...list.map((x) => { const v = this.#vecs.get(`${t.model}\0a\0${sig(x)}`); return v ? cosine(q, v) : 0; }));
    const yes = near(RESEARCH_ASKS);
    const R = routeMeantFor(t.model);
    return yes >= R.floor && yes - near(NOT_RESEARCH) >= R.margin;
  }

  /**
   * The tools nearest to what the message means, best first: up to MEANT.tools single tools and the
   * best few of the nearest family. `skip` = names already offered (they do not use up a place).
   * Empty when there is no embedding model, the vectors are not ready in time, or anything fails.
   */
  async pick(text: string, tools: Tool[], skip: ReadonlySet<string> = new Set(), waitMs = MEANT.waitMs): Promise<string[]> {
    const t = this.#target();
    if (!t || !text.trim() || !tools.length) return [];
    // Families that only make sense whole (her computer, SSH) are for explicit asks, never a guess.
    const cands = tools.filter((x) => !skip.has(x.spec.name) && !WHOLE_FAMILY_IDS.has(familyOf(x).id));
    if (!cands.length || this.resting) return [];
    // Side by side with the tools' vectors; a vector routing already asked for is the same call.
    const mine = this.#within(t, text, waitMs);
    let late = false;
    await Promise.race([Promise.all([this.warm(tools), this.#talk(t)]), new Promise<void>((ok) => setTimeout(() => ((late = true), ok()), waitMs).unref?.())]);
    const q = await mine;
    if (late || !q) return [];
    if (this.#sizeChanged(t.model, q)) return (void this.warm(tools), []);
    const M = { ...meantFor(t.model), ...this.#autoFor(t, tools), ...(this.#talkMargin !== undefined ? { talkMargin: this.#talkMargin } : {}) };
    const score = new Map<string, number>();
    for (const tool of cands) {
      const v = this.#vecs.get(`${t.model}\0t\0${sig(toolDoc(tool))}`);
      if (v) score.set(tool.spec.name, cosine(q, v));
    }
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]);
    const best = ranked[0]?.[1] ?? 0;
    // T171: a message nearer to plain talk than to any tool (by talkMargin) gets nothing added.
    const talk = Math.max(0, ...SMALL_TALK.map((x) => { const v = this.#vecs.get(`${t.model}\0c\0${sig(x)}`); return v ? cosine(q, v) : 0; }));
    this.lastPick = { best, talk, family: 0, talking: talk - best >= M.talkMargin };
    if (this.lastPick.talking) return [];
    const out = ranked.filter(([, s]) => s >= M.toolFloor && s >= best - M.margin).slice(0, M.tools).map(([n]) => n);
    // The nearest family: its tools in order of their own nearness.
    let top: { f: Fam; s: number } | undefined;
    for (const f of families(tools)) {
      if (WHOLE_FAMILY_IDS.has(f.id)) continue;
      const v = this.#vecs.get(`${t.model}\0f\0${sig(f.doc)}`);
      const s = v ? cosine(q, v) : 0;
      if (!top || s > top.s) top = { f, s };
    }
    this.lastPick.family = top?.s ?? 0;
    if (top && top.s >= M.familyFloor) {
      const more = top.f.members
        .map((m) => m.spec.name)
        .filter((n) => !skip.has(n) && !out.includes(n))
        .sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0))
        .slice(0, M.familyTools);
      out.push(...more);
    }
    return out;
  }
}
