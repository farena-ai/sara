// T208 group E (docs/DOC_PROJECTS.md): the document project routes. The owner starts a document,
// moves a section, attaches a source, keeps and compares versions, answers a suggestion, previews,
// checks and exports, and learns a format; household members and the demo are refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LibraryStore } from '../src/library/store.ts';
import { routeServer } from './helpers/route.ts';

test('T208e (routes): the owner runs a document project end to end', async (t) => {
  const srv = await routeServer(t, { setup: (app) => (app.library = new LibraryStore(app.store.db, app.dataDir, () => app.now())) });
  const pid = srv.app.planner!.projectId('Board report')!;
  const none = await srv.call(`/doc-projects/project/${pid}`);
  assert.equal(none.status, 200);
  assert.equal(none.json.doc, null);
  assert.ok((none.json.starters as { id: string }[]).some((s) => s.id === 'proposal'));
  const started = await srv.call(`/doc-projects/project/${pid}`, { method: 'POST', body: { sections: ['Summary', 'Numbers'] } });
  const doc = started.json.doc as { writingId: number; sections: { id: number; stage: string }[] };
  assert.deepEqual(doc.sections.map((s) => s.stage), ['outline', 'outline']);
  const [s1, s2] = doc.sections;
  const moved = await srv.call(`/doc-projects/sections/${s1.id}`, { method: 'PATCH', body: { stage: 'review' } });
  assert.equal((moved.json.section as { stage: string }).stage, 'review');
  assert.equal((await srv.call(`/doc-projects/sections/${s1.id}`, { method: 'PATCH', body: { stage: 'nope' } })).status, 400);
  // Writing, then a source and the claim check.
  await srv.call(`/writing-projects/chapters/${s1.id}`, { method: 'PATCH', body: { text: 'Sales rose by a third in autumn [1].' } });
  const src = await srv.call(`/doc-projects/${doc.writingId}/sources`, { method: 'POST', body: { text: 'Autumn sales rose by a third against spring.', title: 'Sales sheet' } });
  assert.equal(src.status, 201);
  const claims = await srv.call(`/doc-projects/${doc.writingId}/claims`);
  assert.equal(claims.json.backed, 1);
  // Versions, a suggestion answered, the compare.
  const v = await srv.call(`/doc-projects/${doc.writingId}/versions`, { method: 'POST', body: { label: 'Before review' } });
  const vid = (v.json.version as { id: number }).id;
  const sug = await srv.call(`/doc-projects/sections/${s1.id}/proposals`, { method: 'POST', body: { text: 'Sales rose by half in autumn [1].' } });
  const prop = sug.json.proposal as { id: number; hunks: unknown[] };
  assert.equal(prop.hunks.length, 1);
  const ok = await srv.call(`/doc-projects/proposals/${prop.id}/resolve`, { method: 'POST', body: { rest: 'accept' } });
  assert.equal(ok.json.accepted, 1);
  const cmp = await srv.call(`/doc-projects/${doc.writingId}/compare?from=${vid}`);
  assert.deepEqual([cmp.json.added, cmp.json.removed], [1, 2], '"a third" became "half"');
  const red = await srv.call(`/doc-projects/${doc.writingId}/redline`, { method: 'POST', body: { from: vid } });
  assert.match(String(red.json.name), /\(changes\)\.docx$/);
  // Checks, the preview and the export (the empty section is a note, not a stop).
  const check = await srv.call(`/doc-projects/${doc.writingId}/check`);
  assert.ok((check.json.issues as { kind: string; where: string }[]).some((i) => i.kind === 'section-empty' && i.where === 'Numbers'));
  const prev = await fetch(`${srv.base}/api/doc-projects/${doc.writingId}/preview`, { headers: { authorization: `Bearer ${srv.auth.newToken}` } });
  assert.equal(prev.status, 200);
  assert.match(prev.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.match(await prev.text(), /Sales rose by half in autumn/);
  const ex = await srv.call(`/doc-projects/${doc.writingId}/export`, { method: 'POST', body: { format: 'pdf' } });
  assert.equal(ex.status, 200);
  assert.match(String(ex.json.name), /\.pdf$/);
  const gd = await srv.call(`/doc-projects/${doc.writingId}/export`, { method: 'POST', body: { format: 'gdoc' } });
  assert.equal(gd.status, 409, 'no Google connection here');
  assert.equal((await srv.call(`/doc-projects/${doc.writingId}/slides`, { method: 'POST', body: {} })).status, 200);
  assert.equal((await srv.call(`/doc-projects/${doc.writingId}/sheet`, { method: 'POST', body: {} })).status, 200);
  // Create → Writing knows it is a document; a learned format.
  const w = await srv.call(`/writing-projects/${doc.writingId}`);
  assert.equal(w.json.docOf, pid);
  const lib = srv.app.library!.add({ name: 'Old memo.md', bytes: Buffer.from('# Memo\n\n## Purpose\n\nWhy.\n\n## Ask\n\nWhat.'), keep: true });
  const f = await srv.call('/doc-formats', { method: 'POST', body: { libraryIds: [lib.id], name: 'Memo' } });
  assert.equal(f.status, 201);
  assert.deepEqual((f.json.format as { sections: { title: string }[] }).sections.map((s) => s.title), ['Purpose', 'Ask']);
  const st = await srv.call('/doc-projects/starters');
  assert.equal((st.json.starters as { id: string }[])[0].id, `format:${(f.json.format as { id: number }).id}`);
  assert.equal((await srv.call(`/doc-projects/sections/${s2.id}/proposals`)).status, 200);
  assert.equal((await srv.call('/doc-projects/999999')).status, 404);
});

test('T208e (routes): household members and the demo are refused', async (t) => {
  for (const mode of ['member', 'demo'] as const) {
    const srv = await routeServer(t, { mode });
    for (const [path, method] of [['/doc-projects/starters', 'GET'], ['/doc-projects/project/1', 'POST'], ['/doc-formats', 'GET']] as const) {
      const r = await srv.call(path, { method, ...(method === 'POST' ? { body: {} } : {}) });
      assert.equal(r.status, 403, `${mode} ${method} ${path}`);
    }
  }
});
