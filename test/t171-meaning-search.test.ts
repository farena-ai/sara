// T171 (roadmap B10): meaning search keeps its vectors in her database (src/tool-vectors.ts), so a
// restart asks the embedding model only for the message; a changed tool, another embedding model or
// a model that changed under the same name makes them again; and plain talk gets nothing added.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { EmbedTarget } from '../src/embeddings.ts';
import { AUTO, autoFloors, MEANT, measuredFloors, SMALL_TALK, ToolMeaning } from '../src/tool-meaning.ts';
import { TOOL_VECTORS_KEEP_MS, ToolVectorStore } from '../src/tool-vectors.ts';
import type { Tool } from '../src/tools/types.ts';
import { tempDir } from './helpers.ts';

// A stand-in embedding model: a text is the mix of the subjects its words belong to; plain talk is
// its own subject. `dims` lets a test change the vector size as a re-pulled model would.
const SUBJECTS: Record<string, string[]> = {
  time: ['timer', 'hours', 'clock', 'time', 'track', 'worked'],
  money: ['bill', 'bills', 'pay', 'paid', 'money'],
  talk: ['morning', 'sleep', 'tired', 'thanks', 'haha', 'lonely', 'bored', 'sounds', 'good', 'ok', 'sweet', 'movie', 'day', 'miss'],
};
const KEYS = Object.keys(SUBJECTS);
function vecOf(s: string, dims = 0): Float32Array {
  const words = s.toLowerCase().split(/[^a-z]+/);
  const v = new Float32Array(KEYS.length + 32 + dims);
  KEYS.forEach((k, i) => (v[i] = words.filter((w) => SUBJECTS[k]!.includes(w)).length));
  for (const w of words) if (w && !KEYS.some((k) => SUBJECTS[k]!.includes(w))) v[KEYS.length + ([...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 32)] += 0.2;
  v[KEYS.length] += 0.01;
  let n = 0;
  for (const x of v) n += x * x;
  return v.map((x) => x / Math.sqrt(n));
}
const target = (model = 'fake-embed'): EmbedTarget => ({ config: { id: 'e', label: 'E', kind: 'openai-compatible', baseUrl: 'http://x/v1', local: true }, model });
const tool = (name: string, description: string): Tool => ({ spec: { name, description, parameters: { type: 'object' } }, defaultPermission: 'auto', summarize: () => name, run: async () => 'ok' }) as Tool;
const TOOLS = [tool('time_start', 'Start a timer for work. Track hours.'), tool('time_stop', 'Stop the running timer; the time worked is kept.'), tool('time_report', 'Hours worked between two dates.'), tool('bill_add', 'Track a bill to pay each month.'), tool('bill_list', 'The bills to pay and when.')];

/** An embedder that counts the texts it was asked for. */
function counting(dims = 0) {
  const asked: string[] = [];
  return { asked, embed: async (_t: EmbedTarget, texts: string[]) => (asked.push(...texts), texts.map((x) => vecOf(x, dims))) };
}

function withDb<T>(fn: (open: () => DatabaseSync) => Promise<T>): Promise<T> {
  const { dir, cleanup } = tempDir();
  const open = () => new DatabaseSync(join(dir, 'sara.db'));
  return fn(open).finally(cleanup);
}

test('T171: after a restart the tools are not embedded again; only the message is', () =>
  withDb(async (open) => {
    const db1 = open();
    const a = counting();
    const m1 = new ToolMeaning(() => target(), a.embed, { store: new ToolVectorStore(db1) });
    const first = await m1.pick('track my hours on the kitchen job', TOOLS);
    assert.ok(first.includes('time_start'), 'meaning works as before');
    assert.ok(a.asked.length > TOOLS.length, 'the first start embeds every tool, family, and the plain-talk lines');
    db1.close();

    // A new process on the same database.
    const db2 = open();
    const b = counting();
    const m2 = new ToolMeaning(() => target(), b.embed, { store: new ToolVectorStore(db2) });
    const again = await m2.pick('track my hours on the kitchen job', TOOLS);
    assert.deepEqual(again, first, 'the same picks from the stored vectors');
    assert.equal(b.asked.length, 1, 'only the message was embedded');
    db2.close();
  }));

test('T171: a tool whose description changed is embedded again, the others are not', () =>
  withDb(async (open) => {
    const db = open();
    await new ToolMeaning(() => target(), counting().embed, { store: new ToolVectorStore(db) }).pick('track my hours', TOOLS);
    const changed = TOOLS.map((t) => (t.spec.name === 'bill_list' ? tool('bill_list', 'Every bill to pay, with its date.') : t));
    const c = counting();
    await new ToolMeaning(() => target(), c.embed, { store: new ToolVectorStore(db) }).pick('track my hours', changed);
    const docs = c.asked.filter((x) => x !== 'track my hours');
    assert.ok(docs.some((x) => x.startsWith('bill list: Every bill')), 'the changed tool');
    assert.ok(!docs.some((x) => x.startsWith('time start')), 'not the unchanged ones');
    // Its family's text names the changed description, so the family is made again too; nothing else.
    assert.ok(docs.length <= 2, `only the changed tool and its family: ${docs.join(' | ')}`);
    db.close();
  }));

test('T171: another embedding model makes its own vectors and the old model’s rows are dropped', () =>
  withDb(async (open) => {
    const db = open();
    let model = 'model-a';
    await new ToolMeaning(() => target(model), counting().embed, { store: new ToolVectorStore(db) }).pick('track my hours', TOOLS);
    model = 'model-b';
    const c = counting();
    const m = new ToolMeaning(() => target(model), c.embed, { store: new ToolVectorStore(db) });
    await m.pick('track my hours', TOOLS);
    assert.ok(c.asked.length > TOOLS.length, 'model-b embeds everything itself');
    const models = (db.prepare('SELECT DISTINCT model FROM tool_vectors').all() as { model: string }[]).map((r) => r.model);
    assert.deepEqual(models, ['model-b']);
    db.close();
  }));

test('T171: vectors of another size (a model pulled again under the same name) are made again', () =>
  withDb(async (open) => {
    const db = open();
    await new ToolMeaning(() => target(), counting().embed, { store: new ToolVectorStore(db) }).pick('track my hours', TOOLS);
    const bigger = counting(16);
    const m = new ToolMeaning(() => target(), bigger.embed, { store: new ToolVectorStore(db) });
    assert.deepEqual(await m.pick('track my hours', TOOLS), [], 'no guess from vectors that cannot be compared');
    await m.warm(TOOLS);
    assert.ok((await m.pick('track my hours', TOOLS)).includes('time_start'), 'the next turn has the new ones');
    const sizes = (db.prepare('SELECT DISTINCT length(vec) AS n FROM tool_vectors').all() as { n: number }[]).map((r) => r.n);
    assert.equal(sizes.length, 1, 'only the new size is kept');
    db.close();
  }));

test('T171: rows nobody asked for in a month are dropped; rows read again are kept', () =>
  withDb(async (open) => {
    const db = open();
    let now = Date.parse('2026-11-01T00:00:00Z');
    const store = () => new ToolVectorStore(db, () => now);
    await new ToolMeaning(() => target(), counting().embed, { store: store() }).pick('track my hours', TOOLS);
    const n0 = (db.prepare('SELECT COUNT(*) AS n FROM tool_vectors').get() as { n: number }).n;
    // A restart three weeks later reads every tool again (their time moves up); one tool is gone.
    now += 21 * 24 * 3_600_000;
    await new ToolMeaning(() => target(), counting().embed, { store: store() }).pick('track my hours', TOOLS.filter((t) => t.spec.name !== 'bill_add'));
    // Another three weeks: bill_add's row (and the old family text that named it) has not been read for six.
    now += 21 * 24 * 3_600_000;
    assert.ok(42 * 24 * 3_600_000 > TOOL_VECTORS_KEEP_MS);
    store().load('fake-embed');
    const n1 = (db.prepare('SELECT COUNT(*) AS n FROM tool_vectors').get() as { n: number }).n;
    assert.ok(n1 < n0 + 2 && n1 >= TOOLS.length - 1, `old rows dropped (${n0} then ${n1})`);
    const c = counting();
    await new ToolMeaning(() => target(), c.embed, { store: store() }).pick('track my hours', TOOLS.filter((t) => t.spec.name !== 'bill_add'));
    assert.equal(c.asked.length, 1, 'the tools still in use were kept');
    db.close();
  }));

test('T171: no database, or one that fails, is meaning as before (in memory)', async () => {
  const broken = { load: () => assert.fail('cannot read'), save: () => assert.fail('cannot write'), drop: () => undefined } as unknown as ToolVectorStore;
  const c = counting();
  const m = new ToolMeaning(() => target(), c.embed, { store: broken });
  assert.ok((await m.pick('track my hours', TOOLS)).includes('time_start'));
  const before = c.asked.length;
  await m.pick('which bills do I pay', TOOLS);
  assert.equal(c.asked.length - before, 1, 'kept in memory for the life of the process');
});

test('T171: plain talk gets nothing added; an ask that sounds a little like talk still does', async () => {
  assert.ok(Number.isFinite(MEANT.talkMargin), 'the floor is on');
  const m = new ToolMeaning(() => target(), counting().embed);
  // Words near the talk lines (good, morning, sleep): no tools, though the family floor would let some in.
  assert.deepEqual(await m.pick('good morning, I did not sleep well, so tired', TOOLS), []);
  assert.equal(m.lastPick.talking, true);
  assert.ok(m.lastPick.talk > m.lastPick.best);
  // A tool ask said in a friendly way.
  const got = await m.pick('good morning! track my hours from now please', TOOLS);
  assert.ok(got.includes('time_start'), got.join(', '));
  assert.equal(m.lastPick.talking, false);
  assert.ok(SMALL_TALK.length >= 10);
});

test('T171: a model nobody measured (mxbai, arctic, OpenAI) works its floors out from its own scale', async () => {
  for (const name of ['mxbai-embed-large', 'snowflake-arctic-embed2', 'text-embedding-3-small', 'text-embedding-3-large', 'embeddinggemma']) assert.equal(measuredFloors(name), false, name);
  for (const name of ['nomic-embed-text:latest', 'bge-m3:latest']) assert.equal(measuredFloors(name), true, name);
  // A model whose scores all sit low: every text also points its own way, so even related texts
  // come out near 0.25 (embeddinggemma and OpenAI's models score this low).
  const own = (s: string) => [...s].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 5381) % 4096;
  const low = async (_t: EmbedTarget, texts: string[]) =>
    texts.map((x) => {
      const base = vecOf(x);
      const v = new Float32Array(base.length + 4096);
      base.forEach((b, i) => (v[i] = 0.5 * b));
      v[base.length + own(x)] = Math.sqrt(0.75);
      return v;
    });
  const ask = 'track my hours on the kitchen job';
  // nomic's floors (0.55) let nothing through on that scale ...
  assert.deepEqual(await new ToolMeaning(() => target('nomic-embed-text'), low).pick(ask, TOOLS), []);
  // ... floors from its own scale find the tools about time, and plain talk still gets nothing.
  const m = new ToolMeaning(() => target('text-embedding-3-small'), low);
  const got = await m.pick(ask, TOOLS);
  assert.ok(got.includes('time_start') && !got.includes('bill_list'), got.join(', '));
  assert.deepEqual(await m.pick('good morning, I did not sleep well, so tired', TOOLS), []);
  // The numbers: just under how near the model puts plain talk to the tools.
  const f = autoFloors([0.2, 0.3, 0.4], [0.25, 0.35]);
  assert.deepEqual(f, { toolFloor: +(0.3 - AUTO).toFixed(3), familyFloor: +(0.3 - AUTO).toFixed(3) });
});
