// T212 J (W11): planning a trip ahead. A plan with dates and a budget, options compared in the Work
// desk's comparison tables (scores in code), a picked option on the itinerary as "to book" with its
// link, the day-by-day itinerary and its total. Booking stays his step: nothing here books, and no
// address is ever fetched; he marks an item booked himself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTravelTools } from '../src/tools/travel.ts';
import { linkOf, tripPlansFor } from '../src/travel-plan.ts';
import { routeServer } from './helpers/route.ts';

test('a plan: options compared, a pick goes on the itinerary to book, the total against the budget', async (t) => {
  const s = await routeServer(t);
  const fetched: string[] = [];
  const realFetch = globalThis.fetch;
  assert.equal((await s.call('/trips/plans', { method: 'POST', body: { place: 'Lisbon' } })).status, 400);
  assert.equal((await s.call('/trips/plans', { method: 'POST', body: { place: 'Lisbon', start: '2027-03-10', end: '2027-03-01' } })).status, 400);
  const made = await s.call('/trips/plans', { method: 'POST', body: { place: 'Lisbon', start: '2027-03-10', end: '2027-03-13', people: 2, budget: 1500, currency: 'eur' } });
  assert.equal(made.status, 201);
  const plan = made.json.plan as { id: number; title: string; days: { day: string }[]; currency: string };
  assert.equal(plan.title, 'Trip to Lisbon');
  assert.equal(plan.days.length, 4);
  assert.equal(plan.currency, 'EUR');
  const id = plan.id;
  // Two ways to get there: the faster, cheaper one scores best.
  await s.call(`/trips/plans/${id}/options`, { method: 'POST', body: { part: 'go', name: 'Direct flight', price: 320, url: 'https://airline.example/fly', values: { 'Travel time (hours)': '3', Changes: '0' } } });
  const two = await s.call(`/trips/plans/${id}/options`, { method: 'POST', body: { part: 'go', name: 'Train and bus', price: 410, values: { 'Travel time (hours)': '19', Changes: '3' } } });
  const go = (two.json.plan as { go: { best: number; rows: { id: number; name: string }[] } }).go;
  const direct = go.rows.find((r) => r.name === 'Direct flight')!;
  assert.equal(go.best, direct.id);
  await s.call(`/trips/plans/${id}/options`, { method: 'POST', body: { part: 'stay', name: 'Alfama guesthouse', price: 480, url: 'https://stay.example/alfama', values: { Rating: '9.1' } } });
  // Pick: on the itinerary as "to book", with its link. Nothing was fetched or booked.
  const picked = await s.call(`/trips/plans/${id}/pick`, { method: 'POST', body: { part: 'go', row: direct.id } });
  const p1 = picked.json.plan as { toBook: number; days: { day: string; items: { id: number; title: string; link: string; toBook: boolean; booked: boolean }[] }[] };
  const item = p1.days[0].items[0];
  assert.equal(item.title, 'Direct flight');
  assert.equal(item.link, 'https://airline.example/fly');
  assert.equal(item.toBook, true);
  assert.equal(p1.toBook, 1);
  assert.equal(fetched.length, 0);
  assert.equal(globalThis.fetch, realFetch);
  const stayRow = ((picked.json.plan as { stay: { rows: { id: number }[] } }).stay.rows[0]).id;
  await s.call(`/trips/plans/${id}/pick`, { method: 'POST', body: { part: 'stay', row: stayRow } });
  // Itinerary items, a bad link refused, he marks the flight booked.
  await s.call(`/trips/plans/${id}/items`, { method: 'POST', body: { day: '2027-03-11', time: '10:00', title: 'Tram 28', kind: 'see', cost: 6 } });
  await s.call(`/trips/plans/${id}/items`, { method: 'POST', body: { title: 'Renew passport', kind: 'errand' } });
  assert.equal((await s.call(`/trips/plans/${id}/items`, { method: 'POST', body: { title: 'x', link: 'javascript:alert(1)' } })).status, 400);
  const b = await s.call(`/trips/plans/items/${item.id}/booked`, { method: 'POST', body: {} });
  const p2 = b.json.plan as { toBook: number; total: number; anyDay: { title: string }[] };
  assert.equal(p2.toBook, 1, 'the stay is still to book');
  assert.equal(p2.total, 806);
  assert.deepEqual(p2.anyDay.map((x) => x.title), ['Renew passport']);
  const md = (await s.call(`/trips/plans/${id}/markdown`)).json.markdown as string;
  assert.match(md, /## Before the trip\n- \*\*Renew passport\*\*/);
  assert.match(md, /Direct flight\*\* · 320 EUR · booked · <https:\/\/airline.example\/fly>/);
  assert.match(md, /Estimated total: 806 EUR of a 1500 EUR budget\. Still to book: 1\./);
  // Removing the plan removes its comparison tables too.
  const tables = tripPlansFor(s.app).get(id);
  assert.ok(tables.go && tables.stay);
  assert.equal((await s.call(`/trips/plans/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await s.call(`/trips/plans/${id}`)).status, 404);
  assert.equal(((await s.call('/desk/compare')).json.tables as unknown[] | undefined)?.length ?? 0, 0);
});

test('links are web addresses only; a member plans in their own space', async (t) => {
  assert.equal(linkOf(''), '');
  assert.throws(() => linkOf('file:///etc/passwd'), /web address/);
  const m = await routeServer(t, { mode: 'member' });
  assert.equal((await m.call('/trips/plans', { method: 'POST', body: { place: 'Porto', start: '2027-05-01' } })).status, 201);
  assert.equal(((await m.call('/trips/plans')).json.plans as unknown[]).length, 1);
});

test('her trip_plan tool: make, option, pick, booked; never books', async (t) => {
  const s = await routeServer(t);
  const tool = createTravelTools(() => s.app).find((x) => x.spec.name === 'trip_plan')!;
  assert.match(tool.spec.description, /Never book/);
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(await tool.run({ action: 'make', place: 'Rome', start: '2027-04-02', end: '2027-04-04' }, ctx), /Trip plan #1/);
  const opt = await tool.run({ action: 'option', id: 1, part: 'stay', name: 'Trastevere flat', price: 300, url: 'https://stay.example/r' }, ctx);
  const row = Number(/(\d+) · Trastevere flat/.exec(opt)?.[1]);
  assert.match(await tool.run({ action: 'pick', id: 1, part: 'stay', row }, ctx), /He books it himself/);
  const itemId = tripPlansFor(s.app).get(1).days[0].items[0].id;
  assert.match(await tool.run({ action: 'booked', item: itemId }, ctx), /Trastevere flat\*\* · 300 · booked/);
});
