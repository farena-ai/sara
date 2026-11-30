// T154: a hosted friend's model address is checked on every call, not only when saved, and the
// request connects to the address that passed the check (no second lookup: DNS rebinding), as T138
// did for webhooks. The mark lives on the providers their settings hand out, is never saved, and
// the owner's own providers (a local Ollama) work as before.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { HostedSettings, hostedProviderGuard } from '../src/hosted.ts';
import { setPinnedConnect } from '../src/net-guard.ts';
import { OpenAICompatibleProvider } from '../src/providers/openai-compatible.ts';
import { markPublicOnly, publicOnlyOf, type ProviderConfig } from '../src/providers/types.ts';
import { embedTexts } from '../src/embeddings.ts';
import { tempDir } from './helpers.ts';

const TEST_NET = '203.0.113.7'; // a documentation address: public by the rules, never reached for real

async function fakeModels(t: TestContext) {
  const seen: { host?: string; url?: string }[] = [];
  const s = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ host: req.headers.host, url: req.url });
      if (req.url?.endsWith('/models')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'friend-model' }] }));
      if (req.url?.endsWith('/embeddings')) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }] }));
      if (req.url?.endsWith('/chat/completions')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'there' }, finish_reason: 'stop' }] })}\n\n`);
        return void res.end('data: [DONE]\n\n');
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r()))));
  return { port: (s.address() as AddressInfo).port, seen };
}

test('their settings mark every provider; the mark is never saved and never shows in the settings', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const s = new HostedSettings(dir);
  s.update({ providers: [{ id: 'mine', label: 'My models', kind: 'openai-compatible', baseUrl: 'https://models.example/v1' }] } as never);
  const p = s.get().providers[0];
  assert.deepEqual(publicOnlyOf(p), { allowLoopback: hostedProviderGuard.allowLoopback });
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(p))).sort(), ['baseUrl', 'id', 'kind', 'label']);
  // Saving the marked list back (the models route does) keeps the file clean.
  s.update({ providers: s.get().providers });
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /publicOnly|allowLoopback/);
  assert.ok(publicOnlyOf(s.get().providers[0]), 'marked again when read');
});

test('a hosted friend\'s model: every call is checked and connects to the checked address; a name that turns private is refused', async (t) => {
  const srv = await fakeModels(t);
  setPinnedConnect((a) => (a === TEST_NET ? '127.0.0.1' : a));
  t.after(() => setPinnedConnect());
  let answer = [TEST_NET];
  let lookups = 0;
  const lookup = async () => (lookups++, answer);
  const config = markPublicOnly({ id: 'mine', label: 'My models', kind: 'openai-compatible', baseUrl: `http://models.example:${srv.port}/v1` } as ProviderConfig, { allowLoopback: false, lookup });
  const provider = new OpenAICompatibleProvider(config, 'k');

  assert.deepEqual(await provider.listModels(AbortSignal.timeout(5000)), ['friend-model']);
  let text = '';
  for await (const ev of provider.stream({ model: 'friend-model', messages: [{ role: 'user', content: 'hi' }] })) if (ev.type === 'text') text += ev.text;
  assert.equal(text, 'Hello there', 'a streamed answer comes through the pinned connection');
  const vec = await embedTexts({ config, key: 'k', model: 'friend-embed' }, ['x']);
  assert.equal(vec.length, 1);
  assert.equal(lookups, 3, 'the name is looked up (and checked) on every call');
  assert.ok(srv.seen.length >= 3);
  for (const r of srv.seen) assert.equal(r.host, `models.example:${srv.port}`, 'the request still names the host');

  // DNS rebinding: the same name now answers with this computer's address.
  answer = ['127.0.0.1'];
  const before = srv.seen.length;
  await assert.rejects(provider.listModels(AbortSignal.timeout(5000)), /Use a model service on the internet/);
  await assert.rejects(
    (async () => {
      for await (const _ of provider.stream({ model: 'friend-model', messages: [{ role: 'user', content: 'hi' }] })) void _;
    })(),
    /Use a model service on the internet/,
  );
  answer = ['10.0.0.5'];
  await assert.rejects(embedTexts({ config, key: 'k', model: 'friend-embed' }, ['x']), /Use a model service on the internet/);
  assert.equal(srv.seen.length, before, 'nothing reached the private address');
});

test('a literal private address in a hosted friend\'s provider is refused at call time too (saved before the check existed)', async (t) => {
  const srv = await fakeModels(t);
  const config = markPublicOnly({ id: 'old', label: 'Old', kind: 'openai-compatible', baseUrl: `http://127.0.0.1:${srv.port}/v1` } as ProviderConfig, { allowLoopback: false });
  await assert.rejects(new OpenAICompatibleProvider(config).listModels(AbortSignal.timeout(5000)), /Use a model service on the internet/);
  assert.equal(srv.seen.length, 0);
  // SARA_HOSTED_LOCAL_MODELS=1 (a model server on this computer itself) still works.
  const local = markPublicOnly(config, { allowLoopback: true });
  assert.deepEqual(await new OpenAICompatibleProvider(local).listModels(AbortSignal.timeout(5000)), ['friend-model']);
});

test('the owner\'s own providers are not marked: a local Ollama works as before', async (t) => {
  const srv = await fakeModels(t);
  const config = { id: 'ollama-local', label: 'Ollama', kind: 'openai-compatible', baseUrl: `http://127.0.0.1:${srv.port}/v1`, local: true } as ProviderConfig;
  assert.equal(publicOnlyOf(config), undefined);
  assert.deepEqual(await new OpenAICompatibleProvider(config).listModels(AbortSignal.timeout(5000)), ['friend-model']);
});
