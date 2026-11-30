// 3.0.3 (owner): the sign-in code for a new phone or computer must be easy to find. Devices and sign-in
// leads Settings → Connections, search and Ctrl K find it by the words people type, Ctrl K and Help can
// start a code straight away, and every hint names the same place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { formatSafety, runSafetyCheck } from '../src/safety-check.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';
import { settingsRail } from './helpers/settings-rail.ts';

const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const html = read('web', 'index.html');
const nav = read('web', 'settings-nav.js');
const app = read('web', 'app.js');
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test('devices: Devices and sign-in leads Connections, its id (and every old link) unchanged', async (t) => {
  assert.match(html, /<section class="settings-page" data-page="dh-devices" data-group="Connections" data-title="Devices and sign-in"/);
  // T183: the rail as settings-nav.js draws it (not its source text): first of the group's own pages,
  // after the Apps and services hub, right before Phone.
  const rail = await settingsRail();
  t.after(rail.restore);
  const conn = rail.groups.find((g) => g.group === 'Connections')!.pages;
  assert.deepEqual(conn.slice(0, 3), ['co-services', 'dh-devices', 'co-phone'], 'first in Connections, right before Phone');
  // Old deep links (settings:dh-devices, the account page's button) still land.
  assert.match(read('web', 'household.js'), /showSettingsTab\('dh-devices'\)/);
  // T183: the safety check-up run (not its source text): with Adult mode on and no sign-in
  // lock, its "Add a passkey" fixes open settings:dh-devices, and the CLI names that place in words.
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const now = new Date('2026-11-30T12:00:00Z');
  const app = makeApp(dir, { now });
  t.after(() => app.store.close());
  app.settings.update({ adultMode: { on: true, confirmedAt: now.toISOString() } } as never);
  const report = await runSafetyCheck({ app, auth: new OwnerAuth(dir, () => now), dataDir: dir, sandbox: { mode: 'none', network: true, detail: 'tests' }, env: { SARA_HOST: '0.0.0.0' }, platform: 'linux', updateStatus: () => ({ state: 'current' }) as never, version: '9.9.9', now: () => now }, 'cli', { log: false });
  const opens = report.checks.flatMap((c) => c.fixes.filter((f) => f.id === 'open-devices').map((f) => [c.id, f.open]));
  assert.deepEqual(opens, [['adult-lock', 'settings:dh-devices']]);
  assert.match(formatSafety(report, { fixes: true }), /→ Add a passkey: Opens Devices and sign-in\.\n {6}\(in Settings: Connections → Devices and sign-in\)/);
});

test('devices: Settings search and Ctrl K find it by the words people use', async () => {
  const search: Any = await import(pathToFileURL(join(ROOT, 'web', 'settings-search.js')).href);
  const kw = search.SETTINGS_KEYWORDS['dh-devices'].map(search.foldText);
  const rec = (id: string, title: string, group: string, keywords: string[] = []) => ({ id, title: search.foldText(title), group: search.foldText(group), was: '', keywords: keywords.map(search.foldText), questions: [], head: '', body: '' });
  const recs = [
    rec('co-phone', 'Phone and notifications', 'Connections', search.SETTINGS_KEYWORDS['co-phone']),
    rec('co-signal', 'Signal', 'Chat apps', search.SETTINGS_KEYWORDS['co-signal']),
    rec('ab-projects', 'Coding projects', 'Coding', search.SETTINGS_KEYWORDS['ab-projects']),
    rec('dh-devices', 'Devices and sign-in', 'Connections', search.SETTINGS_KEYWORDS['dh-devices']),
  ];
  for (const q of ['code', 'pairing', 'pair', 'add device', 'add computer', 'add phone', 'sign in another device', 'desktop app', 'QR', 'add a phone or computer', 'código', 'emparejar', 'appairer', 'Gerät hinzufügen', 'codice', 'parear']) {
    assert.equal(search.rankPages(q, recs)[0]?.id, 'dh-devices', q);
  }
  assert.ok(kw.includes('qr'));
  // Phone still finds the phone page first.
  assert.equal(search.rankPages('notifications', recs)[0]?.id, 'co-phone');
});

test('devices: a Ctrl K action and a Help entry open the page and start the code', () => {
  assert.match(app, /add\('pair', 'phone', t\('Add a phone or computer'\), \(\) => startPairing\(\)/);
  const fn = app.slice(app.indexOf('async function startPairing()'), app.indexOf('\n}\n', app.indexOf('async function startPairing()')));
  assert.match(fn, /await openSettings\(DEVICES_PAGE\);[\s\S]*\$\('#pair-new'\)\.click\(\)/);
  assert.match(html, /<button id="help-pair" type="button" class="pick-card"><strong>Add a phone or computer<\/strong>/);
  assert.match(app, /\$\('#help-pair'\)\?\.addEventListener\('click', \(\) => \{\s*\$\('#help-menu'\)\.close\(\);\s*void startPairing\(\);/);
});

test('devices: every hint names Settings → Connections → Devices and sign-in', async (t) => {
  assert.match(read('web', 'devices-path.js'), /t\('Settings → Connections → Devices and sign-in'\)/);
  assert.equal((read('web', 'pair.js').match(/devicesPath\(t\)/g) ?? []).length, 3);
  assert.equal((app.match(/\{ path: devicesPath\(t\) \}/g) ?? []).length, 2);
  for (const f of ['desktop/windows/src/main.cpp', 'desktop/mac/Sources/main.swift', 'desktop/windows/installer/sara.iss', 'android/app/src/main/res/values/strings.xml', 'ios/Sara/SetupView.swift', 'docs/INSTALL.md', 'web/help.html']) {
    const s = read(f);
    assert.match(s, /Settings → Connections → Devices and sign-in/, f);
    assert.doesNotMatch(s, /Data (&amp;|&) health → Devices/, f);
  }
  // T183: what a new app is told when it asks for a sign-in code (the route, not server.ts's text).
  const srv = await routeServer(t);
  const start = await srv.call('/device/start', { method: 'POST', token: false, body: { name: 'sara-chat on Linux' } });
  assert.equal(start.status, 200);
  assert.equal(start.json.approveIn, 'Settings → Connections → Devices and sign-in');
});
