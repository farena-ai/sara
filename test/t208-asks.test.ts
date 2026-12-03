// T208 lead wiring (item 52): plan drafts (group B) and her brief suggestions (group A) wait in the
// "Waiting on you" queue and are answered there (and so on the phone). Fakes only; the owner is Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../src/t208-asks.ts';
import { answerAsk, listAsks } from '../src/project-asks.ts';
import { updateBrief, getBrief } from '../src/project-brief.ts';
import { planDraftOf, planFromBrief, planDeps } from '../src/project-plan.ts';
import { addOffer } from '../src/intent/offers.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00.000Z') });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  planDeps.model = null;
  t.after(() => {
    planDeps.model = undefined;
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Recipe app')!;
  const conv = app.store.createConversation({ title: 'Recipe app', projectId: pid });
  return { app, pid, conv };
}

test('T208 asks: a plan draft waits for OK; Yes makes it, Not now drops it', async (t) => {
  const { app, pid } = setup(t);
  updateBrief(app, pid, { kind: 'web', goal: 'Share family recipes', mustHave: ['Add a recipe', 'Search recipes'] }, 'owner');
  await planFromBrief(app, pid);
  const row = listAsks(app).find((a) => a.source === 'plan');
  assert.ok(row, 'the draft is waiting');
  assert.deepEqual([row.kind, row.actions, row.projectId], ['plan', ['approve', 'decline'], pid]);
  assert.match(await answerAsk(app, 'plan', row.id, { action: 'approve' }), /^Made the plan/);
  assert.equal(planDraftOf(app, pid), null);
  assert.equal(listAsks(app).some((a) => a.source === 'plan'), false);
  await planFromBrief(app, pid);
  const again = listAsks(app).find((a) => a.source === 'plan')!;
  assert.equal(await answerAsk(app, 'plan', again.id, { action: 'decline' }), 'Dropped the draft.');
  assert.equal(planDraftOf(app, pid), null);
});

test('T208 asks: her suggestions wait; a decision is added with Yes, a word needs its meaning, Not now leaves it out', async (t) => {
  const { app, pid, conv } = setup(t);
  addOffer(app, pid, conv.id, 'decision', { what: 'Use SQLite', why: 'One file, no server' });
  addOffer(app, pid, conv.id, 'glossary', { term: 'Pantry' });
  addOffer(app, pid, conv.id, 'decision', { what: 'Add logins' });
  const rows = listAsks(app).filter((a) => a.source === 'intent-offer');
  assert.equal(rows.length, 3);
  const sqlite = rows.find((r) => r.title === 'Use SQLite')!;
  const pantry = rows.find((r) => r.title === 'Pantry')!;
  const logins = rows.find((r) => r.title === 'Add logins')!;
  assert.deepEqual([sqlite.kind, sqlite.actions, sqlite.conversationId], ['suggestion', ['approve', 'decline'], conv.id]);
  assert.deepEqual([pantry.kind, pantry.actions], ['word', ['answer', 'decline']]);
  await answerAsk(app, 'intent-offer', sqlite.id, { action: 'approve' });
  await assert.rejects(answerAsk(app, 'intent-offer', pantry.id, { action: 'answer' }), /Write an answer first/);
  await answerAsk(app, 'intent-offer', pantry.id, { action: 'answer', text: 'The saved ingredients list' });
  assert.equal(await answerAsk(app, 'intent-offer', logins.id, { action: 'decline' }), 'Left it out.');
  const b = getBrief(app, pid);
  assert.deepEqual(b.decisions.map((d) => d.what), ['Use SQLite']);
  assert.deepEqual(b.glossary.map((g) => [g.term, g.meaning]), [['Pantry', 'The saved ingredients list']]);
  assert.equal(listAsks(app).some((a) => a.source === 'intent-offer'), false);
});
