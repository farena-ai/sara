// T174: a second model on the same Ollama daemon gets its limits on its first use (its own
// /api/show, kept), instead of running without num_ctx until the provider's next list check
// (ModelContextStore's 10-minute retry used to skip it). The fake daemon answers like Ollama 0.40:
// /api/tags without a context length, so only /api/show tells it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelContextStore, noteOllamaDaemon, resetDaemonHardware } from '../src/model-context.ts';
import { OpenAICompatibleProvider } from '../src/providers/openai-compatible.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { listen, readBody, tempDir } from './helpers.ts';

async function daemon(failFor: string[] = []) {
  const shown: string[] = [];
  const { server, url } = await listen(async (req, res) => {
    const body = await readBody(req);
    const json = (x: unknown) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x));
    if (req.url === '/api/tags') return json({ models: ['a:4b', 'b:9b', 'c:2b'].map((name) => ({ name, model: name, details: { family: 'qwen35' } })) });
    if (req.url === '/api/ps') return json({ models: [] });
    if (req.url === '/api/show') {
      const model = String((JSON.parse(body) as { model?: string }).model);
      shown.push(model);
      if (failFor.includes(model)) return void res.writeHead(500).end('{}');
      return json({ model_info: { 'general.architecture': 'qwen35', 'qwen35.context_length': model === 'b:9b' ? 131_072 : 262_144 }, capabilities: ['completion', 'tools'] });
    }
    res.writeHead(404).end('not found');
  });
  return { shown, url, close: () => server.close() };
}

function store(t: { after: (fn: () => void) => void }, baseUrl: string, now: () => Date) {
  resetDaemonHardware();
  noteOllamaDaemon(baseUrl);
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const config: ProviderConfig = { id: 'srv', label: 'Ollama on the server', kind: 'openai-compatible', baseUrl, local: true };
  return { mc: new ModelContextStore(dir, now), provider: new OpenAICompatibleProvider(config), config };
}

test('the second model on a daemon just checked: its /api/show on first use, then kept (no call on the next turns)', async (t) => {
  const d = await daemon();
  t.after(d.close);
  let at = Date.parse('2026-11-30T12:00:00Z');
  const { mc, provider, config } = store(t, `${d.url}/v1`, () => new Date(at));
  await mc.prime(provider, 'a:4b', 5_000);
  assert.equal(mc.limits(config, 'a:4b').source, 'provider');
  assert.deepEqual(d.shown, ['a:4b']);
  // A minute later the coding route uses another model of the same daemon: asked about now.
  at += 60_000;
  assert.equal(mc.limits(config, 'b:9b').source !== 'provider', true, 'not known before its first use');
  await mc.prime(provider, 'b:9b', 5_000);
  const b = mc.limits(config, 'b:9b');
  assert.equal(b.source, 'provider');
  assert.equal(b.limits?.context, 131_072);
  assert.equal(mc.limits(config, 'a:4b').source, 'provider', 'the first model is still known');
  // Later turns: nothing is asked again.
  at += 60_000;
  await mc.prime(provider, 'b:9b', 5_000);
  await mc.prime(provider, 'a:4b', 5_000);
  assert.deepEqual(d.shown, ['a:4b', 'b:9b']);
});

test('a model whose /api/show fails is asked once per retry window, not on every turn', async (t) => {
  const d = await daemon(['c:2b']);
  t.after(d.close);
  let at = Date.parse('2026-11-30T12:00:00Z');
  const { mc, provider, config } = store(t, `${d.url}/v1`, () => new Date(at));
  await mc.prime(provider, 'a:4b', 5_000);
  await mc.prime(provider, 'c:2b', 5_000);
  at += 60_000;
  await mc.prime(provider, 'c:2b', 5_000);
  assert.deepEqual(d.shown, ['a:4b', 'c:2b'], 'not again a minute later');
  assert.notEqual(mc.limits(config, 'c:2b').source, 'provider');
  at += 11 * 60_000;
  await mc.prime(provider, 'c:2b', 5_000);
  assert.deepEqual(d.shown, ['a:4b', 'c:2b', 'c:2b'], 'asked again after the retry window');
});
