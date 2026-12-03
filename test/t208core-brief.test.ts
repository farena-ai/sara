// T208 wave 0: the project brief (src/project-brief.ts): fields, lists, versions and history, what
// changed since, the listeners, her tools and the short section in her prompt. Behaviour tests over a
// temp data folder; the model is a fake. Invented owner: Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { addBriefItem, BRIEF_SECTION_CHARS, briefChangesSince, BriefConflictError, briefDiffText, BriefError, briefHistory, briefItems, briefItemsAcross, briefListOf, briefPromptText, briefSection, briefStats, briefText, dropBrief, getBrief, isBriefEmpty, onBriefChange, removeBriefItem, updateBrief, updateBriefItem } from '../src/project-brief.ts';
import { briefProject, createProjectBriefTools, PROJECT_BRIEF_TOOLS } from '../src/tools/project-brief.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { makeApp, tempDir, text, type TestApp } from './helpers.ts';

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
  // A project without a workspace (a document) and one with (a web app).
  const doc = app.planner!.projectId('Grant report')!;
  const web = app.planner!.projectId('Shop')!;
  app.planner!.updateProject(web, { workspace: 'shop' });
  return { app, clock, doc, web };
}

const ctxFor = (conversationId?: string): ToolContext => ({ workspaceDir: '.', signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: 'tests' }, ...(conversationId ? { conversationId } : {}) }) as ToolContext;

test('T208core brief: empty at first (version 0), for projects with and without a workspace; unknown and channel projects refused', (t) => {
  const { app, doc, web } = setup(t);
  for (const id of [doc, web]) {
    const b = getBrief(app, id);
    assert.equal(b.version, 0);
    assert.equal(b.updatedAt, null);
    assert.equal(b.kind, null);
    assert.deepEqual([b.goal, b.mustHave, b.stack, b.scope, b.style, b.questions], ['', [], { choice: '', reasons: '' }, { first: [], later: [] }, { tone: '', readingLevel: '', template: '' }, []]);
    assert.ok(isBriefEmpty(b));
    assert.deepEqual(briefStats(b), { version: 0, filled: 0, fields: 10, openQuestions: 0, blockingQuestions: 0, unconfirmedAssumptions: 0, doneMeans: { open: 0, met: 0, failed: 0 }, openRisks: 0, decisions: 0, glossary: 0, references: 0 });
  }
  assert.throws(() => getBrief(app, 9999), BriefError);
  assert.throws(() => updateBrief(app, 9999, { goal: 'x' }, 'owner'), /No such project/);
});

test('T208core brief: fields change only where given, merge by sub-key, clean and refuse bad values; each change is one version with history rows', (t) => {
  const { app, clock, doc } = setup(t);
  const b1 = updateBrief(app, doc, { kind: 'document', goal: '  Win the  community grant  ', mustHave: ['Budget table', 'budget table', ' Timeline ', ''], style: { tone: 'formal' } }, 'owner');
  assert.equal(b1.version, 1);
  assert.equal(b1.updatedBy, 'owner');
  assert.equal(b1.goal, 'Win the community grant');
  assert.deepEqual(b1.mustHave, ['Budget table', 'Timeline'], 'trimmed, empty and repeated lines dropped');
  assert.deepEqual(b1.style, { tone: 'formal', readingLevel: '', template: '' });
  clock.now = new Date('2026-12-04T10:00:00Z');
  const b2 = updateBrief(app, doc, { style: { readingLevel: 'plain' }, stack: { choice: 'Word with the foundation template' } }, 'her');
  assert.equal(b2.version, 2);
  assert.equal(b2.updatedBy, 'her');
  assert.deepEqual(b2.style, { tone: 'formal', readingLevel: 'plain', template: '' }, 'tone kept');
  assert.equal(b2.goal, 'Win the community grant', 'untouched fields stay');
  // Nothing changed: no new version.
  assert.equal(updateBrief(app, doc, { goal: 'Win the community grant' }, 'owner').version, 2);
  // Clearing.
  assert.equal(updateBrief(app, doc, { style: null }, 'owner').style.tone, '');
  assert.equal(getBrief(app, doc).version, 3);
  // Refused, nothing written.
  for (const bad of [{ kind: 'novel' }, { goal: 'x'.repeat(1001) }, { mustHave: Array.from({ length: 41 }, (_, i) => `line ${i}`) }, { colour: 'red' }, { stack: 'Word' }]) assert.throws(() => updateBrief(app, doc, bad, 'owner'), BriefError, JSON.stringify(bad).slice(0, 40));
  assert.equal(getBrief(app, doc).version, 3);
  const h = briefHistory(app, doc);
  assert.deepEqual(h.map((c) => [c.version, c.field, c.by]), [[3, 'style.readingLevel', 'owner'], [3, 'style.tone', 'owner'], [2, 'style.readingLevel', 'her'], [2, 'stack.choice', 'her'], [1, 'style.tone', 'owner'], [1, 'mustHave', 'owner'], [1, 'goal', 'owner'], [1, 'kind', 'owner']]);
  assert.deepEqual([h.at(-1)!.before, h.at(-1)!.after], [null, 'document']);
  assert.equal(h.find((c) => c.field === 'mustHave')!.after, '["Budget table","Timeline"]');
  assert.deepEqual(briefHistory(app, doc, { sinceVersion: 2 }).map((c) => c.version), [3, 3]);
  assert.deepEqual(new Set(briefHistory(app, doc, { since: '2026-12-04' }).map((c) => c.version)), new Set([2, 3]));
  // The page's Save after someone else's change: refused with a conflict.
  assert.throws(() => updateBrief(app, doc, { goal: 'Other' }, 'owner', { expectVersion: 1 }), BriefConflictError);
  assert.equal(updateBrief(app, doc, { goal: 'Other' }, 'owner', { expectVersion: 3 }).version, 4);
});

test('T208core lists: add, update, remove with ids never reused; statuses, required fields, answeredAt, glossary terms unique', (t) => {
  const { app, clock, web } = setup(t);
  const q = addBriefItem(app, web, 'questions', { text: 'Card payments or invoices?', why: 'Changes the checkout', blocking: true }, 'her');
  assert.equal(q.id, 'q1');
  assert.equal(q.status, 'open');
  assert.equal(q.blocking, true);
  assert.equal(q.createdAt, NOW);
  const a = addBriefItem(app, web, 'assumptions', { text: 'Prices include tax' }, 'her');
  assert.equal(a.id, 'a2', 'one counter per project');
  assert.equal(a.status, 'unconfirmed');
  const d = addBriefItem(app, web, 'decisions', { what: 'Use SQLite', why: 'One server' }, 'owner');
  assert.equal(d.at, NOW, 'dated now');
  const dm = addBriefItem(app, web, 'doneMeans', { feature: 'Checkout', text: 'A test order goes through' }, 'owner');
  const g = addBriefItem(app, web, 'glossary', { term: 'SKU', meaning: 'One sellable item' }, 'owner');
  const r = addBriefItem(app, web, 'risks', { text: 'Tax rules per state', spike: 'Try one state first' }, 'her');
  const ref = addBriefItem(app, web, 'references', { kind: 'link', url: 'https://example.com/shop', note: 'Clean', likes: ['the layout', 'colours'] }, 'owner');
  assert.deepEqual([dm.status, r.status, ref.likes], ['open', 'open', ['the layout', 'colours']]);
  // Required fields and checked values.
  assert.throws(() => addBriefItem(app, web, 'questions', { why: 'no text' }, 'her'), /Give the question/);
  assert.throws(() => addBriefItem(app, web, 'risks', { text: 'x', status: 'gone' }, 'her'), /status must be one of/);
  assert.throws(() => addBriefItem(app, web, 'references', { kind: 'link', url: 'ftp://x' }, 'her'), /http/);
  assert.throws(() => addBriefItem(app, web, 'references', { kind: 'file', note: 'no path' }, 'her'), /link or a path/);
  assert.throws(() => addBriefItem(app, web, 'glossary', { term: 'sku', meaning: 'again' }, 'her'), /in the glossary already/);
  assert.throws(() => updateBriefItem(app, web, 'questions', 'q1', { status: 'answered' }, 'owner'), /Give the answer/);
  assert.throws(() => updateBriefItem(app, web, 'assumptions', 'a2', { status: 'corrected' }, 'owner'), /Give the correction/);
  // Answering sets answeredAt; other fields stay.
  clock.now = new Date('2026-12-05T09:00:00Z');
  const answered = updateBriefItem(app, web, 'questions', 'q1', { status: 'answered', answer: 'Cards only' }, 'owner')!;
  assert.deepEqual([answered.status, answered.answer, answered.answeredAt, answered.text, answered.blocking, answered.updatedAt], ['answered', 'Cards only', '2026-12-05T09:00:00.000Z', 'Card payments or invoices?', true, '2026-12-05T09:00:00.000Z']);
  const fixed = updateBriefItem(app, web, 'assumptions', 'a2', { status: 'corrected', correction: 'Prices exclude tax' }, 'owner')!;
  assert.equal(fixed.correction, 'Prices exclude tax');
  assert.equal(updateBriefItem(app, web, 'questions', 'q99', { text: 'x' }, 'owner'), undefined);
  // Remove: gone, and the id is never handed out again.
  assert.ok(removeBriefItem(app, web, 'risks', r.id, 'owner'));
  assert.equal(removeBriefItem(app, web, 'risks', r.id, 'owner'), false);
  assert.equal(addBriefItem(app, web, 'risks', { text: 'Hosting cost' }, 'her').id, 'r8');
  const b = getBrief(app, web);
  assert.deepEqual(b.risks.map((x) => x.text), ['Hosting cost']);
  const s = briefStats(b);
  assert.deepEqual([s.openQuestions, s.unconfirmedAssumptions, s.decisions, s.glossary, s.references, s.openRisks, s.doneMeans.open], [0, 0, 1, 1, 1, 1, 1]);
  assert.deepEqual(briefItems(app, web, 'glossary').map((x) => x.term), ['SKU']);
  // History of items: added, changed, removed.
  const rows = briefHistory(app, web).filter((c) => c.field === `risks.${r.id}`);
  assert.deepEqual(rows.map((c) => [c.before === null, c.after === null]), [[false, true], [true, false]]);
  assert.equal(briefListOf('done-means'), 'doneMeans');
  assert.equal(briefListOf('question'), 'questions');
  assert.equal(briefListOf('nope'), undefined);
});

test('T208core what changed since a version or a date: each field and item once, then vs now; the text for her', (t) => {
  const { app, clock, doc } = setup(t);
  updateBrief(app, doc, { goal: 'First goal', notDoing: ['Printing'] }, 'owner');
  clock.now = new Date('2026-12-10T10:00:00Z');
  updateBrief(app, doc, { goal: 'Second goal' }, 'her');
  updateBrief(app, doc, { goal: 'Third goal' }, 'owner');
  addBriefItem(app, doc, 'decisions', { what: 'Ten pages at most' }, 'her');
  const d = briefChangesSince(app, doc, { sinceVersion: 1 });
  assert.deepEqual([d.from, d.to], [1, 4]);
  const goal = d.changes.find((c) => c.field === 'goal')!;
  assert.deepEqual([goal.before, goal.after, goal.by], ['First goal', 'Third goal', ['her', 'owner']]);
  assert.ok(d.changes.some((c) => c.field === 'decisions.d1' && c.before === null));
  assert.ok(!d.changes.some((c) => c.field === 'notDoing'), 'not changed since version 1');
  assert.deepEqual(briefChangesSince(app, doc, { since: '2026-12-10' }).changes.map((c) => c.field).sort(), ['decisions.d1', 'goal']);
  // Changed back: not a change.
  updateBrief(app, doc, { goal: 'First goal' }, 'owner');
  assert.ok(!briefChangesSince(app, doc, { sinceVersion: 1 }).changes.some((c) => c.field === 'goal'));
  const txt = briefDiffText(briefChangesSince(app, doc, { sinceVersion: 0 }));
  assert.match(txt, /Changes in the brief from version 0 to 5:/);
  assert.match(txt, /- Not doing: added now \["Printing"\]/);
  assert.match(txt, /- Decisions d1: added/);
  assert.equal(briefDiffText(briefChangesSince(app, doc, { sinceVersion: 5 })), 'Nothing changed in the brief since version 5.');
});

test('T208core listeners and the hub event: after every version bump, never for a change that changes nothing; a failing listener is skipped', (t) => {
  const { app, doc } = setup(t);
  const seen: [number, number, string, string[]][] = [];
  const hub: unknown[] = [];
  const offHub = app.events!.subscribe((e) => hub.push(e));
  const off = onBriefChange((e) => seen.push([e.projectId, e.version, e.by, e.changes.map((c) => c.field)]));
  const offBad = onBriefChange(() => {
    throw new Error('boom');
  });
  t.after(() => {
    off();
    offBad();
    offHub();
  });
  updateBrief(app, doc, { goal: 'A goal' }, 'owner');
  updateBrief(app, doc, { goal: 'A goal' }, 'owner');
  addBriefItem(app, doc, 'glossary', { term: 'LOI', meaning: 'Letter of intent' }, 'her');
  assert.deepEqual(seen, [[doc, 1, 'owner', ['goal']], [doc, 2, 'her', ['glossary.g1']]]);
  assert.deepEqual(hub.filter((e) => (e as { type: string }).type === 'brief').map((e) => ({ ...(e as object), companion: undefined })), [{ type: 'brief', projectId: doc, version: 1, by: 'owner', companion: undefined }, { type: 'brief', projectId: doc, version: 2, by: 'her', companion: undefined }]);
  off();
  updateBrief(app, doc, { goal: 'Another' }, 'owner');
  assert.equal(seen.length, 2, 'stopped');
});

test('T208core across projects, drop on delete, and briefs stay with their own project', (t) => {
  const { app, doc, web } = setup(t);
  addBriefItem(app, doc, 'questions', { text: 'Which funder?' }, 'her');
  addBriefItem(app, web, 'questions', { text: 'Which payment provider?' }, 'her');
  addBriefItem(app, web, 'questions', { text: 'Old one', status: 'dropped' }, 'her');
  const open = briefItemsAcross(app, 'questions', { status: 'open' });
  assert.deepEqual(open.map((x) => [x.projectName, x.item.text]).sort(), [['Grant report', 'Which funder?'], ['Shop', 'Which payment provider?']]);
  assert.equal(getBrief(app, doc).questions.length, 1, 'the other project\'s items stay out');
  dropBrief(app, web);
  assert.equal(getBrief(app, web).version, 0);
  assert.deepEqual(briefHistory(app, web), []);
  assert.equal(briefItemsAcross(app, 'questions').length, 1);
});

test('T208core her prompt section: short (capped), only in the project\'s own chats of the owner, never empty, other chats, partners, members or the demo', (t) => {
  const { app, doc, web } = setup(t);
  const inDoc = app.store.createConversation({ title: 'Draft', projectId: doc });
  const plain = app.store.createConversation({ title: 'Hi' });
  assert.equal(briefSection(app, inDoc), undefined, 'an empty brief adds nothing');
  updateBrief(app, doc, { kind: 'document', goal: 'Win the community grant', mustHave: ['Budget table', 'Timeline'], notDoing: ['A video'], niceToHave: ['Photos'] }, 'owner');
  addBriefItem(app, doc, 'glossary', { term: 'LOI', meaning: 'Letter of intent' }, 'owner');
  addBriefItem(app, doc, 'assumptions', { text: 'Due in March' }, 'her');
  addBriefItem(app, doc, 'questions', { text: 'Which funder?' }, 'her');
  addBriefItem(app, doc, 'questions', { text: 'Page limit?' }, 'her');
  const s = briefSection(app, inDoc)!;
  assert.match(s, /^Project "Grant report" \(document\), brief version \d+\./);
  assert.match(s, /Goal: Win the community grant/);
  assert.match(s, /Must have: Budget table; Timeline/);
  assert.match(s, /Not doing: A video/);
  assert.match(s, /Terms: LOI/);
  assert.match(s, /Open: 1 unconfirmed assumption, 2 open questions\./);
  assert.doesNotMatch(s, /Photos|Letter of intent|Due in March/, 'the short version only');
  assert.equal(briefSection(app, plain), undefined, 'a chat outside the project');
  assert.equal(briefSection(app, { projectId: web, partner: null }), undefined, 'another project with an empty brief');
  assert.equal(briefSection(app, { projectId: doc, partner: 'Robin' }), undefined, 'a partner chat');
  assert.equal(briefSection(app, inDoc, { othersLine: true }), undefined, 'someone else\'s line in a group');
  assert.equal(briefSection(app, inDoc, { outside: true }), undefined, 'an outside request');
  for (const k of ['member', 'demo', 'offRecord'] as const) {
    const other = Object.assign(Object.create(app), { [k]: k === 'member' ? { id: 'ana' } : true });
    assert.equal(briefSection(other, inDoc), undefined, k);
  }
  // Capped.
  updateBrief(app, doc, { goal: 'g'.repeat(1000), mustHave: Array.from({ length: 30 }, (_, i) => `Must ${i} ${'m'.repeat(200)}`), notDoing: Array.from({ length: 30 }, (_, i) => `Not ${i} ${'n'.repeat(200)}`) }, 'owner');
  for (let i = 0; i < 30; i++) addBriefItem(app, doc, 'glossary', { term: `Term number ${i}`, meaning: 'x' }, 'owner');
  const long = briefSection(app, inDoc)!;
  assert.ok(long.length <= BRIEF_SECTION_CHARS, `${long.length} chars`);
  assert.equal(briefPromptText(getBrief(app, web), 'Shop'), undefined);
});

test('T208core her prompt in a real turn: the brief section is in the project chat\'s instructions and nowhere else', async (t) => {
  const { app, doc } = setup(t);
  app.settings.update({ providers: [{ id: 'p', label: 'Fixture', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1', local: true }], defaultProviderId: 'p', defaultModel: 'fixture', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  updateBrief(app, doc, { goal: 'Win the community grant', notDoing: ['A video'] }, 'owner');
  const inDoc = app.store.createConversation({ title: 'Draft', projectId: doc });
  const plain = app.store.createConversation({ title: 'Hi' });
  const system = async (id: string) => {
    app.script.push(text('OK.'));
    const events: ChatEvent[] = [];
    for await (const e of runTurn(app, id, 'Hello', undefined, { noTools: true })) events.push(e);
    assert.ok(!events.some((e) => e.type === 'error'), JSON.stringify(events.filter((e) => e.type === 'error')));
    const req = app.requests.at(-1)!;
    return req.messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
  };
  const sys = await system(inDoc.id);
  assert.match(sys, /## The project's brief\n/);
  assert.match(sys, /Goal: Win the community grant/);
  assert.match(sys, /Not doing: A video/);
  assert.doesNotMatch(await system(plain.id), /The project's brief|community grant/);
});

test('T208core her tools: show, update and changes; add, update and remove items; the chat\'s project by default, by her in the history', async (t) => {
  const { app, doc, web } = setup(t);
  const tools = createProjectBriefTools(() => app);
  assert.deepEqual(tools.map((x) => x.spec.name), [...PROJECT_BRIEF_TOOLS]);
  assert.ok(tools.every((x) => x.isAvailable?.() !== false));
  const tool = (n: string) => tools.find((x) => x.spec.name === n)!;
  const conv = app.store.createConversation({ title: 'Draft', projectId: doc });
  const plain = app.store.createConversation({ title: 'Hi' });
  assert.equal(briefProject(app, '', conv.id).id, doc);
  assert.equal(briefProject(app, 'shop').id, web, 'by name, any case');
  assert.equal(briefProject(app, `#${web}`).id, web);
  assert.throws(() => briefProject(app, '', plain.id), /This chat is not in a project\. Name one: Grant report, Shop\./);
  assert.match(String(await tool('project_brief').run({}, ctxFor(conv.id))), /The brief of "Grant report" is empty/);
  assert.match(String(await tool('project_brief').run({ action: 'update', fields: { kind: 'document', goal: 'Win the grant', mustHave: ['Budget'] } }, ctxFor(conv.id))), /Saved the brief of Grant report \(version 1\): kind, goal, mustHave/);
  assert.equal(getBrief(app, doc).updatedBy, 'her');
  assert.match(String(await tool('project_brief').run({ action: 'update', fields: { goal: 'Win the grant' } }, ctxFor(conv.id))), /Nothing changed/);
  await assert.rejects(Promise.resolve().then(() => tool('project_brief').run({ action: 'update', fields: { kind: 'novel' } }, ctxFor(conv.id))), /kind must be one of/);
  await assert.rejects(Promise.resolve().then(() => tool('project_brief').run({ action: 'update', fields: {} }, ctxFor(conv.id))), /Give the fields/);
  // Fields as a JSON string (some models send that) work too.
  assert.match(String(await tool('project_brief').run({ action: 'update', fields: '{"audience":"The city foundation"}' }, ctxFor(conv.id))), /version 2/);
  const added = String(await tool('project_brief_item').run({ action: 'add', list: 'questions', item: { text: 'Which funder?', why: 'Sets the format' } }, ctxFor(conv.id)));
  assert.match(added, /^Added q1 to questions of Grant report: "Which funder\?" why: "Sets the format" \(open\)/);
  assert.equal(getBrief(app, doc).questions[0]!.source, conv.id, 'the chat is the source');
  assert.match(String(await tool('project_brief_item').run({ action: 'update', list: 'questions', id: 'q1', item: { status: 'answered', answer: 'The city' } }, ctxFor(conv.id))), /Updated q1 .*answer: "The city"/);
  assert.match(String(await tool('project_brief_item').run({ action: 'add', list: 'done-means', item: { text: 'Under ten pages' }, project: 'Shop' }, ctxFor(conv.id))), /Added dm1 to doneMeans of Shop/);
  await assert.rejects(Promise.resolve().then(() => tool('project_brief_item').run({ action: 'remove', list: 'questions', id: 'q9' }, ctxFor(conv.id))), /No q9 in questions of Grant report/);
  await assert.rejects(Promise.resolve().then(() => tool('project_brief_item').run({ action: 'add', list: 'wishes', item: {} }, ctxFor(conv.id))), /list must be one of/);
  assert.match(String(await tool('project_brief_item').run({ action: 'remove', list: 'questions', id: 'q1' }, ctxFor(conv.id))), /Removed q1 from questions of Grant report/);
  const show = String(await tool('project_brief').run({ action: 'show' }, ctxFor(conv.id)));
  assert.match(show, /Brief of "Grant report" \(version \d+, changed 2026-12-03 by you\):/);
  assert.match(show, /Kind: document\nGoal: "Win the grant"\nAudience: "The city foundation"\nMust have: "Budget"/);
  const changes = String(await tool('project_brief').run({ action: 'changes', since_version: 1 }, ctxFor(conv.id)));
  assert.match(changes, /Changes in the brief from version 1 to \d+:/);
  assert.match(changes, /- Who|- Audience: added/);
  await assert.rejects(Promise.resolve().then(() => tool('project_brief').run({ action: 'changes' }, ctxFor(conv.id))), /since_version or since/);
  assert.ok(briefHistory(app, doc).every((c) => c.by === 'her'), 'every change she made is marked hers');
  assert.match(briefText(getBrief(app, web), 'Shop'), /Done means:\n- dm1: "Under ten pages" \(open\)/);
});
