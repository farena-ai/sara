// T126: the harness is Noetrel; the companion is whoever the owner names. A brand-new install shows no
// default companion name: the owner names her first (src/name-first.ts, web/app.js #naming). An existing
// install is never asked and keeps her name, through the update and afterwards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { BRAND, DEFAULT_IDENTITY, personalize } from '../src/identity.ts';
import { disclosureUnnamed, tr } from '../src/i18n.ts';
import { cleanCompanionName, migrateNameFirst, needsName } from '../src/name-first.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore } from '../src/settings.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

test('BRAND is Noetrel; the default companion name is still Sara, and Sara says Sara for herself, Noetrel for the app', () => {
  assert.equal(BRAND, 'Noetrel');
  assert.equal(DEFAULT_IDENTITY.name, 'Sara');
  const sara = { name: 'Sara', pronouns: 'she' as const };
  assert.equal(personalize('Install the {brand} app for Windows or Mac and switch on "Let Sara use this computer" in it.', sara), 'Install the Noetrel app for Windows or Mac and switch on "Let Sara use this computer" in it.');
  // The product is "it" now, not "she": the update question in Settings → Updates.
  assert.equal(
    tr('Update now? {brand} makes a backup, installs the new version and restarts (about a minute). If it does not start properly it goes back to this version.', 'en', undefined, sara),
    'Update now? Noetrel makes a backup, installs the new version and restarts (about a minute). If it does not start properly it goes back to this version.',
  );
});

test('a brand-new data folder asks for her name; an existing install never does, and a later start changes nothing', () => {
  const fresh = tempDir();
  const old = tempDir();
  try {
    const s = new SettingsStore(fresh.dir);
    assert.equal(migrateNameFirst(s, false), true);
    assert.equal(needsName(s.get()), true);
    assert.equal(migrateNameFirst(s, false), false, 'the next start leaves it');
    s.update({ companionNamed: true });
    assert.equal(migrateNameFirst(s, false), false);
    assert.equal(needsName(s.get()), false);

    // An existing install (settings.json or owner.json there): untouched, never asked.
    const o = new SettingsStore(old.dir);
    o.update({ ownerName: 'Frank', disclosureAcceptedAt: '2026-01-01T00:00:00Z' });
    const before = readFileSync(join(old.dir, 'settings.json'), 'utf8');
    assert.equal(migrateNameFirst(new SettingsStore(old.dir), true), false);
    assert.equal(readFileSync(join(old.dir, 'settings.json'), 'utf8'), before, 'the update wrote nothing');
    assert.equal(needsName(new SettingsStore(old.dir).get()), false);
  } finally {
    fresh.cleanup();
    old.cleanup();
  }
});

test('names: trimmed, one line, 1 to 40 characters', () => {
  assert.equal(cleanCompanionName('  Mira  '), 'Mira');
  assert.equal(cleanCompanionName('Ana\nLuz'), 'Ana Luz');
  assert.equal(cleanCompanionName('   '), undefined);
  assert.equal(cleanCompanionName('x'.repeat(41)), undefined);
  assert.equal(cleanCompanionName(42), undefined);
});

// ---- the server: /api/session and POST /api/persona/name ----
const { dir, cleanup } = tempDir();
const app = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
const auth = new OwnerAuth(dir);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const session = async () => (await (await fetch(`${base}/api/session`, { headers: H })).json()) as { needsName?: boolean; disclosure: string; identity: { name: string } };

test('an existing companion (no flag) is named: no question, her name in the notice', async () => {
  assert.equal(app.settings.get().companionNamed, undefined);
  const s = await session();
  assert.equal(s.needsName, undefined);
  assert.match(s.disclosure, new RegExp(`^${app.persona.name} is an AI companion`));
});

test('a new install: the session asks for her name and shows no default name; naming her saves it for good', async () => {
  app.settings.update({ companionNamed: false });
  const s = await session();
  assert.equal(s.needsName, true);
  assert.equal(s.disclosure, disclosureUnnamed('en'));
  assert.doesNotMatch(s.disclosure, /\bSara\b/);

  const empty = await fetch(`${base}/api/persona/name`, { method: 'POST', headers: H, body: JSON.stringify({ name: '   ' }) });
  assert.equal(empty.status, 400);
  assert.equal((await session()).needsName, true, 'still asked');

  const r = await fetch(`${base}/api/persona/name`, { method: 'POST', headers: H, body: JSON.stringify({ name: ' Mira ' }) });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as { identity: { name: string } }).identity.name, 'Mira');
  assert.equal(app.persona.name, 'Mira');
  assert.equal(app.settings.get().companionNamed, true);
  const after = await session();
  assert.equal(after.needsName, undefined);
  assert.equal(after.identity.name, 'Mira');
  assert.match(after.disclosure, /^Mira is an AI companion/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'persona.json'), 'utf8')).name, 'Mira', 'saved in her character file');
});

test('the first-run screens a new owner sees before naming her never show "Sara" as her name', () => {
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  for (const id of ['login', 'claimed', 'disclosure', 'naming']) {
    const at = html.indexOf(`<section id="${id}"`);
    assert.ok(at > 0, id);
    const part = html.slice(at, html.indexOf('</section>', at)).replace(/<code>[\s\S]*?<\/code>/g, '');
    assert.doesNotMatch(part, /\bSara\b/, `#${id}`);
  }
});
