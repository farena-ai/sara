// T208 A: the intent helpers in her turn (src/chat.ts), in the owner's own chats of one of his projects
// only (never a partner chat, a group round, another app's or an outside request, a replay, a goal
// round, a member's space, the demo or off the record).
//
// Before the first model call (`intentTurn(...).notes()`), short notes from the app:
// - Shape it (1): the next interview question, in the interview's own chat;
// - restate first (8): a big request gets "what I understood / will do / won't" as a card before any
//   change (the tools that change things are held back in that reply, the same way Plan first does);
// - drift (2): the request goes against "not doing", a constraint or the goal;
// - a decision said (9);
// - what the owner changed since this chat last saw the brief (3, 7): corrections of her
//   assumptions, answers to her questions, other edits;
// - a vision check-in that is due (11);
// - how to work with the brief: queue questions, record assumptions, use the glossary's words (3, 7, 10).
// After the reply (`intentAfterTurn`): the cards she asked for (restate, the one-page brief), the
// questions she queued in this reply, a decision she did not record and new words for the glossary.
import type { AppContext } from '../chat.ts';
import { briefHistory, briefItemLine, briefListOf, getBrief, isBriefEmpty, type BriefChange, type ProjectBrief } from '../project-brief.ts';
import type { Project } from '../planner.ts';
import type { Conversation } from '../store.ts';
import { cheapModel, decisionIn, decisionNote, driftCheck, driftNote, looksBig, newTerms, sentenceWith, type ModelCall } from './checks.ts';
import { checkinNote, checkinState } from './checkin.ts';
import { chatProject, clip, intentDb, intentSettings, postIntentNotice, type IntentCard } from './core.ts';
import { addOffer, offerDecision, type Offer } from './offers.ts';
import { markAsked, questionsAddedSince } from './questions.ts';
import { shapeNote, shapeView } from './shape.ts';

/** The turn options the helpers look at (a subset of src/chat.ts TurnOptions). */
export interface IntentTurnOpts {
  replay?: unknown;
  resume?: unknown;
  group?: unknown;
  externalApp?: unknown;
  outside?: unknown;
  persist?: unknown;
  recorder?: unknown;
  noTools?: unknown;
  planFirst?: boolean;
  planGo?: boolean;
}

/** The project of a turn the helpers take part in, else undefined. */
export function intentTurnProject(app: AppContext, conv: Conversation, opts: IntentTurnOpts): Project | undefined {
  if (opts.replay || opts.resume || opts.group || opts.externalApp || opts.outside || opts.persist || opts.recorder || conv.private) return undefined;
  if (['api', 'mcp', 'home-assistant', 'alexa'].includes(conv.channel)) return undefined;
  return chatProject(app, conv);
}

/** What one turn holds between its start and its end (the cards her tools ask for, the brief version at the start). */
interface TurnState {
  projectId: number;
  startVersion: number;
  restate: boolean;
  cards: IntentCard[];
}
const TURNS = new Map<string, TurnState>();

/** Her tools (restate, shape_it) put a card under this reply. */
export function queueIntentCard(conversationId: string, card: IntentCard): boolean {
  const s = TURNS.get(conversationId);
  if (!s) return false;
  s.cards = [...s.cards.filter((c) => c.kind !== card.kind), card];
  return true;
}

/** Restate before work: does this request need it? (shape it running, Go, or a short message: no) */
function needsRestate(app: AppContext, conv: Conversation, opts: IntentTurnOpts, text: string, projectId: number): boolean {
  if (opts.planGo || opts.noTools) return false;
  const shape = shapeView(app, projectId);
  if (shape?.status === 'active' && shape.conversationId === conv.id) return false;
  return looksBig(text, intentSettings(app).restateWords);
}

/** The tools her lean list should offer in this turn (src/turn-sections.ts pins). */
export function intentPins(app: AppContext, conv: Conversation, opts: IntentTurnOpts, text: string): string[] {
  try {
    const p = intentTurnProject(app, conv, opts);
    if (!p) return [];
    const out = ['project_brief', 'project_brief_item'];
    const shape = shapeView(app, p.id);
    if (shape?.status === 'active') out.push('shape_it');
    if (needsRestate(app, conv, opts, text, p.id)) out.push('restate');
    if (checkinState(app, p.id).due) out.push('check_in');
    return out;
  } catch {
    return [];
  }
}

/** Owner changes since the chat last saw the brief, as lines for her (corrections and answers first). */
export function changesForHer(changes: BriefChange[]): string[] {
  const own = changes.filter((c) => c.by === 'owner');
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const c of own) {
    if (seen.has(c.field)) continue;
    seen.add(c.field);
    const [l, id] = c.field.split('.');
    const list = briefListOf(l);
    if (list && id && c.after) {
      let item: Record<string, any> | undefined;
      try {
        item = JSON.parse(c.after) as Record<string, any>;
      } catch {
        item = undefined;
      }
      if (!item) continue;
      if (list === 'assumptions' && item.status === 'corrected') lines.unshift(`- Your assumption ${id} ${JSON.stringify(clip(item.text, 160))} is wrong. Correct: ${JSON.stringify(clip(item.correction, 200))}`);
      else if (list === 'assumptions' && item.status === 'confirmed') lines.push(`- Your assumption ${id} ${JSON.stringify(clip(item.text, 160))} is confirmed.`);
      else if (list === 'questions' && item.status === 'answered') lines.unshift(`- Your question ${id} ${JSON.stringify(clip(item.text, 160))} is answered: ${JSON.stringify(clip(item.answer, 240))}`);
      else lines.push(`- ${list} ${id}: ${clip(briefItemLine(list, item), 200)}`);
    } else if (list && id && c.after === null) lines.push(`- ${list} ${id} was removed.`);
    else lines.push(`- ${c.field} is now ${c.after === null ? 'empty' : clip(c.after, 200)}`);
  }
  return lines.slice(0, 10);
}

/** The brief version this chat last saw (undefined: never), and set it to `version`. */
function seenThen(app: AppContext, conversationId: string, projectId: number, version: number): number | undefined {
  const db = intentDb(app);
  const r = db.prepare('SELECT project_id, version FROM intent_seen WHERE conversation_id = ?').get(conversationId) as { project_id: number; version: number } | undefined;
  db.prepare('INSERT INTO intent_seen (conversation_id, project_id, version) VALUES (?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET project_id = excluded.project_id, version = excluded.version').run(conversationId, projectId, version);
  return r && Number(r.project_id) === projectId ? Number(r.version) : undefined;
}

/** How she works with the brief in a project chat (short; with the glossary's meanings). */
export function habitsNote(b: ProjectBrief, owner: string): string {
  const out = [`[Note from the app: in this project, when a question for ${owner} doesn't block the work, don't stop to ask: add it with project_brief_item (list "questions", with why; blocking true only when you can't go on without the answer) and go on with a sensible guess. Record each guess you build on as an assumption (list "assumptions"). Questions reach ${owner} together after your reply.`];
  if (b.glossary.length) {
    let g = '';
    for (const e of b.glossary) {
      const l = `${e.term}: ${clip(e.meaning, 80)}; `;
      if (g.length + l.length > 600) break;
      g += l;
    }
    out.push(`Use the project's own words as its glossary says (${g.trim().replace(/;$/, '')}).`);
  }
  return `${out.join(' ')}]`;
}

const RESTATE_NOTE = (owner: string, plan: boolean) =>
  plan
    ? `[Note from the app: this is a big request. Along with the plan (work_plan), call restate with what you understood, what you will do and what you won't do, so ${owner} sees it before pressing Go.]`
    : `[Note from the app: this request looks big. Before you change anything, restate it: call restate with what you understood (one or two sentences), what you will do (short steps) and what you won't do (left out or for later). Then stop and wait for ${owner}'s OK: the tools that change things are not available in this reply. Read what you need first if that helps you restate it well.]`;

export interface IntentTurn {
  projectId: number;
  /** Big request: hold back the tools that change things (src/work-plan.ts planFirstTools 'first'). */
  restate: boolean;
  notes(): Promise<string[]>;
}

/**
 * The helpers for one turn (undefined: not a turn they take part in). `call` is the small model for
 * the drift check (default: src/cheap.ts; a fake in tests).
 */
export function intentTurn(app: AppContext, conv: Conversation, opts: IntentTurnOpts, text: string, o: { call?: ModelCall } = {}): IntentTurn | undefined {
  let p: Project | undefined;
  let b: ProjectBrief;
  try {
    p = intentTurnProject(app, conv, opts);
    if (!p) return undefined;
    b = getBrief(app, p.id);
  } catch {
    return undefined;
  }
  const project = p;
  const s = intentSettings(app);
  const owner = app.settings.get().ownerName?.trim() || 'the owner';
  const restate = needsRestate(app, conv, opts, text, project.id);
  TURNS.set(conv.id, { projectId: project.id, startVersion: b.version, restate, cards: [] });
  return {
    projectId: project.id,
    restate: restate && !opts.planFirst,
    async notes() {
      const out: string[] = [];
      try {
        const shaping = shapeNote(app, project.id, project.name, owner);
        const shape = shapeView(app, project.id);
        if (shaping && (!shape?.conversationId || shape.conversationId === conv.id)) out.push(shaping);
        if (restate) out.push(RESTATE_NOTE(owner, Boolean(opts.planFirst)));
        if (!isBriefEmpty(b)) {
          if (s.drift) {
            const hit = await driftCheck(b, text, o.call ?? cheapModel(app, conv, 'drift'));
            if (hit) out.push(driftNote(hit, owner));
          }
          if (s.decisions) {
            const said = decisionIn(text);
            if (said) out.push(decisionNote(said, owner));
          }
        }
        const then = seenThen(app, conv.id, project.id, b.version);
        if (then !== undefined && then < b.version) {
          const lines = changesForHer(briefHistory(app, project.id, { sinceVersion: then, limit: 200 }));
          if (lines.length) out.push(`[Note from the app: since your last reply here, ${owner} changed the project's brief. Use this from now on:\n${lines.join('\n')}]`);
        }
        if (!shaping && !restate) {
          const ci = checkinNote(checkinState(app, project.id), project.name, owner);
          if (ci) out.push(ci);
        }
        out.push(habitsNote(b, owner));
      } catch (err) {
        console.warn(`intent: ${(err as Error).message}`);
      }
      return out;
    },
  };
}

/**
 * After her reply (src/chat.ts runTurn, a turn that ended well): her cards, the questions she queued,
 * a decision she didn't record and new words. `call` is unused for now (no model after the reply).
 */
export function intentAfterTurn(app: AppContext, conversationId: string, o: { userText: string; replyId: number }): void {
  const st = TURNS.get(conversationId);
  TURNS.delete(conversationId);
  if (!st) return;
  try {
    const conv = app.store.getConversation(conversationId);
    const p = chatProject(app, conv);
    if (!conv || !p || p.id !== st.projectId) return;
    for (const c of st.cards) postIntentNotice(app, conversationId, c.kind === 'restate' ? `What I understood: ${c.understood}` : c.kind === 'brief-review' ? 'The one-page brief, for your OK' : c.kind, c);
    const asked = questionsAddedSince(app, p.id, st.startVersion);
    if (asked.length) {
      postIntentNotice(app, conversationId, `${asked.length} question${asked.length === 1 ? '' : 's'} for you`, { kind: 'questions', projectId: p.id, ids: asked });
      markAsked(app, p.id, asked);
    }
    const offers: Offer[] = [];
    const s = intentSettings(app);
    if (s.decisions) {
      const said = decisionIn(o.userText);
      const d = said ? offerDecision(app, p.id, conversationId, said) : undefined;
      if (d) offers.push(d);
    }
    const reply = o.replyId ? app.store.messageById(o.replyId) : undefined;
    if (reply?.role === 'assistant' && reply.content.trim() && !reply.meta?.blocked) {
      const b = getBrief(app, p.id);
      const recent = app.store.messages(conversationId).filter((m) => m.role === 'assistant' && m.content.trim()).slice(-8).map((m) => m.content);
      for (const term of newTerms(reply.content, recent, b.glossary.map((g) => g.term), p.name)) {
        const off = addOffer(app, p.id, conversationId, 'glossary', { term, meaning: sentenceWith(reply.content, term) });
        if (off) offers.push(off);
      }
    }
    if (offers.length) postIntentNotice(app, conversationId, offers.map((x) => (x.type === 'decision' ? String(x.data.what) : String(x.data.term))).join(' · '), { kind: 'offers', projectId: p.id, ids: offers.map((x) => x.id) });
  } catch (err) {
    console.warn(`intent: ${(err as Error).message}`);
  }
}

/** Test seam: forget a chat's turn state. */
export function forgetIntentTurn(conversationId: string): void {
  TURNS.delete(conversationId);
}
