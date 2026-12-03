// T208 F (owner, 2026-12-03) item 52: phone approvals. One queue of what waits on the owner across
// projects, reachable and answerable from the phone: the "Waiting on you" view (web/project-asks.js,
// phone-sized), the phone's Now card (through What's next, src/project-ease.ts) and push notifications
// with a Reply action (src/phone-actions.ts kind 'question', answered by routes/phone.ts).
// Generic on purpose: a source registers how it lists its items and how an answer is applied
// (`addAskSource`); the routes are GET /api/asks and POST /api/asks/:source/:id. Built in here:
//   brief-question  the brief's blocking open questions (wave 0 core `Question.blocking`): answer in words
//   signoff         sign-offs a reader answered (src/project-share.ts): seen, or close
//   budget          a project whose budget is used up and set to ask: Go on (25% more) or leave it
// Other groups add theirs (questions queue, plan OKs, restate cards) with addAskSource after the merge.
import type { AppContext } from './chat.ts';
import { en, trOwner } from './i18n.ts';
import { allowMore, budgetOf, budgetStatus, EaseError } from './project-ease.ts';
import { briefItemsAcross, getBrief, onBriefChange, updateBriefItem } from './project-brief.ts';
import { signoffsOf, updateSignoff } from './project-share.ts';

export type AskAction = 'answer' | 'approve' | 'decline' | 'seen' | 'close' | 'open';
export interface AskItem {
  source: string;
  id: string;
  projectId: number | null;
  projectName: string;
  /** What it is, in a word the app translates: question, signoff, budget, plan, restate… */
  kind: string;
  title: string;
  detail: string;
  at: string | null;
  actions: AskAction[];
  /** A link to look at first (a preview), when there is one. */
  url?: string | null;
  /** The chat it belongs to, when there is one. */
  conversationId?: string | null;
}
export interface AskSource {
  id: string;
  list: (app: AppContext) => AskItem[];
  answer: (app: AppContext, id: string, a: { action: AskAction; text?: string }) => Promise<string> | string;
}
const SOURCES = new Map<string, AskSource>();
export function addAskSource(s: AskSource): () => void {
  SOURCES.set(s.id, s);
  return () => SOURCES.delete(s.id);
}

/** Everything that waits on the owner, newest first (a source that fails is left out). */
export function listAsks(app: AppContext): AskItem[] {
  const out: AskItem[] = [];
  for (const s of SOURCES.values()) {
    try {
      out.push(...s.list(app));
    } catch {
      /* left out */
    }
  }
  return out.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
}

export async function answerAsk(app: AppContext, source: string, id: string, a: { action?: unknown; text?: unknown }): Promise<string> {
  const s = SOURCES.get(source);
  if (!s) throw new EaseError(en('That is no longer waiting.'), 404);
  const action = String(a.action ?? '') as AskAction;
  const item = s.list(app).find((x) => x.id === id);
  if (!item) throw new EaseError(en('That is no longer waiting.'), 404);
  if (!item.actions.includes(action)) throw new EaseError(en('That action is not offered here.'));
  const text = String(a.text ?? '').trim().slice(0, 2000);
  if (action === 'answer' && !text) throw new EaseError(en('Write an answer first.'));
  return s.answer(app, id, { action, ...(text ? { text } : {}) });
}

// ---------------------------------------------------------------- built-in sources

const qid = (projectId: number, id: string) => `${projectId}:${id}`;
const parseQid = (raw: string): { projectId: number; id: string } => {
  const m = /^(\d+):([a-z]+\d+)$/.exec(raw);
  if (!m) throw new EaseError(en('That is no longer waiting.'), 404);
  return { projectId: Number(m[1]), id: m[2] };
};

/** Answers a brief question as the owner (from the queue or the phone's Reply). */
export function answerBriefQuestion(app: AppContext, raw: string, text: string): string {
  const { projectId, id } = parseQid(raw);
  const q = getBrief(app, projectId).questions.find((x) => x.id === id);
  if (!q || q.status !== 'open') throw new EaseError(en('That is no longer waiting.'), 404);
  updateBriefItem(app, projectId, 'questions', id, { status: 'answered', answer: text.slice(0, 2000) }, 'owner');
  return `Answered: ${q.text}`;
}

addAskSource({
  id: 'brief-question',
  list: (app) =>
    briefItemsAcross(app, 'questions', { status: 'open' })
      .filter((x) => x.item.blocking)
      .map((x) => ({ source: 'brief-question', id: qid(x.projectId, x.item.id), projectId: x.projectId, projectName: x.projectName, kind: 'question', title: x.item.text, detail: x.item.why, at: x.item.askedAt ?? x.item.createdAt, actions: ['answer'], conversationId: x.item.source ?? null })),
  answer: (app, id, a) => answerBriefQuestion(app, id, a.text ?? ''),
});

addAskSource({
  id: 'signoff',
  list: (app) =>
    (app.planner?.projects() ?? [])
      .filter((p) => !p.builtin)
      .flatMap((p) =>
        signoffsOf(app, p.id, { open: true })
          .filter((s) => !s.seen && s.status !== 'waiting')
          .map((s) => ({ source: 'signoff', id: String(s.id), projectId: p.id, projectName: p.name, kind: s.status === 'approved' ? 'approved' : 'changes', title: s.title, detail: s.comments.filter((c) => c.text).slice(-1)[0]?.text ?? '', at: s.decidedAt, actions: ['seen', 'close'] as AskAction[], url: s.url })),
      ),
  answer: (app, id, a) => {
    for (const p of app.planner?.projects() ?? []) {
      const s = signoffsOf(app, p.id, { open: true }).find((x) => String(x.id) === id);
      if (s) {
        updateSignoff(app, p.id, s.id, a.action === 'close' ? { close: true } : { seen: true });
        return a.action === 'close' ? `Closed: ${s.title}` : `Seen: ${s.title}`;
      }
    }
    throw new EaseError(en('That is no longer waiting.'), 404);
  },
});

addAskSource({
  id: 'budget',
  list: (app) =>
    (app.planner?.projects() ?? [])
      .filter((p) => !p.builtin && budgetOf(app, p.id))
      .flatMap((p) => {
        const st = budgetStatus(app, p.id);
        return st.level === 'reached' && st.atLimit === 'ask' ? [{ source: 'budget', id: String(p.id), projectId: p.id, projectName: p.name, kind: 'budget', title: p.name, detail: st.reason ?? '', at: null, actions: ['approve', 'decline'] as AskAction[] }] : [];
      }),
  answer: (app, id, a) => {
    if (a.action === 'approve') {
      allowMore(app, Number(id));
      return 'Allowed 25% more for this period.';
    }
    return 'Left as it is.';
  },
});

// ---------------------------------------------------------------- the phone note for a new blocking question

/**
 * When she adds a blocking question (or makes one blocking), the owner's phone gets a note with a
 * Reply box: the answer goes straight into the brief (routes/phone.ts, kind 'question').
 */
type QState = { text?: string; status?: string; blocking?: boolean };
onBriefChange((e) => {
  const app = e.app;
  if (e.by !== 'her' || app.member || app.demo || app.offRecord || !app.push) return;
  for (const c of e.changes) {
    if (!c.field.startsWith('questions.') || !c.after) continue;
    let now: QState;
    let was: QState | null;
    try {
      now = JSON.parse(c.after) as QState;
      was = c.before ? (JSON.parse(c.before) as QState) : null;
    } catch {
      continue;
    }
    if (now.status !== 'open' || !now.blocking || (was !== null && was.status === 'open' && was.blocking)) continue;
    const id = c.field.slice('questions.'.length);
    const project = app.planner?.projects(true).find((p) => p.id === e.projectId);
    const conv = app.store.listConversations().find((x) => x.projectId === e.projectId && !x.partner && !x.private);
    void app.push
      .notifyOwner(trOwner('A question for you about {name}', app.settings.get(), { name: project?.name ?? '' }), String(now.text ?? ''), conv?.id ?? '', `ask-${e.projectId}-${id}`, { kind: 'question', id: qid(e.projectId, id), ...(conv ? { conv: conv.id } : {}), companion: app.companionId ?? 'main', acts: ['reply'] })
      .catch(() => {});
  }
});

export function asksText(items: AskItem[]): string {
  if (!items.length) return 'Nothing waits on the owner.';
  return items.map((i) => `- [${i.source} ${i.id}] ${i.projectName}: ${i.kind}: ${JSON.stringify(i.title)}${i.detail ? ` (${JSON.stringify(i.detail.slice(0, 200))})` : ''}`).join('\n');
}
