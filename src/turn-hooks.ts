/**
 * C1 (the turn function, to the end): the hooks a turn runs around its model calls and tool calls
 * (src/chat.ts TurnHooks), built once per turn. Moved out of runTurnInner unchanged.
 */
import { privateLocalOn } from './net-guard.ts';
import { gitAuthorName } from './identity.ts';
import { onThisComputer } from './private-local.ts';
import { type Provider } from './providers/types.ts';
import { isWorkChannel, isVoiceRoomChannel } from './safety.ts';
import { type Settings } from './settings.ts';
import { type MemoryVectors } from './embeddings.ts';
import { isCloudModelName } from './model-names.ts';
import { recallHooks, recallMode } from './triggers.ts';
import { type Conversation } from './store.ts';
import { type Receipt } from './receipts.ts';
import { sharedWithApps } from './recall.ts';
import { localDate, memorySettings } from './memory-worker.ts';
import type { SandboxInfo } from './tools/sandbox.ts';
import { checkPlan, contradictionNote, contradictSettings, gateAct, type Contradiction } from './contradict.ts';
import { RunRecorder } from './runs.ts';
import { quickIsCheaper, turnBudgetSettings, TurnMeter } from './budget.ts';
import { billingOf, priceTable } from './usage.ts';
import { primeWorkPlan, workPlanLeft } from './work-plan.ts';
import { recordTurnFindings } from './security/findings.ts';
import { projectBudgetHook } from './project-ease.ts';
import { joinHooks, quickPriceInput, recorderHooks, judgeFuzzy, effectiveTurnBudget, resolveProvider, type AppContext, type ChatEvent, type TurnHooks, type TurnOptions } from './chat.ts';

/** C1: what the turn's hooks read from the turn. */
export interface TurnHooksInput {
  s: Settings;
  text: string;
  now: Date;
  signal: AbortSignal;
  sandbox: SandboxInfo;
  memCfg: ReturnType<typeof memorySettings>;
  appSafe: ((m: { conversationId: string | null; id?: number; content?: string }) => boolean) | undefined;
  receipts: Receipt[];
  freshPrior: () => Receipt[];
  relatedNotes: Awaited<ReturnType<MemoryVectors['related']>>;
  ownerWord: string;
  /** The turn came from another app or an outside request. */
  external: boolean;
  /** The folder her tools work in now. */
  wsDir: () => string;
  /** The model of the turn now (the quick model is cheaper than this one, or not used). */
  route: () => { provider: Provider; model: string };
}

/**
 * C1: the hooks of one turn, in the order they run: the budget (its meter), the plan check, the
 * sandbox try, the install check and security pass, red-team before shipping, recall on her own, the
 * run recorder, the findings table, then the caller's. Moved unchanged out of runTurnInner; `x.wsDir()`
 * and `x.route()` are read when a hook runs (a worktree, a model that took over).
 */
export function turnHooks(app: AppContext, conv: Conversation, opts: TurnOptions, rec: RunRecorder, x: TurnHooksInput) {
  const { store } = app;
  const { s, text, now, signal, sandbox, memCfg, appSafe, receipts, freshPrior, relatedNotes, ownerWord, external } = x;
  // G3: the job's task list from this chat's last work_plan call (after a restart).
  primeWorkPlan(store, conv.id);
  // Phase 79 (harness M4): the turn's budget (Settings → Budgets: coding chats 200k tokens / 40
  // steps by default, everyday chats off), or the explicit "Continue with N more". The meter is a
  // set of TurnHooks fed by the run recorder's sums; near a limit it steps down the ladder (quick
  // model → one more tool round → a small summary without tools) instead of running on.
  const budgetSet = turnBudgetSettings(s);
  // G2: on a model with no per-use cost a coding reply may run longer (src/long-runs.ts).
  const turnBudget = effectiveTurnBudget(s, conv, opts, billingOf(x.route().provider.config, x.route().model));
  /** Rung 1: the quick model, only when set, allowed here (private, local-only, household) and cheaper. */
  const quickFor = () => {
    const { provider, model } = x.route();
    const r = s.routes?.quick;
    if (!r || !s.providers.some((p) => p.id === r.providerId)) return undefined;
    try {
      const q = resolveProvider(app, r.providerId, r.model, { purpose: 'quick', conversationId: conv.id });
      if (conv.private && (!q.provider.config.local || isCloudModelName(q.model))) return undefined;
      if (privateLocalOn() && !onThisComputer(q.provider.config, q.model)) return undefined;
      const table = app.usage ? app.usage.prices() : priceTable(s.prices);
      const cheaper = quickIsCheaper(
        quickPriceInput(table, provider.config, model),
        quickPriceInput(table, q.provider.config, q.model),
      );
      return cheaper ? { provider: rec.on ? rec.wrap(q.provider) : q.provider, model: q.model } : undefined;
    } catch {
      return undefined; // a quick model without its key, or not allowed for this person
    }
  };
  const meter = turnBudget
    ? new TurnMeter({
        budget: turnBudget,
        ...(rec.on ? { spent: () => rec.totals() } : {}),
        quick: quickFor,
        // Phase 118: a loop tick has nobody to ask (PERSIST §5.7).
        onLimit: opts.persist?.unattended ? 'wrap' : budgetSet.onLimit,
        ownerName: s.ownerName?.trim() || 'the owner',
        ...(opts.budgetMore ? { override: opts.budgetMore } : {}),
        // G3: what is still open on the job's task list (the summary and the Continue line name it).
        left: () => workPlanLeft(conv.id),
      })
    : undefined;
  // Phase 77 (harness M2): planned tool calls are checked against the owner's decisions. Clear
  // conflicts stop with an approval card in coding and work conversations (strictness \"stop\");
  // everything else is a flag she mentions. It can only ADD a stop ('auto' → ask); 'never' stays.
  const cset = contradictSettings(s);
  const checkPlans = cset.on && Boolean(app.memory) && memCfg.enabled && !conv.partner;
  const workConv = conv.mode === 'coding' || isWorkChannel(conv.channel);
  /** Her short system notes about flags, for the next model call. */
  const contradictNotes: string[] = [];
  // Phase 78: the plan check runs behind the turn's beforeTool seam (same rules, same order of
  // events); `plan.byCall` is this step's findings (kept on the step's message as `contradictions`).
  const plan = { byCall: new Map<string, Contradiction[]>() };
  const planHook: TurnHooks = {
    beforeModelCall() {
      plan.byCall = new Map();
    },
    async beforeTool(c) {
      if (!checkPlans) return;
      // Phase 77: check the plan against the owner's decisions (code rules; fuzzy ones only flag).
      let found: Contradiction[] = [];
      try {
        found = checkPlan(app.memory!, {
          tool: c.call.name,
          args: c.call.arguments,
          callId: c.call.id,
          summary: c.summary,
          conversationId: conv.id,
          workspaceDir: x.wsDir(),
          prior: [...freshPrior(), ...receipts],
          ...(appSafe ? { allow: appSafe } : {}),
          now,
        });
        found = await judgeFuzzy(app, found, Boolean(conv.private), rec);
      } catch (err) {
        console.warn(`plan check: ${(err as Error).message}`);
      }
      const act = gateAct(found, { settings: cset, work: workConv, group: Boolean(opts.group) });
      for (const x of found) x.act = act === 'stop' && x.clear ? 'stop' : 'flag';
      const events: ChatEvent[] = [];
      for (const x of found.filter((f) => f.act === 'flag')) {
        x.status = 'flagged';
        contradictNotes.push(contradictionNote(x, ownerWord));
        events.push({ type: 'contradiction', id: c.call.id, item: x });
      }
      if (found.length) plan.byCall.set(c.call.id, found);
      if (found.length) store.updateMessageMeta(c.messageId, { contradictions: [...plan.byCall.values()].flat() });
      return { events, stopFor: found.find((x) => x.act === 'stop') };
    },
  };
  // Phase 79: the budget goes first (its plan picks the model and tools the others then record).
  const budgetHook: TurnHooks | undefined = meter && {
    beforeModelCall: (c) => meter.beforeModelCall(c),
    afterReply: (c) => meter.afterReply(c),
    afterTool: (c) => meter.afterTool(c),
  };
  // Phase 80 (harness M5): risky commands in coding conversations try a throwaway copy first. The
  // hook only plans the try; the approval point below runs it after the plan check's stop and any
  // OK needed first, so approvals, 'never', the plan check and the budget all still apply.
  const gitName = gitAuthorName(app.persona.name);
  const sandboxHook: TurnHooks | undefined =
    app.sandboxGate && conv.mode === 'coding' && !opts.group && !conv.partner && !opts.editor
      ? {
          beforeTool(c) {
            const plan = app.sandboxGate!.plan({ tool: c.call.name, args: c.call.arguments, coding: true, permission: c.permission, workspaceDir: x.wsDir(), network: sandbox.network, ...(gitName ? { gitName } : {}) });
            return plan ? { sandbox: plan } : undefined;
          },
        }
      : undefined;
  // Phase 81 (harness M6): the install check (a pinned, known-vulnerable version stops with the
  // "Known vulnerability" card; only with live advisories on, never in private conversations) and,
  // in coding conversations, the security pass started in the background after the final reply.
  const security = app.security && !opts.group && !conv.partner && !opts.externalApp && !external && !opts.replay ? app.security : undefined;
  const securityHook: TurnHooks | undefined = security
    ? {
        async beforeTool(c) {
          if (c.call.name !== 'shell') return;
          try {
            const r = await security.installCheck(String(c.call.arguments.command ?? ''), conv, signal);
            if (!r) return;
            return { events: r.events.map((e) => (e.type === 'advisory' ? { ...e, id: c.call.id } : e)), ...(r.card ? { advisory: r.card } : {}) };
          } catch (err) {
            console.warn(`install check: ${(err as Error).message}`);
            return undefined;
          }
        },
        ...(conv.mode === 'coding' ? (security.turnHooks(conv, x.wsDir(), { group: Boolean(opts.group), external: Boolean(opts.externalApp) }) ?? {}) : {}),
      }
    : undefined;
  // Phase 81: plan-check stops/flags (M2) and sandbox observations (M5) also go into the findings table.
  const findingsHook: TurnHooks | undefined = app.findings
    ? {
        afterTool(c) {
          if (!c.contradictions?.length && !c.sandbox?.findings?.length) return;
          try {
            recordTurnFindings(app.findings!, { ...(c.contradictions ? { contradictions: c.contradictions } : {}), ...(c.sandbox ? { sandbox: c.sandbox } : {}) }, { conversationId: conv.id, workspace: conv.workspace, runId: rec.on ? rec.id : null, step: c.step });
          } catch (err) {
            console.warn(`findings: ${(err as Error).message}`);
          }
        },
      }
    : undefined;
  // Phase 85 (harness M10): recall on her own. Every tool step's signatures go into the index (not on
  // a replay); a failed command that passes later with a recorded change between becomes a lesson;
  // matching notes (an error fixed before, a command that failed here, a file with a note, a task
  // like one with a lesson, a package with a lesson) go into the next model call, capped, sourced
  // and with the M1 bracket. Never in partner chats or groups; other apps get M1's notes rule.
  const recallSet = recallMode(memCfg);
  const recallHere = recallSet === 'everywhere' || (recallSet === 'coding' && workConv);
  const spoken = Boolean(opts.videoCall || opts.liveFrame) || isVoiceRoomChannel(conv.channel);
  const recallHook = app.recall && !conv.partner && !opts.group
    ? recallHooks({
        index: app.recall,
        ...(app.memory && memCfg.enabled ? { memory: app.memory } : {}),
        ...(app.runs ? { runs: app.runs } : {}),
        scope: { conversationId: conv.id, workspace: conv.workspace, runId: rec.on ? rec.id : null, private: Boolean(conv.private), ...(appSafe ? { allow: appSafe } : {}) },
        source: { conversationId: conv.id, workspace: conv.workspace, runId: rec.on ? rec.id : null, isPrivate: Boolean(conv.private), apps: sharedWithApps(conv) },
        write: rec.on && !opts.replay,
        lessons: rec.on && !opts.replay && recallSet !== 'off' && memCfg.enabled,
        fire: memCfg.enabled && Boolean(app.memory) && (opts.recall ?? recallHere),
        notes: !spoken,
        text,
        related: () => relatedNotes,
        today: () => localDate(app.now().toISOString(), s.timeZone),
        conv: (id) => {
          const c = app.store.getConversation(id);
          return c ? { private: Boolean(c.private) } : undefined;
        },
        saveMeta: (id, items) => store.updateMessageMeta(id, { recall: [...((store.messageById(id)?.meta?.recall as unknown[] | undefined) ?? []), ...items] }),
        ...(opts.replay ? {} : { markUsed: (ids: number[]) => app.memory?.markUsed(ids, localDate(app.now().toISOString(), s.timeZone)) }),
      })
    : undefined;
  // Phase 86 (harness M11): red-team before shipping (a push / PR / release in a coding conversation;
  // never in replays, groups, partner or other-app turns).
  const shipHook: TurnHooks | undefined = app.redteam && conv.mode === 'coding' && !opts.group && !conv.partner && !opts.externalApp && !external && !opts.replay ? app.redteam.shipHooks(conv, x.wsDir()) : undefined;
  // T208 F (50): a project's own budget (src/project-ease.ts): a warning at 80%, then she stops on it.
  const projectHook = opts.group ? undefined : projectBudgetHook(app, conv, opts);
  const hooks = joinHooks([budgetHook, planHook, sandboxHook, securityHook, shipHook, recallHook, recorderHooks(app, rec), findingsHook, projectHook, opts.hooks]);
  return { meter, hooks, plan, contradictNotes };
}
