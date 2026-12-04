// T212 K, P7 (docs/PHONE.md "Runs and approvals", "Approve from ntfy"): approve cards and see builds from
// the phone. The phone hub (cards waiting, which may be answered on the phone, jobs, overnight runs),
// approving through it with the same rule as the phone's buttons, and ntfy notes that open the chat
// and carry Approve / Decline buttons only when the ntfy server is at home or the topic has a token.
// The ntfy server is a fake on 127.0.0.1; nothing is sent anywhere else.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { HttpError } from '../src/http.ts';
import { ntfyActions, ntfyNote, ntfyVaultKey } from '../src/ntfy.ts';
import { overnightFor } from '../src/overnight-app.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformPlusRoutes } from '../src/routes/platform-plus.ts';
import type { Settings } from '../src/settings.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function app0(t: TestContext): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T10:00:00Z') });
  app.companionId = 'main';
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' } as Partial<Settings>);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

async function serve(t: TestContext, app: TestApp, active: Map<string, unknown>, opts: object = {}) {
  const ctx = { app, opts, active } as unknown as RouteCtx;
  const handler = createPlatformPlusRoutes(ctx);
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as Any };
  };
}

test('P7: the phone hub lists the cards (which the phone may answer), the overnight runs; a plain card is approved from it, a spending card is not', async (t) => {
  const app = app0(t);
  const conv = app.store.createConversation({ title: 'Deploy chat' });
  const ctl = new AbortController();
  t.after(() => ctl.abort());
  const plain = app.approvals.request(conv.id, ctl.signal);
  const spend = app.approvals.request(conv.id, ctl.signal);
  const approvals = new Map<string, unknown>([
    [plain.id, { approvalId: plain.id, name: 'web_search', summary: 'Search the web for the release notes' }],
    [spend.id, { approvalId: spend.id, name: 'buy_item', summary: 'Buy a cable for $12', spend: true }],
  ]);
  const active = new Map<string, unknown>([[conv.id, { approvals }]]);
  overnightFor(app)!.create({ title: 'Nightly build', steps: ['npm run build'], conversationId: conv.id });
  const call = await serve(t, app, active);
  const hub = (await call('/phone-hub')).json;
  assert.deepEqual(
    hub.cards.map((c: Any) => [c.summary, c.phone, c.title]),
    [
      ['Search the web for the release notes', true, 'Deploy chat'],
      ['Buy a cable for $12', false, 'Deploy chat'],
    ],
  );
  assert.deepEqual(hub.overnight.map((r: Any) => [r.title, r.status, r.done, r.total]), [['Nightly build', 'waiting', 0, 1]]);
  assert.ok(Array.isArray(hub.jobs) && Array.isArray(hub.gpu));
  assert.deepEqual(hub.notify, { ntfy: false, push: Boolean(app.push) });
  // The spending card: answered on the computer.
  const no = await call(`/phone-hub/approvals/${spend.id}`, 'POST', { approved: true });
  assert.equal(no.status, 403);
  assert.match(no.json.error, /on your computer/);
  assert.equal((await call(`/phone-hub/approvals/${plain.id}`, 'POST', { approved: 'yes' })).status, 400);
  assert.equal((await call(`/phone-hub/approvals/${plain.id}`, 'POST', { approved: true })).status, 200);
  assert.equal(await plain.decision, true);
  assert.equal((await call('/phone-hub/approvals/gone', 'POST', { approved: true })).status, 404);
  // Members and the demo.
  assert.equal((await (await serve(t, app, active, { member: true }))('/phone-hub')).status, 403);
  assert.equal((await (await serve(t, app, active, { demo: true }))('/phone-hub')).status, 404);
});

test('P7: ntfy taps open the chat on the public address; buttons only for a home ntfy server or a topic with a token; never loopback or plain http', (t) => {
  const app = app0(t);
  const act = { token: 'sara_act.test-token', acts: ['approve', 'decline'] as const };
  const pub = 'https://sara.example.net';
  // No public address (or an unusable one): nothing extra.
  assert.deepEqual(ntfyActions(app, { conv: 'c1', act, publicUrl: null }), {});
  assert.deepEqual(ntfyActions(app, { conv: 'c1', act, publicUrl: 'http://127.0.0.1:3000' }), {});
  assert.deepEqual(ntfyActions(app, { conv: 'c1', act, publicUrl: 'http://sara.example.net' }), {});
  assert.deepEqual(ntfyActions(app, { conv: 'c1', act, publicUrl: 'https://alex:pw@sara.example.net' }), {});
  // The public ntfy.sh without a token: the link and an Open button, no Approve.
  app.settings.update({ ntfy: { on: true, server: 'https://ntfy.sh', topic: 'sara-testtopic' } } as Partial<Settings>);
  const pubOnly = ntfyActions(app, { conv: 'c1', act, publicUrl: pub });
  assert.equal(pubOnly.click, `${pub}/#c=c1`);
  assert.deepEqual(pubOnly.actions, [{ action: 'view', label: 'Open', url: `${pub}/#view=runs` }]);
  // A token on the topic: Approve and Decline post the one-time token.
  app.vault.set(ntfyVaultKey('main'), 'tk_test');
  const locked = ntfyActions(app, { conv: 'c1', act, publicUrl: pub });
  assert.deepEqual(locked.actions?.map((a) => [a.action, a.label]), [
    ['http', 'Approve'],
    ['http', 'Decline'],
    ['view', 'Open'],
  ]);
  const ok = locked.actions![0] as Any;
  assert.equal(ok.url, `${pub}/api/phone/act`);
  assert.equal(ok.method, 'POST');
  assert.equal(ok.headers.authorization, 'Bearer sara_act.test-token');
  assert.equal(ok.headers['x-sara-companion'], 'main');
  assert.equal(ok.body, JSON.stringify({ action: 'approve' }));
  // A note with no card: just the link to Runs and approvals.
  assert.deepEqual(ntfyActions(app, { publicUrl: pub }), { click: `${pub}/#view=runs` });
  // A home ntfy server needs no token; a LAN address may use plain http.
  app.vault.delete(ntfyVaultKey('main'));
  app.settings.update({ ntfy: { on: true, server: 'http://192.168.1.20:8080', topic: 'sara-testtopic' } } as Partial<Settings>);
  assert.equal(ntfyActions(app, { conv: 'c1', act, publicUrl: 'http://192.168.1.10:3000' }).actions?.length, 3);
});

test('P7: the note sent to ntfy carries the click and the buttons', async (t) => {
  const got: Any[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    got.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"id":"x"}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const app = app0(t);
  app.settings.update({ ntfy: { on: true, server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, topic: 'sara-testtopic' } } as Partial<Settings>);
  await ntfyNote(app, 'Sara needs your OK', 'Search the web', undefined, { conv: 'c9', act: { token: 'sara_act.t', acts: ['approve', 'decline'] }, publicUrl: 'https://sara.example.net' });
  assert.equal(got.length, 1);
  assert.equal(got[0].click, 'https://sara.example.net/#c=c9');
  assert.deepEqual(got[0].actions.map((a: Any) => a.label), ['Approve', 'Decline', 'Open']);
  assert.equal(got[0].message, 'Open the app to see it.', 'the text stays off without the preview');
});
