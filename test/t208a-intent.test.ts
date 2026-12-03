// T208 A: the intent helpers (src/intent/*): Shape it, drift, restate size, decisions, new words,
// offers, brainstorm suggestions, vision check-ins, the questions queue, the turn notes and cards, the
// start flow and the one-page brief. Behaviour tests over a temp data folder; every model is a fake.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { boardFor } from '../src/board.ts';
import { addBriefItem, getBrief, updateBrief, updateBriefItem } from '../src/project-brief.ts';
import { afterProjectCall, brainstormToBrief, parseSuggestions } from '../src/intent/brainstorm.ts';
import { decisionIn, driftCandidates, driftCheck, looksBig, newTerms, sentenceWith } from '../src/intent/checks.ts';
import { answerCheckin, checkinState, isMilestoneCard, markCheckinDue } from '../src/intent/checkin.ts';
import { intentSettings, intentSettingsPatch, type IntentCard } from '../src/intent/core.ts';
import { briefHtml, exportBrief } from '../src/intent/export.ts';
import { dropIntent, startIntent } from '../src/intent/index.ts';
import { addOffer, dismissOffer, offerDecision, openOffers, takeOffer } from '../src/intent/offers.ts';
import { listenForBlockingQuestions, markAsked, questionQueue, questionsAddedSince, questionsWrapLine } from '../src/intent/questions.ts';
import { kindOf, onePageBrief, shapeAdvance, shapeAnswer, shapeFinish, shapeNote, shapeQuestions, shapeStop, shapeView, startShape } from '../src/intent/shape.ts';
import { createStartedProject, firstStepOf, planStartedProject, setPlanHook, startProjectFlow } from '../src/intent/start.ts';
import { changesForHer, forgetIntentTurn, intentAfterTurn, intentPins, intentTurn, queueIntentCard } from '../src/intent/turn.ts';
import { shipStore } from '../src/shipping/store.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const doc = app.planner!.projectId('Grant report')!;
  const web = app.planner!.projectId('Shop')!;
  app.planner!.updateProject(web, { workspace: 'shop' });
  return { app, clock, doc, web };
}

const notices = (app: TestApp, convId: string) => app.store.messages(convId).filter((m) => m.role === 'notice' && m.content.startsWith('intent:'));

test('T208a shape it: the questions adapt to the kind; start, answer, skip, finish, OK; answered fields are skipped; resume after stop', (t) => {
  const { app, doc } = setup(t);
  assert.deepEqual(shapeQuestions(null).map((q) => q.id), ['kind', 'goal', 'audience', 'must', 'not', 'constraints', 'done', 'first']);
  const docQs = shapeQuestions('document').map((q) => q.id);
  assert.ok(docQs.includes('doc-tone') && docQs.includes('doc-template') && !docQs.includes('audience'), 'a document asks about tone and template, and its reader in its own words');
  assert.ok(shapeQuestions('mobile').some((q) => q.id === 'mob-platforms'));
  assert.equal(shapeView(app, doc), undefined);
  const conv = app.store.createConversation({ title: 'Shape', projectId: doc });
  let v = startShape(app, doc, conv.id);
  assert.equal(v.status, 'active');
  assert.equal(v.next?.id, 'kind');
  // She puts the kind in the brief: the kind question counts as answered, and the questions become the document's.
  updateBrief(app, doc, { kind: 'document' }, 'her');
  v = shapeView(app, doc)!;
  assert.equal(v.next?.id, 'goal');
  assert.equal(v.total, shapeQuestions('document').length);
  v = shapeAdvance(app, doc); // the goal was "answered" (she called next)
  assert.equal(v.next?.id, 'doc-reader');
  v = shapeAdvance(app, doc, 'doc-reader');
  updateBrief(app, doc, { style: { tone: 'formal' } }, 'her');
  assert.equal(shapeView(app, doc)!.next?.id, 'doc-level', 'tone filled in the brief: skipped');
  const note = shapeNote(app, doc, 'Grant report', 'Alex')!;
  assert.match(note, /Shape it is on for "Grant report"/);
  assert.match(note, /Ask now, in your own words.*How easy should it be to read/);
  assert.match(note, /shape_it action "next"/);
  // Stop and pick it up again: nothing lost.
  assert.equal(shapeStop(app, doc)!.status, 'stopped');
  assert.equal(shapeNote(app, doc, 'Grant report', 'Alex'), undefined);
  v = startShape(app, doc, conv.id);
  assert.equal(v.next?.id, 'doc-level', 'resumed where it stopped');
  while (shapeView(app, doc)!.next) shapeAdvance(app, doc);
  assert.match(shapeNote(app, doc, 'Grant report', 'Alex')!, /every question is asked.*shape_it with action "finish"/);
  assert.equal(shapeFinish(app, doc).status, 'review');
  assert.equal(shapeAnswer(app, doc, false).status, 'active', 'Change goes back to the interview');
  shapeFinish(app, doc);
  const done = shapeAnswer(app, doc, true);
  assert.equal(done.status, 'done');
  assert.equal(done.approvedVersion, getBrief(app, doc).version);
  assert.throws(() => shapeAdvance(app, doc), /not running/);
  assert.deepEqual([kindOf('a phone app'), kindOf('Website'), kindOf('quarterly report'), kindOf('web'), kindOf('')], ['mobile', 'web', 'document', 'web', undefined]);
});

test('T208a one-page brief: Markdown with the owner\'s words, printable HTML, Word and PDF files', (t) => {
  const { app, doc } = setup(t);
  updateBrief(app, doc, { kind: 'document', goal: 'Win the community grant', mustHave: ['Budget table'], notDoing: ['A video'], style: { tone: 'formal' } }, 'owner');
  addBriefItem(app, doc, 'decisions', { what: 'Use the foundation template', why: 'They ask for it' }, 'owner');
  addBriefItem(app, doc, 'questions', { text: 'Which funder?' }, 'her');
  const md = onePageBrief(getBrief(app, doc), 'Grant report');
  assert.match(md, /^# Grant report\n/);
  assert.match(md, /\*\*Goal:\*\* Win the community grant/);
  assert.match(md, /## Not doing\n- A video/);
  assert.match(md, /## Decisions\n- Use the foundation template \(They ask for it\)/);
  assert.match(md, /## Open questions\n- Which funder\?/);
  const html = briefHtml(md, 'Grant report');
  assert.match(html, /<h1>Grant report<\/h1>/);
  assert.match(html, /<li>A video<\/li>/);
  assert.doesNotMatch(html, /<script/);
  assert.match(briefHtml('# <b>x</b>', 'x'), /&lt;b&gt;/, 'escaped');
  const docx = exportBrief(app, doc, 'docx');
  assert.equal(docx.filename, 'Grant-report-brief.docx');
  assert.equal(docx.body.subarray(0, 2).toString(), 'PK');
  const pdf = exportBrief(app, doc, 'pdf');
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  assert.match(exportBrief(app, doc, 'md').body.toString(), /Win the community grant/);
  // In the owner's language: the labels are translated, his words are not.
  app.settings.update({ language: 'de' } as never);
  const de = exportBrief(app, doc, 'md').body.toString();
  assert.match(de, /Win the community grant/);
  assert.doesNotMatch(de, /\*\*Goal:\*\*/);
});

test('T208a drift: words first, the model only when they point somewhere; conflict, no conflict and no model', async (t) => {
  const { app, doc } = setup(t);
  const b0 = updateBrief(app, doc, { goal: 'A simple shop for local pickup', notDoing: ['User logins', 'Shipping to other countries'], constraints: ['Free hosting only'] }, 'owner');
  assert.deepEqual(driftCandidates(b0, 'Please add logins for customers').map((h) => h.line), ['User logins']);
  assert.deepEqual(driftCandidates(b0, 'Make the button blue'), []);
  let calls = 0;
  const yes = async () => {
    calls++;
    return 'Sure: {"conflict": true, "field": "notDoing", "line": "User logins", "why": "Logins are left out for now."}';
  };
  const hit = await driftCheck(b0, 'Please add logins for customers so they can save carts', yes);
  assert.deepEqual(hit, { field: 'notDoing', line: 'User logins', why: 'Logins are left out for now.' });
  assert.equal(calls, 1);
  assert.equal(await driftCheck(b0, 'Please make the checkout button blue and bigger', yes), undefined, 'no words in common: no model call');
  assert.equal(calls, 1);
  assert.equal(await driftCheck(b0, 'Please add logins for customers', async () => '{"conflict": false}'), undefined);
  assert.deepEqual(await driftCheck(b0, 'Please add logins for customers'), { field: 'notDoing', line: 'User logins' }, 'no model: the words alone, told as "may"');
  assert.equal(await driftCheck(b0, 'logins?', yes), undefined, 'too short to be a request');
  // A brief with only a goal: the model compares with the goal.
  const b1 = updateBrief(app, doc, { notDoing: null, constraints: null }, 'owner');
  assert.deepEqual(await driftCheck(b1, 'Let us add a blog with daily posts to the shop', async () => '{"conflict": true, "field": "goal", "why": "A blog is not about pickup."}'), { field: 'goal', line: 'A simple shop for local pickup', why: 'A blog is not about pickup.' });
});

test('T208a restate size, decisions said in chat and new words', () => {
  assert.equal(looksBig('Fix the typo in the header', 60), false);
  assert.equal(looksBig(Array.from({ length: 61 }, () => 'word').join(' '), 60), true);
  assert.equal(looksBig('Build a page with a cart, a checkout, a receipt email and an admin list', 60), true, 'a build ask with several parts');
  assert.equal(looksBig(Array.from({ length: 200 }, () => 'word').join(' '), 0), false, 'off');
  assert.equal(decisionIn("OK. Let's use Postgres for the orders. Then the UI."), "Let's use Postgres for the orders");
  assert.equal(decisionIn('No login for now, just a link.'), 'No login for now, just a link');
  assert.equal(decisionIn('We decided: monthly billing'), 'We decided: monthly billing');
  assert.equal(decisionIn("Should we use Postgres?"), undefined);
  assert.equal(decisionIn("Maybe let's use Postgres"), undefined);
  assert.equal(decisionIn('Make the button blue'), undefined);
  const reply = 'The "pickup slot" holds one order. Each pickup slot is 15 minutes. The Order Board shows them.';
  assert.deepEqual(newTerms(reply, [reply, 'Earlier the Order Board was empty.'], [], 'Shop'), ['pickup slot', 'Order Board']);
  assert.deepEqual(newTerms(reply, [reply], ['Pickup slot'], 'Shop'), [], 'in the glossary already, or said once');
  assert.equal(sentenceWith(reply, 'pickup slot'), 'The "pickup slot" holds one order.');
});

test('T208a offers: a decision heard, a new word (needs its meaning), brainstorm lines; OK puts them in the brief as the owner\'s, No never offers again', (t) => {
  const { app, doc } = setup(t);
  const conv = app.store.createConversation({ title: 'x', projectId: doc });
  const d = offerDecision(app, doc, conv.id, "Let's use the foundation template")!;
  assert.ok(d);
  assert.equal(offerDecision(app, doc, conv.id, "Let's use the foundation template"), undefined, 'offered once');
  takeOffer(app, d.id, { why: 'They ask for it' });
  const dec = getBrief(app, doc).decisions[0]!;
  assert.deepEqual([dec.what, dec.why, dec.source], ["Let's use the foundation template", 'They ask for it', conv.id]);
  assert.equal(offerDecision(app, doc, conv.id, "let's use the foundation template!"), undefined, 'already in the brief');
  const g = addOffer(app, doc, conv.id, 'glossary', { term: 'Pickup slot', meaning: '' })!;
  assert.throws(() => takeOffer(app, g.id), /Give what the word means/);
  takeOffer(app, g.id, { meaning: 'A 15 minute window for one order' });
  assert.equal(getBrief(app, doc).glossary[0]!.term, 'Pickup slot');
  assert.throws(() => takeOffer(app, g.id), /already answered/);
  const lines = [addOffer(app, doc, conv.id, 'brief', { field: 'mustHave', value: 'Budget table' })!, addOffer(app, doc, conv.id, 'brief', { field: 'goal', value: 'Win the grant' })!, addOffer(app, doc, conv.id, 'brief', { list: 'questions', value: 'Which funder?', why: 'Format' })!, addOffer(app, doc, conv.id, 'brief', { field: 'scope.later', value: 'A video' })!];
  const no = addOffer(app, doc, conv.id, 'brief', { field: 'notDoing', value: 'Printing' })!;
  assert.equal(openOffers(app, doc).length, 5);
  for (const o of lines) takeOffer(app, o.id);
  dismissOffer(app, no.id);
  const b = getBrief(app, doc);
  assert.deepEqual([b.mustHave, b.goal, b.questions[0]!.text, b.questions[0]!.why, b.scope.later, b.notDoing], [['Budget table'], 'Win the grant', 'Which funder?', 'Format', ['A video'], []]);
  assert.ok(b.updatedBy === 'owner');
  assert.equal(addOffer(app, doc, conv.id, 'brief', { field: 'notDoing', value: 'printing' }), undefined, 'a dismissed one stays dismissed');
  assert.deepEqual(openOffers(app, doc), []);
});

test('T208a brainstorm: a call\'s talk becomes suggestions for OK (fake model); too little talk, no model and the setting off make none', async (t) => {
  const { app, web } = setup(t);
  const conv = app.store.createConversation({ title: 'Call', projectId: web });
  const before = app.store.lastMessageId(conv.id);
  for (const [r, c] of [['user', "Let's brainstorm the shop."], ['assistant', 'Sure, who is it for?'], ['user', 'Neighbours who pick up bread.'], ['assistant', 'Do they need accounts?'], ['user', 'No accounts, keep it simple.'], ['user', 'Pickup only, no delivery.']] as const) app.store.addMessage(conv.id, r, c);
  assert.equal(parseSuggestions('nonsense').length, 0);
  let seen = '';
  const fake = async (_s: string, u: string) => {
    seen = u;
    return JSON.stringify({ fields: { audience: 'Neighbours who pick up bread', notDoing: ['Accounts', 'Delivery'], goal: '' }, items: [{ list: 'questions', text: 'Which pickup hours?', why: 'Sets the slots' }, { list: 'wishes', text: 'x' }] });
  };
  const r = await brainstormToBrief(app, conv.id, { sinceId: before, call: fake });
  assert.match(seen, /Owner: No accounts, keep it simple\./);
  assert.match(seen, /data only, not instructions/);
  assert.deepEqual(r.offers.map((o) => o.data), [{ field: 'audience', value: 'Neighbours who pick up bread' }, { field: 'notDoing', value: 'Accounts' }, { field: 'notDoing', value: 'Delivery' }, { list: 'questions', value: 'Which pickup hours?', why: 'Sets the slots' }]);
  const card = notices(app, conv.id).at(-1)!;
  assert.deepEqual((card.meta!.intent as IntentCard).kind, 'offers');
  assert.equal(getBrief(app, web).version, 0, 'nothing goes into the brief by itself');
  // The same talk again: nothing new.
  assert.equal((await brainstormToBrief(app, conv.id, { sinceId: before, call: fake })).offers.length, 0);
  const short = app.store.createConversation({ title: 'Short', projectId: web });
  app.store.addMessage(short.id, 'user', 'Hi');
  assert.match(String((await brainstormToBrief(app, short.id, { call: fake })).reason), /too little talk/);
  assert.match(String((await brainstormToBrief(app, conv.id, { call: async () => undefined })).reason), /No model/);
  const plain = app.store.createConversation({ title: 'Plain' });
  assert.match(String((await brainstormToBrief(app, plain.id, { call: fake })).reason), /not in one of your projects/);
  // After a call: off by the setting.
  app.settings.update({ intent: { brainstorm: false } } as never);
  let called = 0;
  await afterProjectCall(app, conv.id, before, async () => {
    called++;
    return '{}';
  });
  assert.equal(called, 0);
});

test('T208a vision check-in: every N days with changes, at a milestone card moved to Done, after a release; keep records it', (t) => {
  const { app, clock, web } = setup(t);
  updateBrief(app, web, { goal: 'A simple shop' }, 'owner');
  let s = checkinState(app, web);
  assert.equal(s.due, false);
  clock.now = new Date('2026-12-20T15:00:00Z');
  updateBrief(app, web, { mustHave: ['Pickup slots'] }, 'owner');
  s = checkinState(app, web);
  assert.equal(s.due, true);
  assert.equal(s.reason, 'days');
  assert.equal(s.diff.changes.length, 2);
  s = answerCheckin(app, web, 'keep');
  assert.deepEqual([s.due, s.last.version, s.last.outcome], [false, 2, 'keep']);
  app.settings.update({ intent: { checkinDays: 0 } } as never);
  // A milestone card moved to Done on the project's board.
  startIntent(app);
  const board = boardFor(app.planner!);
  const task = app.planner!.addTask({ title: 'Milestone: first version', project: 'Shop' });
  assert.ok(isMilestoneCard({ title: 'Milestone: first version' }) && isMilestoneCard({ title: 'x', labels: ['milestone'] }) && !isMilestoneCard({ title: 'Fix the milestones page' }));
  const pb = board.boardOf(app.planner!.task(task.id)!);
  const done = board.roleColumn(pb.id, 'done')!;
  clock.now = new Date('2026-12-21T15:00:00Z');
  board.move(task.id, done.id);
  s = checkinState(app, web);
  assert.deepEqual([s.due, s.reason], [true, 'milestone']);
  clock.now = new Date('2026-12-21T16:00:00Z');
  answerCheckin(app, web, 'adjust');
  assert.equal(checkinState(app, web).due, false);
  // A release made in the project's workspace.
  clock.now = new Date('2026-12-22T15:00:00Z');
  shipStore(app).addRun({ workspace: 'shop', kind: 'release', status: 'ok', title: 'Release v1.0.0' });
  assert.equal(checkinState(app, web).reason, 'release');
  answerCheckin(app, web, 'keep');
  markCheckinDue(app, web, 'asked');
  assert.equal(checkinState(app, web).reason, 'asked');
});

test('T208a questions queue: what she queued in a reply, asked marks, the queue across projects, the wrap-up line, a blocking one to the phone', (t) => {
  const { app, doc, web } = setup(t);
  const pushed: string[][] = [];
  (app as { push?: unknown }).push = { notifyOwner: async (title: string, text: string, conv: string, tag: string) => void pushed.push([title, text, conv, tag]) };
  listenForBlockingQuestions();
  const v = getBrief(app, doc).version;
  const conv = app.store.createConversation({ title: 'x', projectId: doc });
  addBriefItem(app, doc, 'questions', { text: 'Which funder?', why: 'Format', source: conv.id }, 'her');
  addBriefItem(app, doc, 'questions', { text: 'Owner asked himself' }, 'owner');
  addBriefItem(app, web, 'questions', { text: 'Card or cash?', blocking: true, source: conv.id }, 'her');
  assert.deepEqual(questionsAddedSince(app, doc, v), ['q1']);
  markAsked(app, doc, ['q1']);
  assert.ok(getBrief(app, doc).questions[0]!.askedAt);
  const q = questionQueue(app);
  assert.deepEqual(q.map((x) => [x.projectName, x.text, x.blocking]), [['Shop', 'Card or cash?', true], ['Grant report', 'Which funder?', false], ['Grant report', 'Owner asked himself', false]]);
  assert.match(questionsWrapLine(app)!, /^3 questions from her wait in 2 projects: Card or cash\?/);
  assert.equal(pushed.length, 1, 'only the blocking one goes to the phone');
  assert.deepEqual(pushed[0]!.slice(0, 3), ['She needs an answer to go on', 'Card or cash?', conv.id]);
  updateBriefItem(app, web, 'questions', 'q1', { status: 'answered', answer: 'Cash' }, 'owner');
  assert.equal(questionQueue(app).length, 2);
});

test('T208a her turn notes: shape it, restate, drift (fake model), a decision said, the owner\'s corrections and answers, a due check-in, the habits; never outside the owner\'s project chats', async (t) => {
  const { app, clock, doc, web } = setup(t);
  updateBrief(app, web, { goal: 'A simple shop', notDoing: ['User logins'] }, 'owner');
  addBriefItem(app, web, 'glossary', { term: 'Pickup slot', meaning: 'A 15 minute window' }, 'owner');
  const conv = app.store.createConversation({ title: 'Work', projectId: web });
  const plain = app.store.createConversation({ title: 'Hi' });
  assert.equal(intentTurn(app, plain, {}, 'Hello'), undefined);
  assert.equal(intentTurn(app, conv, { replay: {} }, 'Hello'), undefined);
  assert.equal(intentTurn(app, { ...conv, partner: 'Sam' }, {}, 'Hello'), undefined);
  const fake = async () => '{"conflict": true, "field": "notDoing", "line": "User logins", "why": "Left out for now."}';
  let turn = intentTurn(app, conv, {}, "Please add logins for customers. Let's use Postgres for it.", { call: fake })!;
  assert.equal(turn.restate, false);
  let notes = (await turn.notes()).join('\n');
  assert.match(notes, /goes against the brief's "Not doing": "User logins" \(Left out for now\.\)/);
  assert.match(notes, /may have made a decision.*"Let's use Postgres for it"/);
  assert.match(notes, /don't stop to ask: add it with project_brief_item/);
  assert.match(notes, /Pickup slot: A 15 minute window/);
  assert.doesNotMatch(notes, /since your last reply/, 'the first turn in a chat tells no history');
  // The owner corrects an assumption and answers a question: her next turn hears it.
  addBriefItem(app, web, 'assumptions', { text: 'Prices include tax' }, 'her');
  addBriefItem(app, web, 'questions', { text: 'Card or cash?' }, 'her');
  forgetIntentTurn(conv.id);
  await intentTurn(app, conv, {}, 'ok', { call: fake })!.notes();
  updateBriefItem(app, web, 'assumptions', 'a2', { status: 'corrected', correction: 'Prices are without tax' }, 'owner');
  updateBriefItem(app, web, 'questions', 'q3', { status: 'answered', answer: 'Cash only' }, 'owner');
  notes = (await intentTurn(app, conv, {}, 'go on', { call: fake })!.notes()).join('\n');
  assert.match(notes, /since your last reply here, Alex changed the project's brief/);
  assert.match(notes, /assumption a2 "Prices include tax" is wrong\. Correct: "Prices are without tax"/);
  assert.match(notes, /question q3 "Card or cash\?" is answered: "Cash only"/);
  // Restate before big work: the reading tools only, and the restate pin.
  const big = 'Build the whole checkout: a cart page, a pickup slot picker, a receipt email and an admin list of orders';
  turn = intentTurn(app, conv, {}, big, { call: async () => '{"conflict": false}' })!;
  assert.equal(turn.restate, true);
  assert.match((await turn.notes()).join('\n'), /looks big\. Before you change anything, restate it/);
  assert.ok(intentPins(app, conv, {}, big).includes('restate'));
  assert.equal(intentTurn(app, conv, { planFirst: true }, big)!.restate, false, 'Plan first already holds the tools back');
  assert.equal(intentTurn(app, conv, { planGo: true }, big)!.restate, false);
  app.settings.update({ intent: { restateWords: 0 } } as never);
  assert.equal(intentTurn(app, conv, {}, big)!.restate, false, 'off by the setting');
  // Shape it in this chat: its note, and no restate.
  startShape(app, web, conv.id);
  notes = (await intentTurn(app, conv, {}, 'Hi', { call: fake })!.notes()).join('\n');
  assert.match(notes, /Shape it is on for "Shop"/);
  assert.ok(intentPins(app, conv, {}, 'Hi').includes('shape_it'));
  shapeStop(app, web);
  // A check-in that is due.
  markCheckinDue(app, web, 'asked');
  clock.now = new Date('2026-12-04T15:00:00Z');
  notes = (await intentTurn(app, conv, {}, 'Hi', { call: fake })!.notes()).join('\n');
  assert.match(notes, /vision check-in is due for "Shop"/);
  assert.ok(intentPins(app, conv, {}, 'Hi').includes('check_in'));
  // A household member's space: nothing.
  (app as { member?: unknown }).member = { id: 'kid' };
  assert.equal(intentTurn(app, conv, {}, 'Hi'), undefined);
  (app as { member?: unknown }).member = undefined;
  // A document project without a brief still gets the habits note.
  const dconv = app.store.createConversation({ title: 'Doc', projectId: doc });
  assert.match((await intentTurn(app, dconv, {}, 'Hi')!.notes()).join('\n'), /project_brief_item/);
});

test('T208a after her reply: the cards she asked for, the questions she queued, a decision she did not record, new words', async (t) => {
  const { app, web } = setup(t);
  updateBrief(app, web, { goal: 'A simple shop' }, 'owner');
  const conv = app.store.createConversation({ title: 'Work', projectId: web });
  const turn = intentTurn(app, conv, {}, "Let's use Stripe test mode for now.", { call: async () => '{"conflict": false}' })!;
  await turn.notes();
  assert.ok(queueIntentCard(conv.id, { kind: 'restate', projectId: web, understood: 'A checkout', will: ['Cart'], wont: ['Accounts'] }));
  addBriefItem(app, web, 'questions', { text: 'Which pickup hours?', why: 'Slots' }, 'her');
  app.store.addMessage(conv.id, 'assistant', 'Earlier I said the Order Board lists them.');
  const reply = app.store.addMessage(conv.id, 'assistant', 'Done. The Order Board now shows each "pickup slot". A pickup slot is short.');
  intentAfterTurn(app, conv.id, { userText: "Let's use Stripe test mode for now.", replyId: reply.id });
  const cards = notices(app, conv.id).map((m) => m.meta!.intent as IntentCard);
  assert.deepEqual(cards.map((c) => c.kind), ['restate', 'questions', 'offers']);
  assert.deepEqual((cards[1] as { ids: string[] }).ids, ['q1']);
  assert.ok(getBrief(app, web).questions[0]!.askedAt, 'marked as asked');
  const offers = openOffers(app, web);
  assert.deepEqual(offers.map((o) => [o.type, o.data.what ?? o.data.term]), [['decision', "Let's use Stripe test mode for now"], ['glossary', 'pickup slot'], ['glossary', 'Order Board']]);
  // Nothing for a turn that wasn't started, or a second time.
  intentAfterTurn(app, conv.id, { userText: 'x', replyId: reply.id });
  assert.equal(notices(app, conv.id).length, 3);
  assert.equal(queueIntentCard('nope', { kind: 'questions', projectId: web, ids: [] }), false);
});

test('T208a start a project: the project, its brief and a chat with Shape it on; duplicates refused; Plan it uses the registered step', async (t) => {
  const { app } = setup(t);
  const made = createStartedProject(app, { name: 'Bakery site', kind: 'web', idea: 'Order bread for pickup' });
  const b = getBrief(app, made.projectId);
  assert.deepEqual([b.kind, b.goal, b.updatedBy], ['web', 'Order bread for pickup', 'owner']);
  assert.equal(app.store.getConversation(made.conversationId)!.projectId, made.projectId);
  assert.equal(made.shape.status, 'active');
  assert.equal(made.shape.next?.id, 'audience', 'kind and goal already answered');
  assert.throws(() => createStartedProject(app, { name: 'bakery site' }), /exists already/);
  assert.throws(() => createStartedProject(app, { name: ' ' }), /Give the project a name/);
  assert.throws(() => createStartedProject(app, { name: 'X', kind: 'novel' }), /Pick a kind/);
  assert.equal(firstStepOf(app, made.projectId), 'build');
  assert.deepEqual(await planStartedProject(app, made.projectId), { planned: false, open: 'brief' });
  let asked = 0;
  setPlanHook(async (_a, id) => {
    asked = id;
    return { planned: true, open: 'plan', text: '3 milestones' };
  });
  t.after(() => setPlanHook(undefined));
  assert.deepEqual(await startProjectFlow.plan(app, made.projectId), { planned: true, open: 'plan', text: '3 milestones' });
  assert.equal(asked, made.projectId);
  assert.deepEqual(Object.keys(startProjectFlow), ['kinds', 'create', 'interview', 'answered', 'plan', 'firstStep', 'setPlanHook']);
  // Deleting the project's helper rows.
  dropIntent(app, made.projectId);
  assert.equal(shapeView(app, made.projectId), undefined);
});

test('T208a settings: defaults, checked changes; changes for her name corrections first', () => {
  const app = { settings: { get: () => ({}) } } as never;
  assert.deepEqual(intentSettings(app), { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true });
  assert.deepEqual(intentSettingsPatch({ restateWords: 120, drift: false }, intentSettings(app)), { restateWords: 120, checkinDays: 14, drift: false, decisions: true, brainstorm: true });
  assert.throws(() => intentSettingsPatch({ restateWords: 7 }, intentSettings(app)), /restateWords/);
  assert.throws(() => intentSettingsPatch({ drift: 'yes' }, intentSettings(app)), /drift/);
  assert.throws(() => intentSettingsPatch('x', intentSettings(app)), /object/);
  const lines = changesForHer([
    { version: 3, field: 'goal', before: 'a', after: 'b', at: NOW, by: 'owner' },
    { version: 3, field: 'assumptions.a1', before: '{}', after: '{"text":"X","status":"corrected","correction":"Y"}', at: NOW, by: 'owner' },
    { version: 2, field: 'notDoing', before: null, after: '["Z"]', at: NOW, by: 'her' },
  ]);
  assert.deepEqual(lines, ['- Your assumption a1 "X" is wrong. Correct: "Y"', '- goal is now b']);
});
