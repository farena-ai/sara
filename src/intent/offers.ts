// T208 A items 9, 10 and 51: things for the brief that wait for the owner's OK.
// - a decision heard in chat that she did not record herself (9),
// - a word she keeps using that isn't in the glossary (10),
// - the suggestions a brainstorm call turned into (51): field lines, open questions, decisions,
//   assumptions, risks.
// Each offer is one row; OK puts it in the brief (marked as the owner's, since he OKed it), No
// dismisses it. The same thing is never offered twice in a project (a dismissed word stays dismissed).
import type { AppContext } from '../chat.ts';
import { addBriefItem, BriefError, getBrief, updateBrief, type BriefList } from '../project-brief.ts';
import { clip, intentDb, json, ownProject } from './core.ts';

export type OfferType = 'decision' | 'glossary' | 'brief';
/** A brainstorm suggestion: a line for a list field, a plain field, or an item for a list. */
export type BriefSuggestion =
  | { field: 'goal' | 'audience'; value: string }
  | { field: 'mustHave' | 'niceToHave' | 'notDoing' | 'constraints' | 'scope.first' | 'scope.later'; value: string }
  | { list: Extract<BriefList, 'questions' | 'assumptions' | 'decisions' | 'risks' | 'doneMeans'>; value: string; why?: string };

export interface Offer {
  id: number;
  projectId: number;
  conversationId: string | null;
  type: OfferType;
  status: 'open' | 'taken' | 'dismissed';
  /** decision: { what, why? }; glossary: { term, meaning }; brief: a BriefSuggestion. */
  data: Record<string, unknown>;
  createdAt: string;
}

type Row = { id: number; project_id: number; conversation_id: string | null; type: string; key: string; data: string; status: string; created_at: string };
const offerOf = (r: Row): Offer => ({ id: Number(r.id), projectId: Number(r.project_id), conversationId: r.conversation_id, type: r.type as OfferType, status: (['open', 'taken', 'dismissed'].includes(r.status) ? r.status : 'open') as Offer['status'], data: json<Record<string, unknown>>(r.data, {}), createdAt: r.created_at });

const keyOf = (type: OfferType, data: Record<string, unknown>): string => {
  const v = type === 'glossary' ? data.term : type === 'decision' ? data.what : `${String(data.field ?? data.list ?? '')}:${String(data.value ?? '')}`;
  return String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
};

/** Adds an offer unless the same one was offered in this project before. Returns it, or undefined. */
export function addOffer(app: AppContext, projectId: number, conversationId: string | null, type: OfferType, data: Record<string, unknown>): Offer | undefined {
  const db = intentDb(app);
  const key = keyOf(type, data);
  if (!key) return undefined;
  if (db.prepare('SELECT 1 FROM intent_offers WHERE project_id = ? AND type = ? AND key = ?').get(projectId, type, key)) return undefined;
  // At most 30 open offers per project: the oldest open ones go.
  const now = app.now().toISOString();
  const id = Number(db.prepare('INSERT INTO intent_offers (project_id, conversation_id, type, key, data, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(projectId, conversationId, type, key, JSON.stringify(data), 'open', now, now).lastInsertRowid);
  db.prepare("UPDATE intent_offers SET status = 'dismissed' WHERE project_id = ? AND status = 'open' AND id NOT IN (SELECT id FROM intent_offers WHERE project_id = ? AND status = 'open' ORDER BY id DESC LIMIT 30)").run(projectId, projectId);
  return offer(app, id);
}

export function offer(app: AppContext, id: number): Offer | undefined {
  const r = intentDb(app).prepare('SELECT * FROM intent_offers WHERE id = ?').get(id) as Row | undefined;
  return r ? offerOf(r) : undefined;
}

/** A project's open offers, oldest first. */
export function openOffers(app: AppContext, projectId: number): Offer[] {
  return (intentDb(app).prepare("SELECT * FROM intent_offers WHERE project_id = ? AND status = 'open' ORDER BY id").all(projectId) as Row[]).map(offerOf);
}

/** True when a decision like this is in the brief already (the same words, folded). */
function decided(app: AppContext, projectId: number, what: string): boolean {
  const k = what.toLowerCase().replace(/\W+/g, ' ').trim();
  return getBrief(app, projectId).decisions.some((d) => {
    const v = d.what.toLowerCase().replace(/\W+/g, ' ').trim();
    return v === k || v.includes(k) || k.includes(v);
  });
}

/** A decision heard in chat: an offer unless the brief has it already. */
export function offerDecision(app: AppContext, projectId: number, conversationId: string, what: string): Offer | undefined {
  if (decided(app, projectId, what)) return undefined;
  return addOffer(app, projectId, conversationId, 'decision', { what: clip(what, 300) });
}

/**
 * OK on an offer: it goes into the brief as the owner's. `edit` may change the words first (a
 * glossary word needs its meaning; a decision may get its why). Throws BriefError for a bad value.
 */
export function takeOffer(app: AppContext, id: number, edit: Record<string, unknown> = {}): Offer {
  const o = offer(app, id);
  if (!o || !ownProject(app, o.projectId)) throw new BriefError('No such suggestion.');
  if (o.status !== 'open') throw new BriefError('This suggestion was already answered.');
  const d = { ...o.data, ...Object.fromEntries(Object.entries(edit).filter(([, v]) => typeof v === 'string' && v.trim())) } as Record<string, string>;
  const pid = o.projectId;
  if (o.type === 'decision') addBriefItem(app, pid, 'decisions', { what: d.what, why: d.why ?? '', ...(o.conversationId ? { source: o.conversationId } : {}) }, 'owner');
  else if (o.type === 'glossary') {
    if (!String(d.meaning ?? '').trim()) throw new BriefError('Give what the word means.');
    addBriefItem(app, pid, 'glossary', { term: d.term, meaning: d.meaning }, 'owner');
  } else {
    const s = o.data as BriefSuggestion;
    const value = String(d.value ?? '').trim();
    if (!value) throw new BriefError('The suggestion is empty.');
    if ('list' in s) {
      const src = o.conversationId ? { source: o.conversationId } : {};
      if (s.list === 'questions') addBriefItem(app, pid, 'questions', { text: value, why: d.why ?? '', ...src }, 'owner');
      else if (s.list === 'assumptions') addBriefItem(app, pid, 'assumptions', { text: value, ...src }, 'owner');
      else if (s.list === 'decisions') addBriefItem(app, pid, 'decisions', { what: value, why: d.why ?? '', ...src }, 'owner');
      else if (s.list === 'risks') addBriefItem(app, pid, 'risks', { text: value }, 'owner');
      else addBriefItem(app, pid, 'doneMeans', { text: value, feature: '' }, 'owner');
    } else if (s.field === 'goal' || s.field === 'audience') updateBrief(app, pid, { [s.field]: value }, 'owner');
    else {
      const b = getBrief(app, pid);
      if (s.field === 'scope.first' || s.field === 'scope.later') {
        const k = s.field === 'scope.first' ? 'first' : 'later';
        updateBrief(app, pid, { scope: { [k]: [...b.scope[k], value] } }, 'owner');
      } else updateBrief(app, pid, { [s.field]: [...b[s.field], value] }, 'owner');
    }
  }
  intentDb(app).prepare("UPDATE intent_offers SET status = 'taken', data = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(d), app.now().toISOString(), id);
  return offer(app, id)!;
}

/** No to an offer (it is never offered again in this project). */
export function dismissOffer(app: AppContext, id: number): Offer {
  const o = offer(app, id);
  if (!o || !ownProject(app, o.projectId)) throw new BriefError('No such suggestion.');
  intentDb(app).prepare("UPDATE intent_offers SET status = 'dismissed', updated_at = ? WHERE id = ? AND status = 'open'").run(app.now().toISOString(), id);
  return offer(app, id)!;
}

export function dropOffers(app: AppContext, projectId: number): void {
  intentDb(app).prepare('DELETE FROM intent_offers WHERE project_id = ?').run(projectId);
}

/** One offer in a line for her ("what is waiting for his OK"). */
export function offerLine(o: Offer): string {
  const d = o.data as Record<string, string>;
  if (o.type === 'decision') return `#${o.id} decision ${JSON.stringify(d.what)}`;
  if (o.type === 'glossary') return `#${o.id} glossary word ${JSON.stringify(d.term)}`;
  return `#${o.id} ${d.field ?? d.list}: ${JSON.stringify(d.value)}`;
}
