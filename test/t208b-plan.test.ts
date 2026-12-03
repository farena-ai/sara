// T208 group B: plan from the brief (draft shown for OK, apply, re-plan), the scope cut, risks and
// spikes, progress against the plan, and "done means" (suggestions, checklist, the test hook).
// Models are fakes. Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardFor } from '../src/board.ts';
import { checkDoneMeans, doneChecklist, doneMeansToTest, rulesDoneMeans, setDoneTestWriter, suggestDoneMeans } from '../src/done-means.ts';
import { addBriefItem, getBrief, updateBrief } from '../src/project-brief.ts';
import { applyPlan, discardDraft, draftText, mergeModelPlan, planCardsOf, planDeps, planFromBrief, planProgress, projectPlan, proposeScope, rulesDraft, setScope, sizeOf, spikeCard, suggestRisks, updateMilestone, updatePlanCard } from '../src/project-plan.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }, name = 'Recipe app') {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex' } as never);
  planDeps.model = null;
  t.after(() => {
    planDeps.model = undefined;
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId(name)!;
  return { app, pid, board: boardFor(app.planner!) };
}

test('T208b sizes: words decide a first guess', () => {
  assert.equal(sizeOf('Sign in with email'), 'L');
  assert.equal(sizeOf('Offline mode'), 'L');
  assert.equal(sizeOf('Footer links'), 'S');
  assert.equal(sizeOf('Recipes'), 'S');
  assert.equal(sizeOf('Show a list of saved recipes'), 'M');
});

test('T208b plan from the brief: a code project drafts milestones and cards; nothing is made until OK; OK makes cards with blockers and Later', async (t) => {
  const { app, pid, board } = setup(t);
  updateBrief(app, pid, { kind: 'web', goal: 'Save and share recipes', mustHave: ['Save a recipe', 'Sign in'], niceToHave: ['Share by link'], stack: { choice: 'PWA' } }, 'owner');
  addBriefItem(app, pid, 'risks', { text: 'Offline sync', spike: 'Sync one recipe offline' }, 'owner');
  const d = await planFromBrief(app, pid);
  assert.equal(d.source, 'rules');
  assert.deepEqual(d.milestones.map((m) => m.key), ['try', 'setup', 'first', 'later']);
  assert.deepEqual(d.cards.map((c) => [c.title, c.size, c.kind]), [
    ['Try first: Sync one recipe offline', 'S', 'spike'],
    ['Set up the project with PWA', 'S', 'step'],
    ['Build: Save a recipe', 'M', 'build'],
    ['Build: Sign in', 'L', 'build'],
    ['Test the first version end to end', 'M', 'test'],
    ['Later: Share by link', 'S', 'later'],
  ]);
  assert.deepEqual(d.cards[1].blockedBy, ['risk:r1'], 'setup waits for the spike');
  assert.deepEqual(d.cards[4].blockedBy, ['must:save a recipe', 'must:sign in']);
  assert.equal(app.planner!.tasks({ status: 'all', projectId: pid }).length, 0, 'a draft makes nothing');
  assert.match(draftText(d), /^Plan from brief version 2:\nTry first:\n- \[S\] Try first: Sync one recipe offline/);
  assert.ok(projectPlan(app, pid).draft, 'kept for the project page');
  // OK.
  const pl = applyPlan(app, pid, 'owner');
  assert.equal(pl.draft, null);
  assert.equal(pl.cards.length, 6);
  assert.equal(pl.milestones.length, 4);
  const later = pl.cards.find((c) => c.kind === 'later')!;
  assert.equal(later.column, 'Later', 'Later cards sit in a Later column');
  const test2 = pl.cards.find((c) => c.kind === 'test')!;
  assert.equal(test2.blockedBy.length, 2, 'blockers are card ids');
  assert.match(app.planner!.task(test2.taskId)!.notes, /^Plan: First version · size M\nBlocked by: "Build: Save a recipe", "Build: Sign in"$/);
  assert.equal(board.view(board.forProject(pid).id)!.cards.length, 6);
  assert.throws(() => applyPlan(app, pid, 'owner'), /no plan waiting/);
  assert.equal(projectPlan(app, pid).stale, false);
});

test('T208b re-plan: a brief change makes the plan stale; the re-plan drafts only new cards and drops; OK moves dropped ones to Later', async (t) => {
  const { app, pid } = setup(t);
  updateBrief(app, pid, { kind: 'web', mustHave: ['Save a recipe', 'Sign in'] }, 'owner');
  await planFromBrief(app, pid);
  applyPlan(app, pid, 'owner');
  updateBrief(app, pid, { audience: 'Home cooks' }, 'owner');
  assert.equal(projectPlan(app, pid).stale, false, 'the audience is not a plan field');
  updateBrief(app, pid, { mustHave: ['Save a recipe', 'Search recipes'] }, 'owner');
  const pl = projectPlan(app, pid);
  assert.deepEqual([pl.stale, pl.staleFields], [true, ['mustHave']]);
  const d = await planFromBrief(app, pid);
  assert.equal(d.replan, true);
  assert.deepEqual(d.cards.map((c) => c.title), ['Build: Search recipes']);
  assert.deepEqual(d.drops.map((x) => x.title), ['Build: Sign in']);
  assert.match(draftText(d), /^Re-plan from brief version 3:[\s\S]*No longer in the brief \(moved to Later on OK\): "Build: Sign in"/);
  const after = applyPlan(app, pid, 'her');
  assert.equal(after.stale, false);
  const signIn = after.cards.find((c) => c.title === 'Build: Sign in')!;
  assert.deepEqual([signIn.kind, signIn.column], ['later', 'Later'], 'moved, never deleted');
  assert.equal(after.cards.length, 5);
  // Not now.
  updateBrief(app, pid, { mustHave: ['Save a recipe', 'Search recipes', 'Print'] }, 'owner');
  await planFromBrief(app, pid);
  assert.equal(discardDraft(app, pid), true);
  assert.equal(projectPlan(app, pid).draft, null);
});

test('T208b plan for a document: outline, draft per part, review; her model words it only when valid', async (t) => {
  const { app, pid } = setup(t, 'Grant report');
  updateBrief(app, pid, { kind: 'document', goal: 'Win the city grant', mustHave: ['Budget', 'Impact'], style: { tone: 'warm', readingLevel: 'plain' } }, 'owner');
  const r = rulesDraft(getBrief(app, pid), { id: pid, workspace: null }, NOW);
  assert.deepEqual(r.milestones.map((m) => m.title), ['Outline', 'First draft', 'Review and finish']);
  assert.deepEqual(r.cards.map((c) => c.title), ['Outline the sections', 'Gather the facts and sources', 'Write: Budget', 'Write: Impact', 'Read it through as the reader', 'Edit for warm, plain', 'Final layout and export']);
  // Her model: titles, sizes, blockers change; a blocker on a later card and unknown keys are ignored.
  const merged = mergeModelPlan(r, { milestones: [{ key: 'draft', title: 'Write it' }], cards: [{ key: 'must:budget', title: 'Write the budget section', size: 'L', blockedBy: ['step:outline', 'step:final'] }, { key: 'nope', title: 'x' }] });
  assert.equal(merged.source, 'her');
  assert.equal(merged.milestones[1].title, 'Write it');
  const budget = merged.cards.find((c) => c.key === 'must:budget')!;
  assert.deepEqual([budget.title, budget.size, budget.blockedBy], ['Write the budget section', 'L', ['step:outline']]);
  assert.equal(merged.cards.length, r.cards.length);
  assert.equal(mergeModelPlan(r, undefined), r);
  planDeps.model = async (_a, _s, prompt) => {
    assert.match(prompt, /PLAN:\n\{"milestones"/);
    return '```json\n{"cards":[{"key":"step:outline","title":"Sketch the outline"}]}\n```';
  };
  const d = await planFromBrief(app, pid);
  assert.equal(d.source, 'her');
  assert.equal(d.cards[0].title, 'Sketch the outline');
  planDeps.model = async () => 'not json';
  assert.equal((await planFromBrief(app, pid)).source, 'rules');
  planDeps.model = async () => {
    throw new Error('down');
  };
  assert.equal((await planFromBrief(app, pid)).source, 'rules', 'a failing model leaves the rules');
});

test('T208b scope: the cut is proposed and saved; later items become Later cards and can come back', async (t) => {
  const { app, pid, board } = setup(t);
  updateBrief(app, pid, { kind: 'web', mustHave: ['Save a recipe', 'Sign in'], niceToHave: ['Share by link'] }, 'owner');
  assert.deepEqual(await proposeScope(app, pid), { first: ['Save a recipe', 'Sign in'], later: ['Share by link'], source: 'rules' });
  planDeps.model = async () => '{"first":["Save a recipe"],"later":["Sign in","Share by link"]}';
  assert.deepEqual(await proposeScope(app, pid), { first: ['Save a recipe'], later: ['Sign in', 'Share by link'], source: 'her' });
  planDeps.model = async () => '{"first":["Save a recipe","Invented"],"later":[]}';
  assert.equal((await proposeScope(app, pid)).source, 'rules', 'her cut must use the same items');
  planDeps.model = null;
  await planFromBrief(app, pid);
  applyPlan(app, pid, 'owner');
  const r = setScope(app, pid, { first: ['Save a recipe'], later: ['Sign in', 'Share by link'] }, 'owner');
  assert.deepEqual(r.brief.scope, { first: ['Save a recipe'], later: ['Sign in', 'Share by link'] });
  assert.equal(r.laterCards, 1, 'the planned Sign in card moved to Later; Share by link had one already');
  const signIn = planCardsOf(app, pid).find((c) => c.key === 'later:sign in')!;
  assert.equal(board.column(board.card(signIn.taskId)!.columnId)!.name, 'Later');
  const back = setScope(app, pid, { first: ['Save a recipe', 'Sign in'], later: ['Share by link'] }, 'her');
  assert.equal(back.movedBack, 1);
  assert.equal(board.column(board.card(signIn.taskId)!.columnId)!.role, 'todo');
  assert.equal(getBrief(app, pid).updatedBy, 'her');
  // Without a plan: a new later item gets its own Later card.
  const { app: app2, pid: p2, board: b2 } = setup(t, 'Notes app');
  const r2 = setScope(app2, p2, { first: ['Write notes'], later: ['Tags'] }, 'owner');
  assert.equal(r2.laterCards, 1);
  assert.deepEqual(b2.view(b2.forProject(p2).id)!.cards.map((c) => c.title), ['Later: Tags']);
  assert.throws(() => setScope(app2, p2, { first: 'x', later: [] }, 'owner'), /two lists/);
});

test('T208b risks: suggestions from the brief; a spike card at the top of To do; done marks the risk tried out', async (t) => {
  const { app, pid, board } = setup(t);
  updateBrief(app, pid, { kind: 'mobile', goal: 'Offline recipes', mustHave: ['Sign in', 'Pay for premium'] }, 'owner');
  const sug = suggestRisks(getBrief(app, pid));
  assert.ok(sug.some((s) => /offline/i.test(s.text)));
  assert.ok(sug.some((s) => /Sign-in/.test(s.text)));
  assert.ok(sug.some((s) => /Payments/.test(s.text)));
  assert.ok(sug.some((s) => /Store review/.test(s.text)));
  assert.ok(sug.every((s) => s.spike));
  addBriefItem(app, pid, 'risks', { text: sug[0].text, spike: sug[0].spike }, 'owner');
  assert.ok(!suggestRisks(getBrief(app, pid)).some((s) => s.text === sug[0].text), 'added ones are not suggested again');
  const bid = board.forProject(pid).id;
  board.addCard(bid, { title: 'Something already here' });
  const r = spikeCard(app, pid, 'r1', 'owner');
  assert.equal(r.created, true);
  assert.equal(board.view(bid)!.cards[0].id, r.taskId, 'at the top');
  assert.deepEqual(spikeCard(app, pid, 'r1', 'owner'), { taskId: r.taskId, created: false });
  assert.throws(() => spikeCard(app, pid, 'r9', 'owner'), /No such risk/);
  board.moveToRole(r.taskId, 'done', 'me');
  planProgress(app, pid);
  assert.equal(getBrief(app, pid).risks[0].status, 'spiked');
});

test('T208b progress: points, pace (a guess, then history), slipped targets, blocked cards and unplanned ones', async (t) => {
  const { app, pid, board } = setup(t);
  assert.equal(planProgress(app, pid).planned, false);
  updateBrief(app, pid, { kind: 'web', mustHave: ['Save a recipe', 'Sign in'], niceToHave: ['Share by link'] }, 'owner');
  await planFromBrief(app, pid);
  const pl = applyPlan(app, pid, 'owner');
  let p = planProgress(app, pid);
  // setup S1 + save M2 + sign in L4 + test M2 = 9 (Later is not counted until done).
  assert.deepEqual(p.points, { total: 9, done: 0, left: 9 });
  assert.deepEqual(p.pace, { pointsPerWeek: 6, basis: 'guess' });
  assert.equal(p.daysLeft, 11);
  assert.equal(p.finishBy, '2026-12-14');
  const testCard = pl.cards.find((c) => c.kind === 'test')!;
  assert.deepEqual(p.blocked.find((x) => x.taskId === testCard.taskId)?.by, ['Build: Save a recipe', 'Build: Sign in']);
  const setupCard = pl.cards.find((c) => c.key === 'step:setup')!;
  board.moveToRole(setupCard.taskId, 'done', 'me');
  const first = pl.milestones.find((m) => m.key === 'first')!;
  updateMilestone(app, pid, first.id, { target: '2026-12-01' });
  board.addCard(board.forProject(pid).id, { title: 'Unplanned idea' });
  p = planProgress(app, pid);
  assert.equal(p.pace.basis, 'history');
  assert.equal(p.pace.pointsPerWeek, 0.3);
  assert.equal(p.points.done, 1);
  const fm = p.milestones.find((m) => m.id === first.id)!;
  assert.deepEqual([fm.slipped, fm.cards, fm.done], [true, 3, 0]);
  assert.deepEqual(p.slipped.map((s) => [s.title, s.why]), [['First version', 'target']]);
  assert.equal(p.unplanned, 1);
  assert.throws(() => updateMilestone(app, pid, first.id, { target: 'soon' }), /target date/);
  assert.equal(updatePlanCard(app, pid, testCard.taskId, { size: 'S', blockedBy: [testCard.taskId, setupCard.taskId, 99999] }).blockedBy.join(), String(setupCard.taskId));
  assert.throws(() => updatePlanCard(app, pid, testCard.taskId, { size: 'XL' }), /S, M or L/);
});

test('T208b done means: suggestions for code and documents; check needs evidence; a code item becomes a test card or goes to the hook', async (t) => {
  const { app, pid } = setup(t);
  updateBrief(app, pid, { kind: 'web', audience: 'home cooks', mustHave: ['Save a recipe'], constraints: ['No login for now'] }, 'owner');
  const code = rulesDoneMeans(getBrief(app, pid), false);
  assert.deepEqual(code.map((x) => x.text), ['Save a recipe works from start to end, and a test shows it.', 'It keeps to: No login for now.', 'Someone from home cooks can use it without help.']);
  planDeps.model = async () => '{"items":[{"feature":"Save a recipe","text":"Tap Save and the recipe is in My recipes after a restart."}]}';
  const s = await suggestDoneMeans(app, pid);
  assert.deepEqual([s.source, s.items[0].text], ['her', 'Tap Save and the recipe is in My recipes after a restart.']);
  planDeps.model = null;
  const dm = addBriefItem(app, pid, 'doneMeans', { feature: 'Save a recipe', text: code[0].text }, 'owner');
  assert.equal((await suggestDoneMeans(app, pid)).items.length, 2, 'the one added is not suggested again');
  // Without group C's writer: a card to write the test, once.
  const r = await doneMeansToTest(app, pid, dm.id, 'owner');
  assert.ok(r.taskId);
  assert.match(app.planner!.task(r.taskId!)!.title, /^Write a test: Save a recipe works/);
  assert.equal((await doneMeansToTest(app, pid, dm.id, 'owner')).taskId, r.taskId);
  // Group C's writer.
  const off = setDoneTestWriter(async (_a, _p, item) => ({ test: `test/${item.id}.test.ts`, message: 'Wrote it.' }));
  t.after(off);
  assert.deepEqual(await doneMeansToTest(app, pid, dm.id, 'her'), { test: 'test/dm1.test.ts', message: 'Wrote it.' });
  assert.equal(getBrief(app, pid).doneMeans[0].test, 'test/dm1.test.ts');
  off();
  await assert.rejects(doneMeansToTest(app, pid, 'dm9', 'owner'), /No such/);
  assert.throws(() => checkDoneMeans(app, pid, dm.id, 'met', '', 'owner'), /evidence/);
  assert.throws(() => checkDoneMeans(app, pid, dm.id, 'great', 'x', 'owner'), /met, failed or open/);
  const it = checkDoneMeans(app, pid, dm.id, 'met', 'test/dm1.test.ts passed', 'her');
  assert.deepEqual([it.status, it.evidence], ['met', 'test/dm1.test.ts passed']);
  const c = doneChecklist(app, pid);
  assert.deepEqual([c.writing, c.total, c.met, c.open], [false, 1, 1, 0]);
  // A document: a checklist, never a test.
  const { app: app2, pid: p2 } = setup(t, 'Policy');
  updateBrief(app2, p2, { kind: 'document', mustHave: ['Leave rules'], style: { readingLevel: 'plain' } }, 'owner');
  assert.deepEqual(rulesDoneMeans(getBrief(app2, p2), true).map((x) => x.text), ['It covers Leave rules, with the facts checked.', 'It reads at plain level.']);
  const d2 = addBriefItem(app2, p2, 'doneMeans', { text: 'Under two pages' }, 'owner');
  await assert.rejects(doneMeansToTest(app2, p2, d2.id, 'owner'), /checklist, not tests/);
  assert.equal(doneChecklist(app2, p2).writing, true);
});
