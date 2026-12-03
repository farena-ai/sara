/**
 * C1 (the turn function, to the end): the context of one step of a turn, after the history (S6 moved
 * the history itself, `stepHistory`, here too): her instructions with their step lines, the sections
 * after them, the history as it is sent, the step's one-time notes, and the notes read at the provider
 * boundary. Moved out of runTurnInner unchanged; what it reads is `StepContextEnv`, what it keeps from
 * step to step is `TurnContextState`.
 */
import { SAVER } from './spend.ts';
import { roomNoteSection, roomNowSection } from './bridges/room.ts';
import { privateLocalOn } from './net-guard.ts';
import { onThisComputer } from './private-local.ts';
import { missedPictureNote } from './picture-reader.ts';
import { type ChatMessage, type Provider } from './providers/types.ts';
import { nowLine } from './time-sense.ts';
import { SESSION_CONTINUITY_MARK } from './session-continuity.ts';
import { SHARED_SCENE_MARK } from './shared-scenes-policy.ts';
import { type Settings } from './settings.ts';
import { checkpointSection } from './project-checkpoints.ts';
import { currentFold, foldFor } from './compact.ts';
import { RECALL_MARK } from './triggers.ts';
import { messagesPrint, type Conversation, type StoredMessage, type Store } from './store.ts';
import { followUps, followUpsNote, withoutNotes, type Injection, datesNote } from './memory.ts';
import { ownerCueNote } from './owner-cues.ts';
import { linkedFriendsNote } from './link-aware.ts';
import { workingStyleNote } from './working-style.ts';
import { writingNote } from './humanize.ts';
import { packNote } from './pack-hint.ts';
import { OWNER_CUES_MARK } from './attunement.ts';
import { localDate, memorySettings } from './memory-worker.ts';
import { dayNote, dayShiftMin } from './my-day.ts';
import { type Tool } from './tools/types.ts';
import { frameNote, noFrameNote } from './video.ts';
import { join } from 'node:path';
import { workspaceRef, type WorkspaceRef } from './runs.ts';
import { PROJECT_NOW_MARK, projectNowPath, projectNowSection } from './project-now.ts';
import { READ_TOGETHER_MARK, readTogetherSection, readTogetherTools } from './read-together.ts';
import { learnTalkNote } from './lang-learn-note.ts';
import { editorNote } from './editor-link.ts';
import { buildHistory, clientNoteSection, FOLLOW_UP_NOTE_MARK, HISTORY_LIMIT, historySize, modelLine, OFFSERVER_TOOL, pauseBefore, PRIVATE_PHOTO_NOTE, untrustedPeer, type AppContext, type ChatEvent, type TurnOptions, birthdaysNote, bondContext, daysKnown, joinNotes } from './chat.ts';
import { CONFLICT, awayLine } from './bond.ts';
import { type TurnTools } from './lean.ts';
import { activityNote } from './together.ts';
import { buildSystemPrompt } from './persona.ts';
import { companionOffIn } from './companion-switch.ts';
import { addendumLines } from './persona-addendum.ts';
import { describeInner } from './inner.ts';
import { isWorkChannel } from './safety.ts';
import { languageLine, talkLanguage } from './i18n.ts';
import { ownerFocused } from './traits.ts';
import { currentFocus, focusShortNow } from './day-flow/focus.ts';
import { threadsNote } from './life.ts';
import type { SteerState } from './turn-steps.ts';
import { planMode, workPlanNotes } from './work-plan.ts';
import { briefSection } from './project-brief.ts';
import { platformSection } from './platform/prompt.ts';
import type { turnMemory } from './turn-memory.ts';

/** C1: what the context of a turn's steps keeps from step to step (the notes, the fold, Project now's manifest). */
export interface TurnContextState {
  /** Her memory notes in the instructions (C7: a note removed while a step waits leaves them). */
  injection: Injection | undefined;
  /** C7: the stamp her memory notes were last checked at (`fresh`). */
  notesStamp: string;
  /** Phase 123: the active fold (the history after it, its note first); C7: undone mid-turn, it is replaced by the one in force then. */
  activeFold: ReturnType<typeof foldFor>;
  foldStamp: string;
  /** R1C: the manifest Project now compares with: fresh on step 0 and after a write/shell/git tool, else reused. */
  projectRefDue: boolean;
  projectNowRef: WorkspaceRef | undefined;
}

/** C1: what one step's context reads from its turn. */
export interface StepContextEnv {
  app: AppContext;
  store: Store;
  conv: Conversation;
  opts: TurnOptions;
  userMsg: StoredMessage;
  s: Settings;
  step: number;
  /** Her instructions for this step (built, or the recorded ones of a replay). */
  system: string;
  provider: Provider;
  model: string;
  /** Characters of history this step may send. */
  stepBudget: number;
  /** The turn's history budget (the context event). */
  budget: number;
  /** The model that answers now can look at pictures (read again when the history is built again). */
  canSee: () => boolean;
  refsText: Parameters<typeof buildHistory>[4];
  clock: Date;
  wsDir: string;
  checkpointExternal: boolean;
  lookNote: string | undefined;
  tools: Tool[];
  turnPhotoIds: string[];
  privateVisionOff: boolean;
  // One-time notes for this step, in the order they go after the history.
  correction: string | undefined;
  contradictNotes: string[];
  steerNotes: string[];
  guardNotes: string[];
  saverOn: boolean;
  checkNote: string | undefined;
  /** T137: the turn's own note on every step (reproduce a bug first, src/repro-criteria.ts). */
  codingNote?: string | undefined;
  pluginNotes: string[];
}

/**
 * C1: the messages one step sends, after the history (S6 moved the history itself): her instructions
 * with the checkpoint, room, model and clock lines; Project now, reading together, the look, the
 * practice note; the history; then the step's one-time notes. `fresh` builds the history again before
 * the call when a row it came from changed (C7), and drops memory notes removed meanwhile.
 */
export class StepContext {
  readonly messages: ChatMessage[];
  hist: ReturnType<typeof stepHistory>;
  /** R1C2: the Project now section of this step (the session note shares its budget). */
  readonly projectNow: string | undefined;
  /** 3.4.3: this turn's photos didn't reach this step's model and nothing could read them. */
  readonly pictureMissed: boolean;
  private readonly histAt: number;
  private histSent: ChatMessage[];
  private readonly cx: TurnContextState;
  private readonly e: StepContextEnv;

  constructor(cx: TurnContextState, e: StepContextEnv, parts: { hist: ReturnType<typeof stepHistory>; messages: ChatMessage[]; projectNow: string | undefined }) {
    this.cx = cx;
    this.e = e;
    this.hist = parts.hist;
    this.messages = parts.messages;
    this.projectNow = parts.projectNow;
    const { conv, opts, userMsg } = e;
    const { messages, hist } = this;
    if (hist.dropped && cx.activeFold) {
      messages.push({ role: 'user', content: '[Note from the app: even after the tidied part, this conversation is long, so some messages after it are left out here.]' });
    } else if (hist.dropped) {
      // Older parts didn't fit: say so, with this conversation's own summary if there is one.
      const summary = e.app.memory?.list({ kind: 'summary', limit: 20 }).find((m) => m.conversationId === conv.id && (m.sourceMessageId ?? 0) < hist.firstKeptId);
      messages.push({ role: 'user', content: `[Note from the app: this conversation is long, so its earliest part is left out here.${summary ? ` Summary of it: ${summary.content}` : ''}]` });
    }
    // 3.4.3: this turn's photos didn't reach the model and nothing could read them: she is told
    // plainly (never a bare "photo shared" she might play along with). Phase 115 (BR1, §4.5): in a
    // private conversation the picture model isn't on this computer.
    this.pictureMissed = Boolean(e.turnPhotoIds.length && !e.canSee() && !userMsg.meta?.readout);
    this.histAt = messages.length;
    this.histSent = this.sendable(hist);
    messages.push(...this.histSent);
    if (e.correction) messages.push({ role: 'system', content: e.correction });
    // Phase 77: what the plan check found (flags she should mention).
    for (const n of e.contradictNotes.splice(0)) messages.push({ role: 'system', content: n });
    // Phase 116: the steer note and the loop guard's one-time notes (never stored).
    for (const n of e.steerNotes) messages.push({ role: 'system', content: n });
    for (const n of e.guardNotes.splice(0)) messages.push({ role: 'system', content: n });
    if (e.saverOn) messages.push({ role: 'system', content: SAVER.note });
    if (e.checkNote) messages.push({ role: 'user', content: e.checkNote });
    // Phase 98: the plugins' notes for this turn (labelled, untrusted).
    for (const n of e.pluginNotes) messages.push({ role: 'system', content: n });
    // Phase 100: the skills the owner offered this agent, when it asked for one.
    for (const n of opts.outside?.notes ?? []) messages.push({ role: 'system', content: n });
    // Phase 83: the notes the recorded step had after its history (a correction, plan-check flags,
    // \"continue\"), unless the loop made the same one itself (the long-conversation note).
    if (opts.replay && e.step === 0) {
      const inHist = new Set<ChatMessage>(hist.messages);
      const have = new Set(messages.slice(1).filter((m) => !inHist.has(m)).map((m) => m.content));
      // Phase 85: recorded recall notes are not replayed: the triggers decide again (an eval's "off" stays off).
      for (const x of opts.replay.extra) if (!have.has(x) && !x.startsWith(RECALL_MARK) && !x.startsWith(OWNER_CUES_MARK) && !x.startsWith(FOLLOW_UP_NOTE_MARK) && !x.startsWith(SESSION_CONTINUITY_MARK) && !x.startsWith(SHARED_SCENE_MARK) && !x.startsWith(PROJECT_NOW_MARK) && !x.startsWith(READ_TOGETHER_MARK)) messages.push(x.startsWith('[Note from the app') ? { role: 'user', content: x } : { role: 'system', content: x });
    }
    // Phase 118: a goal round's or a loop tick's note from the app (step 0 only; never stored as his message).
    if (opts.persist?.note && e.step === 0) messages.push({ role: 'user', content: opts.persist.note });
    // G3: Plan first (read and plan only) on every step; Go once, at the start.
    messages.push(...workPlanNotes(planMode(conv, opts), e.step, e.s.ownerName));
    if (e.codingNote) messages.push({ role: 'system', content: e.codingNote });
    if (opts.resume && !opts.persist && !opts.replay && !opts.budgetMore && e.step === 0 && hist.messages.at(-1)?.role === 'assistant') {
      messages.push({ role: 'user', content: '[Note from the app: your last reply was cut off (stopped, an error, or a restart). Continue from exactly where it stopped. Do not repeat what you already wrote and do not apologize; just carry on.]' });
    }
  }

  /** The step's history as it is sent (C7: done again when the history is built again before the call). */
  private sendable(h: ReturnType<typeof stepHistory>): ChatMessage[] {
    const { conv, opts, s, turnPhotoIds, privateVisionOff } = this.e;
    if (this.pictureMissed) {
      const i = h.messages.findLastIndex((m) => m.role === 'user');
      if (i >= 0) {
        const m = h.messages[i] as Extract<ChatMessage, { role: 'user' }>;
        const priv = Boolean(conv.private || privateLocalOn());
        h.messages[i] = { ...m, content: `${m.content.replace(/ \[\d+ photo\(s\) shared earlier\]/, '')}${privateVisionOff ? ` ${PRIVATE_PHOTO_NOTE}` : ''}${missedPictureNote(s.ownerName?.trim() || 'the owner', turnPhotoIds.length, priv)}` };
      }
    }
    // Phase 69: the camera picture of a classic video call rides on this message (never stored).
    if (opts.liveFrame && this.e.canSee()) {
      const i = h.messages.findLastIndex((m) => m.role === 'user');
      if (i >= 0) {
        const m = h.messages[i] as Extract<ChatMessage, { role: 'user' }>;
        h.messages[i] = { ...m, content: `${m.content}\n\n${frameNote(s.ownerName?.trim() || 'the owner', opts.liveFrame.ask)}`, images: [...(m.images ?? []), opts.liveFrame.image] };
      }
    } else if (opts.videoCall) {
      const i = h.messages.findLastIndex((m) => m.role === 'user');
      if (i >= 0) {
        const m = h.messages[i] as Extract<ChatMessage, { role: 'user' }>;
        h.messages[i] = { ...m, content: `${m.content}\n\n${noFrameNote(s.ownerName?.trim() || 'the owner')}` };
      }
    }
    // T199: a file someone shared in a chat app, read once: on this message only (never stored).
    if (opts.readOnce) {
      const i = h.messages.findLastIndex((m) => m.role === 'user');
      if (i >= 0) {
        const m = h.messages[i] as Extract<ChatMessage, { role: 'user' }>;
        h.messages[i] = { ...m, content: `${m.content}\n\n${opts.readOnce}` };
      }
    }
    // Phase 100: the asker's words (every user line of an outside conversation) as untrusted text.
    return opts.outside ? h.messages.map((m) => (m.role === 'user' && typeof m.content === 'string' ? { ...m, content: untrustedPeer(opts.outside!.label, m.content, opts.outside!.source) } : m)) : h.messages;
  }

  /**
   * C7: the owner may delete, edit or have her forget something while this step waits (hooks, an
   * approval, another reply's turn, a busy server's retry). Before each model call the history is
   * built again when, and only when, a row it came from changed; her memory notes in the
   * instructions lose a note that was removed meanwhile.
   */
  fresh(): void {
    const { cx, messages } = this;
    const { app, store, conv, opts, userMsg, stepBudget, s, refsText, clock } = this.e;
    if (cx.injection?.lines && app.memory) {
      const stamp = store.changeStamp();
      if (stamp !== cx.notesStamp) {
        cx.notesStamp = stamp;
        const gone = new Set(cx.injection.ids.filter((id) => !app.memory!.get(id)));
        if (gone.size) {
          const old = cx.injection.text;
          cx.injection = withoutNotes(cx.injection, gone);
          const kept = cx.injection.text;
          if (old) messages[0] = { ...messages[0], content: messages[0].content.replace(old, () => kept) } as ChatMessage;
        }
      }
    }
    if (!historyChanged(app, store, conv.id, this.hist.source)) return;
    if (cx.activeFold) cx.activeFold = liveFold(app, conv, cx.activeFold);
    this.hist = stepHistory({ app, store, conv, opts, userMsg, stepBudget, canSee: this.e.canSee(), s, refsText, activeFold: cx.activeFold, clock });
    const next = this.sendable(this.hist);
    messages.splice(this.histAt, this.histSent.length, ...next);
    this.histSent = next;
  }
}

/** C1: one step's context, up to the model call's hooks (yields the context event). */
export async function* stepContext(cx: TurnContextState, e: StepContextEnv): AsyncGenerator<ChatEvent, { ctx: StepContext; tools: Tool[] }> {
  const { app, store, conv, opts, userMsg, s, system, provider, model, stepBudget, refsText, clock, wsDir, lookNote } = e;
  if (cx.activeFold && store.changeStamp() !== cx.foldStamp) {
    cx.foldStamp = store.changeStamp();
    cx.activeFold = liveFold(app, conv, cx.activeFold);
  }
  const hist = stepHistory({ app, store, conv, opts, userMsg, stepBudget, canSee: e.canSee(), s, refsText, activeFold: cx.activeFold, clock });
  // A forget/edit tool can invalidate the source mid-turn. Recheck before every new injection.
  const nowGate = { external: e.checkpointExternal, group: Boolean(opts.group), replay: Boolean(opts.replay) };
  const nowPath = projectNowPath(app, conv, nowGate);
  if (nowPath && cx.projectRefDue) {
    cx.projectRefDue = false;
    cx.projectNowRef = await workspaceRef(nowPath === '.' ? wsDir : join(wsDir, nowPath)).catch((err: Error) => ({ error: String(err.message).slice(0, 200) }));
  }
  const checkpointText = checkpointSection(app, conv, { ...nowGate, ...(nowPath ? { now: cx.projectNowRef } : {}) });
  // W0.6: the owner's local date, time and zone (and the pause before his message) restated as the
  // last thing in her instructions every step (kept with the step's system text, never stored).
  // X1: the adapters send this line after the conversation (moveClockToEnd in src/time-sense.ts), so the
  // instructions before it stay the same from step to step and the model's cache can be reused.
  // Y3: which model writes this step (owner report: asked to test one model, she named it while another
  // answered). A fact for when she is asked; it changes only when the model does, so it sits before the clock.
  const modelNow = opts.replay ? '' : `\n\n${modelLine(model, provider.config.label)}`;
  const timeNow = opts.replay ? '' : `\n\n${nowLine(app.now(), s.timeZone, userMsg ? pauseBefore(store.messages(conv.id), userMsg.id) : null, dayNote(s, app.now(), userMsg?.id))}`;
  const messages: ChatMessage[] = [{ role: 'system', content: (opts.clientNote?.text.trim() ? system + clientNoteSection(opts.clientNote) : system) + (opts.editor ? '\n\n' + editorNote(opts.editor) : '') + (checkpointText ? '\n\n' + checkpointText : '') + (opts.roomNow?.trim() ? (conv.partner ? roomNowSection(opts.roomNow) : roomNoteSection(opts.roomNow, undefined, true)) : opts.roomNote?.trim() ? roomNoteSection(opts.roomNote) : '') + modelNow + timeNow }];
  // R1C2: Project now (quoted titles, times, paths and check labels; its own mark, never replayed).
  const projectNow = nowPath ? projectNowSection(app, conv, { ...nowGate, now: cx.projectNowRef }) : undefined;
  if (projectNow) messages.push({ role: 'system', content: projectNow });
  // E5: the passage he shares (read from the library now; its own mark, never replayed). With
  // Nothing leaves this computer on (or a private chat), only a model on this computer sees it.
  const readTogether = readTogetherSection(app, conv, { ...nowGate, local: !(privateLocalOn() || conv.private) || onThisComputer(provider.config, model) });
  if (readTogether) messages.push({ role: 'system', content: readTogether });
  // T53: what the look before this reply found on the web (fenced as data), or the rule to say she is not sure.
  if (lookNote) messages.push({ role: 'system', content: lookNote });
  // W4.3: the language-practice chat keeps her in the language, at the level, with gentle corrections.
  const practice = conv.partner ? undefined : learnTalkNote(app, conv);
  if (practice) messages.push({ role: 'system', content: practice });
  // E6: a feed item (F7: or an article) shared mid-turn drops her outward tools from the next round on too.
  const tools = readTogetherTools(app, conv, e.tools, OFFSERVER_TOOL);
  yield { type: 'context', used: historySize(hist.messages), budget: e.budget, dropped: hist.dropped };
  return { ctx: new StepContext(cx, e, { hist, messages, projectNow }), tools };
}

/**
 * C1 (E2): the notes made from his own sources, read at the provider boundary (after the step's hooks,
 * approvals and waits): follow-ups, cues, how to work with him, writing style, the starter pack, who is
 * linked. They stay out of the saved base persona and the dialogue.
 */
export function lateNotes(app: AppContext, conv: Conversation, opts: TurnOptions, messages: ChatMessage[], o: { directOwnerInput: boolean; appSafe: ((m: { conversationId: string | null; id?: number; content?: string }) => boolean) | undefined }): void {
  const { store } = app;
  const { directOwnerInput, appSafe } = o;
  const currentSettings = app.settings.get();
  const cue = directOwnerInput ? ownerCueNote(app, conv.id, opts) : undefined;
  // Qualification/matching uses full current sources. Only this display is bounded so the
  // whole generated note fits the recorder's existing 4000-character extra-note limit.
  const followUp = directOwnerInput && app.memory && currentSettings.memory?.enabled !== false
    ? followUpsNote(followUps(app, conv.id, localDate(app.now().toISOString(), currentSettings.timeZone), opts)
      .filter((f) => !appSafe || appSafe(f.memory)).slice(0, 6)
      .map((f) => ({ ...f, memory: { ...f.memory, content: f.memory.content.length > 500 ? `${f.memory.content.slice(0, 499)}…` : f.memory.content } })),
    currentSettings.ownerName?.trim().slice(0, 80) || 'the owner')
    : undefined;
  if (followUp) messages.push({ role: 'system', content: `${FOLLOW_UP_NOTE_MARK}${followUp}` });
  if (cue) messages.push({ role: 'system', content: cue });
  // C12: "How to work with <name>" (held/confirmed working traits, capped; a new one is announced once).
  const style = directOwnerInput || app.member ? workingStyleNote(app, store.getConversation(conv.id) ?? conv, opts) : undefined;
  if (style) messages.push({ role: 'system', content: style });
  // S11: Writing style Natural (and their voice card) for what she writes them (src/humanize.ts).
  const writing = directOwnerInput || app.member ? writingNote(app) : undefined;
  if (writing) messages.push({ role: 'system', content: writing });
  // R2: the starter pack's one line about what they use her for (src/get-started.ts).
  const pack = directOwnerInput || app.member ? packNote(app) : undefined;
  if (pack) messages.push({ role: 'system', content: pack });
  // LINKAWARE: who is linked and who wrote (never what), the owner's own chats only (src/link-aware.ts).
  const linked = directOwnerInput && !opts.group && !opts.externalApp && !opts.outside ? linkedFriendsNote(app) : undefined;
  if (linked) messages.push({ role: 'system', content: linked });
}

/** S6: what the history of one step needs from the turn. */
interface StepHistoryEnv {
  app: AppContext;
  store: Store;
  conv: Conversation;
  opts: Pick<TurnOptions, 'clientHistory' | 'group' | 'replay'>;
  userMsg: StoredMessage;
  /** Characters of history this step may send (smaller for a fallback model that holds less). */
  stepBudget: number;
  /** The model of this step can look at pictures. */
  canSee: boolean;
  s: Settings;
  refsText: Parameters<typeof buildHistory>[4];
  activeFold: ReturnType<typeof foldFor>;
  clock: Date;
}

/**
 * S6: the conversation as one step sends it (the Z3 method: the block moved out of runTurnInner).
 * A client that keeps its own history (Open Responses) gets that history and this turn's own rows;
 * everyone else gets the stored conversation, cut to the budget, with the tidied part folded.
 */
function stepHistory(env: StepHistoryEnv): ReturnType<typeof buildHistory> & { source: HistorySource } {
  const { app, store, conv, opts, userMsg, stepBudget, canSee, s, refsText, activeFold, clock } = env;
  // C7: what this history is read from, so the turn can tell before each model call if it changed.
  const stamp = store.changeStamp();
  const rows = store.messages(conv.id);
  const fromId = opts.clientHistory ? userMsg.id : 0;
  const toId = rows.at(-1)?.id ?? 0;
  const source: HistorySource = { fromId, toId, print: messagesPrint(rows, fromId, toId), stamp, foldId: activeFold?.id };
  const hist = opts.clientHistory
    ? (() => {
        // C5: this turn's own pictures (an Open Responses input_image) still reach a model that can see.
        const own = buildHistory(rows.filter((m) => m.id >= userMsg.id), stepBudget, app.uploads && canSee ? (id) => app.uploads!.load(id) : undefined, undefined, refsText).messages;
        let room = stepBudget - own.reduce((n, m) => n + m.content.length, 0);
        const earlier: ChatMessage[] = [];
        for (const m of [...opts.clientHistory].reverse()) {
          if (earlier.length >= HISTORY_LIMIT || (room -= m.content.length + 20) < 0) break;
          earlier.unshift({ role: m.role, content: m.content });
        }
        return { messages: [...earlier, ...own], firstKeptId: userMsg.id, dropped: 0 };
      })()
    : buildHistory(rows, stepBudget, app.uploads && canSee ? (id) => app.uploads!.load(id) : undefined, opts.group ? { ownerName: s.ownerName?.trim() || 'the owner' } : undefined, opts.group ? undefined : refsText, activeFold, opts.replay ? undefined : { now: clock, timeZone: s.timeZone });
  return { ...hist, source };
}

/** C7: what one step's history was read from (`stepHistory`). */
interface HistorySource {
  fromId: number;
  toId: number;
  /** `messagesPrint` of the rows from `fromId` through `toId`, as they were read. */
  print: string;
  /** `Store.changeStamp` when they were read (moved on each time it is checked). */
  stamp: string;
  /** The tidied part (fold) the history used. */
  foldId: number | undefined;
}

/**
 * C7: the rows a step's history was built from were deleted, edited or forgotten since, or its fold
 * was undone (a forget or a delete drops it). Nothing is read when nothing in the database changed;
 * otherwise one small count in the database, never the rows themselves.
 */
function historyChanged(app: AppContext, store: Store, conversationId: string, src: HistorySource): boolean {
  const stamp = store.changeStamp();
  if (stamp === src.stamp) return false;
  src.stamp = stamp;
  if (store.messagesPrintNow(conversationId, src.fromId, src.toId) !== src.print) return true;
  if (src.foldId === undefined) return false;
  const fold = currentFold(app, conversationId);
  return fold?.id !== src.foldId || fold.summary === null;
}

/** C7: the fold a turn started with while it holds, else the one in force now (or none). */
function liveFold(app: AppContext, conv: Conversation, f: NonNullable<ReturnType<typeof foldFor>>): ReturnType<typeof foldFor> {
  const row = currentFold(app, conv.id);
  return row && row.id === f.id && row.summary !== null ? f : foldFor(app, conv);
}

/** C1: what her instructions for one step are built from (the turn's sections, notes and state). */
export interface StepSystemInput {
  s: Settings;
  now: Date;
  safetyNotes: string[];
  tools: Tool[];
  turnTools: TurnTools;
  workNow: boolean;
  projectText: string | undefined;
  recipesText: string | undefined;
  skillsCatalog: { text?: string } | undefined;
  injection: Injection | undefined;
  peopleText: string | undefined;
  memCfg: ReturnType<typeof memorySettings>;
  lastTime: string | undefined;
  recalled: string | undefined;
  libraryText: string | undefined;
  innerState: SteerState['innerState'];
  gapHours: number | null;
  peopleGate: Awaited<ReturnType<typeof turnMemory>>['peopleGate'];
  appSafe: Awaited<ReturnType<typeof turnMemory>>['appSafe'];
  nudge: { id: number; note?: string } | undefined;
  adultOn: boolean;
  pickupNote: string | undefined;
  mentionText: string | undefined;
  text: string;
  /** A branch keeps the recorded system prompt (with the safety notes it lacks added). */
  replaySystem: string;
  /** T153 (C10): the model this step runs on (for her per-model lines). */
  model?: string;
}

/** C1: her instructions for one step (a replay keeps the recorded ones). Moved unchanged out of runTurnInner. */
export function stepSystem(app: AppContext, conv: Conversation, opts: TurnOptions, x: StepSystemInput): string {
  const { store } = app;
  const { s, now, safetyNotes, tools, turnTools, workNow, projectText, recipesText, skillsCatalog, injection, peopleText, memCfg, lastTime, recalled, libraryText, innerState, gapHours, peopleGate, appSafe, nudge, adultOn, pickupNote, mentionText, text, replaySystem } = x;
  // A group chat with other people in it (a household room, a linked Discord or Telegram room), answering
  // someone else's line: nothing private of her own person is in her instructions (no memories, people,
  // recalled lines, library, plans, dates or bond), the same wall as a chat with another person.
  const othersLine = Boolean(opts.group && opts.partnerAuthor && !opts.partnerAuthor.owner);
  const priv = !conv.partner && !othersLine;
  const focusNow = priv && focusShortNow(app) ? currentFocus(app) : undefined;
  return opts.replay ? replaySystem : buildSystemPrompt(app.persona, {
    now,
    timeZone: s.timeZone,
    // Phase 100: an outside request knows the owner only by the label he chose for it.
    ownerName: opts.outside ? opts.outside.operator : (conv.partner ?? s.ownerName),
    safetyNotes,
    tools: tools.map((t) => t.spec.name),
    // Phase 123 (LEAN §4.6): the names line lists the offered tools, then the directory.
    ...(turnTools.lean ? { toolsOffered: turnTools.offeredNames(tools), toolDirectory: turnTools.directory() } : {}),
    workspace: conv.workspace,
    coding: conv.mode === 'coding',
    // Phase 51: short commands in a coding conversation (for "Quiet when I'm focused").
    work: isWorkChannel(conv.channel) || workNow,
    atWork: workNow,
    // T207 C: a running focus block keeps her short in every chat (Settings → Your day).
    ...(focusNow && !othersLine ? { focusBlock: { what: focusNow.what, until: new Intl.DateTimeFormat('en-GB', { timeZone: s.timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(focusNow.endsAt)) } } : {}),
    focused: (conv.mode === 'coding' || isWorkChannel(conv.channel) || workNow) && app.persona.quietFocus === true ? ownerFocused(store.messagesPage(conv.id, { limit: 12 }).messages.filter((m) => m.role === 'user' && !m.meta?.importedFrom).map((m) => m.content)) : undefined,
    // Phase 40: what she knows about the projects in this workspace (coding conversations).
    project: projectText,
    // T208: the short brief of the chat's project (owner only; never in others' lines, outside requests or partner chats).
    brief: briefSection(app, conv, { othersLine, outside: Boolean(opts.outside) }),
    platform: platformSection(app, conv, { othersLine, outside: Boolean(opts.outside) }),
    recipes: recipesText,
    skills: skillsCatalog?.text,
    memories: othersLine ? undefined : injection?.text,
    people: othersLine ? undefined : peopleText,
    memory: priv && (!opts.outside || opts.outside.memory === 'shared') && memCfg.enabled && Boolean(app.memory),
    lastTime: othersLine ? undefined : lastTime,
    recalled: othersLine ? undefined : recalled,
    library: othersLine ? undefined : libraryText,
    day: innerState ? app.life?.get(localDate(now.toISOString(), s.timeZone)) : undefined,
    inner: innerState ? describeInner(innerState, now, s.timeZone, s.ownerName?.trim() || 'the owner', { shiftMin: dayShiftMin(s, now), gapHours, daysKnown: daysKnown(store, now, s.timeZone), away: awayLine(app.persona.away), conflict: app.persona.conflict ? CONFLICT[app.persona.conflict]?.line : undefined }) : undefined,
    // His upcoming reminders stay out of work rooms (others read her replies there) and private/partner turns.
    agenda: !opts.outside && !isWorkChannel(conv.channel) && !workNow && priv && app.planner && tools.some((t) => t.spec.name === 'todo' || t.spec.name === 'remind') ? app.planner.agenda(now, s.timeZone) : undefined,
    // Phase 12: dates that matter to the owner (never in chats with other people) and her own threads.
    dates: priv && !opts.outside && app.memory && memCfg.enabled ? joinNotes(datesNote(app.memory, localDate(now.toISOString(), s.timeZone), undefined, appSafe), peopleGate ? undefined : birthdaysNote(app.people, localDate(now.toISOString(), s.timeZone))) : undefined,
    threads: innerState ? threadsNote(app.life) : undefined,
    stayYourself: nudge ? nudge.note || 'it sounded generic, not like you' : undefined,
    ...(opts.outside || workNow || othersLine || companionOffIn(app) ? {} : bondContext(app, innerState?.closeness)),
    ...(opts.group ? { adultOn } : {}),
    partner: Boolean(conv.partner),
    // Phase 37: an activity you're doing together in this conversation (games, journaling…).
    together: !priv || opts.outside || workNow || companionOffIn(app) ? undefined : activityNote(app.together?.activity(conv.id), s.ownerName?.trim() || 'the owner'),
    pickup: pickupNote,
    // Phase 119: a reminder he asked for that came up in this message (his own chats only).
    mentions: mentionText,
    // Phase 53: her reply language (the owner's pick, or the language they write in). Not for other people's chats.
    language: conv.partner ? undefined : languageLine(talkLanguage(s, text)),
    // T153 (C10): a line or two for the model she runs on (src/persona-addendum.ts).
    modelLines: addendumLines(x.model, s.modelNotes, { plain: companionOffIn(app) }),
  });
}
