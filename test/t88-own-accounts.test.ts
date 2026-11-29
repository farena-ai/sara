// T88 (owner rule 2026-11-29): every companion has her own account connections. The main companion
// keeps the server's accounts (nothing moves); another companion has her own vault, sign-ins, mail
// view and calendars in her own folder; the person's accounts are shared with her only when he ticks
// them (per account, or "all"); her tools, Today and calendars act only on her own (and the shared);
// providers she brought when she moved in stay hers. Fakes only (a fake Google, stand-in gmail_* tools).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { accessFor, mergeAccess, realOf, sharedWithAll } from '../src/companion-access.ts';
import { companionAccounts, CompanionVault, ownAccounts, OWN_ACCOUNTS_DIR, type AccountSet } from '../src/companion-accounts.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, type Companion } from '../src/companions.ts';
import { GOOGLE_CLIENT_VAULT, GOOGLE_TOKEN_VAULT, GoogleAccount } from '../src/google.ts';
import { GoogleAccounts } from '../src/google-accounts.ts';
import { MailAccounts } from '../src/mail/accounts.ts';
import { allEvents, calendarSources } from '../src/mail/calendars.ts';
import { MicrosoftAuth } from '../src/mail/graph.ts';
import { MailOrganizer } from '../src/mail/organize.ts';
import { ModelCatalog } from '../src/model-catalog.ts';
import { applyTranslations, undoChanges, saveChanges } from '../src/movein/translate.ts';
import type { Proposal } from '../src/movein/config.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore } from '../src/settings.ts';
import { SPOTIFY_CLIENT_VAULT, SpotifyAccount } from '../src/spotify.ts';
import { createMailTools, routeCalendarTools } from '../src/tools/mail.ts';
import type { Tool, ToolContext } from '../src/tools/types.ts';
import { clearTodayCache, mailToday } from '../src/today.ts';
import { InboxHelper } from '../src/inbox/helper.ts';
import { Vault } from '../src/vault.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const fakeId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;

/** A fake Google: the sign-in code says who signs in; every answer is that person's own. */
function fakeGoogle() {
  const people: Record<string, { email: string; unread: number; event: string }> = {
    alex: { email: 'alex@example.com', unread: 3, event: 'Dentist' },
    mira: { email: 'mira@example.com', unread: 7, event: 'Yoga' },
  };
  const tokens = new Map<string, string>();
  const used: string[] = [];
  const json = (status: number, j: unknown) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const who = new URLSearchParams(String(init.body)).get('code') ?? 'alex';
      const at = fakeId(`at-${who}`);
      tokens.set(at, who);
      return json(200, { access_token: at, expires_in: 3600, refresh_token: fakeId('rt'), scope: 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events' });
    }
    const who = tokens.get(String((init.headers as Record<string, string>)?.authorization ?? '').replace(/^Bearer /, ''));
    const p = who ? people[who] : undefined;
    if (!p) return json(401, { error: { message: 'bad token' } });
    used.push(who!);
    if (url.endsWith('/users/me/profile')) return json(200, { emailAddress: p.email });
    if (url.endsWith('/labels/INBOX')) return json(200, { messagesUnread: p.unread, messagesTotal: p.unread * 10 });
    if (url.includes('/users/me/messages?')) return json(200, { messages: [] });
    if (url.includes('/calendars/primary/events')) return json(200, { items: [{ id: `e-${who}`, summary: p.event, start: { dateTime: '2026-11-29T15:00:00Z' }, end: { dateTime: '2026-11-29T16:00:00Z' } }] });
    return json(404, { error: { message: 'not found' } });
  }) as typeof fetch;
  return { f, used };
}

/** Signs a Google account in through the fake (the code names the person). */
async function signIn(g: GoogleAccount | GoogleAccounts, who: string): Promise<void> {
  const url = new URL(g.authUrl('http://127.0.0.1/api/google/callback'));
  await g.finish(who, url.searchParams.get('state')!);
}

const tmp = tempDir();
after(tmp.cleanup);
const fg = fakeGoogle();
const KEY = randomBytes(32).toString('base64');
const clock = { now: new Date('2026-11-29T12:00:00Z') };

// The owner's server (the main companion's accounts).
const mainApp: TestApp = makeApp(tmp.dir, clock);
const server = mainApp.vault;
server.set(GOOGLE_CLIENT_VAULT, JSON.stringify({ clientId: `${fakeId('client')}.apps.googleusercontent.com`, clientSecret: fakeId('s') }));
server.set(SPOTIFY_CLIENT_VAULT, JSON.stringify({ clientId: fakeId('sp') }));
const google = new GoogleAccount(server, { fetch: fg.f });
const googles = new GoogleAccounts(server, google, { fetch: fg.f });
const mail = new MailAccounts(server, google, new MicrosoftAuth(server), { googles });
const spotify = new SpotifyAccount(server, { fetch: fg.f });
const person: AccountSet = { google, googles, spotify, mail };
const mainSeen = companionAccounts(person, undefined, undefined);
Object.assign(mainApp, { google: mainSeen.google, googleAccounts: mainSeen.googles, spotify: mainSeen.spotify, mailAccounts: mainSeen.mail, companionId: 'main' });

// A second companion: her own folder and her own accounts.
const miraDir = join(tmp.dir, 'companions', 'mira0001');
mkdirSync(miraDir, { recursive: true });
const mira: TestApp = makeApp(miraDir, clock);
mira.settings = new CompanionSettings(miraDir, mainApp.settings);
mira.tools = new LinkedToolRegistry(mainApp.tools);
mira.rootDir = tmp.dir;
mira.companionId = 'mira0001';
const own = ownAccounts({ dir: miraDir, key: KEY, server, fetch: fg.f });
const miraAccess = () => mergeAccess(accessFor(miraDir).get(), sharedWithAll(tmp.dir).get());
const miraSeen = companionAccounts(person, own, miraAccess);
Object.assign(mira, { google: miraSeen.google, googleAccounts: miraSeen.googles, spotify: miraSeen.spotify, mailAccounts: miraSeen.mail });

before(async () => {
  await signIn(googles, 'alex');
  await signIn(own.googles!, 'mira');
});

test('t88: the main companion keeps the server accounts as hers (nothing moves)', () => {
  assert.equal(mainSeen.mail, mail);
  assert.equal(mainSeen.google, google);
  assert.equal(mainSeen.googles, googles);
  assert.deepEqual(mail.list().map((a) => a.address), ['alex@example.com']);
  assert.ok(server.get(GOOGLE_TOKEN_VAULT), 'the owner sign-in is where it always was');
});

test('t88: her sign-in lives in her own vault in her folder; the Google app is the server one', () => {
  assert.ok(own.vault instanceof CompanionVault);
  assert.ok(own.vault.get(GOOGLE_TOKEN_VAULT), 'her token is in her vault');
  assert.notEqual(own.vault.get(GOOGLE_TOKEN_VAULT), server.get(GOOGLE_TOKEN_VAULT));
  assert.match(String(own.vault.get(GOOGLE_TOKEN_VAULT)), /mira@example\.com/);
  assert.doesNotMatch(String(server.get(GOOGLE_TOKEN_VAULT)), /mira@/);
  assert.ok(!server.values().some((v) => v.includes('mira@example.com')), 'nothing of hers is in the server vault');
  // Sealed on disk: her folder holds no readable token.
  const accDir = join(miraDir, OWN_ACCOUNTS_DIR);
  for (const f of readdirSync(accDir)) assert.doesNotMatch(readFileSync(join(accDir, f), 'utf8'), /mira@example\.com|at-mira/);
  // The app registration is read from the server and never deleted by her "forget".
  assert.equal(own.vault.get(GOOGLE_CLIENT_VAULT), server.get(GOOGLE_CLIENT_VAULT));
  own.vault.delete(GOOGLE_CLIENT_VAULT);
  assert.ok(server.get(GOOGLE_CLIENT_VAULT), 'the owner app stays');
  assert.ok(new Vault(accDir, KEY).get(GOOGLE_TOKEN_VAULT), 'her own vault opens with the server key');
});

test('t88: a second companion starts with only her own accounts; the person accounts are not shared by default', () => {
  assert.deepEqual(mira.mailAccounts!.list().map((a) => a.address), ['mira@example.com']);
  assert.equal(mira.google!.status().email, 'mira@example.com');
  assert.equal(realOf(mira.mailAccounts), own.mail, 'her Settings pages manage her own');
  assert.equal(realOf(mira.google), own.google);
  assert.equal(realOf(mira.googleAccounts), own.googles);
  // A brand-new companion: none at all (a plain "connect her own").
  const freshDir = join(tmp.dir, 'companions', 'nova0001');
  const fresh = companionAccounts(person, ownAccounts({ dir: freshDir, key: KEY, server, fetch: fg.f }), () => accessFor(freshDir).get());
  assert.deepEqual(fresh.mail!.list(), []);
  assert.equal(fresh.google.status().connected, false);
  assert.equal(fresh.spotify.status().connected, false);
  assert.equal(fresh.google.status().configured, true, 'the owner Google app is there to connect her own');
});

test('t88: her calendar and Today read only her own account; the main companion only his', async () => {
  const sig = AbortSignal.timeout(5000);
  const from = new Date('2026-11-29T00:00:00Z');
  const to = new Date('2026-11-30T00:00:00Z');
  fg.used.length = 0;
  const hers = await allEvents(calendarSources(mira), from, to, 20, sig);
  assert.deepEqual(hers.events.map((e) => e.title), ['Yoga']);
  assert.deepEqual([...new Set(fg.used)], ['mira']);
  fg.used.length = 0;
  const his = await allEvents(calendarSources(mainApp), from, to, 20, sig);
  assert.deepEqual(his.events.map((e) => e.title), ['Dentist']);
  assert.deepEqual([...new Set(fg.used)], ['alex']);
  clearTodayCache();
  fg.used.length = 0;
  const m = await mailToday(mira);
  assert.ok(m);
  assert.ok(!fg.used.includes('alex'), 'her Today never opens his mailbox');
});

test('t88: the inbox watch of each companion reads her own mailboxes (and only what is shared with her)', () => {
  const hers = new InboxHelper(mira as never, mira.store.db);
  const his = new InboxHelper(mainApp as never, mainApp.store.db);
  assert.deepEqual(hers.mailboxes().map((m) => m.address), ['mira@example.com']);
  assert.deepEqual(his.mailboxes().map((m) => m.address), ['alex@example.com']);
  accessFor(miraDir).set({ mail: ['google'] });
  assert.deepEqual(hers.mailboxes().map((m) => m.address), ['mira@example.com', 'alex@example.com']);
  accessFor(miraDir).set({ mail: [] });
});

test("t88: a household member's second companion gets her own mailboxes too (no Google or Spotify: the owner's apps)", () => {
  const memberDir = join(tmp.dir, 'members', 'kim', 'companions', 'ida00001');
  const m = ownAccounts({ dir: memberDir, key: KEY, server, member: true });
  assert.equal(m.google, undefined);
  assert.equal(m.spotify, undefined);
  assert.equal(m.mail.member, true);
  const memberMail = new MailAccounts(new Vault(join(tmp.dir, 'members', 'kim', 'mail'), KEY), undefined, new MicrosoftAuth(server), {});
  const seen = companionAccounts({ google, googles, spotify, mail: memberMail }, m, () => accessFor(memberDir).get());
  assert.equal(realOf(seen.mail), m.mail, 'her pages add to her own list');
  assert.deepEqual(seen.mail!.list(), []);
});

// The tools: stand-in gmail_* tools per account, so we see which account each call reached.
const calls: string[] = [];
const stubs = (account: string) =>
  new Map<string, Tool>(
    ['gmail_search', 'gmail_read', 'gmail_thread', 'gmail_needs_answer', 'gmail_draft', 'gmail_send', 'gmail_organize', 'gmail_undo', 'gmail_labels', 'gmail_senders', 'gmail_unsubscribe_info', 'calendar_events', 'calendar_add', 'calendar_remove'].map((name) => [
      name,
      { defaultPermission: 'auto', spec: { name, description: name, parameters: { type: 'object', properties: {} } }, isAvailable: () => true, summarize: () => name, async run() { calls.push(`${account} ${name}`); return `${account} ${name}`; } } satisfies Tool,
    ]),
  );
function toolsFor(accts: MailAccounts, who: string): Map<string, Tool> {
  const shared = stubs(`${who}:shared`);
  const googleFor = (id: string) => (id.startsWith('shared:') ? shared : undefined);
  const m = new Map<string, Tool>();
  for (const t of createMailTools({ accounts: accts, organizer: new MailOrganizer(new DatabaseSync(':memory:'), { timeZone: () => 'UTC' }), google: stubs(`${who}:own`), googleFor, timeZone: () => 'UTC' })) m.set(t.spec.name, t);
  const cal = stubs(`${who}:own`);
  for (const t of routeCalendarTools([cal.get('calendar_events')!, cal.get('calendar_add')!, cal.get('calendar_remove')!], accts, () => 'UTC', googleFor)) m.set(t.spec.name, t);
  return m;
}
const ctx = (): ToolContext => ({ workspaceDir: tmp.dir, signal: AbortSignal.timeout(10_000), sandbox: { mode: 'none', network: true, detail: 'test' }, conversationId: 'c1' });

test('t88: two companions, two mailboxes: each one sends and reads only from her own', async () => {
  const hers = toolsFor(mira.mailAccounts!, 'mira');
  const his = toolsFor(mainApp.mailAccounts!, 'main');
  calls.length = 0;
  await hers.get('mail_send')!.run({ to: 'ana@example.com', subject: 'Hi', body: 'x' }, ctx());
  await his.get('mail_send')!.run({ to: 'ana@example.com', subject: 'Hi', body: 'x' }, ctx());
  assert.deepEqual(calls.filter((x) => x.endsWith('gmail_send')), ['mira:own gmail_send', 'main:own gmail_send']);
  // His mailbox by name is not hers to use.
  await assert.rejects(hers.get('mail_send')!.run({ to: 'ana@example.com', subject: 'Hi', body: 'x', account: 'alex@example.com' }, ctx()), /no mailbox "alex@example\.com"/i);
  calls.length = 0;
  await hers.get('mail_search')!.run({ query: 'from:ana' }, ctx());
  assert.ok(calls.length && calls.every((c) => c.startsWith('mira:own')), calls.join(', '));
});

test('t88: "Share with" one account: it joins her list as shared, and her tools reach it only by name', async () => {
  accessFor(miraDir).set({ mail: ['google'], google: true });
  const list = mira.mailAccounts!.list();
  assert.deepEqual(list.map((a) => [a.id, a.address]), [['google', 'mira@example.com'], ['shared:google', 'alex@example.com']]);
  const hers = toolsFor(mira.mailAccounts!, 'mira');
  calls.length = 0;
  await hers.get('mail_send')!.run({ to: 'ana@example.com', subject: 'Hi', body: 'x' }, ctx());
  assert.deepEqual(calls.filter((c) => c.endsWith('gmail_send')), ['mira:own gmail_send'], 'her default stays her own');
  calls.length = 0;
  await hers.get('mail_send')!.run({ to: 'ana@example.com', subject: 'Hi', body: 'x', account: 'alex@example.com' }, ctx());
  assert.deepEqual(calls.filter((c) => c.endsWith('gmail_send')), ['mira:shared gmail_send']);
  // Calendars: hers and the shared one, each labeled.
  const ev = await allEvents(calendarSources(mira), new Date('2026-11-29T00:00:00Z'), new Date('2026-11-30T00:00:00Z'), 20, AbortSignal.timeout(5000));
  assert.deepEqual(ev.events.map((e) => `${e.title} · ${e.account}`).sort(), ['Dentist · alex@example.com', 'Yoga · mira@example.com']);
  // Not shared any more: gone at once.
  accessFor(miraDir).set({ mail: [], google: false });
  assert.deepEqual(mira.mailAccounts!.list().map((a) => a.id), ['google']);
  assert.throws(() => mira.mailAccounts!.provider('shared:google'), /no such account/i);
});

test('t88: Spotify and Google fall back to the shared one only while she has none of her own', async () => {
  const novaDir = join(tmp.dir, 'companions', 'nova0002');
  const nova = ownAccounts({ dir: novaDir, key: KEY, server, fetch: fg.f });
  const access = () => mergeAccess(accessFor(novaDir).get(), sharedWithAll(tmp.dir).get());
  const seen = companionAccounts(person, nova, access);
  assert.equal(seen.google.status().connected, false);
  sharedWithAll(tmp.dir).set({ google: true });
  assert.equal(seen.google.status().connected, true, 'shared with all companions');
  assert.equal(seen.google.status().calendar, true);
  assert.equal(seen.google.status().gmail, false, 'his Gmail is shared per mailbox, not with Calendar');
  await signIn(nova.googles!, 'mira');
  assert.equal(seen.google.status().email, 'mira@example.com', 'her own wins once she has one');
  sharedWithAll(tmp.dir).set({ google: false });
});

// The routes: the main page offers "Share with"; hers says these are her own.
const auth = new OwnerAuth(tmp.dir, () => clock.now);
const token = auth.newToken!;
const servers: Server[] = [];
const bases: Record<string, string> = {};
const cm = new CompanionManager(tmp.dir);
const fakeCompanion = (id: string, app: TestApp): Companion => ({ id, app, server: undefined as never, start() {}, async stop() {} });
before(async () => {
  mainApp.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true });
  cm.add(fakeCompanion('main', mainApp));
  cm.add(fakeCompanion('mira0001', mira));
  for (const [k, app] of [['main', mainApp], ['mira', mira]] as const) {
    const s = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), companions: cm });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    servers.push(s);
    bases[k] = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }
});
after(() => {
  for (const s of servers) s.close();
  mainApp.store.close();
  mira.store.close();
});
const call = (who: string, path: string, method = 'GET', body?: unknown) =>
  fetch(bases[who] + path, { method, headers: { authorization: `Bearer ${token}`, 'x-sara-companion': who === 'mira' ? 'mira0001' : 'main', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });

test('t88: Share with: Mira, or all companions; default not shared', async () => {
  type View = { main: boolean; companions: { id: string; name: string }[]; shares: { mail: Record<string, { with: string[]; all: boolean }> } };
  const v0 = (await (await call('main', '/api/companion-access')).json()) as View;
  assert.equal(v0.main, true);
  assert.deepEqual(v0.companions.map((c) => c.id), ['mira0001']);
  assert.deepEqual(v0.shares.mail.google, { with: [], all: false });
  const v1 = (await (await call('main', '/api/companion-access', 'PUT', { share: { kind: 'mail', id: 'google', with: ['mira0001'] } })).json()) as View;
  assert.deepEqual(v1.shares.mail.google, { with: ['mira0001'], all: false });
  assert.deepEqual(accessFor(miraDir).get().mail, ['google']);
  assert.equal(mira.mailAccounts!.list().length, 2);
  const v2 = (await (await call('main', '/api/companion-access', 'PUT', { share: { kind: 'mail', id: 'google', with: [], all: true } })).json()) as View;
  assert.deepEqual(v2.shares.mail.google, { with: [], all: true });
  assert.equal(mira.mailAccounts!.list().length, 2, 'shared with all');
  await call('main', '/api/companion-access', 'PUT', { share: { kind: 'mail', id: 'google', all: false } });
  assert.equal(mira.mailAccounts!.list().length, 1);
  assert.equal((await call('main', '/api/companion-access', 'PUT', { share: { kind: 'mail', id: 'nope', with: [] } })).status, 400);
  assert.equal((await call('main', '/api/companion-access', 'PUT', { google: true })).status, 400);
  // Her page: her own count, and the person's accounts she may tick.
  const h = (await (await call('mira', '/api/companion-access')).json()) as { main: boolean; mainName: string; own: { mail: number; google: boolean }; mail: { address: string }[] };
  assert.equal(h.main, false);
  assert.equal(h.own.mail, 1);
  assert.equal(h.own.google, true);
  assert.deepEqual(h.mail.map((m) => m.address), ['alex@example.com']);
});

test('t88: Settings → Email shows her own mailboxes while she is open; the main page his', async () => {
  const hers = (await (await call('mira', '/api/mail/accounts')).json()) as { accounts: { address: string }[]; googleApp: { accounts: { email: string }[] } };
  assert.deepEqual(hers.googleApp.accounts.map((a) => a.email), ['mira@example.com']);
  const his = (await (await call('main', '/api/mail/accounts')).json()) as { googleApp: { accounts: { email: string }[] } };
  assert.deepEqual(his.googleApp.accounts.map((a) => a.email), ['alex@example.com']);
});

test('t88: the Google sign-in comes back to the companion who started it', async () => {
  const novaDir = join(tmp.dir, 'companions', 'nova0003');
  const nova = ownAccounts({ dir: novaDir, key: KEY, server, fetch: fg.f });
  const url = new URL(nova.googles!.authUrl('http://127.0.0.1/api/google/callback'));
  const state = url.searchParams.get('state')!;
  assert.equal(nova.googles!.hasPending(state), true);
  assert.equal(googles.hasPending(state), false);
  assert.equal(own.googles!.hasPending(state), false);
});

test('t88: providers a move-in brought into her stay hers, never in the server-wide model list', async () => {
  const base = mainApp.settings;
  const before = base.get().providers.map((p) => p.id);
  const proposal = { key: 'p1', kind: 'provider', mode: 'apply', title: 'OpenAI', from: 'config.yaml', old: 'openai', choice: 'openai', lives: 'Settings → Models & usage', state: 'confirmed' } as unknown as Proposal;
  const r = applyTranslations(mira as never, [proposal], []);
  const added = r.changes.find((c) => c.provider)?.provider;
  assert.ok(added, 'a provider was added');
  assert.deepEqual(base.get().providers.map((p) => p.id), before, 'the server list is unchanged');
  assert.ok(mira.settings.get().providers.some((p) => p.id === added), 'she has it');
  assert.ok(!mainApp.settings.get().providers.some((p) => p.id === added));
  // Saving the whole list from her Models page keeps it hers.
  mira.settings.update({ providers: mira.settings.get().providers.map((p) => (p.id === added ? { ...p, defaultModel: 'gpt-x' } : p)) });
  assert.equal(mira.settings.get().providers.find((p) => p.id === added)?.defaultModel, 'gpt-x');
  assert.deepEqual(base.get().providers.map((p) => p.id), before);
  // The model catalog knows it (her models are kept current), the main list does not show it.
  const lister = { providerFor: () => ({ listModels: async () => ['gpt-x', 'gpt-y'] }) as never };
  const catalog = new ModelCatalog(join(tmp.dir, 'cat'), { settings: base, ...lister, companions: () => [{ name: 'Mira', settings: mira.settings }] });
  const listed = await catalog.refresh(added!);
  assert.ok(JSON.stringify(listed).includes('gpt-y'), 'her provider models are listed for her');
  await assert.rejects(new ModelCatalog(join(tmp.dir, 'cat2'), { settings: base, ...lister }).refresh(added!), /not found/);
  // Undo of the move-in takes it away again, still without touching the server list.
  const dir = join(miraDir, 'movein', 'x');
  saveChanges(dir, r.changes);
  undoChanges(mira as never, dir);
  assert.ok(!mira.settings.get().providers.some((p) => p.id === added));
  assert.deepEqual(base.get().providers.map((p) => p.id), before);
  // The main companion's move-in goes to the server, as before.
  const r2 = applyTranslations(mainApp as never, [{ ...proposal, key: 'p2' } as Proposal], []);
  const mainAdded = r2.changes.find((c) => c.provider)?.provider;
  assert.ok(base.get().providers.some((p) => p.id === mainAdded));
  assert.ok(new SettingsStore(miraDir).get().ownProviders?.every((p) => p.id !== mainAdded) ?? true);
});
