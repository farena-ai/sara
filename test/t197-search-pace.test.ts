// C23 (T197): the research search pace is read from the provider instead of a fixed guess. Brave's
// documented rate-limit headers (X-RateLimit-Policy / -Remaining / -Reset, one value per window,
// shortest first) set the gap between two runs' searches; a 429's Retry-After (Tavily, Exa and
// others) cools the key for every run; with nothing to read, the documented free-plan rate, else 1.1 s.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { researchDeps, searchRetrying } from '../src/research.ts';
import { paceFromHeaders, paceKey, resetSearchPace, retryAfterMs, SEARCH_PACE, searchGap, searchLearn, searchTurn } from '../src/search-pace.ts';
import { runSearch } from '../src/tools/search.ts';
import { listen } from './helpers.ts';

const h = (o: Record<string, string>) => new Headers(o);

test('t197 pace: Brave headers give the gap of the plan’s shortest window, with a margin', () => {
  // Free plan: 1 a second, 2,000 a month.
  assert.deepEqual(paceFromHeaders(200, h({ 'x-ratelimit-limit': '1, 2000', 'x-ratelimit-policy': '1;w=1, 2000;w=2592000', 'x-ratelimit-remaining': '1, 1500', 'x-ratelimit-reset': '1, 1419704' })), { gapMs: 1100 });
  // A paid plan of 50 a second (the docs' example) is much faster.
  assert.deepEqual(paceFromHeaders(200, h({ 'x-ratelimit-limit': '50, 0', 'x-ratelimit-policy': '50;w=1, 0;w=2592000', 'x-ratelimit-remaining': '49, 0', 'x-ratelimit-reset': '1, 1419704' })), { gapMs: 22 });
  // The second's quota used up: cool until its reset. A spent monthly quota is not waited out.
  assert.deepEqual(paceFromHeaders(200, h({ 'x-ratelimit-policy': '20;w=1, 2000;w=2592000', 'x-ratelimit-remaining': '0, 10', 'x-ratelimit-reset': '1, 99999' })), { gapMs: 55, coolMs: 1000 });
  assert.deepEqual(paceFromHeaders(429, h({ 'x-ratelimit-policy': '1;w=1, 2000;w=2592000', 'x-ratelimit-remaining': '1, 0', 'x-ratelimit-reset': '1, 99999' })), { gapMs: 1100 });
  // The IETF draft names (no X-) are read the same way.
  assert.deepEqual(paceFromHeaders(200, h({ 'ratelimit-policy': '100;w=60' })), { gapMs: 660 });
  // Nothing to read.
  assert.deepEqual(paceFromHeaders(200, h({})), {});
  assert.deepEqual(paceFromHeaders(200, h({ 'x-ratelimit-policy': 'nonsense' })), {});
});

test('t197 pace: Retry-After on a 429 (seconds or a date) cools the key; a long one is left to fail', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(retryAfterMs('3', now), 3000);
  assert.equal(retryAfterMs('Tue, 01 Dec 2026 12:00:05 GMT', now), 5000);
  assert.equal(retryAfterMs('soon', now), undefined);
  assert.equal(retryAfterMs(null, now), undefined);
  assert.deepEqual(paceFromHeaders(429, h({ 'retry-after': '2' }), now), { coolMs: 2000 });
  assert.deepEqual(paceFromHeaders(200, h({ 'retry-after': '2' }), now), {}, 'only on a 429');
  assert.deepEqual(paceFromHeaders(429, h({ 'retry-after': '3600' }), now), {}, 'an hour is not waited out');
});

test('t197 pace: the gap is learned per key; documented rates first, 1.1 s when nothing is known; SearXNG none', () => {
  resetSearchPace();
  const brave = paceKey({ provider: 'brave', apiKey: 'test-key-a' });
  const other = paceKey({ provider: 'brave', apiKey: 'test-key-b' });
  assert.equal(searchGap(brave, 'brave'), SEARCH_PACE.gapMs);
  assert.equal(searchGap(paceKey({ provider: 'tavily', apiKey: 'k' }), 'tavily'), 660, 'Tavily free plan: 100 a minute');
  assert.equal(searchGap(paceKey({ provider: 'exa', apiKey: 'k' }), 'exa'), 110, 'Exa free plan: 10 a second');
  assert.equal(searchGap(paceKey({ provider: 'ollama', apiKey: 'k' }), 'ollama'), 1100, 'Ollama documents no rate: the old guess');
  assert.equal(searchGap(paceKey({ provider: 'searxng', url: 'http://127.0.0.1:1' }), 'searxng'), 0);
  searchLearn(brave, 200, h({ 'x-ratelimit-policy': '50;w=1, 0;w=2592000' }));
  assert.equal(searchGap(brave, 'brave'), 22);
  assert.equal(searchGap(other, 'brave'), 1100, 'another key keeps its own pace');
  // A later answer with no headers keeps what was learned.
  searchLearn(brave, 200, h({}));
  assert.equal(searchGap(brave, 'brave'), 22);
  resetSearchPace();
});

test('t197 pace: a used-up window seen by one run makes the other run wait for its reset', async () => {
  resetSearchPace();
  const key = paceKey({ provider: 'brave', apiKey: 'test-key-c' });
  const signal = new AbortController().signal;
  // Run A's answer: none left in this second, the window resets in 0.2 s.
  searchLearn(key, 200, h({ 'x-ratelimit-policy': '5;w=1', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0.2' }));
  const t0 = Date.now();
  assert.equal(await searchTurn(key, 'run-b', 0, signal), true);
  assert.ok(Date.now() - t0 >= 185, `run B waited ${Date.now() - t0} ms`);
  resetSearchPace();
});

test('t197 pace: a search answer’s headers reach the pace, and a 429 with Retry-After holds the retry until then', async (t) => {
  resetSearchPace();
  const prev = researchDeps.retryMs;
  researchDeps.retryMs = 10;
  let calls = 0;
  const seen: number[] = [];
  const { server, url } = await listen((req, res) => {
    calls++;
    seen.push(Date.now());
    if (calls === 1) {
      res.writeHead(429, { 'retry-after': '1', 'content-type': 'text/plain' });
      res.end('slow down');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'x-ratelimit-policy': '5;w=1' });
    res.end(JSON.stringify({ results: [{ title: 'A', url: 'https://example.com/a', content: 'a' }] }));
  });
  t.after(() => {
    server.close();
    researchDeps.retryMs = prev;
    resetSearchPace();
  });
  // runSearch hands each answer's status and headers on.
  const answers: [number, string | null][] = [];
  const cfg = { provider: 'searxng' as const, url };
  await assert.rejects(runSearch(cfg, 'q', 3, new AbortController().signal, (s, hd) => answers.push([s, hd.get('retry-after')])), /HTTP 429/);
  assert.deepEqual(answers, [[429, '1']]);
  // Through the research path: the 429's Retry-After (1 s) holds the next try, though the retry
  // pause itself is scaled down to a few milliseconds here.
  calls = 0;
  seen.length = 0;
  const results = await searchRetrying(cfg, 'q', 3, new AbortController().signal, 'research:x');
  assert.equal(results.length, 1);
  assert.equal(calls, 2);
  assert.ok(seen[1] - seen[0] >= 950, `the retry waited ${seen[1] - seen[0]} ms`);
});
