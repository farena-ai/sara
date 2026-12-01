// T195 (D4): the trap that the "never reaches the network / runs a program / writes a file" checks rely on
// really catches each way out, also through ESM named imports, and lets a test's own loopback calls through.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, watch } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { escapesOf } from './helpers/no-escape.ts';
import { tempDir } from './helpers.ts';

test('escapesOf catches fetch, http, programs, file writes and watchers (named imports too), and restores them', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const tryIt = async (f: () => unknown) => {
    try {
      await f();
    } catch {
      /* refused, as it should be */
    }
  };
  const out = await escapesOf(async () => {
    await tryIt(() => fetch('https://example.com/x'));
    await tryIt(() => request('http://example.com/'));
    await tryIt(() => spawnSync(process.execPath, ['-v']));
    await tryIt(() => writeFileSync(join(dir, 'a.txt'), 'x'));
    await tryIt(() => watch(dir));
  }, { files: true });
  assert.deepEqual(out.network, ['fetch example.com', 'http.request example.com']);
  assert.deepEqual(out.processes, ['child_process.spawnSync']);
  assert.deepEqual(out.writes, ['fs.writeFileSync']);
  assert.deepEqual(out.watchers, ['fs.watch']);
  // Restored afterwards.
  writeFileSync(join(dir, 'b.txt'), 'y');
  assert.equal(spawnSync(process.execPath, ['-e', '0']).status, 0);
});

test('escapesOf with allowLoopback lets a call to a test server on 127.0.0.1 through and still catches the rest', async (t) => {
  const srv = createServer((_q, r) => r.end('hi'));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const port = (srv.address() as AddressInfo).port;
  let got = '';
  const out = await escapesOf(async () => {
    got = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    await fetch('https://example.org/').catch(() => undefined);
  }, { allowLoopback: true });
  assert.equal(got, 'hi');
  assert.deepEqual(out.network, ['fetch example.org']);
});
