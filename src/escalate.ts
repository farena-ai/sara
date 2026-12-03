// T136 (coding list the owner approved; docs/DECISIONS.md, 2026-11-27: "handing a failing step to the
// strongest model ... has the best evidence behind it"). The Review model used to act only at the end
// of a coding turn (src/spec-review.ts, src/review-tools.ts). This hands it the turn in the middle:
// when the same check fails ESCALATE.tries times in a row, the next try runs on the Review model.
//
// - *The same check*: a test or build command (the done gate's TEST_RUN, or BUILD_RUN below), keyed by
//   its normalised command (src/triggers.ts normalizeCommand); or the syntax check after a write
//   (src/tools/edit-guard.ts) on the same file(s). Edits in between do not reset it; a pass does.
// - Or the tool-loop guard (src/loop-guard.ts) stopping a call that failed the same way 3 times.
// - *The Review model*: the one the owner set under Which model does what → Reviewing code, never any
//   other model. Not when it is the model already working, not in a private chat unless it is on this
//   computer, not with "Nothing leaves this computer" unless it is on this computer, not past the
//   spend limit when it is paid per use. Once a turn; if it fails too, the turn's own chain is next.
//
// No model call of its own: with no failures it costs nothing. Setting: precise.checks.escalate
// (Settings → Projects & building → Check her edits). Missing reads as off: a first start writes it on
// (migrateEscalate, src/main.ts); an existing install is never changed by an update.
import { spendLimitHit } from './auto-route.ts';
import { resolveChain, type AppContext, type ChatEvent, type ModelChoice } from './chat.ts';
import { preciseSettings } from './diagnostics.ts';
import { TEST_RUN } from './done-gate.ts';
import { en, fill } from './i18n.ts';
import { debugLine } from './log.ts';
import { LOOP_REPEATS } from './loop-guard.ts';
import { isCloudModelName } from './model-names.ts';
import { privateLocalOn } from './net-guard.ts';
import { onThisComputer } from './private-local.ts';
import type { Receipt } from './receipts.ts';
import type { Settings } from './settings.ts';
import type { Conversation } from './store.ts';
import { editPaths } from './tools/multi-edit.ts';
import { errorLine, normalizeCommand, stepFailed } from './triggers.ts';
import { billingOf } from './usage.ts';

export const ESCALATE = { tries: 3 } as const;

/** A shell command that builds, type-checks, lints or compiles (the checks besides the tests). */
export const BUILD_RUN = /(?:^|[\s;&|(])(?:tsc|npx tsc|(?:npm|pnpm|yarn|bun) (?:run )?(?:build|typecheck|type-check|lint|compile|check)|cargo (?:build|check|clippy)|go (?:build|vet)|make(?: (?:all|build))?|mvn (?:compile|package|verify)|gradle\w* (?:build|compileJava)|dotnet build|python3? -m (?:py_compile|compileall|mypy|pyright)|mypy|pyright|ruff(?: check)?|eslint|node --check|javac|gcc|g\+\+|clang)(?=$|[\s;&|)])/i;

const SYNTAX = /SYNTAX ERROR: the file as it is now does not parse: ([^\n]*)/;
const WRITES = new Set(['write_file', 'edit_file']);

export interface Streak {
  /** Plain words for what failed: the command, or "the syntax of a.json". */
  what: string;
  count: number;
  /** The last error line (≤ 200 characters), '' when none was found. */
  quote: string;
}

/** The failure streaks of one turn, read from its receipts. Pure: no app, no model. */
export class FailStreaks {
  readonly #streaks = new Map<string, Streak>();
  #seen = 0;

  /** Reads the receipts added since the last call; the first check that failed `tries` times in a row, if any. */
  observe(receipts: readonly Receipt[], tries: number = ESCALATE.tries): Streak | undefined {
    for (; this.#seen < receipts.length; this.#seen++) this.#one(receipts[this.#seen]!);
    for (const s of this.#streaks.values()) if (s.count >= tries) return s;
    return undefined;
  }

  #bump(key: string, what: string, quote: string): void {
    const prev = this.#streaks.get(key);
    this.#streaks.set(key, { what, count: (prev?.count ?? 0) + 1, quote: quote.slice(0, 200) });
  }

  #one(r: Receipt): void {
    if (r.status === 'denied') return;
    if (r.name === 'shell') {
      const cmd = String(r.args.command ?? '').replace(/\s+/g, ' ').trim();
      if (!cmd || (!TEST_RUN.test(cmd) && !BUILD_RUN.test(cmd))) return;
      const key = `run:${normalizeCommand(cmd)}`;
      if (!stepFailed('shell', r.status, r.output)) this.#streaks.delete(key);
      else this.#bump(key, cmd.length > 80 ? `${cmd.slice(0, 77)}...` : cmd, errorLine(r.output)?.line ?? '');
      return;
    }
    if (!WRITES.has(r.name) || r.status !== 'ok') return;
    const paths = (typeof r.args.path === 'string' && r.args.path ? [r.args.path] : editPaths(r.args)).sort();
    if (!paths.length) return;
    const key = `syntax:${paths.join(',')}`;
    const m = SYNTAX.exec(r.output);
    if (!m) this.#streaks.delete(key);
    else this.#bump(key, `the syntax check of ${paths.join(', ')}`, m[1]!.trim());
  }
}

/**
 * The Review model the owner set, when it may take this turn over now; undefined otherwise. Only the
 * route he set under Reviewing code (never its fallbacks, never a default or an Auto pick).
 */
export function escalationTarget(app: AppContext, conv: Conversation, current: { providerId: string; model: string }): ModelChoice | undefined {
  const s = app.settings.get();
  const r = s.routes?.review;
  if (!r?.providerId || !r.model) return undefined;
  if (r.providerId === current.providerId && r.model === current.model) return undefined;
  const config = s.providers.find((p) => p.id === r.providerId);
  if (!config) return undefined;
  if (conv.private && (!config.local || isCloudModelName(r.model))) return undefined;
  if (privateLocalOn() && !onThisComputer(config, r.model)) return undefined;
  if (billingOf(config, r.model) === 'api' && spendLimitHit(app)) return undefined;
  try {
    const [first] = resolveChain(app, { ...conv, providerId: r.providerId, model: r.model }, 'turn');
    if (!first || first.provider.config.id !== r.providerId || first.model !== r.model) return undefined;
    return { provider: first.provider, model: first.model, from: 'review' };
  } catch {
    // Not usable now (a missing key, a member's limit): the turn goes on as it is.
    return undefined;
  }
}

export interface Handoff {
  to: ModelChoice;
  /** For the next step's context: what failed and that a stronger model takes over. */
  note: string;
  notice: ChatEvent;
}

/** One coding turn's escalation: at most one hand-over. */
export class Escalation {
  readonly streaks = new FailStreaks();
  done = false;
  readonly #blockedBase: number;

  /** `blocked`: the loop guard's blocked calls when the turn starts (a goal round may carry some over). */
  constructor(blocked = 0) {
    this.#blockedBase = blocked;
  }

  /**
   * After a step's calls: the hand-over when a check failed ESCALATE.tries times in a row (or the loop
   * guard stopped a call) and the Review model may take over. The notice is stored in the chat too.
   */
  after(app: AppContext, conv: Conversation, o: { receipts: readonly Receipt[]; blocked: { quote: string }[]; current: { providerId: string; model: string }; ownerName: string }): Handoff | undefined {
    if (this.done) return undefined;
    let hit = this.streaks.observe(o.receipts);
    if (!hit && o.blocked.length > this.#blockedBase) hit = { what: 'the same call', count: LOOP_REPEATS, quote: o.blocked.at(-1)!.quote };
    if (!hit) return undefined;
    const to = escalationTarget(app, conv, o.current);
    // Nothing to hand to: keep watching (the Review model may become usable, e.g. after a model switch).
    if (!to) return undefined;
    this.done = true;
    debugLine(app.log, () => `turn ${conv.id.slice(0, 8)}: ${hit.what} failed ${hit.count} times; ${to.provider.config.label} (${to.model}) takes over from ${o.current.model}`);
    const key = en('Handed to {model} after {n} failed tries.');
    const params = { model: to.model, n: hit.count };
    app.store.addMessage(conv.id, 'notice', `lookup:${fill(key, params)}`, { key, params });
    const note = `[Note from the app, not from ${o.ownerName}: ${hit.what} failed ${hit.count} times in a row${hit.quote ? ` (last error: ${hit.quote})` : ''}. Another model made those tries; you are a stronger model and take over from here. Read the error and the code it points to again, find the real cause before changing anything, fix it, then run the check again and report the real result.]`;
    return { to, note, notice: { type: 'notice', kind: 'lookup', text: fill(key, params), key, params } };
  }
}

/** A coding turn of the owner's own (not a replay, a group or a partner chat) with the setting on. */
export function escalationFor(app: AppContext, conv: Conversation, o: { replay?: unknown; group?: unknown }, blocked: number): Escalation | undefined {
  if (conv.mode !== 'coding' || o.replay || o.group || conv.partner) return undefined;
  return preciseSettings(app).checks.escalate ? new Escalation(blocked) : undefined;
}

/**
 * Start-up (src/main.ts): a first start writes `precise.checks.escalate` on (it costs nothing while
 * nothing fails). An existing install gets nothing written: missing reads as off, as before the update,
 * and its settings file stays byte for byte. True when written.
 */
export function migrateEscalate(settings: { get(): Pick<Settings, 'precise'>; update(patch: Pick<Settings, 'precise'>): unknown }, existingInstall: boolean): boolean {
  const p = settings.get().precise;
  if (existingInstall || p?.checks?.escalate !== undefined) return false;
  settings.update({ precise: { ...p, checks: { ...p?.checks, escalate: true } } });
  return true;
}
