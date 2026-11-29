// T88 (lead decision 2026-11-29): the keys a companion acts with are her own too: her GitHub token,
// her Home Assistant and her phone line. The main companion keeps today's; another starts with none;
// the person's Home Assistant (the household's) can be shared with her, default not shared; two
// companions never share one phone number. Fakes only.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { accessFor, mergeAccess, sharedWithAll } from '../src/companion-access.ts';
import { CompanionVault, OWN_SECRET_KEYS, secretsView } from '../src/companion-accounts.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, type Companion } from '../src/companions.ts';
import { numberTakenBy, PhoneCalls, PhoneCallError, PHONE_VAULT, phoneHookQuery } from '../src/phone-calls.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { GITHUB_VAULT } from '../src/tools/coding.ts';
import { createHomeTools, HOME_VAULT } from '../src/tools/home.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const tmp = tempDir();
after(tmp.cleanup);
const KEY = randomBytes(32).toString('base64');
const clock = { now: new Date('2026-11-29T12:00:00Z') };
const fakeTok = (p: string) => `${p}-${randomBytes(6).toString('hex')}`;

const mainApp: TestApp = makeApp(tmp.dir, clock);
mainApp.companionId = 'main';
const server = mainApp.vault;
const HIS_GH = fakeTok('gh');
const HIS_HA = fakeTok('ha');
server.set(GITHUB_VAULT, HIS_GH);
server.set(HOME_VAULT, HIS_HA);
server.set('images:xai', fakeTok('img'));
mainApp.settings.update({ home: { url: 'http://ha.example.test:8123' } });

const miraDir = join(tmp.dir, 'companions', 'mira0001');
mkdirSync(join(miraDir, 'accounts'), { recursive: true });
const mira: TestApp = makeApp(miraDir, clock);
const miraSettings = new CompanionSettings(miraDir, mainApp.settings);
mira.settings = miraSettings;
mira.tools = new LinkedToolRegistry(mainApp.tools);
mira.rootDir = tmp.dir;
mira.companionId = 'mira0001';
const access = () => mergeAccess(accessFor(miraDir).get(), sharedWithAll(tmp.dir).get());
const ownVault = new CompanionVault(join(miraDir, 'accounts'), KEY, server);
mira.vault = secretsView(server, ownVault, (k) => k === HOME_VAULT && access().home === true);
miraSettings.sharedFrom = (k) => k === 'home' && access().home === true;

const cm = new CompanionManager(tmp.dir);
const fake = (id: string, app: TestApp): Companion => ({ id, app, server: undefined as never, start() {}, async stop() {} });
cm.add(fake('main', mainApp));
cm.add(fake('mira0001', mira));
mainApp.companions = cm;
mira.companions = cm;

test('t88 keys: the keys she acts with are listed once', () => {
  assert.deepEqual([...OWN_SECRET_KEYS].sort(), [GITHUB_VAULT, HOME_VAULT, PHONE_VAULT].sort());
});

test('t88 keys: the main companion keeps his GitHub token and Home Assistant; a new companion has none', () => {
  assert.equal(mainApp.vault.get(GITHUB_VAULT), HIS_GH);
  assert.equal(mira.vault.get(GITHUB_VAULT), undefined);
  assert.equal(mira.vault.has(GITHUB_VAULT), false);
  assert.equal(mira.vault.get(HOME_VAULT), undefined);
  assert.equal(mira.settings.get().home, undefined);
  // Every other key is still the server's (models, pictures…).
  assert.equal(mira.vault.get('images:xai'), server.get('images:xai'));
  // Her Home Assistant tools are not offered without her own (or a shared) one.
  assert.ok(createHomeTools(mira as never).every((t) => !(t.isAvailable?.() ?? true)));
  assert.ok(createHomeTools(mainApp as never).some((t) => t.isAvailable?.() ?? true));
});

test('t88 keys: her GitHub token goes to her own vault only', () => {
  const hers = fakeTok('gh');
  mira.vault.set(GITHUB_VAULT, hers);
  assert.equal(mira.vault.get(GITHUB_VAULT), hers);
  assert.equal(server.get(GITHUB_VAULT), HIS_GH, 'his is untouched');
  assert.equal(ownVault.get(GITHUB_VAULT), hers);
  assert.ok(mira.vault.values().includes(hers), 'hidden in logs like every vault value');
  mira.vault.delete(GITHUB_VAULT);
  assert.equal(mira.vault.get(GITHUB_VAULT), undefined);
  assert.equal(server.get(GITHUB_VAULT), HIS_GH);
});

test('t88 keys: his Home Assistant shared with her (one tick), then her own wins', () => {
  accessFor(miraDir).set({ home: true });
  assert.equal(mira.vault.get(HOME_VAULT), HIS_HA);
  assert.equal(mira.settings.get().home?.url, 'http://ha.example.test:8123');
  assert.ok(createHomeTools(mira as never).some((t) => t.isAvailable?.() ?? true));
  // Her own house: her page saves hers; his stays.
  const hers = fakeTok('ha');
  mira.vault.set(HOME_VAULT, hers);
  mira.settings.update({ home: { url: 'http://her-ha.example.test:8123' } });
  assert.equal(mira.vault.get(HOME_VAULT), hers);
  assert.equal(server.get(HOME_VAULT), HIS_HA);
  assert.equal(mainApp.settings.get().home?.url, 'http://ha.example.test:8123');
  mira.vault.delete(HOME_VAULT);
  mira.settings.update({ home: undefined });
  accessFor(miraDir).set({ home: false });
  assert.equal(mira.vault.get(HOME_VAULT), undefined);
  assert.equal(mira.settings.get().home, undefined);
});

test('t88 keys: each companion has her own phone line; never one number for two', () => {
  const his = new PhoneCalls(mainApp as never);
  const hers = new PhoneCalls(mira as never);
  his.save({ number: '+15550100001' });
  assert.equal(hers.settings().number, '', 'she starts with none');
  assert.equal(numberTakenBy(mira as never, '+1 555 010 0001'), mainApp.persona.name);
  assert.throws(() => hers.save({ number: '+1 (555) 010-0001' }), (e: unknown) => e instanceof PhoneCallError && e.status === 409 && e.params?.name === mainApp.persona.name);
  hers.save({ number: '+15550100002' });
  assert.equal(hers.settings().number, '+15550100002');
  assert.equal(his.settings().number, '+15550100001', 'his line is unchanged');
  // Her provider sign-in is hers.
  hers.setCreds('AC0123456789abcdef', fakeTok('tok'));
  assert.equal(server.get(PHONE_VAULT), undefined);
  assert.ok(ownVault.get(PHONE_VAULT));
  // The provider reaches her line at addresses that name her; his stay as they were.
  assert.equal(phoneHookQuery(mira), '?c=mira0001');
  assert.equal(phoneHookQuery(mainApp), '');
  const req = (url: string) => ({ url, headers: {} }) as IncomingMessage;
  assert.equal(pickCompanion(cm, req('/tel/twilio/voice?c=mira0001')).id, 'mira0001');
  assert.equal(pickCompanion(cm, req('/tel/twilio/voice')).id, 'main');
  assert.equal(pickCompanion(cm, req('/tel/twilio/stream?c=nobody')).id, 'main');
});

// The routes: "Share with" for his Home Assistant; her page says what is her own.
const auth = new OwnerAuth(tmp.dir, () => clock.now);
const token = auth.newToken!;
const servers: Server[] = [];
const bases: Record<string, string> = {};
before(async () => {
  mainApp.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true });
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
  fetch(bases[who] + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });

test('t88 keys: Share with for his Home Assistant (default not shared); her page lists her own keys', async () => {
  type View = { home: { connected: boolean }; shares: { home: { with: string[]; all: boolean } } };
  const v0 = (await (await call('main', '/api/companion-access')).json()) as View;
  assert.equal(v0.home.connected, true);
  assert.deepEqual(v0.shares.home, { with: [], all: false });
  const v1 = (await (await call('main', '/api/companion-access', 'PUT', { share: { kind: 'home', with: ['mira0001'] } })).json()) as View;
  assert.deepEqual(v1.shares.home, { with: ['mira0001'], all: false });
  assert.equal(mira.vault.get(HOME_VAULT), HIS_HA, 'one click gives her his house');
  const h = (await (await call('mira', '/api/companion-access')).json()) as { own: { home: boolean; github: boolean; phone: boolean } };
  assert.equal(h.own.home, false, 'his shared house is not counted as her own');
  assert.equal(h.own.github, false);
  assert.equal(h.own.phone, true);
  await call('main', '/api/companion-access', 'PUT', { share: { kind: 'home', with: [] } });
  assert.equal(mira.vault.get(HOME_VAULT), undefined);
  // The phone page refuses his number for her in plain words.
  const r = await call('mira', '/api/phone-calls', 'PUT', { number: '+15550100001' });
  assert.equal(r.status, 409);
  assert.match(((await r.json()) as { error: string }).error, /already uses this phone number/);
});
