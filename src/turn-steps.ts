/**
 * C1 (the turn function, to the end): steps of a turn that were blocks of runTurnInner: the messages
 * sent while she worked, reading photos for a model that cannot see, the hooks' plan for a model call,
 * and what goes on her last message when the turn ends. Moved out unchanged.
 */
import { type ToolCallEnv } from './tool-call.ts';
import { type TurnContextState, type StepContext } from './turn-context.ts';
import { legacyInnerConversation, ownerEvidenceConversation } from './owner-evidence.ts';
import { redactTypedPassword } from './ssh.ts';
import { en, fill, trOwner } from './i18n.ts';
import { pictureReaders, primePictureProviders, readPictures, type PictureReader } from './picture-reader.ts';
import { type ChatMessage, type ImageData, type Provider } from './providers/types.ts';
import { crisisNoteFor, hasCrisisNote, minorSexualMatch, MINOR_BLOCK_REPLY } from './safety.ts';
import { crisisLines } from './crisis-lines.ts';
import { afterReply as mentionAfterReply, takeCards, type MentionHit } from './mentions.ts';
import { type Settings } from './settings.ts';
import { TurnChecks } from './diagnostics.ts';
import { expandRefs, refsPlace } from './refs.ts';
import { type Conversation, type StoredMessage, type Store } from './store.ts';
import { type PluginEvent } from './hooks.ts';
import { checkReply, shouldCheck } from './drift.ts';
import { addSaved, savedSince } from './memory-saved.ts';
import { type Tool } from './tools/types.ts';
import { RunRecorder } from './runs.ts';
import { budgetSummaryFallback, type ModelCallPlan, type TurnMeter } from './budget.ts';
import { LoopGuard } from './loop-guard.ts';
import { THINK_LEVEL, ownerWebPendingInput, preflight, resolveChain, resolveProvider, innerEnabled, type AppContext, type BeforeModelCall, type ChatEvent, type ModelChoice, type TurnOptions } from './chat.ts';
import { type TurnTools } from './lean.ts';

/** C1: the turn's state a steer may change (the tools, and her inner state after his words). */
export interface SteerState {
  tools: Tool[];
  toolsBeforePause: Tool[] | undefined;
  crisisSteer: boolean;
  innerState: ReturnType<NonNullable<AppContext['inner']>['get']> | undefined;
}

/**
 * C1 (Phase 116, BR2 §5.4): the safe point of a step. Messages sent while she worked are taken now,
 * stored as user messages, checked like a turn's first message (the minors block, crisis) and
 * announced; the step's note says what came in. A steer never approves anything. Moved unchanged out
 * of runTurnInner; `'stop'`: the minors block ended the turn.
 */
export async function* takeSteers(e: { app: AppContext; store: Store; conv: Conversation; opts: TurnOptions; rec: RunRecorder; step: number; steerable: boolean; wasCut: boolean; workNow: boolean; ownerApp: boolean; external: boolean; signal: AbortSignal; budget: number; safetyNotes: string[]; guard: LoopGuard; guardOut: () => void; ownerWord: string; addAssistantMessage: (content: string, meta: Record<string, unknown>) => StoredMessage }, st: SteerState): AsyncGenerator<ChatEvent, string[] | 'stop'> {
  const { app, store, conv, opts, rec, step, steerable, wasCut, workNow, ownerApp, external, signal, budget, safetyNotes, guard, guardOut, ownerWord, addAssistantMessage } = e;
  const steerNotes: string[] = [];
  const steers = step > 0 && steerable ? (app.pending?.takeSteers(conv.id) ?? []) : [];
  for (const it of steers) {
    const said = redactTypedPassword(it.content).text || '(photo)';
    const sm = store.addMessage(conv.id, 'user', said, { steer: { afterStep: step, pendingId: it.id, ...(it.meta.now ? { now: true } : {}), ...(rec.on ? { runId: rec.id } : {}) }, ...(it.meta.images?.length ? { images: it.meta.images } : {}), ...(typeof it.meta.source === 'string' && it.meta.source !== 'web' ? { via: it.meta.source } : {}) });
    const ownerSteer = !!legacyInnerConversation(app, conv.id, opts)
      && ownerWebPendingInput(app, conv.id, it.content, it.id);
    if (ownerSteer && ownerEvidenceConversation(app, conv.id, opts)) {
      store.markDirectOwnerMessage(sm.id);
    }
    if (ownerSteer && !Object.hasOwn(opts, 'resume') && app.inner && innerEnabled(app) && !workNow) {
      const steerNow = app.now();
      const previous = store.lastOwnerMessageAt(sm.id);
      st.innerState = app.inner.onOwnerMessage(said, previous ? (steerNow.getTime() - previous.getTime()) / 3_600_000 : null, steerNow, app.persona.name);
    }
    app.pending?.stored(it.id, sm.id);
    yield { type: 'steer', messageId: sm.id, afterStep: step, text: said, pendingId: it.id, ...(it.meta.images?.length ? { images: it.meta.images } : {}), ...(it.meta.now ? { now: true } : {}) };
    // Phase 120 (§5.7): references in a steer are read when it is taken (the text at this moment).
    if (it.sender === 'owner' && said.includes('@') && !minorSexualMatch(said, { owner: true })) {
      const place = refsPlace(app, conv, { owner: ownerApp, external, group: false, untrusted: Boolean(opts.untrusted) });
      if (place) {
        const r = await expandRefs(app, conv, sm.id, said, place, { signal, budgetChars: budget }).catch(() => undefined);
        if (r?.chips.length) {
          store.updateMessageMeta(sm.id, { refs: r.chips });
          yield { type: 'refs', messageId: sm.id, items: r.chips };
        }
      }
    }
    const pf = preflight(said, it.sender === 'person' ? { others: true } : ownerApp ? { owner: true } : {});
    if (pf.minor) {
      store.recordSafetyEvent('minor_sexual_block', conv.id);
      const msg = addAssistantMessage(MINOR_BLOCK_REPLY, { blocked: 'minor_sexual_message', blockedBy: `words: ${pf.minor.minor} + ${pf.minor.sexual}` });
      rec.stopped('minors');
      yield { type: 'token', text: MINOR_BLOCK_REPLY };
      yield { type: 'done', messageId: msg.id };
      return 'stop';
    }
    if (pf.crisis) {
      // B4: the notice once per conversation (every time for a child); the event every time.
      const shownNow = store.crisisFlag(conv.id, { every: Boolean(app.member?.child?.() || opts.kidSafe) });
      if (shownNow) {
        store.addMessage(conv.id, 'notice', `crisis:${crisisLines(app.settings.get())}`);
        yield { type: 'notice', kind: 'crisis', text: crisisLines(app.settings.get()) };
      }
      // T139: one care note (the repeat wording when the lines were given before in this conversation).
      if (!hasCrisisNote(safetyNotes)) safetyNotes.push(crisisNoteFor(!shownNow, crisisLines(app.settings.get())));
      // She answers the person now: no more tools in this turn.
      st.tools = [];
      st.crisisSteer = true;
    }
    // An owner steer may have changed the situation ("I started the database, try again").
    if (it.sender !== 'person') {
      guard.clear();
      if (opts.persist) opts.persist.steered = true;
      guardOut();
      if (st.toolsBeforePause && !st.crisisSteer) st.tools = st.toolsBeforePause;
      st.toolsBeforePause = undefined;
    }
  }
  if (steers.length) {
    const who = steers[0].sender === 'member' || opts.outside ? 'The person you are helping' : ownerWord === 'the owner' ? 'The owner' : ownerWord;
    const one = steers.length === 1;
    const now = steers.some((x) => x.meta.now === true);
    steerNotes.push(
      wasCut
        ? `[Note from the app: ${who} stopped you mid-reply to send ${one ? 'this' : 'these'}, after step ${step}. Your unfinished reply is above, cut off. Take ${one ? 'it' : 'them'} into account from here; don't repeat what you already said unless it still fits. Don't redo finished work unless asked to. ${one ? "It doesn't" : "They don't"} answer any approval.]`
        : now
          ? `[Note from the app: ${who} interrupted your work to send ${one ? 'this' : 'these'}, after step ${step}. Tool results above are real; calls marked "Not run" did not happen. Take ${one ? 'it' : 'them'} into account from here. Don't redo finished work unless asked to. ${one ? "It doesn't" : "They don't"} answer any approval.]`
          : `[Note from the app: ${who} sent ${one ? 'this' : 'these'} while you were working, after step ${step}. Take ${one ? 'it' : 'them'} into account from here. Don't redo finished work unless asked to. ${one ? "It doesn't" : "They don't"} answer any approval.]`,
    );
  }
  return steerNotes;
}

/**
 * C1 (3.4.3): the talking model can't see this turn's photos: a model the owner set up that can reads
 * them into text first (the owner is told which); with none, she is told plainly they didn't reach her.
 * Once a turn; returns where that stands. Moved unchanged out of runTurnInner.
 */
export async function* readTurnPhotos(e: { app: AppContext; store: Store; conv: Conversation; opts: TurnOptions; userMsg: StoredMessage; provider: Provider; model: string; sees: (p: Provider, m: string) => boolean; visionSet: boolean; privateVisionOff: boolean; signal: AbortSignal; turnPhotoIds: string[] }, pictureRead: 'pending' | 'read' | 'none'): AsyncGenerator<ChatEvent, 'pending' | 'read' | 'none'> {
  const { app, store, conv, opts, userMsg, provider, model, sees, visionSet, privateVisionOff, signal, turnPhotoIds } = e;
  if (pictureRead === 'pending' && turnPhotoIds.length && app.uploads && !opts.replay && !sees(provider, model) && !userMsg.meta?.readout) {
    pictureRead = 'none';
    const imgs = turnPhotoIds.map((id) => app.uploads!.load(id)).filter((x): x is ImageData => Boolean(x));
    let readers: PictureReader[] = [];
    try {
      const resolve = (pid: string, m: string) => resolveProvider(app, pid, m, { purpose: 'vision', ...(conv.id ? { conversationId: conv.id } : {}) });
      let visionChain: ModelChoice[] = [];
      if (visionSet && !privateVisionOff) {
        try {
          visionChain = resolveChain(app, conv, 'vision');
        } catch {
          /* the picture job isn't usable here */
        }
      }
      if (app.modelContext) await primePictureProviders(app, conv, resolve);
      readers = pictureReaders(app, conv, { providerId: provider.config.id, model }, visionChain, resolve);
    } catch (err) {
      console.warn(`picture readers: ${(err as Error).message}`);
    }
    const readout = imgs.length && readers.length ? await readPictures(readers, imgs, signal) : undefined;
    if (readout) {
      pictureRead = 'read';
      store.updateMessageMeta(userMsg.id, { readout: { ...readout, at: app.now().toISOString() } });
      userMsg.meta = { ...(userMsg.meta ?? {}), readout };
      const key = en("{model} can't see pictures, so {reader} read yours for her.");
      const params = { model: `${provider.config.label} (${model})`, reader: readout.by };
      store.addMessage(conv.id, 'notice', `picture:${fill(key, params)}`, { key, params });
      yield { type: 'notice', kind: 'picture', text: fill(key, params), key, params };
    } else {
      const key = en("I can't see pictures with the current model, so your picture didn't reach me. Fix it: pick a model that can see in Settings → Which model does what → Looking at pictures.");
      store.addMessage(conv.id, 'notice', `picture:${key}`, { key });
      yield { type: 'notice', kind: 'picture', text: trOwner(key, app.settings.get()), key };
    }
  }
  return pictureRead;
}

type CallThink = 'none' | 'low' | 'high' | 'max' | undefined;

/**
 * C1 (Phase 78 seam 1, Phase 79): right before the model call, the hooks' plan for it (the recorder
 * opens its step here; the budget may pick another model, no tools, a small summary, or stop). With
 * "Ask me before going on", the owner's OK is the only way past the limit. Moved unchanged out of
 * runTurnInner: `'end'` ends the turn's loop, `'stop'` the turn (Stop was pressed while it asked).
 */
export async function* planModelCall(e: { app: AppContext; store: Store; conv: Conversation; rec: RunRecorder; step: number; provider: Provider; model: string; messages: ChatMessage[]; ctx: StepContext; cx: TurnContextState; tools: Tool[]; turnTools: TurnTools; turnSkills: Set<string>; memPolicy: string; hooks: ToolCallEnv['hooks']; meter: TurnMeter | undefined; askCard: () => { id: string; decision: Promise<boolean> }; signal: AbortSignal }): AsyncGenerator<ChatEvent, 'end' | 'stop' | { plan: ModelCallPlan; callThink: CallThink; extended: boolean }> {
  const { app, store, conv, rec, step, provider, model, messages, ctx, cx, tools, turnTools, turnSkills, memPolicy, hooks, meter, askCard, signal } = e;
  let extended = false;
  const sent = new Set<ChatMessage>(ctx.hist.messages);
  const mc: BeforeModelCall = {
    step,
    provider,
    model,
    messages,
    historyFromId: ctx.hist.firstKeptId,
    historyToId: store.lastMessageId(conv.id),
    extra: messages.slice(1).filter((m) => !sent.has(m)).map((m) => (typeof m.content === 'string' ? m.content : '')),
    // Phase 123: provisional offered names for hooks; the final witness is refreshed after waits.
    tools: turnTools.offeredNames(tools),
    eligible: tools.length,
    ...(turnTools.lean ? { lean: turnTools.stepRecord(tools, false) } : {}),
    ...(cx.activeFold ? { foldId: cx.activeFold.id } : {}),
    ...(cx.injection?.picks.length ? { memoryPicks: cx.injection.picks, policyId: cx.injection.picks[0]?.policy ?? memPolicy } : { policyId: memPolicy }),
    ...(turnSkills.size ? { skills: [...turnSkills] } : {}),
  };
  let plan = await hooks.beforeModelCall(mc);
  if (plan.ask && meter) {
    // "Ask me before going on": the owner's explicit OK is the only way past the limit here.
    for (const ev of plan.events ?? []) yield ev;
    const { id, decision } = askCard();
    yield { type: 'approval', approvalId: id, id: `budget-${rec.id || 'turn'}-${step}`, name: 'budget', summary: plan.ask.summary, args: {}, budget: plan.ask.state };
    const t0 = Date.now();
    const yes = await decision;
    meter.waited(Date.now() - t0);
    app.approvals.takeHow(id);
    if (signal.aborted) {
      yield { type: 'error', message: 'Stopped.' };
      return 'stop';
    }
    meter.answer(yes);
    if (yes) {
      extended = true;
      yield { type: 'budget', state: meter.extendedState() };
    }
    plan = await hooks.beforeModelCall(mc);
  }
  for (const ev of plan.events ?? []) yield ev;
  for (const ev of plan.recall ?? []) yield ev;
  if (plan.stop) return 'end';
  const callThink: CallThink = plan.noThinking ? 'none' : THINK_LEVEL[(store.getConversation(conv.id) ?? conv).thinking ?? app.settings.get().thinking ?? 'balanced'];
  return { plan, callThink, extended };
}

/**
 * C1: when the turn's loop is over: pictures still waiting go on a message of their own; the budget's
 * outcome (the step line meter, the "Budget reached" card); the drift check; the skill, reminder,
 * plugin and checks lines on her last message; the memories she saved. Moved unchanged out of
 * runTurnInner; returns her last message's id (0: none).
 */
export async function* finishTurn(e: { app: AppContext; store: Store; conv: Conversation; opts: TurnOptions; rec: RunRecorder; s: Settings; text: string; userMsg: StoredMessage; signal: AbortSignal; meter: TurnMeter | undefined; nudge: { id: number; note?: string } | undefined; autoSkill: string | undefined; mentionHits: MentionHit[]; pluginSteps: PluginEvent[]; checks: TurnChecks | undefined; memMark: number; model: string; provider: Provider; lastAssistantId: number; pendingAttachments: boolean; takeImages: () => Record<string, unknown>; addAssistantMessage: (content: string, meta: Record<string, unknown>) => StoredMessage }): AsyncGenerator<ChatEvent, number> {
  const { app, store, conv, opts, rec, s, text, userMsg, signal, meter, nudge, autoSkill, mentionHits, pluginSteps, checks, memMark, model, provider, takeImages, addAssistantMessage } = e;
  let { lastAssistantId } = e;
  if (e.pendingAttachments) lastAssistantId = addAssistantMessage('', { model, provider: provider.config.label, ...takeImages() }).id;
  // Phase 79: the budget's outcome on the reply (the step line meter, the "Budget reached" card with
  // what was dropped and Continue) and on the run (runs.budget, the summary step stopped='budget').
  if (meter) {
    // Ended inside the ladder without its summary (an answer in the capped round, a failed call): still a budget stop.
    // A message that carries tool calls is a working step, never her answer (the summary came back empty).
    const isAnswer = (m: ReturnType<typeof store.messageById>): boolean => Boolean(m?.content.trim()) && !(m?.meta?.toolCalls as unknown[] | undefined)?.length;
    meter.endShort(!isAnswer(lastAssistantId ? store.messageById(lastAssistantId) : undefined));
    if (meter.hit) {
      const last = lastAssistantId ? store.messageById(lastAssistantId) : undefined;
      // A summary the safety layer blocked stays blocked (and the step keeps that reason).
      if (!last?.meta?.blocked) rec.stopped('budget');
      rec.outcome = 'budget';
      // A small model may say nothing in its summary: the app's own words, with what was dropped.
      if (!isAnswer(last) && !last?.meta?.blocked) {
        const fallback = budgetSummaryFallback(meter.hit, s);
        if (last && !(last.meta?.toolCalls as unknown[] | undefined)?.length) store.updateMessageContent(last.id, fallback);
        else lastAssistantId = addAssistantMessage(fallback, { model, provider: provider.config.label }).id;
        yield { type: 'token', text: fallback };
      }
    }
    const state = meter.state();
    rec.setBudget(state);
    if (lastAssistantId) store.updateMessageMeta(lastAssistantId, { budget: state });
    if (meter.hit) yield { type: 'budget', state };
  }
  // Phase 34: the nudge was used; check this reply in the background (some or every reply).
  if (nudge) app.drift?.markCorrected(nudge.id);
  const finalReply = lastAssistantId ? store.messages(conv.id).find((m) => m.id === lastAssistantId) : undefined;
  if (finalReply?.content.trim() && !finalReply.meta?.blocked) {
    const count = store.messages(conv.id).filter((m) => m.role === 'assistant' && m.content.trim()).length;
    if (!opts.replay && shouldCheck(app, conv, count)) app.driftWork = checkReply(app, conv, text, finalReply.id, finalReply.content);
  }
  // Phase 96: the step line under the reply says "Used skill: …" after a reload too.
  if (autoSkill && lastAssistantId) store.updateMessageMeta(lastAssistantId, { autoSkill });
  // Phase 119: the reminders she set in this turn get their card under her reply; the ones that came
  // up are marked raised now (after her reply is saved), with the app's line when her words left it out.
  const setCards = takeCards(conv.id);
  if (setCards.length && lastAssistantId) store.updateMessageMeta(lastAssistantId, { reminderCard: setCards });
  if (mentionHits.length && lastAssistantId && !signal.aborted && userMsg) {
    const fin = store.messageById(lastAssistantId);
    if (fin?.role === 'assistant' && !fin.meta?.blocked) {
      const r = mentionAfterReply(app, mentionHits, { conversationId: conv.id, messageId: userMsg.id, replyId: fin.id, reply: fin.content, now: app.now() });
      if (r.text !== undefined) yield { type: 'replace', messageId: fin.id, text: r.text };
      yield { type: 'mentions', messageId: fin.id, items: r.chips };
    }
  }
  // Phase 98: "Weather alerts added a note" on the step line after a reload too.
  if (pluginSteps.length && lastAssistantId) store.updateMessageMeta(lastAssistantId, { plugins: pluginSteps.map((e) => ({ plugin: e.plugin, name: e.name, what: e.what, hook: e.hook, ...(e.text ? { text: e.text } : {}) })) });
  // Phase 120 (§4.11): the reply chip (types clean, or what is left), after a reload too.
  const chip = checks && !signal.aborted ? checks.chip() : undefined;
  if (chip && lastAssistantId) {
    store.updateMessageMeta(lastAssistantId, { checks: chip });
    yield { type: 'checks', messageId: lastAssistantId, chip };
  }
  // 3.0.3: the memories written in this chat during the turn, on the step line after the redraw.
  if (lastAssistantId && app.memory) addSaved(app, lastAssistantId, savedSince(app, conv.id, memMark));
  return lastAssistantId;
}
