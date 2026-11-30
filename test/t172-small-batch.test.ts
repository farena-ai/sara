// T172 (the small open items of T169's list): 5 the last English texts on the translation path,
// 10 the date chip on more date fields, 11 "Not connected" with its reason, 13 one search pace
// between research runs, 14 the picture model's prompt fits the picture.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { reasonText, tr } from '../src/i18n.ts';
import { LeaveByWorker, leaveByText } from '../src/leaveby.ts';
import { localVoiceMissingText } from '../src/platform.ts';
import { paceKey, resetSearchPace, searchCool, searchTurn } from '../src/search-pace.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { readNonText } from '../src/tools/read-any.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { describePrompt } from '../src/turn-route.ts';
// @ts-expect-error plain JS module shared with the browser
import { dateChip, dateChipLabel } from '../web/date-chip.js';
// @ts-expect-error plain JS module shared with the browser
import { deviceStateText, seenAgo } from '../web/cu-device-state.js';
import { listen, makeApp, readBody, tempDir } from './helpers.ts';

// ------------------------------------------------------------------ 5: words in her language

test('5: her leave-by message is in the language she talks in, with the time as that language writes it', () => {
  const ev = { title: 'Zahnarzt', location: 'Hauptstraße 1, Berlin' };
  const start = Date.parse('2026-12-01T14:00:00Z');
  const de = leaveByText(ev, start, 25, 'car', 'Europe/Berlin', false, 'de');
  assert.equal(de, '🚗 Zeit aufzubrechen für „Zahnarzt“ um 15:00: Es sind etwa 25 Minuten Fahrt bis Hauptstraße 1, ohne Verkehr.');
  assert.match(leaveByText(ev, start, 12, 'foot', 'Europe/Berlin', true, 'fr'), /^🚶 Pars maintenant pour « Zahnarzt » à 15:00 : environ 12 minutes à pied jusqu’à Hauptstraße 1\.$/);
  // English stays as it was (the T47 wording).
  assert.equal(leaveByText({ title: 'Dentist', location: '123 Main St, KC' }, Date.parse('2026-12-01T21:00:00Z'), 25, 'car', 'America/Chicago', false), "🚗 Time to leave for “Dentist” at 3:00 PM: it's about a 25-minute drive to 123 Main St without traffic.");
  // The repeated hour's mark in her language too; an event with no title.
  const twice = leaveByText({ title: '', location: 'Rue 1' }, Date.parse('2026-11-01T06:30:00Z'), 9, 'bike', 'America/Chicago', false, 'de');
  assert.match(twice, /^🚲 Zeit aufzubrechen für „deinen Termin“ um 1:30 \(1\.\): /);
});

test('5: the worker sends the German message when she talks German', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-01T13:30:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ language: 'de', timeZone: 'Europe/Berlin', leaveBy: { enabled: true, home: { label: 'Home', lat: 52.5, lon: 13.4 }, mode: 'car', bufferMin: 10 } });
  (app as { google?: unknown }).google = { status: () => ({ calendar: true, gmail: true }), api: async () => ({ items: [{ id: 'z', summary: 'Zahnarzt', location: 'Hauptstraße 1, Berlin', start: { dateTime: '2026-12-01T14:00:00Z' } }] }) };
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const f = async (url: string) => (url.includes('nominatim') ? json([{ lat: '52.4', lon: '13.3', display_name: 'x' }]) : json({ code: 'Ok', routes: [{ duration: 25 * 60 }] }));
  const sent = await new LeaveByWorker(app, f as never).tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^🚗 Zeit aufzubrechen für „Zahnarzt“ um 15:00: /);
});

test('5: local voice and the voice-note reasons are whole texts that translate (values kept)', () => {
  assert.equal(localVoiceMissingText('linux'), 'Local voice is not installed (deploy/install-voice.sh).');
  assert.equal(reasonText(localVoiceMissingText('linux'), 'de'), 'Die lokale Stimme ist nicht installiert (deploy/install-voice.sh).');
  assert.match(reasonText(localVoiceMissingText('win32', { dir: join(tempDir().dir, 'none') }), 'es'), /^La voz local aún no está instalada \(Ajustes → Voz/);
  const other = localVoiceMissingText('freebsd' as NodeJS.Platform);
  assert.match(other, /^Local voice isn’t available on .+ yet/);
  assert.match(reasonText(other, 'it'), /^La voce locale non è ancora disponibile su .+: usa la voce di Grok o di OpenAI\.$/);
  assert.equal(reasonText('that voice note is too long for me.', 'fr'), 'cette note vocale est trop longue pour moi.');
  assert.equal(reasonText('the provider said no', 'de'), 'the provider said no', 'text never marked stays as it came');
  assert.equal(tr("I couldn't listen to that: {error}", 'de', { error: reasonText('voice notes need Grok voice or a speech API (Settings → Voice).', 'de') }), 'Ich konnte mir das nicht anhören: Sprachnachrichten brauchen die Grok-Stimme oder eine Sprach-API (Einstellungen → Stimme).');
});

test('5: a voice note on Telegram she can\'t hear: the reason inside her sentence is in his language', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-01T13:30:00Z') });
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot' } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: sent.length } : method === 'getFile' ? { file_path: 'voice/v1.oga' } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  app.settings.update({ language: 'de', providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: 1001 } } as never);
  app.vault.set(TELEGRAM_VAULT, '123456789:***');
  const bridge = new TelegramBridge(app, { apiBase: url });
  await bridge.restart();
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    server.close();
    app.store.close();
    cleanup();
  });
  await bridge.handle({ update_id: 1, message: { message_id: 2, chat: { id: 1001, type: 'private' }, from: { id: 1001, first_name: 'Alex' }, voice: { file_id: 'v1', file_size: 1000, duration: 2 } } } as never);
  const said = sent.filter((s) => s.method === 'sendMessage').map((s) => String(s.body.text)).at(-1) ?? '';
  assert.equal(said, 'Ich konnte mir das nicht anhören: Sprachnachrichten brauchen die Grok-Stimme oder eine Sprach-API (Einstellungen → Stimme).');
  assert.equal(app.requests.length, 0);
});

// ------------------------------------------------------------------ 10: the date chip

/** Just enough of a document for the chip: elements with children, classes, attributes and events. */
function fakeDom() {
  type Node = { tag: string; children: Node[]; parentNode?: Node; append: (...kids: Node[]) => void; className: string; textContent: string; hidden: boolean; value: string; type: string; tabIndex: number; dataset: Record<string, string>; attrs: Record<string, string>; listeners: Record<string, (() => void)[]>; classList: { add: (c: string) => void; toggle: (c: string, on: boolean) => void; has: (c: string) => boolean } } & Record<string, unknown>;
  const make = (tag: string): Node => {
    const classes = new Set<string>();
    const n = {
      tag,
      children: [] as Node[],
      className: '',
      textContent: '',
      hidden: false,
      value: '',
      type: '',
      tabIndex: 0,
      dataset: {} as Record<string, string>,
      attrs: {} as Record<string, string>,
      listeners: {} as Record<string, (() => void)[]>,
      classList: { add: (c: string) => void classes.add(c), toggle: (c: string, on: boolean) => void (on ? classes.add(c) : classes.delete(c)), has: (c: string) => classes.has(c) },
      setAttribute(k: string, v: string) {
        n.attrs[k] = v;
      },
      getAttribute: (k: string) => n.attrs[k] ?? null,
      addEventListener(ev: string, fn: () => void) {
        (n.listeners[ev] ??= []).push(fn);
      },
      dispatchEvent(e: { type: string }) {
        for (const fn of n.listeners[e.type] ?? []) fn();
        return true;
      },
      append(...kids: Node[]) {
        for (const k of kids) {
          if (k.parentNode) k.parentNode.children = k.parentNode.children.filter((x) => x !== k);
          k.parentNode = n;
          n.children.push(k);
        }
      },
      insertBefore(k: Node, ref: Node) {
        k.parentNode = n;
        n.children.splice(n.children.indexOf(ref), 0, k);
      },
      click() {
        for (const fn of n.listeners.click ?? []) fn();
      },
      focus() {},
      showPicker() {},
    } as unknown as Node;
    return n;
  };
  (globalThis as { document?: unknown }).document = { createElement: make };
  (globalThis as { Event?: unknown }).Event ??= class {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  };
  return make;
}

test('10: a yearly date shows the day and month only; a field that must keep a day has no ×', () => {
  assert.equal(dateChipLabel('2000-04-23', 'en-US', undefined, true), 'April 23');
  assert.match(dateChipLabel('2000-04-23', 'en-US'), /2000/, 'without yearly the year is said');
  const make = fakeDom();
  const label = make('label');
  const input = make('input');
  input.type = 'date';
  label.append(input);
  let yearly = true;
  input.value = '2000-12-04';
  const chip = dateChip(input, (s: string) => s, { yearly: () => yearly })!;
  const [btn, clear] = chip.el.children as unknown as { textContent: string; hidden: boolean; click: () => void }[];
  assert.equal(btn.textContent, 'December 4');
  assert.equal(clear.hidden, false);
  yearly = false;
  chip.sync();
  assert.match(btn.textContent, /Dec 4, 2000/);
  clear.click();
  assert.equal(input.value, '');
  assert.equal(btn.textContent, 'No date');
  // The calendar's Move field and the memory fix-up: never empty, so no ×.
  const other = make('input');
  label.append(other);
  other.value = '2026-12-01';
  const fixed = dateChip(other, (s: string) => s, { clear: false })!;
  assert.equal((fixed.el.children[1] as unknown as { hidden: boolean }).hidden, true);
});

// ------------------------------------------------------------------ 11: Not connected, and why

test('11: Your computers says why a computer is not connected', () => {
  const t = (s: string, p?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p?.[k] ?? `{${k}}`));
  const now = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(deviceStateText({ connected: true }, t, now), 'Connected');
  assert.equal(deviceStateText({ connected: false, blocked: { why: 'proxy', at: '2026-12-01T11:59:00Z' }, lastSeen: '2026-11-30T12:00:00Z' }, t, now), 'Not connected: the web server in front of {brand} blocks the connection');
  assert.equal(deviceStateText({ connected: false, lastSeen: '2026-12-01T11:55:00Z' }, t, now, { error: 'The sign-in expired.' }), 'Not connected: The sign-in expired.', "this computer's own error first");
  assert.equal(deviceStateText({ connected: false, lastSeen: '2026-12-01T09:00:00Z' }, t, now), 'Not connected: last seen 3 hours ago (the computer is off or asleep, or the app is closed)');
  assert.equal(deviceStateText({ connected: false }, t, now), 'Not connected: the app there has not connected yet');
  assert.equal(seenAgo('2026-11-30T10:00:00Z', t, now), 'yesterday');
  assert.equal(seenAgo('2026-11-27T10:00:00Z', t, now), '4 days ago');
  assert.equal(seenAgo('bad', t, now), '');
});

// ------------------------------------------------------------------ 13: one search pace

test('13: two research runs on one search key are spaced; one run alone is not slowed; a 429 cools the key for both', async () => {
  resetSearchPace();
  const key = paceKey({ provider: 'brave', apiKey: 'test-key-not-real' });
  assert.notEqual(key, paceKey({ provider: 'brave', apiKey: 'another-test-key' }));
  assert.ok(!key.includes('test-key'), 'the key itself is never kept');
  const signal = new AbortController().signal;
  const gap = 120;
  // One run: three searches back to back, no waiting.
  let t0 = Date.now();
  for (let i = 0; i < 3; i++) assert.equal(await searchTurn(key, 'run-a', gap, signal), true);
  assert.ok(Date.now() - t0 < 60, `one run alone waited ${Date.now() - t0} ms`);
  // A second run right after: it waits for the gap.
  t0 = Date.now();
  await searchTurn(key, 'run-b', gap, signal);
  assert.ok(Date.now() - t0 >= gap - 15, `the second run waited ${Date.now() - t0} ms`);
  // Both at once: they take turns, each at least a gap after the other's.
  const starts: [string, number][] = [];
  await Promise.all(['run-a', 'run-b'].map(async (who) => {
    for (let i = 0; i < 2; i++) {
      await searchTurn(key, who, gap, signal);
      starts.push([who, Date.now()]);
    }
  }));
  starts.sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < starts.length; i++) if (starts[i][0] !== starts[i - 1][0]) assert.ok(starts[i][1] - starts[i - 1][1] >= gap - 15, JSON.stringify(starts));
  // A 429 seen by one run: the other's next search waits it out too.
  searchCool(key, 200);
  t0 = Date.now();
  await searchTurn(key, 'run-a', 0, signal);
  assert.ok(Date.now() - t0 >= 185, `cooled for ${Date.now() - t0} ms`);
  // Stopping a run while it waits: it does not search.
  searchCool(key, 5_000);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 30);
  assert.equal(await searchTurn(key, 'run-b', 0, stop.signal), false);
  // Another key is its own lane.
  t0 = Date.now();
  await searchTurn(paceKey({ provider: 'searxng', url: 'http://127.0.0.1:8888' }), 'run-b', 0, signal);
  assert.ok(Date.now() - t0 < 60);
  resetSearchPace();
});

// ------------------------------------------------------------------ 14: the picture model's prompt

test('14: a workspace picture is described as a picture, not as a web page screenshot', async () => {
  assert.match(describePrompt(), /screenshot of a web page/, 'the testing browser keeps its prompt');
  assert.doesNotMatch(describePrompt('picture'), /web page/);
  assert.doesNotMatch(describePrompt('screen'), /web page/);
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'chart.png');
    // A 1×1 PNG.
    writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const asked: (string | undefined)[] = [];
    const ctx = { workspaceDir: dir, signal: new AbortController().signal, canSee: false, describeImage: async (_img: unknown, kind?: string) => (asked.push(kind), 'A bar chart.') } as unknown as ToolContext;
    const out = await readNonText(file, 70, {}, ctx);
    assert.match(out ?? '', /the picture model described it:\nA bar chart\./);
    assert.deepEqual(asked, ['picture']);
  } finally {
    cleanup();
  }
});
