// T207 item 21 (docs/CREATING.md "Everything she made"): one searchable list of what she made, picked up
// from the stores that already keep it, and "Make another like this" through the same engine, behind the
// owner's OK when it costs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { againPlan, runAgain, setMakers } from '../src/creating/again.ts';
import { creationsFor } from '../src/creating/creations.ts';
import { createCreatingTools } from '../src/creating/tools.ts';
import { makeDocument } from '../src/documents/make.ts';
import { makeApp, PNG, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

const PIC = Buffer.from(PNG, 'base64');

function withApp(t: { after: (fn: () => void) => void }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

/** A fake picture engine: counts what it was asked, returns a tiny PNG (a different one each time). */
function fakePictures(app: object, o: { usd?: number; gpu?: boolean; ready?: boolean } = {}) {
  const asked: string[] = [];
  setMakers(app, {
    picture: {
      info: () => ({ engine: o.gpu ? 'comfyui' : 'grok', label: o.gpu ? 'ComfyUI' : 'Grok Imagine', model: 'test-model', usd: o.usd ?? 0.07, gpu: Boolean(o.gpu), ready: o.ready ?? true }),
      problem: (p) => (/child/i.test(p) ? 'Not allowed: photos never involve children.' : undefined),
      make: async (prompt) => {
        asked.push(prompt);
        // A different file each time (uploads are named by their contents).
        return { bytes: Buffer.concat([PIC, Buffer.from(String(asked.length))]), seed: String(1000 + asked.length) };
      },
    },
  });
  return asked;
}

test('T207e made: what she made is recorded once per file, found by its words, engine and kind, newest first', (t) => {
  const app = withApp(t);
  const s = creationsFor(app);
  s.record({ kind: 'picture', source: 'photo', engine: 'grok', model: 'grok-imagine', prompt: 'on a beach at sunset', ref: 'a'.repeat(32) + '.png', createdAt: '2026-12-01T10:00:00Z' });
  s.record({ kind: 'picture', source: 'photo', engine: 'grok', model: 'grok-imagine', prompt: 'a second copy, ignored', ref: 'a'.repeat(32) + '.png' });
  s.record({ kind: 'video', source: 'media', engine: 'comfyui', model: 't2v', prompt: 'waves rolling in', ref: 'library:4', createdAt: '2026-12-02T09:00:00Z' });
  s.record({ kind: 'document', source: 'document', engine: 'documents', model: 'docx', prompt: 'Lease summary', title: 'Lease summary', ref: 'made:1' });
  assert.equal(s.list().total, 3, 'the same file twice is one row');
  assert.equal(s.list().items[0].kind, 'document', 'newest first');
  assert.deepEqual(s.list({ q: 'beach' }).items.map((c) => c.prompt), ['on a beach at sunset']);
  assert.deepEqual(s.list({ q: 'comfyui' }).items.map((c) => c.ref), ['library:4'], 'engine words are found too');
  assert.equal(s.list({ kind: 'video' }).total, 1);
  assert.deepEqual(s.engines(), ['comfyui', 'documents', 'grok']);
  const pic = s.list({ q: 'beach' }).items[0];
  s.setState(pic.id, 'discarded');
  assert.equal(s.list().total, 2, 'discarded ones leave the list');
  assert.equal(s.list({ state: 'discarded' }).total, 1, 'and can be shown again');
  s.setState(pic.id, 'favourite');
  assert.equal(s.list({ state: 'favourite' }).items[0].id, pic.id);
});

test('T207e made: older pictures, made documents and studio results are picked up once (sync)', (t) => {
  const app = withApp(t);
  app.settings.update({ photos: { mode: 'new', taken: [{ id: 'b'.repeat(32) + '.jpg', scene: 'reading in the park', at: '2026-11-20T10:00:00Z' }] } } as never);
  makeDocument(app, { format: 'md', title: 'Trip notes', content: '# Trip notes\n\nPack light.' });
  // A studio result from before (the media studio's own table).
  app.store.db.exec("CREATE TABLE IF NOT EXISTS library_docs (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO library_docs (id, name) VALUES (9, 'cat (restyle).png');");
  app.store.db.exec("CREATE TABLE IF NOT EXISTS media_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, family INTEGER NOT NULL, library_id INTEGER NOT NULL, parent_id INTEGER, op TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL); INSERT INTO media_versions (family, library_id, parent_id, op, note, created_at) VALUES (8, 9, 8, 'restyle', 'as a watercolour', '2026-11-25T10:00:00Z');");
  const s = creationsFor(app);
  const before = s.list().total;
  assert.equal(before, 1, 'make_document records what it made as it makes it');
  assert.equal(s.sync(app), 2, 'the taken photo and the studio result');
  assert.equal(s.sync(app), 0, 'a second sync adds nothing');
  const studio = s.list({ q: 'watercolour' }).items[0];
  assert.deepEqual([studio.kind, studio.engine, studio.params.sourceId, studio.params.op], ['picture', 'comfyui', 8, 'restyle']);
  assert.equal(s.list({ kind: 'document' }).items[0].title, 'Trip notes');
});

test('T207e made: "Make another like this" goes through her picture engine with the same words, and keeps her rules', async (t) => {
  const app = withApp(t);
  const asked = fakePictures(app);
  const s = creationsFor(app);
  const c = s.record({ kind: 'picture', source: 'photo', engine: 'grok', prompt: 'on a rooftop at dusk', ref: 'c'.repeat(32) + '.png' });
  const plan = againPlan(app, c);
  assert.deepEqual([plan.way, plan.usd, plan.gpu], ['picture', 0.07, false]);
  assert.match(plan.summary, /Grok Imagine: on a rooftop at dusk/);
  const { made } = await runAgain(app, c);
  assert.deepEqual(asked, ['on a rooftop at dusk']);
  assert.equal(made.prompt, 'on a rooftop at dusk');
  assert.equal(made.seed, '1001', 'the seed the engine gave is kept');
  assert.ok(app.uploads!.get(made.ref), 'saved like her other pictures');
  assert.equal(made.params.from, c.id);
  // Her picture rules apply to a re-run too.
  const bad = s.record({ kind: 'picture', source: 'photo', engine: 'grok', prompt: 'a child at school', ref: 'd'.repeat(32) + '.png' });
  assert.throws(() => againPlan(app, bad), /never involve children/);
  // Off or not set up: said plainly.
  fakePictures(app, { ready: false });
  assert.throws(() => againPlan(app, c), /Pictures from her/);
  // Documents are written again in the chat; a hand-painted edit can't be redone.
  const doc = s.record({ kind: 'document', source: 'document', engine: 'documents', prompt: 'Lease', title: 'Lease', ref: 'made:3' });
  assert.equal(againPlan(app, doc).way, 'document');
  const inpaint = s.record({ kind: 'picture', source: 'media', engine: 'comfyui', model: 'inpaint', prompt: 'a red hat', ref: 'library:5', params: { op: 'inpaint', sourceId: 4 } });
  app.media = {} as never;
  assert.throws(() => againPlan(app, inpaint), /painted by hand/);
});

test('T207e made (routes): the list, a favourite, and "Make another like this" waits for Allow in the Creating chat', async (t) => {
  const srv = await routeServer(t);
  const { app, call } = srv;
  const asked = fakePictures(app);
  const c = creationsFor(app).record({ kind: 'picture', source: 'photo', engine: 'grok', prompt: 'snow in the mountains', ref: 'e'.repeat(32) + '.png' });
  const list = await call('/creations?q=snow');
  assert.equal(list.status, 200);
  assert.equal((list.json.items as { id: number; preview: string }[])[0].preview, `/api/uploads/${'e'.repeat(32)}.png`);
  const fav = await call(`/creations/${c.id}`, { method: 'PATCH', body: { state: 'favourite' } });
  assert.equal((fav.json.item as { state: string }).state, 'favourite');
  const one = await call(`/creations/${c.id}`);
  assert.equal((one.json.again as { usd: number }).usd, 0.07);
  const go = await call(`/creations/${c.id}/again`, { method: 'POST', body: {} });
  assert.equal(go.status, 200);
  assert.equal(go.json.asked, true);
  const conv = String(go.json.conversationId);
  assert.equal(app.store.getConversation(conv)?.title, 'Creating');
  assert.equal(asked.length, 0, 'nothing is made before the OK');
  const [pending] = app.approvals.pendingFor(conv);
  assert.ok(pending, 'an approval card waits');
  app.approvals.decide(pending, true);
  for (let i = 0; i < 100 && creationsFor(app).list().total < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(asked, ['snow in the mountains']);
  assert.equal(creationsFor(app).list().total, 2, 'the new picture is listed');
  // Declined: nothing is made.
  const again = await call(`/creations/${c.id}/again`, { method: 'POST', body: {} });
  const [p2] = app.approvals.pendingFor(String(again.json.conversationId));
  app.approvals.decide(p2, false);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(asked.length, 1);
});

test('T207e made (routes): a household member and the demo are refused', async (t) => {
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/creations')).status, 403);
  assert.equal((await member.call('/batches')).status, 403);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.equal((await demo.call('/creations')).status, 403);
});

test('T207e made (tools): find_creations searches; make_another asks first and attaches the new picture', async (t) => {
  const app = withApp(t);
  fakePictures(app);
  const tools = new Map(createCreatingTools(() => app).map((x) => [x.spec.name, x]));
  const c = creationsFor(app).record({ kind: 'picture', source: 'photo', engine: 'grok', prompt: 'autumn leaves', ref: 'f'.repeat(32) + '.png' });
  const found = await tools.get('find_creations')!.run({ query: 'autumn' }, { workspaceDir: '', signal: new AbortController().signal } as never);
  assert.match(found, new RegExp(`#${c.id} picture, grok`));
  const another = tools.get('make_another')!;
  assert.equal(another.defaultPermission, 'ask', 'it spends money or GPU time');
  assert.match(another.summarize({ id: c.id }), /Grok Imagine: autumn leaves/);
  const attached: string[] = [];
  const out = await another.run({ id: c.id }, { workspaceDir: '', signal: new AbortController().signal, attachImage: (id: string) => attached.push(id) } as never);
  assert.match(out, /appears with your reply/);
  assert.equal(attached.length, 1);
  assert.equal(createCreatingTools(() => app, { member: true }).some((x) => x.spec.name === 'make_another'), false, 'not in a member\'s space');
});
