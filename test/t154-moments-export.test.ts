// T154: "Our moments" travels in the JSON export: items with their captions, removed ones stay
// removed, her own albums and what is in them, covers; a second import adds nothing; a sync after
// the import does not add the photos again (so nothing is captioned twice); a forged file can't
// bring a photo without its message, unhide adults-only words, or slip a blocked caption in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportAll, importAll } from '../src/export.ts';
import { MomentsStore } from '../src/moments.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const img = (n: number) => `${n.toString(16).padStart(32, '0')}.jpg`;

function mk(t: { after: (fn: () => void) => void }): TestApp & { moments: MomentsStore } {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  app.moments = new MomentsStore(app.store.db, () => clock.now);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app as TestApp & { moments: MomentsStore };
}

const file = (a: TestApp) => JSON.parse(JSON.stringify(exportAll(a)));

function seed(a: TestApp & { moments: MomentsStore }) {
  const c = a.store.createConversation({ title: 'Beach day' });
  // Make message ids differ on the target so the remap matters.
  const m1 = a.store.addMessage(c.id, 'user', 'Look at this sunset!', { images: [img(1)] });
  const m2 = a.store.addMessage(c.id, 'assistant', 'And here is me!', { images: [img(2)] });
  const m3 = a.store.addMessage(c.id, 'user', 'A blurry one', { images: [img(3)] });
  const words = a.store.addMessage(c.id, 'user', 'Best day of the summer.');
  a.scrapbook!.add({ kind: 'moment', text: words.content, conversationId: c.id, messageId: words.id });
  a.moments.sync(a.store, 'all');
  const items = a.moments.list({ adultOk: true });
  const by = (image: string | null) => items.find((x) => x.image === image)!;
  a.moments.setCaption(by(img(1)).id, 'The sun going down over the water.');
  a.moments.saveCaption(by(img(2)).id, { caption: 'Me, squinting into the light.', place: 'The beach', us: true });
  a.moments.remove(by(img(3)).id);
  const album = a.moments.createAlbum('Summer');
  a.moments.addToAlbum(album.id, [by(img(1)).id, by(null).id]);
  a.moments.updateAlbum(album.id, { cover: by(img(1)).id });
  return { c, m1, m2, m3 };
}

test('the album comes back with captions, removed items, her albums and covers; twice adds nothing', (t) => {
  const a = mk(t);
  const { c } = seed(a);
  const f = file(a);
  assert.ok(f.moments, 'the export carries the album');
  assert.equal(f.moments.items.length, 4);
  assert.equal(f.moments.albums.length, 1);

  const b = mk(t);
  const other = b.store.createConversation({ title: 'Other' });
  b.store.addMessage(other.id, 'user', 'shift the ids');
  b.store.addMessage(other.id, 'user', 'and again');
  b.moments.createAlbum('Summer'); // same name: joined, not doubled

  const r = importAll(b, f);
  assert.equal(r.moments, 4);
  const items = b.moments.list({ adultOk: true });
  assert.equal(items.length, 3, 'the removed photo stays removed');
  const sunset = items.find((x) => x.image === img(1))!;
  assert.equal(sunset.caption, 'The sun going down over the water.');
  assert.equal(sunset.captionState, 'edited');
  assert.equal(sunset.conversationId, c.id);
  assert.equal((b.store.db.prepare('SELECT content FROM messages WHERE id = ?').get(sunset.messageId!) as { content: string }).content, 'Look at this sunset!', 'points at the remapped message');
  const me = items.find((x) => x.image === img(2))!;
  assert.equal(me.place, 'The beach');
  assert.equal(me.us, true);
  assert.equal(me.from, 'sara');
  const pinned = items.find((x) => x.kind === 'moment')!;
  assert.equal(pinned.text, 'Best day of the summer.');
  assert.equal(pinned.pinned, true);

  const albums = b.moments.albums({ adultOk: true }).filter((x) => !x.auto);
  assert.equal(albums.length, 1, 'one Summer album');
  assert.equal(albums[0].count, 2);
  const inAlbum = b.moments.list({ adultOk: true, album: albums[0].id }).map((x) => x.id).sort();
  assert.deepEqual(inAlbum, [sunset.id, pinned.id].sort());

  // Nothing is added (or captioned) again by the next sync, and a second import adds nothing.
  assert.equal(b.moments.sync(b.store, 'all'), 0);
  assert.equal(b.moments.pendingCount(), a.moments.pendingCount(), 'only what was waiting there waits here');
  const again = importAll(b, f);
  assert.equal(again.moments, 0);
  assert.equal(b.moments.list({ adultOk: true }).length, 3);
  assert.equal(b.moments.albums({ adultOk: true }).filter((x) => !x.auto)[0].count, 2);
});

test('a new album keeps its cover; older files without moments still import', (t) => {
  const a = mk(t);
  seed(a);
  const b = mk(t);
  importAll(b, file(a));
  const summer = b.moments.albums({ adultOk: true }).find((x) => x.name === 'Summer')!;
  assert.equal(summer.cover, img(1));

  const c = mk(t);
  const f = file(a);
  delete f.moments;
  const r = importAll(c, f);
  assert.equal(r.moments, undefined);
  assert.equal(c.moments.list({ adultOk: true }).length, 0);
});

test('a forged file: no photo without its message, adults-only words stay adults-only, a blocked caption is dropped', (t) => {
  const a = mk(t);
  const { m1 } = seed(a);
  const f = file(a);
  const items = f.moments.items as Record<string, unknown>[];
  // A photo whose message is not in the file, and one the message doesn't show.
  items.push({ ...items[0], id: 900, message_id: 99999, image: img(9) });
  items.push({ ...items[0], id: 901, message_id: m1.id, image: img(8) });
  // Explicit words marked as fine, and a caption the minors block stops.
  const pin = items.find((x) => x.kind === 'moment')!;
  pin.adult = 0;
  pin.text = 'Best day of the summer. We had sex on the beach.';
  const first = items.find((x) => x.image === img(1))!;
  first.caption = 'A 12 year old girl, naked and sexy.';

  const b = mk(t);
  importAll(b, f);
  const all = b.moments.list({ adultOk: true });
  assert.ok(!all.some((x) => x.image === img(9) || x.image === img(8)), 'no photo without its message');
  assert.ok(!b.moments.list({ adultOk: false }).some((x) => x.kind === 'moment'), 'explicit words stay adults-only');
  const sunset = all.find((x) => x.image === img(1))!;
  assert.equal(sunset.caption, '');
  assert.equal(sunset.captionState, 'blocked');
});

test('a chat already here: its items are matched for albums, not added twice', (t) => {
  const a = mk(t);
  seed(a);
  const f = file(a);
  // Restore into the same Sara after an album was deleted.
  const summer = a.moments.albums({ adultOk: true }).find((x) => x.name === 'Summer')!;
  a.moments.deleteAlbum(summer.id);
  const before = a.moments.list({ adultOk: true }).length;
  const r = importAll(a, f);
  assert.equal(r.moments, 0);
  assert.equal(a.moments.list({ adultOk: true }).length, before);
  const back = a.moments.albums({ adultOk: true }).find((x) => x.name === 'Summer')!;
  assert.equal(back.count, 2, 'the album is back with its items');
});
