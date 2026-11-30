// T180 (R1B3): a database made before T180 has the old scope trigger, which erased canon picked
// from a session's lines when the session was closed. Opening it again (store schema 1 -> 2)
// replaces that trigger once.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { SharedSceneStore } from '../src/shared-scenes.ts';
import { Store } from '../src/store.ts';
import { tempDir } from './helpers.ts';

const OLD_TRIGGER = `CREATE TRIGGER scene_seat_scope AFTER UPDATE OF workspace,private,channel,channel_key,partner,archived_at,ended_at,mode ON conversations
  WHEN (OLD.ended_at IS NOT NEW.ended_at OR OLD.private IS NOT NEW.private) AND EXISTS (SELECT 1 FROM scene_canon WHERE source_conversation_id=OLD.id)
  BEGIN DELETE FROM scene_canon WHERE source_conversation_id=OLD.id; DELETE FROM scene_seats WHERE conversation_id=OLD.id; END;`;

test('T180: an old database gets the new scope trigger; closing a session then keeps its picked canon', () => {
  const temp = tempDir();
  const path = join(temp.dir, 'sara.db');
  try {
    let store = new Store(path);
    store.db.exec('DROP TRIGGER scene_seat_scope');
    store.db.exec(OLD_TRIGGER);
    store.db.prepare("UPDATE schema_versions SET version=1 WHERE module='store'").run();
    store.close();
    store = new Store(path);
    const sql = (store.db.prepare("SELECT sql FROM sqlite_master WHERE name='scene_seat_scope'").get() as { sql: string }).sql;
    assert.match(sql, /OLD\.ended_at IS NULL AND NEW\.ended_at IS NOT NULL/);
    const records = new SharedSceneStore(store.db);
    const c = store.createConversation({ title: 'Web story' });
    const scene = records.create({ title: 'Old data' });
    let rev = records.link(scene.id, scene.revision, { conversationId: c.id, audience: 'owner', channel: 'web', channelKey: null }).scene.revision;
    const m = store.addMessage(c.id, 'assistant', 'The gate is open.');
    rev = records.setCanon(scene.id, rev, { key: 'gate', text: 'The gate is open.', author: 'owner-ui', source: { conversationId: c.id, messageId: m.id, epoch: 0 } }).scene.revision;
    store.endConversation(c.id);
    assert.equal(records.seatOf(c.id), undefined, 'the closed session is no longer a seat');
    assert.deepEqual(records.canon(scene.id).map((e) => e.key), ['gate']);
    assert.ok(records.scene(scene.id)!.revision > rev);
    // Opening it a third time leaves the new trigger alone.
    store.close();
    store = new Store(path);
    assert.equal((store.db.prepare("SELECT sql FROM sqlite_master WHERE name='scene_seat_scope'").get() as { sql: string }).sql, sql);
    // Making the closed session private is still a scope change and erases.
    store.db.prepare('UPDATE conversations SET private=1 WHERE id=?').run(c.id);
    assert.deepEqual(new SharedSceneStore(store.db).canon(scene.id), []);
    store.close();
  } finally { temp.cleanup(); }
});
