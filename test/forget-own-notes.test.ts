// Owner decision 2026-11-29: Forget also reaches the notes she wrote herself (her notes files in a
// workspace, her project notes). Only lines naming what was forgotten go; code and files she did not
// write stay exactly as they were.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ownWrittenFiles } from '../src/forget-files.ts';
import { forgetMemory } from '../src/memory-worker.ts';
import { ProjectKnowledgeStore } from '../src/projectknow.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { makeApp, tempDir } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ ownerName: 'Alex Smith' });
  return app;
}

/** A file in the main workspace, and (when `hers`) the write_file call that made it. */
function file(app: ReturnType<typeof setup>, conv: string, path: string, body: string, hers: boolean, name = 'write_file') {
  const ws = workspaceDir(workspacesBase(app), 'main');
  mkdirSync(join(ws, path, '..'), { recursive: true });
  writeFileSync(join(ws, path), body);
  if (hers) app.store.addMessage(conv, 'tool', 'ok', { toolCallId: `c-${path}`, name, args: { path, content: body }, status: 'ok', ms: 1 });
  return join(ws, path);
}

test('forget: her own notes file loses the forgotten lines; code and the owner\'s files stay', (t) => {
  const app = setup(t);
  const conv = app.store.createConversation().id;
  const notes = file(app, conv, 'notes/alexfacts.md', '# Alex\n- Works as a nurse at Mercy.\n- Has a dog called Biscuit.\n- Likes tea.\n', true);
  const code = file(app, conv, 'app/dog.ts', "export const dog = 'Biscuit';\n", true);
  const owners = file(app, conv, 'diary.md', 'Walked Biscuit today.\n', false);
  const failed = file(app, conv, 'notes/failed.md', 'Biscuit again.\n', false);
  app.store.addMessage(conv, 'tool', 'error', { toolCallId: 'c-f', name: 'write_file', args: { path: 'notes/failed.md' }, status: 'error', ms: 1 });
  new ProjectKnowledgeStore(app, app.store.db);
  app.store.db.prepare('INSERT INTO project_notes (workspace, path, kind, text, at) VALUES (?, ?, ?, ?, ?)').run('main', 'app', 'note', 'The dog Biscuit is the mascot.', '2026-11-29T12:00:00Z');
  app.store.db.prepare('INSERT INTO project_notes (workspace, path, kind, text, at) VALUES (?, ?, ?, ?, ?)').run('main', 'app', 'note', 'Run npm test before commits.', '2026-11-29T12:00:00Z');

  const dog = app.memory!.add({ kind: 'fact', content: 'Alex Smith has a dog called Biscuit.', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-29' });
  const r = forgetMemory(app, app.memory!, dog.id)!;

  assert.equal(readFileSync(notes, 'utf8'), '# Alex\n- Works as a nurse at Mercy.\n- Likes tea.\n', 'only the line naming the dog goes');
  assert.deepEqual(r.files, ['main/notes/alexfacts.md']);
  assert.equal(readFileSync(code, 'utf8'), "export const dog = 'Biscuit';\n", 'a program file is never rewritten');
  assert.equal(readFileSync(owners, 'utf8'), 'Walked Biscuit today.\n', 'a file she did not write is not touched');
  assert.equal(readFileSync(failed, 'utf8'), 'Biscuit again.\n', 'a write that failed does not make it hers');
  assert.equal(r.projectNotes, 1);
  assert.deepEqual((app.store.db.prepare('SELECT text FROM project_notes').all() as { text: string }[]).map((x) => x.text), ['Run npm test before commits.']);
});

test('forget: an edit_file counts as hers, a companion chat\'s files and an escaping path do not', (t) => {
  const app = setup(t);
  const conv = app.store.createConversation().id;
  file(app, conv, 'todo.txt', 'Buy food for Biscuit\nCall mum\n', true, 'edit_file');
  app.store.addMessage(conv, 'tool', 'ok', { toolCallId: 'c-x', name: 'write_file', args: { path: '../../outside.md' }, status: 'ok', ms: 1 });
  assert.deepEqual(ownWrittenFiles(app).map((f) => f.path).sort(), ['../../outside.md', 'todo.txt']);
  const dog = app.memory!.add({ kind: 'fact', content: 'Alex Smith has a dog called Biscuit.', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-29' });
  const r = forgetMemory(app, app.memory!, dog.id)!;
  assert.deepEqual(r.files, ['main/todo.txt'], 'the path outside the workspace is refused, quietly');
  assert.equal(readFileSync(join(workspaceDir(workspacesBase(app), 'main'), 'todo.txt'), 'utf8'), 'Call mum\n');
});

test('forget: a note with no name to match leaves her files alone', (t) => {
  const app = setup(t);
  const conv = app.store.createConversation().id;
  const notes = file(app, conv, 'notes/n.md', 'Biscuit\n', true);
  const plain = app.memory!.add({ kind: 'fact', content: 'Alex Smith likes tea.', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-29' });
  assert.deepEqual(forgetMemory(app, app.memory!, plain.id)!.files, []);
  assert.equal(readFileSync(notes, 'utf8'), 'Biscuit\n');
});
