// T189 (D10): what the soak run found on a full data disk, each fixed and tried here.
//  1. A turn that could not save her words (SQLITE_FULL) ended its stream with nothing: now an error event
//     in plain words.
//  2. Any other request that hit a full disk was "Internal error" (500): now 507 with the same words.
//  3. An upload whose file write failed (ENOSPC) threw an error nothing listened to, and that stopped the
//     whole server: now the upload is refused (507) and the server keeps going.
//  4. Once the server is running, an error nobody caught that is a full disk no longer stops it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DISK_FULL_TEXT, isDiskFull, isDroppedStream, survivesUncaught } from '../src/plain-failures.ts';
import { createProvider } from '../src/providers/registry.ts';
import { bodyToFile, LibraryUploadError } from '../src/library/uploads.ts';
import { tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

/** A real "database or disk is full" from SQLite (a database that may not grow past four pages). */
function sqliteFull(): Error {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (b BLOB)');
  db.exec('PRAGMA max_page_count = 4');
  try {
    db.prepare('INSERT INTO t VALUES (randomblob(100000))').run();
  } catch (err) {
    return err as Error;
  } finally {
    db.close();
  }
  throw new Error('SQLite did not fill up');
}

const enospc = () => Object.assign(new Error("ENOSPC: no space left on device, write '/data/x'"), { code: 'ENOSPC', errno: -28, syscall: 'write' });

test('isDiskFull: SQLite full, ENOSPC and a wrapped one; not other errors', () => {
  assert.equal(isDiskFull(sqliteFull()), true);
  assert.equal(isDiskFull(enospc()), true);
  assert.equal(isDiskFull(new Error('could not save', { cause: enospc() })), true);
  assert.equal(isDiskFull(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })), false);
  assert.equal(isDiskFull(new Error('database is locked')), false);
  assert.equal(isDiskFull(undefined), false);
  assert.equal(isDiskFull('ENOSPC'), false);
});

test('survivesUncaught: a full disk once listening is logged (once a minute) and survived; anything else stops her', () => {
  const lines: string[] = [];
  const log = (s: string) => lines.push(s);
  assert.equal(survivesUncaught(enospc(), false, log, 1_000_000), false, 'before listening: she stops (main.ts explains)');
  assert.equal(survivesUncaught(new TypeError('x is undefined'), true, log, 1_000_000), false);
  assert.equal(survivesUncaught(enospc(), true, log, 2_000_000), true);
  assert.equal(survivesUncaught(sqliteFull(), true, log, 2_030_000), true);
  assert.equal(lines.length, 1, 'one line within the minute');
  assert.match(lines[0], /disk is full.*Still running/);
  assert.equal(survivesUncaught(enospc(), true, log, 2_070_000), true);
  assert.equal(lines.length, 2);
});

function fakeRequest(chunks: Buffer[]): IncomingMessage {
  const req = new PassThrough() as unknown as IncomingMessage;
  (req as unknown as { headers: Record<string, string> }).headers = {};
  for (const c of chunks) (req as unknown as PassThrough).write(c);
  (req as unknown as PassThrough).end();
  return req;
}

test('bodyToFile: a write that fails is the upload\'s answer, never an error nobody listens to', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  let uncaught: unknown;
  const onUncaught = (err: unknown) => {
    uncaught = err;
  };
  process.on('uncaughtException', onUncaught);
  t.after(() => process.off('uncaughtException', onUncaught));
  // A real failing write: the "file" is a folder.
  const folder = join(dir, 'a-folder');
  mkdirSync(folder);
  await assert.rejects(bodyToFile(fakeRequest([Buffer.from('hello')]), folder, 1024), (err: Error & { code?: string }) => err.code === 'EISDIR' || err.code === 'EPERM' || err.code === 'EACCES');
  // A full disk: the stream fails with ENOSPC on its first write.
  const orig = fs.createWriteStream;
  t.after(() => {
    fs.createWriteStream = orig;
    syncBuiltinESMExports();
  });
  fs.createWriteStream = (() => {
    const w = new Writable({ write: (_c, _e, cb) => cb(enospc()) });
    return w;
  }) as unknown as typeof fs.createWriteStream;
  syncBuiltinESMExports();
  const big = Array.from({ length: 40 }, () => Buffer.alloc(64 * 1024, 1));
  await assert.rejects(bodyToFile(fakeRequest(big), join(dir, 'up.tmp'), 64 * 1024 * 1024), (err: unknown) => err instanceof LibraryUploadError && err.status === 507 && /not enough free disk space/.test(err.message));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(uncaught, undefined, 'no error escaped');
});

test('a full disk while saving her words ends the turn with plain words; other requests get 507', async (t) => {
  const s = await routeServer(t, {
    setup: (app) => app.settings.update({ providers: [{ id: 'fake', label: 'Fake', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' }], defaultProviderId: 'fake', defaultModel: 'fake-small', ownerName: 'Alex' } as never),
  });
  const conv = await s.call('/conversations', { method: 'POST', body: {} });
  assert.equal(conv.status, 201, JSON.stringify(conv.json));
  const id = String(conv.json.id);
  // The disk fills up: every new message fails the way SQLite fails.
  const full = sqliteFull();
  const addMessage = s.app.store.addMessage.bind(s.app.store);
  let isFull = true;
  s.app.store.addMessage = ((...a: Parameters<typeof addMessage>) => {
    if (isFull) throw full;
    return addMessage(...a);
  }) as typeof addMessage;
  const r = await fetch(`${s.base}/api/conversations/${id}/messages`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Hi there' }) });
  const body = await r.text();
  const ev = /event: error\ndata: (.*)\n/.exec(body);
  assert.ok(ev, `an error event: ${body.slice(-400)}`);
  const data = JSON.parse(ev[1]) as { message: string; errorClass?: string };
  assert.equal(data.message, DISK_FULL_TEXT);
  assert.equal(data.errorClass, 'DiskFull');
  // Another request that writes: 507 with the same words, not "Internal error".
  const store = s.app.store as unknown as { createConversation: (...a: unknown[]) => unknown };
  const create = store.createConversation.bind(store);
  store.createConversation = (...a: unknown[]) => {
    if (isFull) throw enospc();
    return create(...a);
  };
  const again = await s.call('/conversations', { method: 'POST', body: {} });
  assert.equal(again.status, 507);
  assert.equal(again.json.error, DISK_FULL_TEXT);
  assert.equal(again.json.diskFull, true);
  // Space is back: both work again, nothing else to do.
  isFull = false;
  assert.equal((await s.call('/conversations', { method: 'POST', body: {} })).status, 201);
});

test('a model connection that breaks off mid-answer says so in plain words (not "terminated"); what she wrote is kept', async (t) => {
  // A model server that sends part of an answer, then drops the connection.
  const model = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url?.endsWith('/models')) return void res.end(JSON.stringify({ data: [{ id: 'cut-model' }] }));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: 'The garden looks ' } }] })}\n\n`);
      setTimeout(() => res.destroy(), 30);
    });
  });
  await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
  t.after(() => (model.closeAllConnections(), model.close()));
  const url = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
  const s = await routeServer(t, {
    setup: (app) => {
      app.providerFactory = createProvider;
      app.settings.update({ providers: [{ id: 'cut', label: 'Cut', kind: 'openai-compatible', baseUrl: url }], defaultProviderId: 'cut', defaultModel: 'cut-model', ownerName: 'Alex' } as never);
    },
  });
  const conv = await s.call('/conversations', { method: 'POST', body: {} });
  const r = await fetch(`${s.base}/api/conversations/${String(conv.json.id)}/messages`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'How is the garden?' }) });
  const body = await r.text();
  const ev = /event: error\ndata: (.*)\n/.exec(body);
  assert.ok(ev, body.slice(-500));
  const data = JSON.parse(ev[1]) as { message: string; key?: string; params?: Record<string, string> };
  assert.equal(data.message, 'The connection to Cut (cut-model) broke off before the answer was finished. Try again.');
  assert.equal(data.key, 'The connection to {model} broke off before the answer was finished. Try again.', 'translated in the app');
  const kept = s.app.store.messages(String(conv.json.id)).find((m) => m.role === 'assistant');
  assert.equal(kept?.content, 'The garden looks ');
  assert.equal(kept?.meta?.partial, true);
  assert.equal(isDroppedStream(new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) })), true);
  assert.equal(isDroppedStream(new Error('HTTP 500')), false);
  assert.equal(isDroppedStream(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), false);
});
