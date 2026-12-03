/**
 * C1 (the turn function, to the end): one tool call, from the model's request to its stored result
 * (`runToolCall`, Z3), and what it reads from its turn (`ToolCallEnv`). Moved unchanged out of
 * src/chat.ts; runTurnInner fills the env with getters over its own variables.
 */
import { commandEnvFor } from './platform/secrets.ts';
import { hostLabel } from './workspace-host.ts';
import { toolAlias } from './tool-alias.ts';
import { audit } from './audit-trail.ts';
import { policy } from './policy-profile.ts';
import { toolSpendCap } from './member-tools.ts';
import { priceTagFor, spendCheck, spendSettings, spentNow, stoppedOutput } from './spend.ts';
import { assertToolAdmission, ToolAdmissionError } from './tool-admission.ts';
import { privateLocalOn } from './net-guard.ts';
import { identityOf } from './persona.ts';
import { en, trOwner } from './i18n.ts';
import { VERIFY_TOOLS, verifyAction } from './verify-action.ts';
import { type ImageData, type Provider, type ToolCall } from './providers/types.ts';
import { continuityAllowed, type SessionContinuity } from './session-continuity.ts';
import { SceneError } from './shared-scenes-policy.ts';
import { SCENE_CANON_TOOL } from './shared-scenes-tools.ts';
import { SESSION_TOOLS } from './session-continuity-tools.ts';
import { outgoingHolds, type MentionHit } from './mentions.ts';
import { type Settings } from './settings.ts';
import { isCloudModelName } from './model-names.ts';
import { RUN_CODE, CodeRun, codeOutput } from './code-mode.ts';
import { familyOf, FIND_TOOLS, schemaHint, argErrorHint, writeLoad, type TurnTools } from './lean.ts';
import { CHANGES_FILES } from './codemap/tools.ts';
import { TurnChecks, type ChecksCard } from './diagnostics.ts';
import type { ProjectHookTurn } from './project-hooks.ts';
import { type Conversation, type StoredMessage, type Store } from './store.ts';
import { PluginTurn, type PluginCard, type PluginEvent } from './hooks.ts';
import { type Receipt } from './receipts.ts';
import { SNAPSHOT_TOOLS } from './snapshots.ts';
import { lspWrites } from './lsp-writes.ts';
import { noteAction, timelineBefore } from './timeline.ts';
import { ruleOf, type ActionCause } from './action-why.ts';
import { alwaysAllowOn, noteAlwaysAllowed } from './always-allow.ts';
import { applySandbox, changesLine, discardSandbox, gateVerdict, sandboxCard, sandboxOutput, sandboxRecord, type ApplyResult, type CommandRisk, type SandboxDecision, type SandboxResult } from './sandbox-run.ts';
import { debugLine } from './log.ts';
import { localDate } from './memory-worker.ts';
import type { SandboxInfo } from './tools/sandbox.ts';
import { clip, ToolError, type ApprovalDetail, type Permission, type Prepared, type Tool, type ToolContext } from './tools/types.ts';
import { personalize } from './identity.ts';
import { cardFor } from './cards.ts';
import { BOT_WALL_LINE, looksLikeBotWall, WebTurn } from './web-guard.ts';
import { hostOfUrl, outboundUrl, outsideWordsTool, unseenAddressLine, urlSeen } from './taint.ts';
import { cardOf, declinedOutput, type Contradiction } from './contradict.ts';
import { RunRecorder, WORKSPACE_TOOLS } from './runs.ts';
import { TurnMeter, type ModelCallPlan } from './budget.ts';
import { declinedInstallOutput, type AdvisoryCard } from './security/advisories.ts';
import { interruptible } from './pending.ts';
import { blockedOutput, LOOP_NOTE, LoopGuard, toolsPausedNote, type GuardHit } from './loop-guard.ts';
import { EDITOR_TOOLS, editorCalls } from './editor-link.ts';
import type { DocsFirstTurn } from './docs-first.ts';
import { withProgress } from './tool-progress.ts';
import { BOT_WALL_TOOLS, cutOffCall, cutOffLine, NOT_IN_TIME, OFFSERVER_TOOL, PEER_ANSWER_TOOLS, prepareCall, READ_AFTER_PEER, TOOL_RESULT_LIMIT, UI_OUTPUT_LIMIT, verifyDeps, type AfterTool, type AppContext, type BeforeModelCall, type BeforeTool, type BeforeToolResult, type CallEnd, type ChatEvent, type CodeInner, type TurnHooks, type TurnOptions } from './chat.ts';

/**
 * Z3: everything one tool call reads from the turn it belongs to, and the few things it changes (the
 * properties that are not readonly). runTurnInner fills it with getters over its own variables, so a
 * call always sees the current value (the tool list after a pause, the step, the taint).
 */
export interface ToolCallEnv {
  // The turn
  readonly app: AppContext;
  /** The turn came from another app or an outside request (never the name of a browser global: see test/z3-tool-call-env.test.ts). */
  readonly external: boolean;
  readonly store: Store;
  readonly conv: Conversation;
  readonly opts: TurnOptions;
  readonly signal: AbortSignal;
  readonly s: Settings;
  readonly now: Date;
  readonly text: string;
  readonly userMsg: StoredMessage;
  readonly saved: StoredMessage;
  readonly ownerWord: string;
  wsDir: string;
  readonly sandbox: SandboxInfo;
  readonly rec: RunRecorder;
  readonly turnCause: ActionCause;
  // The model and the step
  readonly provider: Provider;
  readonly model: string;
  readonly step: number;
  readonly stopReason: string | undefined;
  readonly steerable: boolean;
  readonly cut: AbortController;
  stopCmd: AbortController | undefined;
  readonly meter: TurnMeter | undefined;
  readonly hooks: Required<Omit<TurnHooks, "beforeModelCall" | "beforeTool">> & { beforeTool(c: BeforeTool): Promise<BeforeToolResult>; beforeModelCall(c: BeforeModelCall): Promise<ModelCallPlan>; };
  readonly lastChangeIdx: number;
  // The tools offered and their admission
  tools: Tool[];
  toolsBeforePause: Tool[] | undefined;
  readonly turnTools: TurnTools;
  readonly admissionScope: import('./tool-admission.ts').ToolScope;
  readonly currentScope: () => void;
  readonly writeLoads: () => void;
  readonly narrowSessionTools: () => void;
  readonly turnSkills: Set<string>;
  // Trust: whose words are in play (src/taint.ts)
  outsideWords: boolean;
  peerAnswered: boolean;
  readonly turnOutputs: string[];
  readonly approvedHosts: Set<string>;
  readonly priorReceipts: Receipt[];
  readonly mentionHits: MentionHit[];
  readonly webTurn: WebTurn;
  // The loop guard and approvals
  readonly guard: LoopGuard;
  readonly guardNotes: string[];
  readonly guardOut: () => void;
  readonly askCard: () => { id: string; decision: Promise<boolean>; };
  // What the calls produced for the reply
  readonly receipts: Receipt[];
  readonly pendingImages: string[];
  readonly pendingFiles: { id: string; name: string; mime: string; bytes: number; caption?: string; made?: import('./tools/types.ts').MadeRef }[];
  readonly pendingProof: string[];
  attachedThisTurn: number;
  readonly pluginSteps: PluginEvent[];
  readonly pluginTurn: PluginTurn | undefined;
  readonly turnContradictions: Map<string, Contradiction[]>;
  readonly checks: TurnChecks | undefined;
  /** G18: the project's own commands after edits, before commits and when she's done (src/project-hooks.ts). */
  readonly projectHooks: ProjectHookTurn | undefined;
  /** T141: library facts after a write that uses a package (src/docs-first.ts); undefined when off. */
  readonly docsFirst: DocsFirstTurn | undefined;
  projectRefDue: boolean;
  // Pictures and screens
  readonly describeImage: ((img: ImageData, kind?: import('./tools/types.ts').DescribeKind | (string & {})) => Promise<string | undefined>) | undefined;
  readonly screenModel: { local: boolean; describe: (img: { mime: string; data: string; }) => Promise<string | undefined>; } | undefined;
  readonly seesShots: (p: Provider, m: string) => boolean;
  // Sessions, scenes and worktrees
  readonly sessionContinuity: SessionContinuity | undefined;
  readonly sessionCurrent: boolean;
  readonly sceneCanon: import('./shared-scenes-policy.ts').SceneCanonCapability | undefined;
  readonly sceneCanonCurrent: () => boolean;
  readonly worktreeFolder: () => string;
  // Scripts (run_code) come back through the same path
  readonly codeCall: (call: ToolCall) => AsyncGenerator<ChatEvent, 'end' | { ok: boolean; output: string; inner: CodeInner[]; }>;
}

/**
 * Z3: one tool call, from the model's request to its stored result: the made-up-name check, admission,
 * the loop guard, permissions (taint, peers, Always allow, unattended runs), the approval card, the
 * sandbox gate, the run itself, snapshots, checks and the receipt. It reads and changes the turn's state
 * through `env` only, so what a call depends on is written down (ToolCallEnv).
 * T156: the steps are the functions below, in the order they run; what one step works out for the next
 * is kept on the call's `CallState`. Same checks in the same order, same messages, same events.
 */
export async function* runToolCall(env: ToolCallEnv, call: ToolCall, callIdx: number, parent?: string): AsyncGenerator<ChatEvent, CallEnd> {
  const st = startCall(env, call, callIdx, parent);
  yield { type: 'tool_call', id: st.call.id, name: st.call.name, summary: st.summary, args: st.shownArgs, ...(st.price ? { price: st.price } : {}) };
  st.started = Date.now();
  await checkAdmission(env, st);
  decidePermission(env, st);
  if (!(yield* refuseEarly(env, st))) {
    if ((yield* approveAndRun(env, st)) === 'end') return 'end';
  }
  if (!env.store.getConversation(env.conv.id)) return 'end';
  logCall(env, st);
  if ((yield* checkAfterRun(env, st)) === 'end') return 'end';
  await shapeResult(env, st);
  teachGuard(env, st);
  const stored = await storeResult(env, st);
  if (stored === 'end') return 'end';
  return yield* reportResult(env, st, stored);
}

/** T156: what one call has worked out so far, shared by its steps (they were the locals of runToolCall). */
interface CallState {
  // The call (after a made-up name was matched to a real one) and where it came from
  readonly call: ToolCall;
  readonly callIdx: number;
  readonly parent: string | undefined;
  readonly tool: Tool | undefined;
  /** The turn's session capability is fixed for the whole turn: read once, so a check on it still holds in the callbacks. */
  readonly sessionContinuity: SessionContinuity | undefined;
  readonly sceneCanon: ToolCallEnv['sceneCanon'];
  /** HANDSFREE: the note when a made-up name ran the close tool; the hint listing the real ones otherwise. */
  readonly aliasNote: string;
  readonly aliasHint: string;
  summary: string;
  readonly shownArgs: Record<string, unknown>;
  /** C8: a paid tool's price tag (none for free tools: their step is unchanged). */
  readonly price: ReturnType<typeof priceTagFor>;
  started: number;
  ms: number;
  // What it came to
  status: 'ok' | 'error' | 'denied';
  output: string;
  snapshotId: string | undefined;
  snapshotNote: string;
  spendNote: string | undefined;
  readonly shown: string[];
  /** The pictures this call attached (the turn's pendingImages holds every one so far in the reply). */
  readonly newImages: string[];
  readonly newProof: string[];
  readonly newFiles: ToolCallEnv['pendingFiles'];
  /** Phase 87: step thumbnails from her hands (kept in the run record by their hash). */
  readonly thumbs: string[];
  // Phase 80: the sandbox try of this call (if any) and the owner's choice.
  tried: SandboxResult | undefined;
  sbRisk: CommandRisk | undefined;
  sbDecision: SandboxDecision | undefined;
  applied: ApplyResult | undefined;
  sbError: string;
  // Phase 81: the install check's stop (if any) and the owner's answer.
  advisoryStop: AdvisoryCard | undefined;
  advisoryAnswer: 'override' | 'deny' | undefined;
  /** Phase 86: "Red-team first" on the ship card (the tool result says a run started instead). */
  redteamNote: string;
  /** Phase 98: a plugin tool's own card. */
  pluginCard: PluginCard | undefined;
  /** C3: an MCP tool's app (MCP Apps), shown with its result. */
  appCard: import('./tools/mcp.ts').McpAppCard | undefined;
  /** EC21: the calls a run_code script made (kept on its message: the receipts list). */
  codeInner: CodeInner[] | undefined;
  // Admission and permission
  admissionFailure: ToolAdmissionError | undefined;
  set: Permission;
  /** Phase 123 (LEAN §4.5): an eligible tool she called without its schema runs through the same gate and is loaded. */
  wasOffered: boolean;
  guardHit: GuardHit | undefined;
  /** X1: the call's arguments were cut off (it never runs, is never prepared and never shows a card). */
  cutOff: string | undefined;
  prep: Prepared | undefined;
  prepDetail: ApprovalDetail | undefined;
  prepComputer: import('./tools/types.ts').ComputerApproval | undefined;
  prepSkill: import('./tools/types.ts').SkillCard | undefined;
  permission: Permission;
  allowAll: boolean;
  allowAllSkipped: boolean;
  allowedAhead: boolean;
  unattendedKey: string | undefined;
  unattendedNo: boolean;
  outUrl: string | undefined;
  unseenOut: boolean;
  allowed: boolean;
  explicitlyApproved: boolean;
  /** Phase 78: how the call got (or didn't get) to run, for the run record. */
  approval: AfterTool['approval'];
  /** 3.0.3: the approval card's wait ran out (the broker refused it): the step says "Not approved in time". */
  timedOut: boolean;
  // The run
  ranTool: boolean;
  tlBefore: unknown;
  /** Interrupt now cut this call short (never counted by the loop guard). */
  cutShort: boolean;
  // After it
  scopeValid: boolean;
  checkBlock: string;
  checksCard: ChecksCard | undefined;
}

/** Step 1: the made-up-name check, the tool, and the step line's words (summary, shown arguments, price). */
function startCall(env: ToolCallEnv, asked: ToolCall, callIdx: number, parent: string | undefined): CallState {
  // The turn's session capability is fixed for the whole turn: read once, so a check on it still holds in the callbacks below.
  const sessionContinuity = env.sessionContinuity;
  const sceneCanon = env.sceneCanon;
  let call = asked;
  // HANDSFREE: a made-up name close to one tool offered this turn runs that tool (with a note); else a hint lists the real ones.
  let aliasNote = '';
  let aliasHint = '';
  if (!env.tools.some((t) => t.spec.name === call.name) && !env.app.tools.get(call.name)) {
    const al = toolAlias(call.name, env.tools.map((t) => t.spec.name), call.arguments);
    if (al && 'note' in al) {
      aliasNote = al.note;
      call = { ...call, name: al.name, arguments: al.args };
    } else if (al) aliasHint = al.hint;
  }
  const tool = env.tools.find(t => t.spec.name === call.name) ?? env.app.tools.get(call.name);
  let summary = env.app.redactor.redact(tool?.summarize(call.arguments) ?? call.name);
  if (SESSION_TOOLS.has(call.name) || call.name === SCENE_CANON_TOOL) summary = trOwner(summary, env.app.settings.get());
  // G15: a change or command in a workspace on another machine says where (the step and its approval card).
  const onHost = tool && !env.opts.editor && (tool.runsCommands || SNAPSHOT_TOOLS.has(call.name) || call.name.startsWith('git')) ? hostLabel(env.wsDir) : undefined;
  if (onHost) summary = `${summary} · on ${onHost}`;
  const shownArgs = env.app.redactor.redactValue(call.arguments);
  // C8: a paid tool's price tag (none for free tools: their step is unchanged).
  const price = tool ? priceTagFor({ settings: env.app.settings.get(), tool }, call.name) : undefined;
  return {
    call, callIdx, parent, tool, sessionContinuity, sceneCanon, aliasNote, aliasHint, summary, shownArgs, price, started: 0, ms: 0,
    status: 'ok', output: '', snapshotId: undefined, snapshotNote: '', spendNote: undefined, shown: [], newImages: [], newProof: [], newFiles: [], thumbs: [],
    tried: undefined, sbRisk: undefined, sbDecision: undefined, applied: undefined, sbError: '', advisoryStop: undefined, advisoryAnswer: undefined,
    redteamNote: '', pluginCard: undefined, appCard: undefined, codeInner: undefined,
    admissionFailure: undefined, set: 'never', wasOffered: false, guardHit: undefined, cutOff: undefined, prep: undefined, prepDetail: undefined,
    prepComputer: undefined, prepSkill: undefined, permission: 'never', allowAll: false, allowAllSkipped: false, allowedAhead: false,
    unattendedKey: undefined, unattendedNo: false, outUrl: undefined, unseenOut: false, allowed: false, explicitlyApproved: false,
    approval: 'refused', timedOut: false, ranTool: false, tlBefore: undefined, cutShort: false, scopeValid: true, checkBlock: '', checksCard: undefined,
  };
}

/** The tool's permission as the turn stands now (its scope, sessions, scene canon, admission); throws ToolAdmissionError. */
function currentAdmission(env: ToolCallEnv, st: CallState): Permission {
  const { call, tool } = st;
  env.currentScope();
  if (SESSION_TOOLS.has(call.name) && (!env.sessionCurrent || !st.sessionContinuity || !continuityAllowed(env.app, env.conv, env.opts))) throw new ToolAdmissionError(trOwner(en('Session continuity is unavailable in this context.'), env.app.settings.get()));
  if (call.name === SCENE_CANON_TOOL && !env.sceneCanonCurrent()) throw new ToolAdmissionError(trOwner(en('Shared scene canon is unavailable in this context.'), env.app.settings.get()));
  // Preserve the original eligibility refusal for tools never offered in this context.
  if (!tool || env.conv.partner || !env.tools.includes(tool)) return tool ? env.app.tools.permission(call.name, env.app.settings.get().toolPermissions) : 'never';
  return assertToolAdmission(env.app, env.admissionScope, tool, env.signal, { workspace: env.conv.workspace, privateLocal: privateLocalOn(), offServer: OFFSERVER_TOOL(call.name), network: env.sandbox.network });
}

/** Reads the permission again; a refusal is kept as the call's admission failure. */
function readmit(env: ToolCallEnv, st: CallState): void {
  try { st.set = currentAdmission(env, st); } catch (err) { if (!(err instanceof ToolAdmissionError)) throw err; st.admissionFailure = err; }
}

/** Before each effect: a tool that now needs a new approval (the policy changed under the call) stops here. */
function admit(env: ToolCallEnv, st: CallState): void {
  const fresh = currentAdmission(env, st);
  const standing = Boolean(st.prep?.auto && !st.tool?.asksFirst?.(st.call.arguments) && !st.prep?.ask && !env.opts.externalApp && !env.external);
  if (fresh === 'ask' && st.set === 'auto' && !st.explicitlyApproved && !st.allowedAhead && !standing) throw new ToolAdmissionError('The current tool policy requires a new approval. Please request this action again.');
}

/** Step 2: admission, the loop guard, a cut-off call, and a count-first tool's preparation. */
async function checkAdmission(env: ToolCallEnv, st: CallState): Promise<void> {
  const { call, tool } = st;
  readmit(env, st);
  // Phase 123 (LEAN §4.5): an eligible tool she called without its schema runs through the same gate and is loaded.
  st.wasOffered = env.turnTools.isOffered(call.name);
  // Phase 116 (BR2 §5.8): the loop guard, before anything is prepared or asked.
  const offeredNow = Boolean(tool) && !env.conv.partner && env.tools.some((t) => t.spec.name === call.name) && !(tool?.isAvailable && !tool.isAvailable());
  st.guardHit = offeredNow ? env.guard.check(call.name, call.arguments) : undefined;
  // X1: a call whose arguments were cut off never runs, is never prepared and never shows a card.
  st.cutOff = cutOffCall(call.arguments);
  // Count-first tools (gmail_organize): what the call would touch is worked out before any card,
  // only when the call may run at all (offered this turn, not off, not blocked by privacy).
  const mayPrepare = !st.admissionFailure && st.cutOff === undefined && !st.guardHit && Boolean(tool?.prepare) && st.set !== 'never' && !env.conv.partner && env.tools.some((t) => t.spec.name === call.name) && !(tool?.isAvailable && !tool.isAvailable()) && !((env.conv.private || privateLocalOn()) && OFFSERVER_TOOL(call.name));
  st.prep = mayPrepare && tool ? await prepareCall(tool, call.arguments, env.signal, env.conv.id, Boolean(env.opts.replay)) : undefined;
  readmit(env, st);
  if (st.prep?.summary) st.summary = env.app.redactor.redact(st.prep.summary);
  st.prepDetail = st.prep?.detail ? (env.app.redactor.redactValue(st.prep.detail) as ApprovalDetail) : undefined;
  st.prepComputer = st.prep?.computer ? (env.app.redactor.redactValue(st.prep.computer) as import('./tools/types.ts').ComputerApproval) : undefined;
  st.prepSkill = st.prep?.skill ? (env.app.redactor.redactValue(st.prep.skill) as import('./tools/types.ts').SkillCard) : undefined;
}

/** Step 3: taint and safety: whether the call runs on its own, asks, or is refused. Each rule can only add an ask, never skip one, except the owner's standing OKs. */
function decidePermission(env: ToolCallEnv, st: CallState): void {
  const { call, tool, prep, set } = st;
  // Phase 73: a few commands always ask first, even when the owner lets the tool run on its own.
  // Phase 96: the owner's standing OK for exactly this call (a skill's scripts he lets run on, or
  // "Allow for this task") skips the card; never for other apps, and never past 'never'.
  const permission0 = set === 'auto' && (tool?.asksFirst?.(call.arguments) || prep?.ask) ? 'ask' : set === 'ask' && prep?.auto && !env.opts.externalApp && !env.external ? 'auto' : set;
  // Phase 100: for an outside request, everything but the read-only tools its policy lets run asks
  // the owner (or is refused when its approvals are 'deny'); *Always allowed* never applies.
  const permission1 = env.opts.outside && permission0 !== 'never' && !(permission0 === 'auto' && env.opts.outside.auto?.includes(call.name)) ? (env.opts.outside.approvals === 'deny' ? 'never' : 'ask') : permission0;
  const permission2 = env.peerAnswered && permission1 === 'auto' && !READ_AFTER_PEER.has(call.name) ? 'ask' : permission1;
  // Phase 117 part B (§5.10): a turn that carries someone else's forwarded text: nothing runs on its own.
  const untrustedAsk = Boolean(env.opts.untrusted) && permission2 === 'auto';
  // Phase 119 (RECALL §4.4 path 3): in a turn where a reminder came up, a call sending text that
  // holds it to someone else asks first (it can only add an ask, never skip one).
  const mentionHeld = permission2 === 'auto' ? outgoingHolds(env.mentionHits, call.name, call.arguments) : undefined;
  if (mentionHeld) st.summary = `${personalize(`This mentions your reminder: \"${mentionHeld.reminder.text}\". Send it anyway?`, identityOf(env.app.persona))} ${st.summary}`;
  // X0 (src/taint.ts): while other people's words are in play, an address nobody wrote out asks first
  // (a made-up address could carry private text away); refused when nobody can be asked.
  const outUrl = env.outsideWords && permission2 === 'auto' ? outboundUrl(call.name, call.arguments) : undefined;
  const unseenOut = outUrl !== undefined && !env.approvedHosts.has(hostOfUrl(outUrl)) && !urlSeen(outUrl, env.webTurn.known, [env.text, ...env.store.messages(env.conv.id).filter((m) => m.role === 'user').slice(-30).map((m) => m.content), ...env.priorReceipts.map((r) => r.output), ...env.turnOutputs]);
  st.outUrl = outUrl;
  st.unseenOut = unseenOut;
  if (unseenOut) st.summary = `${personalize(unseenAddressLine(outUrl!), identityOf(env.app.persona))} ${st.summary}`;
  const permission3a = unseenOut && env.opts.outside?.approvals === 'deny' ? 'never' : untrustedAsk || mentionHeld || unseenOut ? 'ask' : permission2;
  // W0.7 (src/always-allow.ts): Always allow everything: the person's own requests run without a card
  // (never another app's, an outside request's, forwarded text's or a linked server's; never past 'never').
  st.allowAll = !env.opts.outside && !env.opts.externalApp && !env.external && !env.opts.untrusted && !env.peerAnswered && !env.conv.partner && !env.opts.group && !env.outsideWords && alwaysAllowOn(env.app);
  st.allowAllSkipped = st.allowAll && permission3a === 'ask';
  const permission3 = st.allowAllSkipped ? 'auto' : permission3a;
  // Phase 118 (PERSIST §5.4): in a loop tick nobody is watching: what would ask is refused (unless allowed once ahead).
  // The sandbox gate's card counts as an ask too (a risky command would wait for a card nobody sees).
  const gateWouldAsk = Boolean(!st.admissionFailure && env.opts.persist?.unattended && tool && permission3 === 'auto' && env.app.sandboxGate && env.conv.mode === 'coding' && !env.opts.group && !env.conv.partner && !env.opts.editor && env.app.sandboxGate.plan({ tool: call.name, args: call.arguments, coding: true, permission: 'auto', workspaceDir: env.wsDir, network: env.sandbox.network }));
  st.unattendedKey = env.opts.persist?.unattended && (permission3 === 'ask' || gateWouldAsk) && tool ? env.guard.keyOf(call.name, call.arguments) : undefined;
  st.allowedAhead = Boolean(st.unattendedKey && env.opts.persist?.allowOnce?.includes(st.unattendedKey));
  st.unattendedNo = Boolean(st.unattendedKey) && !st.allowedAhead;
  st.permission = st.allowedAhead ? 'auto' : permission3;
  st.allowed = st.permission === 'auto';
}

/** Step 4: a call that never gets as far as a card (unknown, cut off, not offered, unattended, blocked, private, off). True when it ended here. */
function* refuseEarly(env: ToolCallEnv, st: CallState): Generator<ChatEvent, boolean> {
  const { call, tool, guardHit } = st;
  if (st.admissionFailure) {
    st.status = 'denied';
    st.output = st.admissionFailure.message;
  } else if (!tool) {
    st.status = 'error';
    st.output = st.aliasHint || `Unknown tool "${call.name}".`;
  } else if (st.cutOff !== undefined) {
    st.status = 'error';
    st.output = cutOffLine(call.name, st.cutOff, env.stopReason === 'length');
  } else if (env.conv.partner || !env.tools.some((t) => t.spec.name === call.name) || (tool.isAvailable && !tool.isAvailable())) {
    // Only the tools offered this turn may run (partner chats have none), whatever the model says.
    st.status = 'denied';
    st.output = `The ${call.name} tool isn't available here.`;
  } else if (st.unattendedNo) {
    st.status = 'denied';
    st.output = env.opts.persist!.unattended!;
    yield { type: 'unattended', id: call.id, name: call.name, summary: st.summary, key: st.unattendedKey! };
  } else if (guardHit) {
    // Blocked for the rest of the turn: it never runs and no card is shown.
    st.status = 'denied';
    st.output = blockedOutput(guardHit, env.ownerWord);
    const paused = env.guard.triedBlocked();
    yield { type: 'loop_guard', id: call.id, name: call.name, kind: guardHit.kind, quote: env.app.redactor.redact(guardHit.quote), count: guardHit.count, ...(paused ? { paused: true } : {}) };
    if (env.guard.blockedTries === 1 || (guardHit.kind === 'declined' && !env.guardNotes.includes(LOOP_NOTE))) env.guardNotes.push(LOOP_NOTE);
    if (paused && env.tools.length) {
      env.toolsBeforePause = env.tools;
      env.tools = [];
      env.guardNotes.push(toolsPausedNote(env.ownerWord));
    }
  } else if (env.conv.private && OFFSERVER_TOOL(call.name)) {
    st.status = 'denied';
    st.output = 'This is a private conversation: tools that reach outside the server are off.';
  } else if (privateLocalOn() && OFFSERVER_TOOL(call.name)) {
    st.status = 'denied';
    st.output = 'Private local mode is on ("Nothing leaves this computer"): tools that reach outside this computer are paused.';
  } else if (st.permission === 'never') {
    st.status = 'denied';
    st.output = `The owner has disabled the ${call.name} tool.`;
  } else if (st.prep?.refuse !== undefined) {
    // The count-first step found nothing to do (or can't do it): nothing was asked or changed.
    st.status = 'error';
    st.output = st.prep.refuse;
  } else return false;
  return true;
}

/** What the steps before the run found that the later ones need. */
interface Asked {
  readonly gate: BeforeToolResult['sandbox'];
  readonly firstCard: boolean;
  readonly pluginDeny: Awaited<ReturnType<PluginTurn['beforeTool']>>['deny'];
  readonly stopFor: BeforeToolResult['stopFor'];
}

/** Step 5: the approval, the sandbox try and the run; a policy change on the way (ToolAdmissionError) refuses the call. 'end' when the turn is over. */
async function* approveAndRun(env: ToolCallEnv, st: CallState): AsyncGenerator<ChatEvent, 'end' | undefined> {
  try {
    const asked = yield* askBeforeRun(env, st);
    yield* tryInSandbox(env, st, asked);
    if (!settledWithoutRun(env, st, asked)) return yield* runTool(env, st);
  } catch (err) {
    if (!(err instanceof ToolAdmissionError)) throw err;
    if (st.tried) { discardSandbox(st.tried); st.sbDecision = 'cancelled'; }
    st.status = 'denied';
    st.approval = st.explicitlyApproved ? 'denied' : 'refused';
    st.output = err.message;
  }
  return undefined;
}

/** Step 5a: the before-tool hooks (plan check, sandbox plan, advisory, ship gate), the plugins, spend limits, and the first card. */
async function* askBeforeRun(env: ToolCallEnv, st: CallState): AsyncGenerator<ChatEvent, Asked> {
  const { call } = st;
  admit(env, st);
  // Phase 78 seam 2: before the tool runs (the Phase 77 plan check is the first hook).
  st.approval = 'auto';
  const pre = await env.hooks.beforeTool({ step: env.step, call, summary: st.summary, args: st.shownArgs, permission: st.permission === 'ask' ? 'ask' : 'auto', messageId: env.saved.id });
  admit(env, st);
  for (const ev of pre.events ?? []) yield ev;
  admit(env, st);
  // Phase 98: then the plugins (after Sara's own hooks): they may stop the step or make an
  // automatic one ask, never let through what Sara would stop. A turn the budget stopped never gets here.
  const pp = env.pluginTurn ? await env.pluginTurn.beforeTool({ id: call.id, name: call.name, args: st.shownArgs, permission: st.permission === 'ask' ? 'ask' : 'auto' }) : undefined;
  for (const ev of pp?.events ?? []) {
    env.pluginSteps.push(ev);
    yield ev;
  }
  admit(env, st);
  const pluginDeny = pp?.deny;
  const pluginAsk = pp?.ask;
  if (pluginDeny) {
    st.allowed = false;
    st.approval = 'refused';
  }
  // C8: a paid call past a spend limit stops; the owner may allow this one call on its card
  // (never past the admin's hard cap, and never where nobody can answer a card).
  const spendStop = st.price && !pluginDeny ? spendCheck(spendSettings(env.app.settings.get()), spentNow(env.app.usage, env.app.now(), env.app.settings.get().timeZone, call.name), st.price, call.name, toolSpendCap(policy().get().pins.spendCap, env.app.member?.id)) : undefined;
  if (spendStop && (spendStop.hard || env.opts.persist?.unattended || env.opts.outside || env.opts.externalApp || env.external)) {
    st.allowed = false;
    st.approval = 'refused';
    st.spendNote = stoppedOutput(spendStop, env.app.settings.get());
  }
  const spendAsk = spendStop && !st.spendNote ? spendStop : undefined;
  const stopFor = pre.stopFor;
  const gate = pre.sandbox;
  // Phase 81: a known-vulnerable install stops first (an explicit override goes on).
  st.advisoryStop = pre.advisory;
  // Phase 86: the ship gate's card (Red-team first / Ship / Don't).
  const redteamCard = pre.redteam?.ask ? pre.redteam : undefined;
  // Phase 80: with an isolated sandbox try, the try's card is the approval; without isolation
  // (Windows copy mode) a tool that asks first still asks before the try.
  // W0.7: with Always allow everything the plan check, advisory, ship gate and plugin cards don't stop it either (spend limits still do).
  const firstCard = !pluginDeny && !st.spendNote && (Boolean(spendAsk) || (!st.allowAll && (Boolean(stopFor) || Boolean(st.advisoryStop) || Boolean(redteamCard) || Boolean(pluginAsk))) || (st.permission === 'ask' && (!gate || gate.askFirst)));
  if (firstCard) yield* firstApproval(env, st, { spendAsk, stopFor, gate, redteamCard, pluginAsk });
  else if (gate && !pluginDeny) st.allowed = true;
  return { gate, firstCard, pluginDeny, stopFor };
}

/** What the first card shows besides the call itself. */
interface FirstCard {
  readonly spendAsk: ReturnType<typeof spendCheck>;
  readonly stopFor: BeforeToolResult['stopFor'];
  readonly gate: BeforeToolResult['sandbox'];
  readonly redteamCard: BeforeToolResult['redteam'];
  readonly pluginAsk: Awaited<ReturnType<PluginTurn['beforeTool']>>['ask'];
}

/** Step 5b: the approval card and what the owner's answer means (Always allow, red-team first, the advisory, the contradiction notes). */
async function* firstApproval(env: ToolCallEnv, st: CallState, ask: FirstCard): AsyncGenerator<ChatEvent, void> {
  const { call, tool, prep } = st;
  const { spendAsk, stopFor, gate, redteamCard, pluginAsk } = ask;
  const { id, decision } = env.askCard();
  const stops = (env.turnContradictions.get(call.id) ?? []).filter((c) => c.act === 'stop');
  // E7 (A1): "Always allow this tool" only on a plain ask in the owner's own app (the tool's own setting is Ask).
  const alwaysOk = st.set === 'ask' && st.permission === 'ask' && !spendAsk && !stopFor && !st.advisoryStop && !redteamCard && !pluginAsk && !gate && !st.prepComputer && !st.prepSkill && !prep?.ask && !tool?.asksFirst?.(call.arguments) && !env.opts.untrusted && !env.opts.outside && !env.opts.externalApp && !env.external && !env.conv.partner && !env.app.member && !env.app.demo && !env.app.offRecord && policy().alwaysAllowOn;
  yield { type: 'approval', approvalId: id, id: call.id, name: call.name, summary: st.summary, args: st.shownArgs, ...(alwaysOk ? { alwaysOk: true } : {}), ...(st.prepDetail ? { detail: st.prepDetail } : {}), ...(st.prepComputer ? { computer: st.prepComputer } : {}), ...(st.prepSkill ? { skill: st.prepSkill } : {}), ...(stopFor ? { contradiction: cardOf(stopFor, stops.filter((c) => c !== stopFor)) } : {}), ...(gate ? { sandboxFirst: { label: gate.isolation.label, isolated: gate.isolation.isolated } } : {}), ...(st.advisoryStop ? { advisory: st.advisoryStop } : {}), ...(redteamCard ? { redteam: redteamCard } : {}), ...(pluginAsk ? { plugin: { name: pluginAsk.name, reason: pluginAsk.reason } } : {}), ...(env.opts.untrusted ? { untrusted: true } : {}), ...(st.price ? { price: st.price } : {}), ...(spendAsk ? { spend: { message: trOwner(spendAsk.message, env.app.settings.get(), spendAsk.params), limit: spendAsk.limit } } : {}) };
  st.allowed = await decision;
  st.explicitlyApproved = st.allowed;
  st.timedOut = !st.allowed && !env.signal.aborted && env.app.approvals.timedOut(id);
  st.approval = st.allowed ? 'allowed' : st.timedOut ? 'timeout' : 'denied';
  const how = env.app.approvals.takeHow(id);
  admit(env, st);
  // EC4: one audit row per decided card (the tool, the answer, where; the summary only as redacted content).
  audit({ action: 'approval.decided', target: call.name, role: env.app.member ? 'member' : 'owner', who: env.app.member ? 'member' : 'owner', channel: env.conv.channel || 'web', outcome: st.allowed ? 'ok' : env.signal.aborted ? 'failed' : 'refused', ...(how ? { keys: [how] } : {}), content: st.summary });
  if (how === 'tool' && st.allowed && alwaysOk && !env.signal.aborted) env.app.settings.update({ toolPermissions: { ...(env.app.settings.get().toolPermissions ?? {}), [call.name]: 'auto' } });
  // Phase 88: "Allow for this task" / "Always on this site" on a computer-use card.
  if (!env.signal.aborted) prep?.answered?.(st.allowed, how);
  if (redteamCard && how === 'redteam' && !env.signal.aborted) {
    // "Red-team first": the action does not run; a red-team run of this project starts.
    st.allowed = false;
    try {
      const r = env.app.redteam!.start({ workspace: env.conv.workspace, wsDir: env.wsDir, conversationId: env.conv.id, reason: 'ship', private: Boolean(env.conv.private) });
      st.redteamNote = `The owner chose to red-team this first (red-team run #${r.id} started). Do not push, open a PR or publish now; wait for its report, then ask again.`;
      yield { type: 'redteam', id: call.id, runId: r.id, workspace: env.conv.workspace };
    } catch (err) {
      st.redteamNote = `The owner chose to red-team this first, but it could not start: ${(err as Error).message}. Do not push now.`;
    }
  }
  if (st.advisoryStop && !env.signal.aborted) {
    // Phase 81: the owner's answer on the "Known vulnerability" card, kept as findings.
    st.advisoryAnswer = st.allowed ? 'override' : 'deny';
    try {
      env.app.security?.recordInstall(st.advisoryStop, st.advisoryAnswer, { conversationId: env.conv.id, workspace: env.conv.workspace, runId: env.rec.on ? env.rec.id : null, step: env.step });
    } catch (err) {
      console.warn(`findings: ${(err as Error).message}`);
    }
    yield { type: 'advisory', id: call.id, state: st.allowed ? 'override' : 'declined', packages: st.advisoryStop.packages.map((p) => `${p.name} ${p.version}`) };
  }
  if (stopFor) {
    // The owner's answer is kept on the finding (every note on the card): an explicit
    // override, a no, or \"update the note\". An override counts as a use of the note.
    for (const c of stops) {
      c.answer = st.allowed ? 'override' : how === 'update' ? 'update' : 'deny';
      c.status = st.allowed ? 'overridden' : how === 'update' ? 'update' : 'declined';
    }
    if (st.allowed && env.app.memory) env.app.memory.markUsed(stops.map((c) => c.memoryId), localDate(env.now.toISOString(), env.s.timeZone));
    env.store.updateMessageMeta(env.saved.id, { contradictions: [...env.turnContradictions.values()].flat() });
    for (const c of stops) yield { type: 'contradiction', id: call.id, item: c };
  }
  if (st.allowed && !gate) yield { type: 'tool_running', id: call.id, name: call.name, summary: st.summary };
}

/** Step 5c (Phase 80): the try in a throwaway copy, then Apply / Discard / Run for real; the plain card when no try was possible. */
async function* tryInSandbox(env: ToolCallEnv, st: CallState, asked: Asked): AsyncGenerator<ChatEvent, void> {
  const { gate, firstCard } = asked;
  if (!st.allowed || !gate) return;
  const { call } = st;
  yield { type: 'sandbox_running', id: call.id, label: gate.isolation.label, isolated: gate.isolation.isolated };
  try {
    admit(env, st);
    st.tried = await gate.run(env.signal);
    st.sbRisk = gate.risk;
    admit(env, st);
  } catch (err) {
    if (err instanceof ToolAdmissionError) throw err;
    // The try itself failed (not the command): nothing ran; the normal approval decides.
    console.warn(`sandbox try: ${(err as Error).message}`);
  }
  const tried = st.tried;
  if (tried) {
    const verdict = st.allowAll ? ({ act: 'allow' } as const) : gateVerdict(tried, st.permission === 'ask' && !firstCard ? 'ask' : 'auto');
    if (env.signal.aborted) {
      discardSandbox(tried);
      st.sbDecision = 'cancelled';
      st.allowed = false;
    } else if (verdict.act === 'allow') {
      st.sbDecision = 'auto-applied';
    } else {
      const { id, decision } = env.askCard();
      const waitFrom = Date.now();
      yield { type: 'approval', approvalId: id, id: call.id, name: call.name, summary: st.summary, args: st.shownArgs, sandbox: sandboxCard(tried, gate.risk) };
      const ok = await decision;
      st.explicitlyApproved = ok;
      env.meter?.waited(Date.now() - waitFrom);
      const how = env.app.approvals.takeHow(id);
      st.timedOut = !ok && !env.signal.aborted && env.app.approvals.timedOut(id);
      st.approval = ok ? 'allowed' : st.timedOut ? 'timeout' : 'denied';
      admit(env, st);
      if (!ok) {
        discardSandbox(tried);
        st.sbDecision = env.signal.aborted ? 'cancelled' : 'discarded';
        st.allowed = false;
      } else if (how === 'real') {
        // Run for real: the owner's explicit choice on the card; the copy goes.
        discardSandbox(tried);
        st.sbDecision = 'ran';
        yield { type: 'tool_running', id: call.id, name: call.name, summary: st.summary };
      } else st.sbDecision = 'applied';
    }
    if (st.sbDecision === 'applied' || st.sbDecision === 'auto-applied') {
      try {
        admit(env, st);
        st.applied = await applySandbox(tried, () => admit(env, st));
      } catch (err) {
        if (err instanceof ToolAdmissionError) throw err;
        st.status = 'error';
        st.sbDecision = 'cancelled';
        st.sbError = `Error: ${(err as Error).message}`;
      }
    }
  } else if (st.permission === 'ask' && !firstCard) {
    // No try was possible: fall back to the plain approval.
    const { id, decision } = env.askCard();
    yield { type: 'approval', approvalId: id, id: call.id, name: call.name, summary: st.summary, args: st.shownArgs, ...(st.prepDetail ? { detail: st.prepDetail } : {}), ...(st.prepSkill ? { skill: st.prepSkill } : {}) };
    st.allowed = await decision;
    st.explicitlyApproved = st.allowed;
    st.timedOut = !st.allowed && !env.signal.aborted && env.app.approvals.timedOut(id);
    st.approval = st.allowed ? 'allowed' : st.timedOut ? 'timeout' : 'denied';
    env.app.approvals.takeHow(id);
    admit(env, st);
    if (st.allowed) yield { type: 'tool_running', id: call.id, name: call.name, summary: st.summary };
  }
}

/** Step 5d: the sandbox's outcome, or the no: the command never ran in the workspace. True when the call ended here. */
function settledWithoutRun(env: ToolCallEnv, st: CallState, asked: Asked): boolean {
  const { pluginDeny, stopFor } = asked;
  if (st.sbError) {
    st.output = st.sbError;
  } else if (st.tried && st.sbDecision && st.sbDecision !== 'ran') {
    // Applied (only the diff), discarded or cancelled: the command never ran in the workspace.
    if (st.sbDecision !== 'applied' && st.sbDecision !== 'auto-applied') st.status = 'denied';
    st.output = sandboxOutput(st.tried, st.sbDecision, st.applied);
    if (st.timedOut) st.output = `${NOT_IN_TIME}\n${st.output}`;
  } else if (!st.allowed) {
    st.status = 'denied';
    st.output = env.signal.aborted ? 'Cancelled.' : st.timedOut ? NOT_IN_TIME : st.spendNote ? st.spendNote : pluginDeny ? `Stopped by the plugin ${pluginDeny.name}: ${pluginDeny.reason}` : st.redteamNote ? st.redteamNote : stopFor ? declinedOutput(stopFor, env.ownerWord) : st.advisoryStop ? declinedInstallOutput(st.advisoryStop) : 'The owner declined this action.';
  } else return false;
  return true;
}

/** Step 6: the run itself: the snapshot, the before-commit hook, interrupt and stop signals, the editor or the tool. 'end' when the turn is over. */
async function* runTool(env: ToolCallEnv, st: CallState): AsyncGenerator<ChatEvent, 'end' | undefined> {
  const { call } = st;
  const tool = st.tool!; // refuseEarly ended every call without a tool
  admit(env, st);
  // G15: on another machine a snapshot is the only way back, so coding chats there get one too.
  const elsewhere = hostLabel(env.wsDir);
  if ((SNAPSHOT_TOOLS.has(call.name) || lspWrites(call.name, call.arguments)) && (env.conv.mode !== 'coding' || elsewhere) && !env.opts.replay) {
    try {
      st.snapshotId = elsewhere ? (await env.app.snapshots.takeAny(env.conv.workspace, env.wsDir, st.summary, env.conv.id, env.signal)).id : env.app.snapshots.take(env.conv.workspace, env.wsDir, st.summary, env.conv.id).id;
    } catch (err) {
      st.snapshotNote = `\n[workspace snapshot skipped: ${(err as Error).message}]`;
    }
  }
  admit(env, st);
  st.ranTool = true;
  // G18: "Before each commit run …" first, through the same path as her own commands; a failure stops the commit.
  const preCommit = env.projectHooks && call.name === 'git_commit' ? yield* env.projectHooks.beforeCommit(call, (c) => runToolCall(env, c, -1, call.id)) : undefined;
  if (preCommit === 'end') return 'end';
  env.checks?.before(call.name, call.arguments);
  if (!env.opts.replay) st.tlBefore = timelineBefore(env.app, call.name, call.arguments);
  // Interrupt now: a read-only call may be cancelled; a command may be stopped by the owner
  // (its own cancel); anything else that changes things always finishes.
  const cutOk = interruptible(call.name, tool);
  env.stopCmd = !cutOk && tool.runsCommands ? new AbortController() : undefined;
  if (env.steerable && !st.parent) env.app.pending?.setPhase(env.conv.id, { kind: 'tool', tool: call.name, summary: st.summary, stoppable: Boolean(env.stopCmd) });
  const toolSignal = cutOk ? AbortSignal.any([env.signal, env.cut.signal]) : env.stopCmd ? AbortSignal.any([env.signal, env.stopCmd.signal]) : env.signal;
  try {
    // EC14: in an editor turn her file and command tools run in the editor, after the checks above.
    const editorAsk = call.name !== RUN_CODE && env.opts.editor && EDITOR_TOOLS.has(call.name) ? editorCalls.open(env.conv.id, env.signal) : undefined;
    if (editorAsk) yield { type: 'editor_call', callId: editorAsk.id, id: call.id, name: call.name, summary: st.summary, args: call.arguments, approved: st.explicitlyApproved };
    if (preCommit?.fail) throw new ToolError(preCommit.fail);
    if (call.name === RUN_CODE && !st.parent) {
      // EC21: the script's calls come back through oneCall (the same path as hers).
      const r = yield* env.codeCall(call);
      if (r === 'end') return 'end';
      st.output = r.output;
      st.codeInner = r.inner;
      if (!r.ok) st.status = 'error';
    } else st.output = editorAsk ? await editorAsk.result : yield* withProgress(call.id, call.name, (progress) => tool.run(call.arguments, { ...toolContext(env, st, toolSignal), progress }));
    if (preCommit?.note) st.output = `${preCommit.note}\n${st.output}`;
    if (st.tried && st.sbDecision === 'ran') st.output = `[tried in a sandbox copy first: ${changesLine(st.tried.changes)}; the owner chose to run it for real]\n${st.output}`;
  } catch (err) {
    st.status = 'error';
    st.output = err instanceof ToolError ? `Error: ${SESSION_TOOLS.has(call.name) || (call.name === SCENE_CANON_TOOL && err.message === en('Shared scene canon is unavailable in this context.')) ? trOwner(err.message, env.app.settings.get()) : err.message}` : `Error: ${(err as Error).message}`;
  }
  if (!env.signal.aborted && cutOk && env.cut.signal.aborted && st.status === 'error') {
    st.output = `Stopped before it finished: ${env.ownerWord} sent a new message. Nothing was changed.`;
    st.cutShort = true;
  }
  if (!env.signal.aborted && env.stopCmd?.signal.aborted) {
    st.status = 'error';
    st.output = `${env.ownerWord === 'the owner' ? 'The owner' : env.ownerWord} stopped this command before it finished.\n${st.output}`;
    st.cutShort = true;
  }
  env.stopCmd = undefined;
  return undefined;
}

/** Step 6a: what a tool gets to work with (its folder, signal, attachments, pictures, sessions, scene canon). Each effect is admitted again where it happens. */
function toolContext(env: ToolCallEnv, st: CallState, toolSignal: AbortSignal): ToolContext {
  const tool = st.tool!;
  const { sessionContinuity, sceneCanon } = st;
  return {
    workspaceDir: env.wsDir,
    signal: toolSignal,
    sandbox: env.sandbox,
    conversationId: env.conv.id,
    companionName: env.app.persona.name,
    // T208 D item 28: the project's secrets go into the environment of her commands, read when one runs.
    commandEnv: () => commandEnvFor(env.app, env.conv),
    webTurn: env.webTurn,
    outsideWords: env.outsideWords,
    attachImage: (id) => { env.attachedThisTurn++; env.pendingImages.push(id); st.newImages.push(id); },
    ...(env.app.uploads ? { saveImage: (b: Buffer) => env.app.uploads!.saveBytes(b).id } : {}),
    attachFile: (f) => {
      env.attachedThisTurn++;
      env.pendingFiles.push(f);
      st.newFiles.push(f);
    },
    // Phase 49: screenshots she can look at, and the proof strip for the owner.
    showModel: (id) => st.shown.push(id),
    attachProof: (id) => {
      env.pendingProof.push(id);
      st.newProof.push(id);
    },
    canSee: env.seesShots(env.provider, env.model),
    ...(env.describeImage ? { describeImage: env.describeImage } : {}),
    webAllowed: !env.conv.private && !privateLocalOn() && env.app.tools.permission('web_fetch', env.app.settings.get().toolPermissions) !== 'never',
    // Phase 87: pictures of the owner's screen may need a model on their own hardware.
    modelLocal: env.provider.config.local === true && !isCloudModelName(env.model),
    ...(env.screenModel ? { screenModel: env.screenModel } : {}),
    recordThumb: (img) => {
      const sha = env.rec.thumb(img.data, img.mime, env.step);
      if (sha) st.thumbs.push(sha);
    },
    ...(env.rec.on ? { runId: env.rec.id } : {}),
    attachCard: (c) => {
      if (tool.source?.startsWith('Plugin: ')) st.pluginCard = c;
    },
    // C3: only in the owner's own web conversations (not groups, partners or other apps).
    ...(!env.opts.group && !env.conv.partner && !env.opts.outside && !env.opts.externalApp ? { attachAppCard: (c: import('./tools/mcp.ts').McpAppCard) => {
      if (tool.source?.startsWith('MCP: ')) st.appCard = c;
    } } : {}),
    ...(env.turnTools.lean ? { lean: { find: (a: Record<string, unknown>) => { env.currentScope(); env.narrowSessionTools(); return env.turnTools.find(a, env.ownerWord); } } } : {}),
    ...(env.sessionCurrent && sessionContinuity ? { sessionContinuity: {
      context: async (args: { action: 'list' } | { action: 'read'; conversationId: string; before?: number }) => {
        admit(env, st);
        try { return JSON.stringify(args.action === 'list' ? sessionContinuity.list() : sessionContinuity.read(args.conversationId, args.before)); }
        catch (err) { throw new ToolError(trOwner((err as Error).message, env.app.settings.get())); }
      },
      handoff: async (args: { targetId: string; text: string; expectedId: number }) => {
        admit(env, st);
        try { const receipt = sessionContinuity.handoff(args); return JSON.stringify({ ...receipt, meaning: trOwner(receipt.meaning, env.app.settings.get()) }); }
        catch (err) { throw new ToolError(trOwner((err as Error).message, env.app.settings.get())); }
      },
    } } : {}),
    ...(sceneCanon ? { sceneCanon: (() => {
      // Re-admitted at the effect; the source is this step's saved row, never a model argument.
      const effect = (work: () => string): Promise<string> => {
        admit(env, st);
        if (!env.sceneCanonCurrent()) throw new ToolError(en('Shared scene canon is unavailable in this context.'));
        try { return Promise.resolve(work()); }
        catch (err) { throw err instanceof SceneError ? new ToolError(err.message) : err; }
      };
      return {
        read: () => effect(() => sceneCanon.read()),
        set: (a: { key: string; text: string; expectedRevision: number }) => effect(() => sceneCanon.set(a, env.saved.id)),
        retire: (a: { key: string; expectedRevision: number }) => effect(() => sceneCanon.retire(a)),
      };
    })() } : {}),
  };
}

/** Step 7: logging: how long it took, the debug line, and a paid call on the usage ledger. */
function logCall(env: ToolCallEnv, st: CallState): void {
  const { call } = st;
  st.ms = Date.now() - st.started;
  debugLine(env.app.log, () => `turn ${env.conv.id.slice(0, 8)}: tool ${call.name} ${st.status}${st.ranTool ? '' : ' (did not run)'} in ${st.ms} ms, result ${st.output.length} characters`);
  // C8: a paid call that ran goes on the usage ledger (null = its price is unknown).
  if (st.price && st.ranTool && st.status === 'ok') env.app.usage?.recordTool(call.name, st.price.usd, { conversationId: env.conv.id, ...(env.rec.on ? { runId: env.rec.id } : {}) });
}

/** Step 8: after a write: the code map, the project's after-edit command, the checks, and docs first. 'end' when the turn is over. */
async function* checkAfterRun(env: ToolCallEnv, st: CallState): AsyncGenerator<ChatEvent, 'end' | undefined> {
  const { call } = st;
  try { env.currentScope(); } catch (err) {
    if (!(err instanceof ToolAdmissionError)) throw err;
    st.scopeValid = false;
  }
  // Phase 50: files may have changed: the code map looks again (in the background).
  if (st.scopeValid && st.status !== 'denied' && CHANGES_FILES(call.name) && !env.opts.replay) env.app.codemap?.touch(env.wsDir);
  // G18: "After each edit run …": once for this edit call, before the checks (they see a formatter's change).
  if (env.projectHooks && st.ranTool && st.status === 'ok' && st.scopeValid && !env.signal.aborted) {
    const hooked = yield* env.projectHooks.afterEdit(call, env.wsDir, (c) => runToolCall(env, c, -1, call.id));
    if (hooked === 'end') return 'end';
    if (hooked) st.output = `${st.output}\n\n${hooked}`;
  }
  // Phase 120 (PRECISE §4.4, §4.6): after the step's last file-changing call, the project's own
  // checker; its block is part of this result (scrubbed and stored with it, so replays and the run
  // record see the same). A first edit in a project still at Ask gets the card instead.
  if (env.checks && !env.signal.aborted && st.scopeValid) {
    env.checks.after(call.name, call.arguments, st.ranTool ? st.status : 'denied');
    try {
      env.currentScope();
      st.checkBlock = await env.checks.stepEnd(st.callIdx === env.lastChangeIdx, env.signal);
    } catch (err) {
      console.warn(`checks: ${(err as Error).message}`);
    }
    for (const ev of env.checks.events.splice(0)) {
      if (ev.type === 'checks_card') st.checksCard = ev.card;
      yield ev;
    }
    if (st.checkBlock) st.output = `${st.output}\n\n${st.checkBlock}`;
  }
  // T141: the installed version and real signatures of the packages this write uses (no model call; capped).
  if (env.docsFirst && st.ranTool && st.status === 'ok' && st.scopeValid && !env.signal.aborted) {
    const facts = env.docsFirst.after(call.name, call.arguments, st.status);
    if (facts) st.output = `${st.output}\n\n${facts}`;
  }
  return undefined;
}

/** Step 9: result shaping: the hints she reads (schema, bot wall, argument errors), the lean tool record, the read-back, then the scrub. */
async function shapeResult(env: ToolCallEnv, st: CallState): Promise<void> {
  const { call, tool } = st;
  // Phase 123: a call to an eligible tool that wasn't offered: loaded from the next step on; a
  // failed one shows her the fields it takes.
  if (env.turnTools.lean && tool && !st.wasOffered && env.turnTools.isEligible(call.name) && st.status !== 'denied') {
    env.turnTools.load([call.name], 'used');
    if (st.status === 'error') st.output = `${st.output}\n${schemaHint(tool)}`;
  }
  // 3.1.2: a bot check read through a command or a browser tool: say so, so she moves on.
  if (st.ranTool && st.status === 'ok' && BOT_WALL_TOOLS.test(call.name) && looksLikeBotWall(st.output)) st.output = `${st.output}\n\n[${BOT_WALL_LINE}]`;
  // B2: an argument error with allowed values: say nothing ran and how to go on (last, so she reads it).
  if (st.status === 'error' && tool) { const hint = argErrorHint(tool, st.output); if (hint) st.output = `${st.output}\n${hint}`; }
  if (env.turnTools.lean && st.ranTool && call.name !== FIND_TOOLS) {
    const why = env.turnTools.offered.get(call.name);
    if (why && why !== 'core' && why !== 'safety' && why !== 'pinned') {
      try {
        writeLoad(env.store.db, env.conv.id, call.name, familyOf(tool!).id, 'used', env.userMsg.id, env.app.now().toISOString(), true);
      } catch {
        /* off the record */
      }
    }
  }
  env.writeLoads();
  // N1: did it work? A read-back after a tool that changed something (src/verify-action.ts).
  // T113: not for a call that ran in an editor or terminal (it reads its own write back there).
  if (st.ranTool && st.status === 'ok' && !env.signal.aborted && VERIFY_TOOLS.has(call.name) && !(env.opts.editor && EDITOR_TOOLS.has(call.name))) {
    const line = await verifyAction(call.name, call.arguments, st.output, verifyDeps(env.app, env.wsDir));
    if (line) st.output = `${st.output}\n${line}`;
  }
  // Scrub before it is stored, shown or sent back to the model.
  st.output = env.app.redactor.redact(st.output + st.snapshotNote);
}

/** Step 10 (Phase 116): what the loop guard learns from a call that really ran (never one Stop cancelled), or a no on its card. */
function teachGuard(env: ToolCallEnv, st: CallState): void {
  const { call } = st;
  if (st.ranTool && !env.signal.aborted && !st.cutShort && env.guard.record(call.name, call.arguments, st.status, st.output)) env.guardOut();
  else if (st.approval === 'denied' && !st.tried && !env.signal.aborted) env.guard.declined(call.name, call.arguments);
}

/** Step 11: the stored result: its card, the message, the timeline and audit rows, the receipt, the run record. 'end' when the conversation is gone. */
async function storeResult(env: ToolCallEnv, st: CallState) {
  const { call, guardHit } = st;
  const guardRec = guardHit ? { kind: guardHit.kind, key: guardHit.key, quote: env.app.redactor.redact(guardHit.quote) } : undefined;
  if (st.aliasNote) st.output = `${st.aliasNote}\n${st.output}`;
  const stored = clip(st.output, TOOL_RESULT_LIMIT);
  // Phase 75: a result card from the (scrubbed) result and arguments, kept with the message.
  const offer = call.name === 'web_fetch' && env.webTurn.takeOffer() ? { kind: 'research-offer' as const, question: clip(env.text.replace(/\s+/g, ' ').trim(), 300) } : undefined;
  const card = offer ?? cardFor({ name: call.name, args: st.shownArgs, status: st.status, output: st.output, ...(st.thumbs.length ? { thumb: st.thumbs.at(-1)! } : {}) }) ?? (st.status === 'ok' ? st.pluginCard ?? st.appCard : undefined);
  const flagged = env.turnContradictions.get(call.id);
  const sbRecord = st.tried && st.sbDecision && st.sbRisk ? sandboxRecord(st.tried, st.sbRisk, st.sbDecision, st.applied) : undefined;
  // Phase 96: a skill body she loaded is marked, so the history keeps it while the task runs.
  const loadedSkill = call.name === 'skill_use' && st.status === 'ok' ? /^<skill name="([^"]+)"/.exec(st.output)?.[1] : undefined;
  if (loadedSkill) env.turnSkills.add(loadedSkill);
  if (st.status !== 'denied' && WORKSPACE_TOOLS.test(call.name)) env.projectRefDue = true;
  // C13: starting or finishing a task worktree moves her tools for the rest of the turn.
  if (st.status === 'ok' && (call.name === 'worktree_start' || call.name === 'worktree_finish')) env.wsDir = env.worktreeFolder();
  if (!env.store.getConversation(env.conv.id)) return 'end' as const;
  const toolMsg = env.store.addMessage(env.conv.id, 'tool', stored, { toolCallId: call.id, name: call.name, args: st.shownArgs, summary: st.summary, status: st.status, ms: st.ms, ...(st.timedOut ? { timedOut: true } : {}), ...(loadedSkill ? { skill: loadedSkill } : {}), ...(st.snapshotId ? { snapshotId: st.snapshotId } : {}), ...(st.shown.length ? { images: st.shown } : {}), ...(card ? { card } : {}), ...(flagged?.length ? { contradiction: flagged[0] } : {}), ...(sbRecord ? { sandbox: sbRecord } : {}), ...(st.advisoryStop ? { advisory: { ...st.advisoryStop, ...(st.advisoryAnswer ? { answer: st.advisoryAnswer } : {}) } } : {}), ...(guardRec ? { guard: { kind: guardRec.kind, quote: guardRec.quote } } : {}), ...(st.checksCard ? { checksCard: st.checksCard } : {}), ...(st.checkBlock ? { checked: true } : {}), ...(st.codeInner ? { inner: st.codeInner } : {}), ...(st.parent ? { codeOf: st.parent } : {}) });
  // V5.1: what she changed goes on the action timeline (src/timeline.ts), with its undo when one exists.
  // W0.7: one audit row per call that skipped its card because Always allow everything is on.
  if (st.ranTool && st.allowAllSkipped) noteAlwaysAllowed(env.app, call.name, st.summary, env.conv.channel || 'web');
  if (st.ranTool && st.status === 'ok' && !env.opts.replay) noteAction(env.app, { name: call.name, args: call.arguments, output: st.output, summary: st.summary, conversationId: env.conv.id, workspace: env.conv.workspace, ...(st.snapshotId ? { snapshotId: st.snapshotId } : {}), before: st.tlBefore, why: { cause: env.turnCause, rule: ruleOf({ approved: st.explicitlyApproved, allowAll: st.allowAllSkipped, ahead: st.allowedAhead, task: Boolean(st.prep?.auto) && st.set === 'ask', set: st.set, ownerSet: env.app.settings.get().toolPermissions?.[call.name] === 'auto' }) } });
  env.receipts.push({ name: call.name, status: st.status, args: call.arguments, output: st.output });
  if (st.checkBlock && env.rec.on) env.rec.tool({ id: `${call.id}-diagnostics`, name: 'diagnostics', summary: 'Checked her edits', args: { files: [...(env.checks?.touched ?? [])] }, status: 'ok', output: env.app.redactor.redact(st.checkBlock), ms: 0, messageId: toolMsg.id });
  // Phase 78 seam 3: the call is done (the recorder keeps the scrubbed result).
  await env.hooks.afterTool({ step: env.step, call, summary: st.summary, args: st.shownArgs, status: st.status, output: st.output, ms: st.ms, approval: st.approval, messageId: toolMsg.id, ...(st.snapshotId ? { snapshotId: st.snapshotId } : {}), ...(flagged?.length ? { contradictions: flagged } : {}), ...(sbRecord ? { sandbox: sbRecord } : {}), ...(st.thumbs.length ? { thumbs: st.thumbs } : {}), ...(guardRec ? { guard: guardRec } : {}) });
  return { messageId: toolMsg.id, card, sbRecord };
}

/** What storeResult kept that the step's events show. */
type Stored = Exclude<Awaited<ReturnType<typeof storeResult>>, 'end'>;

/** Step 12: the plugins' after-tool cards, the sandbox record, what the turn now trusts less, the result event, attachments, and the stop. */
async function* reportResult(env: ToolCallEnv, st: CallState, stored: Stored): AsyncGenerator<ChatEvent, CallEnd> {
  const { call } = st;
  const { card, sbRecord } = stored;
  // Phase 98: tool.after (the scrubbed result; plugins may add a card under the step).
  if (env.pluginTurn) {
    const evs = await env.pluginTurn.afterTool({ id: call.id, name: call.name, status: st.status, output: st.output });
    const cards = evs.filter((e) => e.card).map((e) => e.card!);
    if (cards.length) env.store.updateMessageMeta(stored.messageId, { pluginCards: cards });
    for (const ev of evs) {
      if (!ev.card) env.pluginSteps.push(ev);
      yield ev;
    }
  }
  if (sbRecord) yield { type: 'sandbox', id: call.id, record: sbRecord };
  noteTrust(env, st);
  yield { type: 'tool_result', id: call.id, name: call.name, status: st.status, output: clip(st.output, UI_OUTPUT_LIMIT), ms: st.ms, ...(st.snapshotId ? { snapshotId: st.snapshotId } : {}), ...(card ? { card } : {}), ...(st.timedOut ? { timedOut: true } : {}) };
  try { env.currentScope(); } catch (err) {
    if (!(err instanceof ToolAdmissionError)) throw err;
    yield { type: 'error', message: env.signal.aborted ? 'Stopped.' : err.message };
    return 'end';
  }
  // T156: only this call's pictures (all of the reply's so far showed every earlier picture again).
  for (const img of st.newImages) yield { type: 'image', id: img };
  for (const img of st.newProof) yield { type: 'proof', id: img };
  for (const f of st.newFiles.splice(0)) yield { type: 'file', ...f };
  if (env.signal.aborted) {
    if (!st.parent) yield { type: 'error', message: 'Stopped.' };
    return 'end';
  }
  return { status: st.status, output: st.output, summary: st.summary, ms: st.ms };
}

/** Step 12a (taint, src/taint.ts): whose words are now in play after this result, and a site the person approved. */
function noteTrust(env: ToolCallEnv, st: CallState): void {
  const { call } = st;
  if (st.status === 'ok' && PEER_ANSWER_TOOLS.has(call.name)) env.peerAnswered = true;
  if (st.status === 'ok' && outsideWordsTool(call.name)) env.outsideWords = true;
  if (typeof st.output === 'string' && env.turnOutputs.length < 200) env.turnOutputs.push(st.output);
  // It ran, so the person approved it: that site is theirs to open for the rest of this reply.
  if (st.unseenOut && st.status === 'ok' && st.outUrl) env.approvedHosts.add(hostOfUrl(st.outUrl));
}


/**
 * EC21: a run_code script: it runs fenced; every call it makes goes through runToolCall (with the
 * script's call as `parent`) and its answer goes back. `names`: the tools offered to the model in this
 * step. Moved unchanged out of runTurnInner (C1).
 */
export async function* runCodeCall(env: ToolCallEnv, names: string[], call: ToolCall): AsyncGenerator<ChatEvent, 'end' | { ok: boolean; output: string; inner: CodeInner[] }> {
  const inner: CodeInner[] = [];
  const run = new CodeRun({ code: String(call.arguments.code ?? ''), lang: call.arguments.language === 'ts' ? 'ts' : 'js', tools: names, signal: env.signal, sandbox: env.sandbox });
  let n = 0;
  try {
    for (;;) {
      const st = await run.next();
      if (st.type === 'done') {
        // EC4: one row per script run (how many calls, the fence, why it stopped; never the code).
        audit({ action: 'code.run', target: RUN_CODE, role: env.app.member ? 'member' : 'owner', who: env.app.member ? 'member' : 'owner', channel: env.conv.channel || 'web', outcome: st.result.ok ? 'ok' : 'failed', keys: [`calls:${st.result.calls}`, `fence:${st.result.fence}`, ...(st.result.reason ? [`stopped:${st.result.reason}`] : [])] });
        return { ok: st.result.ok, output: codeOutput(st.result, inner), inner };
      }
      if (!names.includes(st.name)) {
        run.answer(st.id, { status: 'denied', output: `The ${st.name} tool isn't available to scripts here.` });
        continue;
      }
      n++;
      const r = yield* runToolCall(env, { id: `${call.id}~${n}`, name: st.name, arguments: st.args }, -1, call.id);
      if (r === 'end') return 'end';
      inner.push({ name: st.name, status: r.status, summary: r.summary, ms: r.ms });
      run.answer(st.id, { status: r.status, output: r.output });
    }
  } finally {
    run.cancel();
  }
}
