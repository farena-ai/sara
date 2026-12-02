// T207 item 20 (docs/CREATING.md "Projects"): creative projects on the board (a creative board template
// with Idea, Draft and Finished) with versions of each piece, not a second to-do system.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardFor } from '../src/board.ts';
import { creationsFor } from '../src/creating/creations.ts';
import { CREATIVE_COLUMNS, creativeFor } from '../src/creating/creative.ts';
import { createCreatingTools } from '../src/creating/tools.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function withApp(t: { after: (fn: () => void) => void }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

test('T207e projects: a creative project is a board made from the creative template; pieces are its cards', (t) => {
  const app = withApp(t);
  const s = creativeFor(app);
  assert.throws(() => s.create('Album', 'poetry'), /music, art, writing or video/);
  const p = s.create('Morning light', 'music');
  const board = boardFor(app.planner!);
  assert.deepEqual(board.columns(p.boardId).map((c) => [c.name, c.role]), CREATIVE_COLUMNS.map((c) => [c.name, c.role]));
  const verse = s.addPiece(p.boardId, 'Verse two');
  const cover = s.addPiece(p.boardId, 'Cover art', 'draft');
  assert.deepEqual([verse.stage, cover.stage], ['idea', 'draft']);
  // The same cards on the Board and in the Planner.
  assert.deepEqual(board.view(p.boardId)!.cards.map((c) => c.title).sort(), ['Cover art', 'Verse two']);
  assert.ok(app.planner!.tasks({ status: 'all' }).some((x) => x.title === 'Verse two'));
  s.move(verse.id, 'finished');
  assert.equal(app.planner!.task(verse.id)!.status, 'done', 'Finished is the board\'s Done');
  assert.deepEqual(s.get(p.boardId)!.counts, { idea: 0, draft: 1, finished: 1 });
  assert.match(s.text(p.boardId), /finished: \[\d+\] Verse two/);
});

test('T207e projects: versions of a piece point at what she made (or a Library file), in order', (t) => {
  const app = withApp(t);
  const s = creativeFor(app);
  const p = s.create('Comic', 'art');
  const piece = s.addPiece(p.boardId, 'Page one');
  const made = creationsFor(app).record({ kind: 'picture', source: 'photo', engine: 'grok', prompt: 'panel sketch', ref: 'a'.repeat(32) + '.png' });
  assert.throws(() => s.addVersion(piece.id, {}), /Pick something she made/);
  assert.throws(() => s.addVersion(piece.id, { creationId: 999 }), /isn’t in Everything she made/);
  const v1 = s.addVersion(piece.id, { creationId: made.id, note: 'first pass' });
  const v2 = s.addVersion(piece.id, { creationId: made.id, note: 'inked' });
  assert.deepEqual([v1.version, v2.version], [1, 2]);
  assert.equal(v1.preview, `/api/uploads/${'a'.repeat(32)}.png`);
  assert.equal(s.view(p.boardId).pieces[0].versions.length, 2);
  assert.ok(boardFor(app.planner!).activity(piece.id).some((a) => a.what === 'edited'), 'the card\'s history says so');
  s.removeVersion(v1.id);
  assert.deepEqual(s.versions(piece.id).map((v) => v.note), ['inked']);
  // A card on another board is not a piece.
  const other = boardFor(app.planner!).addCard(boardFor(app.planner!).general().id, { title: 'Buy milk' });
  assert.throws(() => s.addVersion(other.id, { creationId: made.id }), /isn’t in a creative project/);
});

test('T207e projects (routes and tool): make, add, move from the page; she does the same from chat; a member keeps their own', async (t) => {
  const srv = await routeServer(t);
  const r = await srv.call('/creative', { method: 'POST', body: { name: 'Short film', kind: 'video' } });
  assert.equal(r.status, 200);
  const id = (r.json.project as { boardId: number }).boardId;
  const piece = await srv.call(`/creative/${id}/pieces`, { method: 'POST', body: { title: 'Storyboard' } });
  const pid = (piece.json.piece as { id: number }).id;
  const moved = await srv.call(`/creative/pieces/${pid}`, { method: 'PATCH', body: { stage: 'draft' } });
  assert.equal((moved.json.piece as { stage: string }).stage, 'draft');
  const view = await srv.call(`/creative/${id}`);
  assert.equal((view.json.pieces as unknown[]).length, 1);
  const tool = createCreatingTools(() => srv.app).find((x) => x.spec.name === 'creative_project')!;
  const sig = { workspaceDir: '', signal: new AbortController().signal } as never;
  assert.match(await tool.run({ action: 'add_piece', project: id, title: 'Sound', stage: 'idea' }, sig), /Piece \[\d+\] “Sound” added as idea/);
  assert.match(await tool.run({ action: 'list' }, sig), /Short film \(video\): 1 idea, 1 draft, 0 finished/);
  assert.equal((await srv.call(`/creative/${id}?board=1`, { method: 'DELETE' })).json.ok, true);
  assert.equal(boardFor(srv.app.planner!).board(id), undefined, 'its board goes too');
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/creative', { method: 'POST', body: { name: 'Ana’s songs', kind: 'music' } })).status, 200, 'a member keeps their own');
});
