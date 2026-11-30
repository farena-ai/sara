// S1 (docs/ROADMAP_AFTER_3.40.md): Meaning search without setup.
//
// Picking tools and research asks by what a message means (src/tool-meaning.ts), and memory that
// finds things said in other words, all need the "Meaning search" job, which was off until someone
// set it by hand. Most people never did. Now, when an embedding model is already on this computer
// (a local provider lists one), the job is set to it once.
//
// Once: `meaningAuto: 'done'` is written with it, so a person who then turns Meaning search off in
// Settings keeps it off. Only a model on this computer (nothing a person wrote leaves it because of
// this); never a download; never when the job is already set.
//
// T48: before adopting, each candidate is timed with one real short embedding (after one warm-up
// call, which includes loading the model). On a server without a graphics card bge-m3 took 30 to
// 60 s a sentence, so it was adopted and then never finished its index. The best-named one that
// answers in time is taken; if none does, none is, and why is kept for Settings.
import { arch, cpus, platform, totalmem } from 'node:os';
import type { AppContext } from './chat.ts';
import { vaultKeyFor } from './chat.ts';
import { cpuCapable, embedOnCpuMode, embedPace, embedTarget, type EmbedTarget, embedTexts, PACE, restEmbedPace } from './embeddings.ts';
import { isCloudModelName } from './model-names.ts';
import type { ProviderConfig } from './providers/types.ts';

/** Best first: bge-m3 works in many languages; nomic-embed-text is smaller and English; then any other. */
const PREFER: RegExp[] = [/(^|\/)bge-m3\b/i, /nomic-embed-text/i, /mxbai-embed|arctic-embed|embeddinggemma|qwen3-embedding/i, /embed|(^|\/)bge-|(^|\/)e5-|(^|\/)gte-|minilm/i];

/** The embedding model to use from a list of model names, if there is one. */
export function pickEmbedModel(models: readonly string[]): string | undefined {
  for (const re of PREFER) {
    const m = models.find((x) => re.test(x) && !isCloudModelName(x));
    if (m) return m;
  }
  return undefined;
}

/** Every embedding model in the list, best-named first (at most `max`). */
export function embedCandidates(models: readonly string[], max = 3): string[] {
  const out: string[] = [];
  for (const re of PREFER) for (const m of models) if (re.test(m) && !isCloudModelName(m) && !out.includes(m)) out.push(m);
  return out.slice(0, max);
}

const canEmbedHere = (p: ProviderConfig): boolean => p.local === true && p.kind === 'openai-compatible' && Boolean(p.baseUrl);

/**
 * Sets the Meaning search job to an embedding model on this computer, once. Returns what it set.
 * `modelsOf` = the models a provider is known to have (no network here: the kept list).
 */
export function adoptMeaningSearch(app: Pick<AppContext, 'settings'>, modelsOf: (providerId: string) => readonly string[]): { providerId: string; model: string } | undefined {
  const providers = adoptable(app);
  for (const p of providers ?? []) {
    const model = pickEmbedModel(modelsOf(p.id));
    if (model) return adopt(app, { providerId: p.id, model });
  }
  return undefined;
}

/** The providers to look in, or undefined when Meaning search is no longer hers to set. */
function adoptable(app: Pick<AppContext, 'settings'>): ProviderConfig[] | undefined {
  const s = app.settings.get();
  if (s.meaningAuto === 'done') return undefined;
  if (s.routes?.embeddings) {
    // Set by hand before this existed: nothing to do, now or later.
    app.settings.update({ meaningAuto: 'done' });
    return undefined;
  }
  return s.providers.filter(canEmbedHere);
}

function adopt(app: Pick<AppContext, 'settings'>, pick: { providerId: string; model: string }): { providerId: string; model: string } {
  app.settings.update({ routes: { ...app.settings.get().routes, embeddings: pick }, meaningAuto: 'done' });
  return pick;
}

/**
 * How long one short sentence may take once the model is loaded (`limitMs`), how long the warm-up
 * call that loads it may take (`warmMs`), and how long to wait before timing again after none was
 * quick enough (`retryMs`; sooner when the list of models changes).
 */
export const ADOPT_PACE = { limitMs: 4000, warmMs: 90_000, retryMs: 12 * 60 * 60_000 };
const SAMPLE = 'A short sentence to see how quickly this model answers.';

export type Embed = (t: EmbedTarget, texts: string[], signal: AbortSignal) => Promise<unknown>;

/** Why nothing was adopted the last time (per companion), for Settings. */
export interface AdoptNote {
  at: number;
  /** The models tried, each too slow (or not answering). */
  tooSlow: string[];
  key: string;
}
const notes = new WeakMap<object, AdoptNote>();
/** Timing now (it can take minutes on a slow computer): a second ask waits for the next round. */
const timing = new WeakSet<object>();

/**
 * The Meaning search model is too slow for this computer: its index rests, or the last index call said so.
 * T139: or it was found too slow before a restart and has not managed a call since (`meaningSlow.rest`).
 */
export function meaningTooSlow(app: AppContext): boolean {
  const t = embedTarget(app);
  if (!t) return false;
  return embedPace(t).resting || /too slow on this computer/.test(app.vectors?.lastError ?? '') || app.settings.get().meaningSlow?.rest?.model === t.model;
}

/** Why nothing was adopted the last time; T139: kept in settings, so a restart neither forgets it nor times again at once. */
export function meaningAdoptNote(app: Pick<AppContext, 'settings'>): AdoptNote | undefined {
  let n = notes.get(app.settings);
  const kept = n ? undefined : app.settings.get().meaningSlow?.tried;
  if (kept && Array.isArray(kept.tooSlow) && typeof kept.key === 'string' && Number.isFinite(kept.at)) notes.set(app.settings, (n = kept));
  return n;
}

function keepTried(app: Pick<AppContext, 'settings'>, tried: AdoptNote | undefined): void {
  const ms = app.settings.get().meaningSlow;
  if (!tried && !ms?.tried) return;
  const { tried: _old, ...rest } = ms ?? {};
  const next = { ...rest, ...(tried ? { tried } : {}) };
  app.settings.update({ meaningSlow: Object.keys(next).length ? next : undefined });
}

/**
 * T139: after each background index round. The model of the Meaning search job started resting
 * (too slow even for one note): that is written down, so after a restart Settings says so at once
 * and the index waits out the rest instead of loading the model again. A round that made vectors
 * clears it. Writes only when it changes.
 */
export function keepMeaningPace(app: AppContext, indexed: number, now: () => number = Date.now): void {
  const t = embedTarget(app);
  const ms = app.settings.get().meaningSlow;
  const mark = ms?.rest;
  let rest = mark;
  if (!t) rest = undefined;
  else if (embedPace(t).resting) rest = mark?.model === t.model ? mark : { model: t.model, at: now() };
  else if (indexed > 0 || (mark && mark.model !== t.model)) rest = undefined;
  if (rest === mark) return;
  const { rest: _old, ...others } = ms ?? {};
  const next = { ...others, ...(rest ? { rest } : {}) };
  app.settings.update({ meaningSlow: Object.keys(next).length ? next : undefined });
}

/** T139: embedding models found too slow on this computer (timed before adopting, or resting since): not offered again for download. */
export function meaningSlowModels(app: Pick<AppContext, 'settings'>): string[] {
  const rest = app.settings.get().meaningSlow?.rest?.model;
  return [...new Set([...(meaningAdoptNote(app)?.tooSlow ?? []), ...(rest ? [rest] : [])])];
}

// T179 (C8): the Automatic switch to the processor (src/tool-meaning.ts cpuAuto) is remembered in
// settings.meaningSlow.cpu, so a restart doesn't load the embedding model next to the chat model
// again and wait for three late messages. Forgotten when the computer changes (processor, memory,
// graphics card), when the Meaning search model changes, when the choice is no longer Automatic, or
// when the owner presses "Try the graphics card again".

/** This computer, cheaply (no program is started): system, processor, its threads and memory. */
export function hardwareKey(o: { platform?: string; arch?: string; cpu?: string; threads?: number; memGb?: number } = {}): string {
  const list = o.cpu === undefined || o.threads === undefined ? cpus() : [];
  const cpu = o.cpu ?? list[0]?.model?.trim() ?? '?';
  const threads = o.threads ?? list.length;
  const memGb = o.memGb ?? Math.round(totalmem() / 2 ** 30);
  return `${o.platform ?? platform()}-${o.arch ?? arch()}|${cpu}|${threads}|${memGb}`;
}

/** The graphics card's name once the background hardware check found it ('' = none), per process. */
let gpuNow: string | undefined;
/** Spaces whose switch was restored at start-up: the graphics card check reaches them when it ends. */
const watching = new Set<AppContext>();

function keepCpuMark(app: Pick<AppContext, 'settings'>, cpu: { model: string; hw: string; gpu?: string; at: number } | undefined): void {
  const ms = app.settings.get().meaningSlow;
  if (!cpu && !ms?.cpu) return;
  const { cpu: _old, ...rest } = ms ?? {};
  const next = { ...rest, ...(cpu ? { cpu } : {}) };
  app.settings.update({ meaningSlow: Object.keys(next).length ? next : undefined });
}

/** Automatic just moved `model` to the processor: written down for the next start. */
export function rememberCpuAuto(app: Pick<AppContext, 'settings'>, model: string, o: { hw?: string; now?: number } = {}): void {
  keepCpuMark(app, { model, hw: o.hw ?? hardwareKey(), ...(gpuNow !== undefined ? { gpu: gpuNow } : {}), at: o.now ?? Date.now() });
}

/** Back to where Ollama puts it (the graphics card): the switch and its note are forgotten. */
export function forgetCpuAuto(app: Pick<AppContext, 'settings' | 'toolMeaning'>): void {
  if (app.toolMeaning) app.toolMeaning.cpuAuto = false;
  watching.delete(app as AppContext);
  keepCpuMark(app, undefined);
}

/**
 * At start-up: the switch comes back when it was made for this model on this computer and the choice
 * is still Automatic; otherwise its note is dropped (the next late messages decide again).
 */
export function restoreCpuAuto(app: AppContext, hw: string = hardwareKey()): boolean {
  const mark = app.settings.get().meaningSlow?.cpu;
  if (!mark || !app.toolMeaning) return false;
  const t = embedTarget(app);
  const same = t && cpuCapable(t) && embedOnCpuMode(app.settings.get()) === 'auto' && mark.model === t.model && mark.hw === hw && (gpuNow === undefined || mark.gpu === undefined || mark.gpu === gpuNow);
  if (!same) {
    forgetCpuAuto(app);
    return false;
  }
  app.toolMeaning.cpuAuto = true;
  if (gpuNow === undefined) watching.add(app);
  console.log(`meaning search: ${mark.model} stays on the processor (Automatic moved it there before the restart)`);
  return true;
}

/** The background hardware check found the graphics card: a switch made with another card is forgotten. */
export function noteGraphicsCard(name: string): void {
  gpuNow = name;
  for (const app of [...watching]) {
    watching.delete(app);
    const mark = app.settings.get().meaningSlow?.cpu;
    if (!mark) continue;
    if (mark.gpu === undefined) keepCpuMark(app, { ...mark, gpu: name });
    else if (mark.gpu !== name) forgetCpuAuto(app);
  }
}
/** Tests: forget what this process learned about its graphics card. */
export function resetGraphicsCardForTests(): void {
  gpuNow = undefined;
  watching.clear();
}

/** T139: at start-up, a rest that was still running before the restart goes on (the model is not loaded again until it ends). */
export function restoreMeaningPace(app: AppContext, now: () => number = Date.now): void {
  const t = embedTarget(app);
  const mark = app.settings.get().meaningSlow?.rest;
  if (!t || !mark || mark.model !== t.model) return;
  const until = mark.at + PACE.restMs;
  // Wall-clock time, like the pace itself (src/embeddings.ts).
  if (until > now()) restEmbedPace(t, until);
}

/** One warm-up call, then one timed call: its time in ms, or null when it failed or ran out of time. */
export async function timeEmbed(t: EmbedTarget, embed: Embed = embedTexts, now: () => number = Date.now): Promise<number | null> {
  try {
    await embed(t, [SAMPLE], AbortSignal.timeout(ADOPT_PACE.warmMs));
    const t0 = now();
    await embed(t, [SAMPLE], AbortSignal.timeout(ADOPT_PACE.limitMs));
    const ms = now() - t0;
    return ms <= ADOPT_PACE.limitMs ? ms : null;
  } catch {
    return null;
  }
}

/**
 * adoptMeaningSearch, but each candidate (best-named first) is timed first and the first one quick
 * enough is set. None quick enough: none is set, and why is kept (meaningAdoptNote) and not timed
 * again for a while unless the models change. `embed` is the call to time (tests pass their own).
 */
export async function adoptMeaningSearchTimed(
  app: Pick<AppContext, 'settings' | 'vault'>,
  modelsOf: (providerId: string) => readonly string[],
  opts: { embed?: Embed; now?: () => number } = {},
): Promise<{ providerId: string; model: string } | undefined> {
  const providers = adoptable(app);
  if (!providers) return undefined;
  const now = opts.now ?? Date.now;
  const lists = providers.map((p) => ({ p, models: embedCandidates(modelsOf(p.id)) })).filter((x) => x.models.length);
  if (!lists.length) return undefined;
  const key = lists.map((x) => `${x.p.id}:${x.models.join(',')}`).join('|');
  const last = meaningAdoptNote(app);
  if ((last && last.key === key && now() - last.at < ADOPT_PACE.retryMs) || timing.has(app.settings)) return undefined;
  timing.add(app.settings);
  try {
    const tooSlow: string[] = [];
    for (const { p, models } of lists) {
      for (const model of models) {
        const target: EmbedTarget = { config: p, key: app.vault.get(vaultKeyFor(p.id)) ?? undefined, model };
        // T139 (C8): timed where it will run: on the processor when the owner chose that.
        if (embedOnCpuMode(app.settings.get()) === 'on' && cpuCapable(target)) target.cpu = true;
        if ((await timeEmbed(target, opts.embed, now)) !== null) {
          notes.delete(app.settings);
          keepTried(app, undefined);
          // The owner may have set it by hand while this was timing.
          return adoptable(app) ? adopt(app, { providerId: p.id, model }) : undefined;
        }
        tooSlow.push(model);
      }
    }
    const note = { at: now(), tooSlow, key };
    notes.set(app.settings, note);
    keepTried(app, note);
    return undefined;
  } finally {
    timing.delete(app.settings);
  }
}
