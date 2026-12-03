// T209 B: Google Docs, Slides and Sheets from a document project. The Word, PowerPoint or Excel
// export is made here and uploaded to Drive with conversion (src/google.ts upload: multipart up to
// 5 MB, else resumable, the second request only to Google's own upload address). Only after the
// owner's OK; not connected or no Drive permission says so and points to Connections. A fake Drive
// here: Google is never called.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DocProjectError, docProjectDeps, docProjectsFor, googleState } from '../src/creating/doc-projects.ts';
import { writingProjectsFor } from '../src/creating/writing-projects.ts';
import { GOOGLE_DOCS_SCOPES, GoogleAccount } from '../src/google.ts';
import { LibraryStore } from '../src/library/store.ts';
import { createDocProjectTools } from '../src/tools/doc-project.ts';
import { Vault } from '../src/vault.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

type Call = { url: string; method: string; headers: Record<string, string>; body: Buffer };

function fakeDrive(o: { location?: string } = {}) {
  const calls: Call[] = [];
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const body = init.body instanceof Uint8Array ? Buffer.from(init.body) : Buffer.from(String(init.body ?? ''));
    calls.push({ url, method: init.method ?? 'GET', headers: { ...(init.headers as Record<string, string>) }, body });
    const json = (status: number, j: unknown, h: Record<string, string> = {}) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json', ...h } });
    if (init.method === 'PUT') return json(200, { id: 'file_big_1234567890', mimeType: 'application/vnd.google-apps.spreadsheet' });
    if (url.includes('uploadType=multipart')) return json(200, { id: 'file_1234567890abcdef', name: 'Memo', mimeType: 'application/vnd.google-apps.document', webViewLink: 'https://docs.google.com/document/d/file_1234567890abcdef/edit' });
    if (url.includes('uploadType=resumable')) return json(200, {}, { location: o.location ?? 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=xyz' });
    return json(404, { error: { message: 'unexpected' } });
  }) as typeof fetch;
  return { calls, f };
}

function account(t: { after: (fn: () => void) => void }, fetch: typeof globalThis.fetch, scopes = GOOGLE_DOCS_SCOPES.join(' ')) {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const vault = new Vault(dir);
  vault.set('google:client', JSON.stringify({ clientId: 'client.apps.googleusercontent.com', clientSecret: 'secret' }));
  vault.set('google:t209b', JSON.stringify({ access: 'at1', refresh: 'rt1', expiresAt: Date.now() + 3_600_000, scopes, email: 'alex@example.com' }));
  return new GoogleAccount(vault, { fetch, tokenKey: 'google:t209b' });
}

test('T209B Drive upload: multipart with the conversion type up to 5 MB; resumable above, only to Google’s own upload address', async (t) => {
  assert.ok(GOOGLE_DOCS_SCOPES.includes('https://www.googleapis.com/auth/drive.file'), 'asks for files she makes only, never the whole Drive');
  const small = fakeDrive();
  const g = account(t, small.f);
  assert.equal(g.status().drive, true);
  const r = await g.upload({ name: 'Memo', data: Buffer.from('PK docx bytes'), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', convertTo: 'application/vnd.google-apps.document' });
  assert.equal(r.id, 'file_1234567890abcdef');
  assert.equal(small.calls.length, 1);
  const c = small.calls[0];
  assert.match(c.url, /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?uploadType=multipart&fields=/);
  assert.equal(c.headers.authorization, 'Bearer at1');
  const boundary = /boundary=(\S+)/.exec(c.headers['content-type'])![1];
  const parts = c.body.toString('latin1').split(`--${boundary}`);
  assert.deepEqual(JSON.parse(parts[1].split('\r\n\r\n')[1]), { name: 'Memo', mimeType: 'application/vnd.google-apps.document' });
  assert.match(parts[2], /content-type: application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document\r\n\r\nPK docx bytes\r\n$/);

  const big = fakeDrive();
  const data = Buffer.alloc(5 * 1024 * 1024 + 1, 7);
  const r2 = await account(t, big.f).upload({ name: 'Numbers', data, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', convertTo: 'application/vnd.google-apps.spreadsheet' });
  assert.equal(r2.id, 'file_big_1234567890');
  assert.deepEqual(big.calls.map((x) => x.method), ['POST', 'PUT']);
  assert.equal(big.calls[0].headers['x-upload-content-length'], String(data.length));
  assert.deepEqual(JSON.parse(big.calls[0].body.toString()), { name: 'Numbers', mimeType: 'application/vnd.google-apps.spreadsheet' });
  assert.equal(big.calls[1].body.length, data.length);

  const evil = fakeDrive({ location: 'https://evil.example/upload?x=1' });
  await assert.rejects(account(t, evil.f).upload({ name: 'X', data, mime: 'application/octet-stream' }), /no upload address/);
  assert.equal(evil.calls.length, 1, 'the file never goes to another address');

  const old = account(t, fakeDrive().f, 'https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/spreadsheets');
  assert.deepEqual([old.status().docs, old.status().drive], [true, false], 'a sign-in from before has no Drive permission');
});

function withDoc(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T10:00:00Z') });
  app.settings.update({ timeZone: 'UTC' } as never);
  app.library = new LibraryStore(app.store.db, dir, () => app.now());
  t.after(() => {
    docProjectDeps.google = undefined;
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Memo')!;
  const d = docProjectsFor(app);
  const o = d.start(pid, { sections: ['Ask', 'Numbers'] }, 'owner');
  writingProjectsFor(app).saveChapter(o.sections[0].id, { text: 'Please approve the budget.\n\n- More seeds\n- A new hose' });
  return { app, d, o };
}

test('T209B export: Google Doc, Slides and Sheet are uploaded with conversion after the OK; the link comes back', async (t) => {
  const { app, d, o } = withDoc(t);
  assert.deepEqual(googleState(app), { connected: false, docs: false, drive: false });
  await assert.rejects(d.export(o.writingId, 'gslides'), (err: unknown) => err instanceof DocProjectError && err.status === 409 && err.extra.connect === 'ab-google');
  const ups: { name: string; mime: string; convertTo?: string; data: Buffer }[] = [];
  const api: string[] = [];
  const google = {
    status: () => ({ connected: true, docs: true, drive: true }),
    api: async (url: string) => (api.push(url), {}),
    upload: async (u: { name: string; mime: string; convertTo?: string; data: Buffer }) => (ups.push(u), { id: `id_${ups.length}_abcdefghijk`, ...(ups.length === 1 ? { webViewLink: 'https://evil.example/x' } : {}) }),
  };
  docProjectDeps.google = () => google;
  assert.deepEqual(googleState(app), { connected: true, docs: true, drive: true });
  for (const kind of ['gdoc', 'gslides', 'gsheet'] as const) {
    await assert.rejects(d.export(o.writingId, kind), (err: unknown) => err instanceof DocProjectError && err.extra.needsOk === true && err.extra.google === kind, `${kind} asks first`);
  }
  assert.equal(ups.length, 0, 'nothing uploaded without the OK');
  const doc = await d.export(o.writingId, 'gdoc', { confirm: true });
  assert.equal(doc.url, 'https://docs.google.com/document/d/id_1_abcdefghijk/edit', 'a link that is not Google’s is replaced');
  assert.equal(ups[0].convertTo, 'application/vnd.google-apps.document');
  assert.equal(ups[0].mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(ups[0].data.subarray(0, 2).toString(), 'PK', 'a real .docx');
  const slides = await d.export(o.writingId, 'gslides', { confirm: true });
  assert.equal(slides.url, 'https://docs.google.com/presentation/d/id_2_abcdefghijk/edit');
  assert.equal(ups[1].convertTo, 'application/vnd.google-apps.presentation');
  assert.match(ups[1].mime, /presentationml/);
  const sheet = await d.export(o.writingId, 'gsheet', { confirm: true });
  assert.equal(sheet.url, 'https://docs.google.com/spreadsheets/d/id_3_abcdefghijk/edit');
  assert.equal(ups[2].convertTo, 'application/vnd.google-apps.spreadsheet');
  assert.ok(ups.every((u) => u.name === 'Memo'));
  assert.equal(api.length, 0, 'the old Docs API is not used when Drive is allowed');
  // Google refuses: the owner is pointed to Connections.
  google.upload = async () => {
    throw Object.assign(new Error("The Google sign-in didn't allow this."), { status: 403 });
  };
  await assert.rejects(d.export(o.writingId, 'gsheet', { confirm: true }), (err: unknown) => err instanceof DocProjectError && err.status === 409 && err.extra.connect === 'ab-google');
});

test('T209B export: an older sign-in without Drive still makes a Google Doc the old way; Slides and Sheets ask for a new sign-in; her tool asks first', async (t) => {
  const { app, d, o } = withDoc(t);
  const api: string[] = [];
  docProjectDeps.google = () => ({ status: () => ({ connected: true, docs: true, drive: false }), api: async (url: string) => (api.push(url), url.endsWith('/documents') ? { documentId: 'doc_123456789012345678901' } : {}) });
  assert.deepEqual(googleState(app), { connected: true, docs: true, drive: false });
  const doc = await d.export(o.writingId, 'gdoc', { confirm: true });
  assert.equal(doc.url, 'https://docs.google.com/document/d/doc_123456789012345678901/edit');
  assert.equal(api.length, 2);
  for (const kind of ['gslides', 'gsheet'] as const) {
    await assert.rejects(d.export(o.writingId, kind, { confirm: true }), (err: unknown) => err instanceof DocProjectError && err.status === 409 && err.extra.drive === false && /sign in to Google again/.test(err.message));
  }
  const tool = createDocProjectTools(() => app)[0];
  for (const format of ['gdoc', 'gslides', 'gsheet']) assert.equal(tool.asksFirst!({ action: 'export', format }), true, format);
  assert.equal(tool.asksFirst!({ action: 'export', format: 'pptx' }), false);
});
