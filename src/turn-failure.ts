/**
 * C1 (the turn function, to the end): what a turn step does after its model call failed or came back
 * with no words. It was about 130 lines inside runTurnInner's step loop that went on with the loop
 * (`continue`, sometimes after `step--`), ended it (`break`) or ended the turn (`return`). It is the
 * same code; the loop now reads what to do from one result (`StepFailure`) and changes its own state
 * (the tools, the model, the chain) from it. Events (the fallback notice, the error) are yielded here.
 */
import { forgetStats } from './auto-route.ts';
import { errorClassOf, rescueChoice, resolveProvider, SlowModelError, EMPTY_REPLY_NOTE, type AppContext, type ChatEvent, type ModelChoice } from './chat.ts';
import { DROPPED_STREAM_TEXT, isDroppedStream } from './plain-failures.ts';
import { en, enf, fill, trOwner } from './i18n.ts';
import { debugLine } from './log.ts';
import { isToolsUnsupported, type ChatMessage, type Provider, type ToolCall } from './providers/types.ts';
import type { RunRecorder } from './runs.ts';
import type { Conversation, Store, StoredMessage } from './store.ts';
import { noteCall, troubleOf } from './trouble.ts';
import { checkInternet, hostModel, looksOffline, offlineSettings, OFFLINE_NO_HOST, onGpuHost } from './offline-fallback.ts';

/**
 * What the step loop does next.
 * - `interrupted`: the owner's new message cut the call; the next step takes it (`continue`).
 * - `retry`: the same step again (`step--; continue`), without tools (`noTools`) or on the chain's
 *   model `ci` (and `chain`, when a rescue model was added to it).
 * - `again`: the next step, with `checkNote` for the model (`continue`).
 * - `end`: the turn ends normally, as if she had answered (`break`).
 * - `stop`: the turn is over; the error was already yielded (`return`).
 */
export type StepFailure =
  | { kind: 'interrupted' }
  | { kind: 'retry'; noTools?: true; ci?: number; chain?: ModelChoice[] }
  | { kind: 'again'; checkNote: string | undefined; ci?: number; chain?: ModelChoice[] }
  | { kind: 'end' }
  | { kind: 'stop' };

/** What the failure paths read from the turn (the call's own outcome and the turn's model chain). */
export interface FailureEnv {
  app: AppContext;
  store: Store;
  conv: Conversation;
  signal: AbortSignal;
  /** "Interrupt now" for this step's call. */
  cut: AbortController;
  provider: Provider;
  model: string;
  chain: ModelChoice[];
  ci: number;
  step: number;
  /** What she had written before the call stopped, and the tool calls it had finished. */
  reply: string;
  calls: ToolCall[];
  /** Tools were offered to this call. */
  hadTools: boolean;
  /** She already answered in this turn (M8). */
  answered: boolean;
  /** Pictures or files wait to ride on her next message. */
  pendingAttachments: boolean;
  messages: ChatMessage[];
  addAssistantMessage: (content: string, meta: Record<string, unknown>) => StoredMessage;
  takeImages: () => Record<string, unknown>;
  releaseSessionStep: () => void;
}

/** The call threw (or was cut): keep what she wrote, try the next model, or say what went wrong. */
export async function* afterFailedCall(env: FailureEnv, err: unknown): AsyncGenerator<ChatEvent, StepFailure> {
  const { app, store, conv, signal, cut, provider, model, chain, ci, reply, calls } = env;
  // Interrupt now: the owner's message stopped this call. What she had written stays (marked
  // interrupted, shown as "She was saying…"); half-written tool calls are dropped; the next
  // step takes his message at once.
  if (cut.signal.aborted && !signal.aborted) {
    const kept = reply ? env.addAssistantMessage(reply, { model, provider: provider.config.label, partial: true, interrupted: 'steer' }) : undefined;
    env.releaseSessionStep();
    yield { type: 'interrupted', messageId: kept?.id ?? null, text: reply };
    return { kind: 'interrupted' };
  }
  // 3.3.0: what the real calls did (Health's Model line and her own trouble notices follow it).
  if (!signal.aborted && !isToolsUnsupported(err)) noteCall(app, provider.config, err);
  if (env.hadTools && !reply && !calls.length && isToolsUnsupported(err)) {
    env.releaseSessionStep();
    (app.noToolModels ?? (app.noToolModels = new Set())).add(`${provider.config.id}/${model}`);
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: ${provider.config.label} (${model}) takes no tools; asking again without them`);
    return { kind: 'retry', noTools: true };
  }
  // T212 P8 (src/offline-fallback.ts): a call that failed like a dropped connection: is the internet
  // down? Then the model on the owner's GPU host takes over (never this server's processor).
  if (!reply && !calls.length && !signal.aborted && looksOffline(err) && !onGpuHost(app.settings.get(), provider.config)) {
    const s = app.settings.get();
    const online = offlineSettings(s).on ? await checkInternet(s).catch(() => true) : true;
    const host = online ? undefined : hostModel(s);
    if (!online && !host) {
      env.releaseSessionStep();
      yield { type: 'error', message: trOwner(OFFLINE_NO_HOST, s), key: OFFLINE_NO_HOST, errorClass: 'Offline' };
      return { kind: 'stop' };
    }
    if (host && !chain.some((c) => c.provider.config.id === host.providerId && c.model === host.model)) {
      try {
        const next = resolveProvider(app, host.providerId, host.model, { purpose: conv.mode === 'coding' ? 'coding' : 'chat', ...(conv.id ? { conversationId: conv.id } : {}) });
        env.releaseSessionStep();
        const key = en('The internet is down, so {now} on your GPU host took over.');
        const params = { now: `${next.provider.config.label} (${next.model})` };
        const note = fill(key, params);
        store.addMessage(conv.id, 'notice', `fallback:${note}`, { key, params });
        yield { type: 'notice', kind: 'fallback', text: note, key, params };
        return { kind: 'retry', ci: chain.length, chain: [...chain, { ...next, from: 'offline' }] };
      } catch {
        /* the host's provider can't be used now: the usual path below */
      }
    }
  }
  // Phase 38: the model failed or was slow before saying anything: the next one takes over,
  // and the owner is told plainly.
  if (!reply && !calls.length && !signal.aborted && ci < chain.length - 1) {
    env.releaseSessionStep();
    const was = `${provider.config.label} (${model})`;
    const next = chain[ci + 1]!;
    if (app.modelContext) await app.modelContext.prime(next.provider, next.model, 1000);
    // Phase 61: a template and its values, so the owner reads it in the app's language.
    const slow = err instanceof SlowModelError;
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: fallback at step ${env.step + 1}: ${was} ${slow ? 'was slow' : `failed (${errorClassOf(err)})`}; now ${next.provider.config.label} (${next.model}), ${ci + 2} of ${chain.length} in the chain`);
    const key = slow ? en('{was} gave no answer within {seconds} seconds, so {now} took over.') : en('{was} failed: {error}, so {now} took over.');
    const params = { was, now: `${next.provider.config.label} (${next.model})`, ...(slow ? { seconds: (err as SlowModelError).seconds } : { error: (err as Error).message.replace(/\s+/g, ' ').slice(0, 120) }) };
    const note = fill(key, params);
    console.warn(`fallback: ${note}`);
    store.addMessage(conv.id, 'notice', `fallback:${note}`, { key, params });
    forgetStats(store.db);
    yield { type: 'notice', kind: 'fallback', text: note, key, params };
    return { kind: 'retry', ci: ci + 1 };
  }
  // M8: a later step (after her tools) failing quietly when she already answered: her reply
  // stands, and a red error under it would only confuse. The log keeps it.
  if (env.answered && !reply && !calls.length && !signal.aborted && !env.pendingAttachments) {
    env.releaseSessionStep();
    console.warn(`after her reply, a follow-up step failed: ${(err as Error).message}`);
    return { kind: 'end' }; // ends the turn normally ("done")
  }
  // Keep what she had written; mark it unfinished so the app offers Continue.
  if (reply || env.pendingAttachments) env.addAssistantMessage(reply, { model, provider: provider.config.label, partial: true, ...(signal.aborted && String((signal.reason as Error)?.message) === 'restart' ? { interrupted: 'restart' } : {}), ...env.takeImages() });
  env.releaseSessionStep();
  const hasPhotos = env.messages.some((m) => m.role === 'user' && m.images?.length);
  // T189: a connection that broke off mid-answer says so (Node's own word for it is "terminated").
  const msg = !signal.aborted && isDroppedStream(err) ? enf(DROPPED_STREAM_TEXT, { model: `${provider.config.label} (${model})` }) : (err as Error).message;
  yield {
    type: 'error',
    message: signal.aborted
      ? 'Stopped.'
      : hasPhotos && /image|vision|multimodal|modalit/i.test(msg)
        ? `${model} can't see photos (${msg.slice(0, 160)}). Pick a model that can (such as gemma4 or a "vl" model) for Vision in Settings → Which model does what, or in this conversation's settings, then press Regenerate.`
        : err instanceof SlowModelError
          ? `${provider.config.label} (${model}) ${err.message}. Try again, or add a backup model in Settings → Which model does what.`
          : msg,
    errorClass: err instanceof Error ? (err.constructor?.name && err.constructor.name !== 'Object' ? err.constructor.name : err.name) : 'Error',
    // 3.3.0: a service problem comes with her plain words and one Fix it (src/trouble.ts).
    ...(() => {
      const tr = signal.aborted ? null : troubleOf(err instanceof SlowModelError ? `no answer within ${err.seconds}` : msg, provider.config.label, `model:${provider.config.id}`);
      return tr ? { trouble: { ...tr, text: trOwner(tr.key, app.settings.get(), tr.params) } } : {};
    })(),
  };
  return { kind: 'stop' };
}

/** Fred fix B, R1, N1: what the turn keeps between empty answers (one more go, one rescue). */
export interface EmptyState {
  retried: boolean;
  rescued: boolean;
  /** The next call goes without thinking. */
  thinkOffNext: boolean;
}

/** The call came back with no words and no tool calls. */
export async function* afterEmptyReply(env: Pick<FailureEnv, 'app' | 'store' | 'conv' | 'signal' | 'provider' | 'model' | 'chain' | 'ci' | 'step' | 'releaseSessionStep'> & { rec: RunRecorder; empty: EmptyState; maxSteps: number; budgetFinal: boolean; reasoningChars: number }): AsyncGenerator<ChatEvent, StepFailure> {
  const { app, store, conv, signal, provider, model, ci, rec, empty, step, maxSteps, reasoningChars } = env;
  let chain = env.chain;
  env.releaseSessionStep();
  // Phase 79: the budget's summary came back empty (small models): the app writes its own words
  // after the loop (what was done, what was dropped, Continue), not an error.
  if (env.budgetFinal) return { kind: 'end' };
  // Fred fix B (shelton runs 147/148): beam:cloud wrote only its reasoning. One more go, with a
  // plain note and no thinking, before it counts as an error.
  if (!empty.retried && step < maxSteps - 1 && !signal.aborted) {
    empty.retried = true;
    empty.thinkOffNext = true;
    console.warn(`turn: ${provider.config.label} (${model}) answered with no words${reasoningChars ? ` (only ${reasoningChars} characters of reasoning)` : ''}; asking once more`);
    return { kind: 'again', checkNote: EMPTY_REPLY_NOTE };
  }
  // R1: no model left in the chain: one the owner picked elsewhere that answers well here, once.
  if (ci >= chain.length - 1 && !empty.rescued && !signal.aborted && step < maxSteps - 1) {
    empty.rescued = true;
    const r = rescueChoice(app, conv, chain.map((c) => ({ providerId: c.provider.config.id, model: c.model })));
    if (r) chain = [...chain, rec.on ? { ...r, provider: rec.wrap(r.provider) } : r];
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: no model left in the chain; rescue ${r ? `${r.provider.config.label} (${r.model})` : 'none found'}`);
  }
  // N1: still nothing after the retry: the next model of the chain answers once, and says so.
  if (ci < chain.length - 1 && !signal.aborted && step < maxSteps - 1) {
    const was = `${provider.config.label} (${model})`;
    const next = chain[ci + 1]!;
    empty.retried = false;
    empty.thinkOffNext = false;
    if (app.modelContext) await app.modelContext.prime(next.provider, next.model, 1000);
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: fallback at step ${step + 1}: ${was} gave an empty reply; now ${next.provider.config.label} (${next.model}), ${ci + 2} of ${chain.length} in the chain`);
    const key = en('{was} returned no answer, so {now} took over.');
    const params = { was, now: `${next.provider.config.label} (${next.model})` };
    const note = fill(key, params);
    console.warn(`fallback: ${note}`);
    store.addMessage(conv.id, 'notice', `fallback:${note}`, { key, params });
    forgetStats(store.db);
    yield { type: 'notice', kind: 'fallback', text: note, key, params };
    return { kind: 'again', checkNote: undefined, ci: ci + 1, chain };
  }
  const emptyKey = reasoningChars
    ? en('{model} wrote only its private reasoning and no answer (twice). Try again, or pick another model in Settings → Which model does what.')
    : en('{model} returned an empty reply (twice). Try again, or pick another model in Settings → Which model does what.');
  const emptyParams = { model: `${provider.config.label} (${model})` };
  yield { type: 'error', message: trOwner(emptyKey, app.settings.get(), emptyParams), key: emptyKey, params: emptyParams, errorClass: 'EmptyReply' };
  return { kind: 'stop' };
}
