// T212 J (W8): the e-sign handoff. A signing PDF is prepared for its signers (nothing leaves); sending
// is an approval card (Deny: nothing sent; Allow: the email goes out with the PDF attached, or the
// owner's own DocuSeal gets it). Fakes only: a stand-in mail tool and a stand-in DocuSeal.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanSigners, docuseal, esignDeps, handoff, prepareHandoff, sendSummary, setDocuseal } from '../src/documents/esign.ts';
import { makePdf } from '../src/documents/pdf.ts';
import { createDocStudioTools } from '../src/tools/doc-studio.ts';
import type { Tool } from '../src/tools/types.ts';
import { routeServer } from './helpers/route.ts';
import type { TestApp } from './helpers.ts';
import { LibraryStore } from '../src/library/store.ts';

const LIB = { setup: (app: TestApp) => { app.library = new LibraryStore(app.store.db, app.dataDir, () => app.now()); } };

const until = async <T>(f: () => T | undefined | Promise<T | undefined>, ms = 4000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('timed out');
};
function fakeMail(app: TestApp) {
  const calls: Record<string, unknown>[] = [];
  app.tools.add({ spec: { name: 'mail_send', description: 'fake', parameters: { type: 'object', properties: {} } }, defaultPermission: 'ask', run: async (a: Record<string, unknown>) => (calls.push(a), 'ok') } as unknown as Tool);
  return calls;
}
const signingPdf = (app: TestApp) => app.library!.add({ name: 'Garden services agreement.pdf', bytes: makePdf({ format: 'pdf', title: 'Agreement', template: 'report', content: '# Agreement\n\nBetween Alex and Sam.', sign: { signers: [{ party: 'Alex' }, { party: 'Sam' }] } } as never, () => undefined), keep: true });

test('signers and DocuSeal settings are checked', async (t) => {
  const s = await routeServer(t, LIB);
  assert.throws(() => cleanSigners([]), /at least one signer/);
  assert.throws(() => cleanSigners([{ name: 'Sam', email: 'not-an-email' }]), /valid email for Sam/);
  assert.deepEqual(cleanSigners([{ party: 'Client', name: 'Sam Example', email: 'SAM@example.org' }]), [{ party: 'Client', name: 'Sam Example', email: 'sam@example.org' }]);
  assert.throws(() => setDocuseal(s.app, { url: 'sign.example.com', token: 'k' }), /full address/);
  assert.throws(() => setDocuseal(s.app, { url: 'https://sign.example.com' }), /API key/);
  assert.deepEqual(setDocuseal(s.app, { url: 'https://sign.example.com/', token: 'k1' }), { url: 'https://sign.example.com', connected: true });
  assert.equal(s.app.vault.get('esign:docuseal'), 'k1');
  assert.equal(setDocuseal(s.app, null).connected, false);
  // A Word file can not be handed off; the PDF can.
  const docx = s.app.library!.add({ name: 'draft.docx', bytes: Buffer.from('x'), keep: true });
  assert.throws(() => prepareHandoff(s.app, docx.id, { signers: [{ name: 'Sam', email: 'sam@example.org' }] }), /signing PDF first/);
  const pdf = signingPdf(s.app);
  assert.throws(() => prepareHandoff(s.app, pdf.id, { via: 'docuseal', signers: [{ name: 'Sam', email: 'sam@example.org' }] }), /Connect your DocuSeal/);
});

test('email handoff: prepared, then the card; Deny sends nothing, Allow sends the PDF attached', async (t) => {
  const s = await routeServer(t, LIB);
  const sent = fakeMail(s.app);
  const pdf = signingPdf(s.app);
  const prep = await s.call(`/doc-studio/${pdf.id}/esign`, { method: 'POST', body: { signers: [{ party: 'Alex', name: 'Alex Example', email: 'alex@example.com' }, { party: 'Sam', name: 'Sam Example', email: 'sam@example.org' }], message: 'Please sign the garden agreement.' } });
  assert.equal(prep.status, 201);
  const h = prep.json.handoff as { id: number; status: string; via: string };
  assert.equal(h.status, 'ready');
  assert.equal(h.via, 'email');
  assert.equal(sent.length, 0, 'preparing sends nothing');
  const ask = await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} });
  assert.equal(ask.status, 200);
  assert.ok(ask.json.approvalId);
  assert.equal(handoff(s.app, h.id).status, 'asked');
  assert.equal((await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} })).status, 409, 'one card at a time');
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: false } });
  await until(() => handoff(s.app, h.id).status === 'ready');
  assert.equal(sent.length, 0);
  const ask2 = await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} });
  await s.call(`/approvals/${ask2.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => sent.length === 1);
  assert.equal(sent[0].to, 'alex@example.com, sam@example.org');
  assert.deepEqual(sent[0].attachments, [String(pdf.id)]);
  assert.match(String(sent[0].body), /Please sign the garden agreement/);
  await until(() => handoff(s.app, h.id).status === 'sent');
  assert.equal((await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} })).status, 409, 'sent once');
  const list = await s.call('/doc-studio/esign');
  assert.equal((list.json.handoffs as unknown[]).length, 1);
  assert.equal(list.json.mailbox, true);
});

test('no mailbox: a plain answer and no card', async (t) => {
  const s = await routeServer(t, LIB);
  const pdf = signingPdf(s.app);
  const h = prepareHandoff(s.app, pdf.id, { signers: [{ name: 'Sam', email: 'sam@example.org' }] });
  const r = await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} });
  assert.equal(r.status, 409);
  assert.match(String(r.json.error), /No mailbox/);
  assert.equal(handoff(s.app, h.id).status, 'ready');
});

test('DocuSeal handoff after the OK: his own server gets the PDF and the signers', async (t) => {
  const s = await routeServer(t, LIB);
  const calls: { url: string; body: Record<string, unknown>; token: string }[] = [];
  const before = esignDeps.fetch;
  esignDeps.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init?.body)), token: String((init?.headers as Record<string, string>)['x-auth-token']) });
    return new Response(JSON.stringify([{ submission_id: 77, email: 'sam@example.org', embed_src: 'https://sign.example.com/s/abc' }]), { status: 200 });
  };
  t.after(() => {
    esignDeps.fetch = before;
  });
  setDocuseal(s.app, { url: 'https://sign.example.com', token: 'key-alex' });
  assert.equal(docuseal(s.app).connected, true);
  const pdf = signingPdf(s.app);
  const h = prepareHandoff(s.app, pdf.id, { via: 'docuseal', signers: [{ party: 'Client', name: 'Sam', email: 'sam@example.org' }] });
  assert.match(sendSummary(h), /SEND for signature[\s\S]*Sam <sam@example.org>[\s\S]*DocuSeal/);
  const ask = await s.call(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} });
  assert.equal(calls.length, 0);
  await s.call(`/approvals/${ask.json.approvalId}`, { method: 'POST', body: { approved: true } });
  await until(() => calls.length === 1);
  assert.equal(calls[0].url, 'https://sign.example.com/api/submissions/pdf');
  assert.equal(calls[0].token, 'key-alex');
  assert.equal((calls[0].body.submitters as { email: string }[])[0].email, 'sam@example.org');
  assert.ok(String((calls[0].body.documents as { file: string }[])[0].file).length > 100);
  const done = await until(() => (handoff(s.app, h.id).status === 'sent' ? handoff(s.app, h.id) : undefined));
  assert.equal(done.ref?.submission, '77');
  assert.deepEqual(done.ref?.links, [{ email: 'sam@example.org', url: 'https://sign.example.com/s/abc' }]);
});

test('her tools: esign_handoff prepares, esign_send asks and refuses with no mailbox', async (t) => {
  const s = await routeServer(t, LIB);
  const tools = new Map(createDocStudioTools(() => s.app).map((x) => [x.spec.name, x]));
  assert.equal(tools.get('esign_handoff')!.defaultPermission, 'auto');
  assert.equal(tools.get('esign_send')!.defaultPermission, 'ask');
  const pdf = signingPdf(s.app);
  const ctx = { signal: new AbortController().signal } as never;
  const out = await tools.get('esign_handoff')!.run({ action: 'prepare', document: String(pdf.id), signers: [{ name: 'Sam', email: 'sam@example.org' }] }, ctx);
  assert.match(out, /nothing sent yet/);
  assert.match(out, /No mailbox is connected/);
  const id = handoffIdOf(out);
  assert.match(String((await tools.get('esign_send')!.prepare!({ id }, ctx)).refuse), /No mailbox/);
  const sent = fakeMail(s.app);
  assert.equal((await tools.get('esign_send')!.prepare!({ id }, ctx)).refuse, undefined);
  assert.match(await tools.get('esign_send')!.run({ id }, ctx), /Sent "Garden services agreement"/);
  assert.equal(sent.length, 1);
});
const handoffIdOf = (s: string) => Number(/handoff #(\d+)/.exec(s)?.[1]);
