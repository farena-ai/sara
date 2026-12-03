// T208 lead wiring (item 52, phone approvals): two more rows in the "Waiting on you" queue (src/project-asks.ts),
// answerable on the phone like the others:
//   plan          a plan drafted from the brief (group B) waits for OK: Yes makes the cards, Not now drops the draft;
//   intent-offer  a suggestion she caught in chat for the brief (group A): a decision or a brief change (Yes / Not
//                 now), or a new word for the glossary (answer with what it means, or Not now).
import type { AppContext } from './chat.ts';
import { addAskSource, type AskAction, type AskItem } from './project-asks.ts';
import { applyPlan, discardDraft, planDraftOf } from './project-plan.ts';
import { dismissOffer, offer, openOffers, takeOffer } from './intent/offers.ts';
import { EaseError } from './project-ease.ts';
import { en } from './i18n.ts';

const projects = (app: AppContext) => (app.planner?.projects() ?? []).filter((p) => !p.builtin && p.status === 'active');

addAskSource({
  id: 'plan',
  list: (app) =>
    projects(app).flatMap((p): AskItem[] => {
      const d = planDraftOf(app, p.id);
      if (!d) return [];
      const detail = `${d.milestones.length} milestones, ${d.cards.length} cards${d.drops.length ? `, ${d.drops.length} moved to Later` : ''}`;
      return [{ source: 'plan', id: String(p.id), projectId: p.id, projectName: p.name, kind: 'plan', title: d.replan ? `Re-plan of ${p.name}` : `Plan for ${p.name}`, detail, at: d.createdAt, actions: ['approve', 'decline'] }];
    }),
  answer: (app, id, a) => {
    const pid = Number(id);
    if (a.action === 'approve') {
      const plan = applyPlan(app, pid, 'owner');
      return `Made the plan: ${plan.milestones.length} milestones.`;
    }
    discardDraft(app, pid);
    return 'Dropped the draft.';
  },
});

addAskSource({
  id: 'intent-offer',
  list: (app) =>
    projects(app).flatMap((p) =>
      openOffers(app, p.id).map((o): AskItem => {
        const d = o.data as Record<string, string>;
        const title = o.type === 'decision' ? d.what : o.type === 'glossary' ? d.term : `${d.field ?? d.list}: ${d.value}`;
        const actions: AskAction[] = o.type === 'glossary' ? ['answer', 'decline'] : ['approve', 'decline'];
        return { source: 'intent-offer', id: String(o.id), projectId: p.id, projectName: p.name, kind: o.type === 'glossary' ? 'word' : 'suggestion', title: String(title ?? ''), detail: d.why ?? '', at: o.createdAt, actions, conversationId: o.conversationId };
      }),
    ),
  answer: (app, id, a) => {
    const o = offer(app, Number(id));
    if (!o) throw new EaseError(en('That is no longer waiting.'), 404);
    if (a.action === 'decline') {
      dismissOffer(app, o.id);
      return 'Left it out.';
    }
    takeOffer(app, o.id, o.type === 'glossary' ? { meaning: a.text ?? '' } : {});
    return 'Added to the brief.';
  },
});
