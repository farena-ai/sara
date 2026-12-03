// T208 group E (docs/DOC_PROJECTS.md): document projects on the writing projects. Sections as board
// cards with stages, sources and the claim check, versions and tracked changes, review readers, learned
// formats, the company template, checks before export, slides and spreadsheets, Google Docs with an OK.
// Models and outside services are stand-ins.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHunks, DocProjectError, docProjectDeps, docProjectsFor, hunksOf } from '../src/creating/doc-projects.ts';
import { docFormatsFor, learnFrom, parseOutline } from '../src/creating/doc-formats.ts';
import { writingProjectsFor } from '../src/creating/writing-projects.ts';
import { boardOf } from '../src/project-home.ts';
import { getBrief, updateBrief } from '../src/project-brief.ts';
import { LibraryStore } from '../src/library/store.ts';
import { openZip } from '../src/library/zip.ts';
import { madeDocs, madeFile } from '../src/documents/make.ts';
import { docxPlainText } from '../src/documents/sign.ts';
import { listRevisions, resolveAll } from '../src/documents/tracked.ts';
import { applyBrandTemplate, markdownIssues, paragraphsOf, redlineDocx } from '../src/documents/redline.ts';
import { makeDocx } from '../src/documents/docx.ts';
import { createDocProjectTools } from '../src/tools/doc-project.ts';
import { makeApp, tempDir, text, type TestApp } from './helpers.ts';

function withApp(t: { after: (fn: () => void) => void }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-03T10:00:00Z') });
  app.settings.update({ timeZone: 'UTC', providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm' } as never);
  app.library = new LibraryStore(app.store.db, dir, () => app.now());
  t.after(() => {
    docProjectDeps.fetch = undefined;
    docProjectDeps.google = undefined;
    app.store.close();
    cleanup();
  });
  return app;
}

const roleOf = (app: TestApp, cardId: number) => {
  const b = boardOf(app)!;
  return b.column(b.card(cardId)!.columnId)!.role;
};

test('T208e: a document project starts from an outline; each section is a card that moves with its stage, and moving the card moves the stage', (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Grant report')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { outline: 'report' }, 'owner');
  assert.deepEqual(o.sections.map((s) => s.title), ['Summary', 'Background', 'Findings', 'Recommendations', 'Next steps']);
  assert.equal(o.title, 'Grant report', 'named after the project');
  assert.equal(getBrief(app, pid).kind, 'document', 'the brief says what it is');
  assert.ok(o.sections.every((s) => s.stage === 'outline' && s.cardId && roleOf(app, s.cardId) === 'todo'));
  const first = o.sections[0];
  d.setStage(first.id, 'draft');
  assert.equal(roleOf(app, first.cardId!), 'doing');
  d.setStage(first.id, 'review');
  assert.equal(roleOf(app, first.cardId!), 'waiting');
  // The owner drags the card to Done on the board: the stage follows.
  boardOf(app)!.moveToRole(o.sections[1].cardId!, 'done', 'me');
  assert.equal(d.overview(o.writingId).sections[1].stage, 'final');
  // A chapter added in Create → Writing becomes a section with its own card.
  writingProjectsFor(app).addChapter(o.writingId, { title: 'Budget' });
  const again = d.overview(o.writingId);
  assert.equal(again.sections.at(-1)!.title, 'Budget');
  assert.ok(again.sections.at(-1)!.cardId);
  // Starting again gives the same document.
  assert.equal(d.start(pid, { outline: 'memo' }, 'owner').writingId, o.writingId);
  assert.throws(() => d.setStage(first.id, 'published'), /outline, draft, review or final/);
});

test('T208e: sources are numbered; the claim check lists sentences no source backs and citations to missing sources; the export writes notes or inline titles', async (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Water study')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Findings'] }, 'owner');
  docProjectDeps.fetch = async (url) => ({ ok: true, url, title: 'River survey 2026', text: 'The river survey measured nitrate levels at twelve stations along the valley in spring.', links: [] });
  const web = await d.addSource(o.writingId, { url: 'https://example.org/survey' });
  const lib = app.library!.add({ name: 'notes.md', bytes: Buffer.from('# Field notes\n\nVolunteers counted otters near the old mill every weekend.'), keep: true });
  const own = await d.addSource(o.writingId, { libraryId: lib.id });
  const pasted = await d.addSource(o.writingId, { text: 'Budget approved by the council in March.', title: 'Council minutes' });
  assert.deepEqual([web.n, own.n, pasted.n], [1, 2, 3]);
  assert.equal(web.kind, 'link');
  assert.equal(own.title, 'notes.md');
  await assert.rejects(d.addSource(o.writingId, { url: 'ftp://x' }), /http/);
  const ch = o.sections[0].id;
  writingProjectsFor(app).saveChapter(ch, { text: 'Nitrate levels were measured at twelve stations [1]. Otters were counted near the mill [2]. The project will save millions. The weather was lovely [9].' });
  const c = d.claims(o.writingId);
  assert.equal(c.sources, 3);
  assert.equal(c.backed, 2);
  assert.deepEqual(c.sections[0].missing, [9]);
  assert.ok(c.sections[0].unbacked.some((s) => /save millions/.test(s)), 'a sentence without a source is flagged');
  const notes = d.markdown(o.writingId);
  assert.match(notes, /twelve stations \[1\]\./);
  assert.match(notes, /## Sources\n\n1\. River survey 2026, https:\/\/example\.org\/survey\n2\. notes\.md/);
  assert.doesNotMatch(notes, /Council minutes/, 'only cited sources are listed');
  d.setCite(o.writingId, 'inline');
  assert.match(d.markdown(o.writingId), /twelve stations \(River survey 2026\)\./);
  // Checks before export: the missing source and the empty title-only sections are found.
  const issues = d.preflight(o.writingId);
  assert.ok(issues.some((i) => i.kind === 'citation-missing' && i.where === '[9]' && i.serious));
  await assert.rejects(d.export(o.writingId, 'docx'), (err: unknown) => err instanceof DocProjectError && err.status === 422 && Array.isArray(err.extra.issues));
  const forced = await d.export(o.writingId, 'docx', { force: true });
  assert.match(forced.name, /\.docx$/);
  assert.ok(forced.libraryId, 'kept in the Library');
  assert.equal(d.versions(o.writingId)[0].label, 'Exported (docx)', 'an export keeps a version');
});

test('T208e: tracked changes: a suggestion is split into changes, each accepted or rejected; a stale one is refused; a version is kept first', (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Policy')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Scope'] }, 'owner');
  const ch = o.sections[0].id;
  const w = writingProjectsFor(app);
  w.saveChapter(ch, { text: 'Staff may work from home two days a week.' });
  const p = d.propose(ch, 'All staff may work from home three days a week.', 'her');
  assert.equal(p.hunks.length, 2);
  assert.deepEqual(p.hunks.map((h) => [h.del.trim(), h.ins.trim()]), [['Staff', 'All staff'], ['two', 'three']]);
  const r = d.resolve(p.id, { 1: 'accept' }, 'reject');
  assert.deepEqual([r.accepted, r.rejected], [1, 1]);
  assert.equal(w.chapter(ch)!.text, 'Staff may work from home three days a week.');
  assert.match(d.versions(o.writingId)[0].label, /Before changes to “Scope”/);
  const stale = d.propose(ch, 'Nobody works from home.', 'her');
  w.saveChapter(ch, { text: 'The owner rewrote it.' });
  assert.equal(d.proposal(stale.id)!.stale, true);
  assert.throws(() => d.resolve(stale.id, {}, 'accept'), /changed after/);
  // The pure helpers agree: accept all gives the new text, reject all the old.
  const base = 'one two three four';
  const next = 'one 2 three five six';
  assert.equal(applyHunks(base, next, () => true), next);
  assert.equal(applyHunks(base, next, () => false), base);
  assert.equal(hunksOf(base, next).hunks.length, 2);
});

test('T208e: versions compare word by word, and the Word redline keeps real tracked changes (accept all = the new text)', (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Contract')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Terms', 'Payment'] }, 'owner');
  const w = writingProjectsFor(app);
  w.saveChapter(o.sections[0].id, { text: 'The work starts in May.\n\nIt ends in June.' });
  w.saveChapter(o.sections[1].id, { text: 'Payment within 30 days.' });
  const v1 = d.saveVersion(o.writingId, 'First draft', 'owner');
  assert.equal(d.saveVersion(o.writingId, 'Same', 'owner').id, v1.id, 'nothing changed: no new version');
  w.saveChapter(o.sections[0].id, { text: 'The work starts in April.\n\nA kickoff meeting comes first.' });
  w.saveChapter(o.sections[1].id, { text: 'Payment within 14 days.' });
  const cmp = d.compare(o.writingId, v1.id);
  assert.ok(cmp.added >= 5 && cmp.removed >= 3);
  assert.ok(cmp.ops.some((op) => op.t === '-' && /May/.test(op.s)) && cmp.ops.some((op) => op.t === '+' && /April/.test(op.s)));
  const r = d.redline(o.writingId, v1.id);
  assert.ok(r.insertions > 0 && r.deletions > 0);
  const made = madeDocs(app).get(r.madeId)!;
  assert.equal(made.spec.edited?.kind, 'tracked', 'never remade (it would lose the changes)');
  const bytes = madeFile(app, made);
  const revs = listRevisions(bytes);
  assert.ok(revs.some((x) => x.type === 'ins' && /April/.test(x.text)) && revs.some((x) => x.type === 'del' && /May/.test(x.text)));
  const accepted = docxPlainText(resolveAll(bytes, 'accept').data);
  assert.match(accepted, /starts in April/);
  assert.match(accepted, /kickoff meeting comes first/);
  assert.doesNotMatch(accepted, /ends in June/);
  const rejected = docxPlainText(resolveAll(bytes, 'reject').data);
  assert.match(rejected, /starts in May/);
  assert.match(rejected, /ends in June/);
  assert.match(rejected, /within 30 days/);
});

test('T208e: redlineDocx and markdownIssues on their own', () => {
  assert.deepEqual(paragraphsOf('# T\n\n- a\n- b\n\nPara\nline two'), ['# T', '- a', '- b', 'Para\nline two']);
  const r = redlineDocx('# T\n\nOld paragraph.', '# T\n\nNew paragraph.\n\nAdded one.', { title: 'T', author: 'Sara', date: new Date('2026-12-03T10:00:00Z') });
  const doc = openZip(r.data).text('word/document.xml')!;
  assert.match(doc, /<w:del w:id="\d+" w:author="Sara" w:date="2026-12-03T10:00:00Z"><w:r><w:delText xml:space="preserve">Old/);
  assert.match(doc, /<w:ins w:id="\d+" w:author="Sara"/);
  assert.match(doc, /<w:pStyle w:val="Title"\/>/);
  const issues = markdownIssues('# Doc\n\n## Empty\n\n## Has\n\n#### Deep\n\nText ![chart](https://x/y.png) [4]\n\n##\n', { sources: [1], imageFound: () => false });
  const kinds = issues.map((i) => i.kind);
  assert.ok(kinds.includes('section-empty') && kinds.includes('heading-skip') && kinds.includes('image-missing') && kinds.includes('citation-missing') && kinds.includes('heading-empty'));
  assert.deepEqual(markdownIssues('# Doc\n\n## Part\n\nText.\n'), []);
});

test('T208e: her draft arrives as tracked changes from the outline, the brief style and the sources; the stage moves to draft', async (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Proposal for Alex')!;
  updateBrief(app, pid, { audience: 'The board of a small charity', style: { tone: 'warm, direct', readingLevel: 'plain words' } }, 'owner');
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Why now'] }, 'owner');
  const ch = o.sections[0].id;
  writingProjectsFor(app).saveChapter(ch, { outline: 'Funding ends in March; the waiting list grew.' });
  await d.addSource(o.writingId, { text: 'The waiting list grew from 40 to 95 families in 2026.', title: 'Annual numbers' });
  app.script.push(text('## Why now\n\nThe waiting list grew from 40 to 95 families this year [1]. Funding ends in March [TODO: confirm the date].'));
  const p = await d.draft(ch);
  assert.equal(p.by, 'her');
  assert.ok(p.hunks.length >= 1);
  const req = app.requests.at(-1)!;
  const prompt = req.messages.map((m) => m.content).join('\n');
  assert.match(prompt, /Who reads it: The board of a small charity/);
  assert.match(prompt, /Tone: warm, direct/);
  assert.match(prompt, /Reading level: plain words/);
  assert.match(prompt, /\[1\] Annual numbers/);
  assert.match(prompt, /Funding ends in March; the waiting list grew/);
  assert.equal(d.overview(o.writingId).sections[0].stage, 'draft');
  const r = d.resolve(p.id, {}, 'accept');
  assert.match(r.chapter.text, /^The waiting list grew/, 'the section heading she repeated is left out');
});

test('T208e: "Read it as…" leaves notes in the margin tied to the exact words, marked with the reader; notes on words not there are left out', async (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Offer')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Price'] }, 'owner');
  const ch = o.sections[0].id;
  writingProjectsFor(app).saveChapter(ch, { text: 'We will deliver everything you ever need for a fixed price of 5,000.' });
  app.script.push(text(JSON.stringify({ notes: [{ quote: 'everything you ever need', note: 'Too broad: list what is included.' }, { quote: 'words that are not in it', note: 'Made up.' }] })));
  const r = await d.readAs(o.writingId, 'legal');
  assert.deepEqual([r.added, r.skipped, r.sections], [1, 1, 1]);
  const notes = writingProjectsFor(app).notes(ch);
  assert.equal(notes[0].quote, 'everything you ever need');
  assert.equal(d.personaNotes(o.writingId)[notes[0].id], 'legal');
  assert.match(app.requests.at(-1)!.messages[0].content, /legal reviewer/);
  app.script.push(text('{"notes": []}'));
  await d.readAs(o.writingId, 'custom', { custom: 'a procurement officer' });
  assert.match(app.requests.at(-1)!.messages[0].content, /procurement officer/);
  await assert.rejects(d.readAs(o.writingId, 'custom'), /Say who the reader is/);
  await assert.rejects(d.readAs(o.writingId, 'pirate'), /Pick a reader/);
});

test('T208e: learn your formats: shared sections in order, word-for-word boilerplate and measured tone; a project starts from it', async (t) => {
  const app = withApp(t);
  const a = app.library!.add({ name: 'Report Q1.md', bytes: Buffer.from('# Report Q1\n\n## 1. Summary\n\nWe grew this quarter.\n\n## 2. Numbers\n\nWe sold 40 boxes.\n\n## 3. Risks\n\nNone.\n\n## Confidentiality\n\nThis report is confidential and meant only for the people it was sent to.'), keep: true });
  const b = app.library!.add({ name: 'Report Q2.md', bytes: Buffer.from('# Report Q2\n\n## Summary\n\nWe did well and we kept our costs low.\n\n## Numbers\n\nWe sold 55 boxes.\n\n## Confidentiality\n\nThis report is confidential and meant only for the people it was sent to.'), keep: true });
  const f = await docFormatsFor(app).learn({ libraryIds: [a.id, b.id], name: 'Quarterly report' });
  assert.deepEqual(f.sections.map((s) => s.title), ['Summary', 'Numbers', 'Risks', 'Confidentiality']);
  assert.equal(f.boilerplate.length, 1);
  assert.equal(f.boilerplate[0].section, 'confidentiality');
  assert.ok(f.tone.some((x) => /"we"/.test(x)));
  const d = docProjectsFor(app);
  assert.equal(d.starters()[0].id, `format:${f.id}`, 'offered first when a document starts');
  const pid = app.planner!.projectId('Report Q3')!;
  const o = d.start(pid, { outline: `format:${f.id}` }, 'owner');
  assert.deepEqual(o.sections.map((s) => s.title), ['Summary', 'Numbers', 'Risks', 'Confidentiality']);
  assert.match(writingProjectsFor(app).chapter(o.sections[3].id)!.text, /confidential and meant only/);
  assert.equal(getBrief(app, pid).style.template, `format:${f.id}`);
  assert.match(d.guide(o.writingId), /House style .*"we"/);
  await assert.rejects(docFormatsFor(app).learn({ libraryIds: [] }), /at least one/);
  // Plain text: short lines above longer ones are headings.
  const plain = parseOutline('Title of it\n\nBackground\n\nA longer paragraph about the background of this.\n\nPlan\n\nWhat we will do next, step by step.');
  assert.deepEqual(plain.headings.map((h) => h.title), ['Background', 'Plan']);
  assert.equal(learnFrom([plain]).sections.length, 2);
});

test('T208e: the company Word template dresses the export (its styles, theme and page) and keeps styles it lacks', async (t) => {
  const app = withApp(t);
  // A company template: the made file's own package with a different font, theme and page size.
  const base = makeDocx({ format: 'docx', title: 'T', template: 'plain', content: '# T\n\nx' }, () => undefined);
  const z = openZip(base);
  const styles = z.text('word/styles.xml')!.replace(/<w:style w:type="paragraph" w:styleId="Quote">[\s\S]*?<\/w:style>/, '').replace(/w:ascii="Calibri"/g, 'w:ascii="Garamond"');
  const doc = z.text('word/document.xml')!.replace(/<w:pgSz [^>]*\/>/, '<w:pgSz w:w="11906" w:h="16838"/>');
  const { repack } = await import('../src/documents/ooxml-edit.ts');
  const template = repack(z, new Map<string, string>([['word/styles.xml', styles], ['word/document.xml', doc], ['word/theme/theme1.xml', '<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Acme"/>']]));
  const lib = app.library!.add({ name: 'Acme template.dotx', bytes: template, keep: true });
  const pid = app.planner!.projectId('Annual letter')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Hello'] }, 'owner');
  writingProjectsFor(app).saveChapter(o.sections[0].id, { text: 'Dear friends.\n\n> A quote.' });
  updateBrief(app, pid, { style: { template: `library:${lib.id}` } }, 'owner');
  assert.equal(d.overview(o.writingId).style.templateName, 'Acme template.dotx');
  assert.ok(d.templateChoices().some((c) => c.ref === `library:${lib.id}`));
  const r = await d.export(o.writingId, 'docx');
  assert.equal(r.template, 'Acme template.dotx');
  assert.deepEqual(r.applied, ['styles', 'theme', 'page']);
  const out = openZip(madeFile(app, madeDocs(app).get(r.madeId!)!));
  assert.match(out.text('word/styles.xml')!, /Garamond/);
  assert.match(out.text('word/styles.xml')!, /w:styleId="Quote"/, 'a style the template lacks is kept');
  assert.match(out.text('word/document.xml')!, /<w:pgSz w:w="11906" w:h="16838"\/>/);
  assert.ok(out.has('word/theme/theme1.xml'));
  assert.match(out.text('[Content_Types].xml')!, /theme1\.xml/);
  assert.deepEqual(applyBrandTemplate(base, Buffer.from('not a zip at all, just text that is long enough')).applied, [], 'a file that is not Word changes nothing');
});

test('T208e: slides and a spreadsheet with formulas from the document and the project board', (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Launch plan')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Goal', 'Steps'] }, 'owner');
  const w = writingProjectsFor(app);
  w.saveChapter(o.sections[0].id, { text: 'Open the shop in May. Everything else follows from that.' });
  w.saveChapter(o.sections[1].id, { text: '- Sign the lease\n- Hire two people\n\n| Item | Cost |\n| --- | --- |\n| Lease | 1200 |\n| Paint | 300 |' });
  d.setStage(o.sections[0].id, 'final');
  const deck = d.deck(o.writingId);
  assert.equal(deck.slides, 3);
  assert.match(deck.name, /\.pptx$/);
  const slides = openZip(madeFile(app, madeDocs(app).get(deck.madeId)!));
  assert.match(slides.text('ppt/slides/slide2.xml')!, /Open the shop in May\./);
  const sheet = d.sheet(o.writingId);
  assert.deepEqual(sheet.sheets, ['Sections', 'Tasks', 'Table 1']);
  const x = openZip(madeFile(app, madeDocs(app).get(sheet.madeId)!));
  const s1 = x.text('xl/worksheets/sheet1.xml')!;
  assert.match(s1, /<f>SUM\(C2:C3\)<\/f>/);
  assert.match(s1, /<f>COUNTIF\(B2:B3,&quot;Final&quot;\)\/2<\/f>/);
  assert.match(x.text('xl/worksheets/sheet2.xml')!, /COUNTIF\(C2:C3,&quot;Done&quot;\)\/COUNTA\(A2:A3\)/);
  assert.match(x.text('xl/worksheets/sheet3.xml')!, /<v>1200<\/v>/);
});

test('T208e: Google Docs export needs Google with Docs allowed and the owner\'s OK, then writes the text with heading styles', async (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Memo')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Ask'] }, 'owner');
  writingProjectsFor(app).saveChapter(o.sections[0].id, { text: 'Please approve the budget.' });
  await assert.rejects(d.export(o.writingId, 'gdoc'), /Connect Google first/);
  const calls: { url: string; body: unknown }[] = [];
  const google = { docs: false, status() { return { connected: true, docs: this.docs }; }, async api(url: string, init: { body?: unknown } = {}) { calls.push({ url, body: init.body }); return url.endsWith('/documents') ? { documentId: 'doc_123456789012345678901' } : {}; } };
  docProjectDeps.google = () => google;
  await assert.rejects(d.export(o.writingId, 'gdoc'), /Allow Docs and Sheets/);
  google.docs = true;
  await assert.rejects(d.export(o.writingId, 'gdoc'), (err: unknown) => err instanceof DocProjectError && err.extra.needsOk === true);
  assert.equal(calls.length, 0, 'nothing written without the OK');
  const r = await d.export(o.writingId, 'gdoc', { confirm: true });
  assert.equal(r.url, 'https://docs.google.com/document/d/doc_123456789012345678901/edit');
  assert.deepEqual(calls[0].body, { title: 'Memo' });
  const reqs = (calls[1].body as { requests: Record<string, { text?: string; paragraphStyle?: { namedStyleType: string }; range?: { startIndex: number } }>[] }).requests;
  assert.equal(reqs[0].insertText.text, 'Memo\nAsk\nPlease approve the budget.\n');
  assert.deepEqual(reqs.slice(1).map((x) => [x.updateParagraphStyle.paragraphStyle!.namedStyleType, x.updateParagraphStyle.range!.startIndex]), [['TITLE', 1], ['HEADING_1', 6]]);
});

test('T208e (tool): doc_project starts, shows, moves a stage and suggests; Google Docs asks first', async (t) => {
  const app = withApp(t);
  const pid = app.planner!.projectId('Handbook')!;
  const conv = app.store.createConversation({ title: 'Handbook chat', projectId: pid } as never);
  const tool = createDocProjectTools(() => app)[0];
  const sig = { workspaceDir: '', signal: new AbortController().signal, conversationId: conv.id } as never;
  await assert.rejects(tool.run({ action: 'show' }, sig), /no document yet/);
  const started = await tool.run({ action: 'start', outline: 'memo' }, sig);
  assert.match(started, /Document “Handbook”/);
  assert.match(started, /1\. \[\d+\] Purpose: outline/);
  assert.match(await tool.run({ action: 'stage', section: 'Background', stage: 'draft' }, sig), /Background” is now at draft/);
  assert.match(await tool.run({ action: 'suggest', section: 1, text: 'This memo explains the new leave policy.' }, sig), /tracked changes/);
  assert.match(await tool.run({ action: 'show' }, sig), /Purpose: outline, 0 words, 1 suggestions waiting/);
  assert.match(await tool.run({ action: 'check' }, sig), /section-empty/);
  assert.equal(tool.asksFirst!({ action: 'export', format: 'gdoc' }), true);
  assert.equal(tool.asksFirst!({ action: 'export', format: 'docx' }), false);
});
