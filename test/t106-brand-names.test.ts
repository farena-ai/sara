// T106: the names the systems show for the product (home screen, Start menu, installer, store and
// extension titles) are BRAND. They can't read src/identity.ts themselves, so this test fails the day
// BRAND changes and one of them was not changed with it. docs/ops/RENAME.md lists each one.
// Identifiers that must never change (app ids, AUMID, cookies, data folders, sara://) are not here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { BRAND } from '../src/identity.ts';
import { ROOT } from './helpers.ts';

const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const one = (rel: string, re: RegExp) => {
  const m = re.exec(read(rel));
  assert.ok(m, `${rel}: ${re} not found`);
  return m![1];
};

test('web app: page title, home-screen title and manifest name are BRAND', () => {
  assert.equal(one('web/index.html', /<title>([^<]*)<\/title>/), BRAND);
  assert.equal(one('web/index.html', /<meta name="apple-mobile-web-app-title" content="([^"]*)">/), BRAND);
  const m = JSON.parse(read('web/manifest.webmanifest')) as { name: string; short_name: string };
  assert.equal(m.name, BRAND);
  assert.equal(m.short_name, BRAND);
  // The guide's title and heading name the product through {brand} (web/help-i18n.js fills it).
  assert.equal(one('web/help.html', /<title>([^<]*)<\/title>/), 'Help · {brand}');
  assert.equal(one('web/help.html', /<h1>([^<]*)<\/h1>/), '{brand} help');
});

test('Android (phone and watch), iPhone, Mac: the app is called BRAND', () => {
  assert.equal(one('android/app/src/main/res/values/strings.xml', /<string name="app_name"[^>]*>([^<]*)</), BRAND);
  const wear = join(ROOT, 'android', 'wear', 'src', 'main', 'res');
  for (const d of readdirSync(wear).filter((x) => x.startsWith('values'))) {
    const xml = readFileSync(join(wear, d, 'strings.xml'), 'utf8');
    const m = /<string name="app_name"[^>]*>([^<]*)</.exec(xml);
    if (m) assert.equal(m[1], BRAND, `wear ${d}`);
  }
  const names = [...read('ios/Sara.xcodeproj/project.pbxproj').matchAll(/INFOPLIST_KEY_CFBundleDisplayName = "?([^";]*)"?;/g)].map((m) => m[1]);
  assert.ok(names.length >= 2);
  for (const n of names) assert.ok(n === BRAND || n === `Send to ${BRAND}`, `iOS display name ${n}`);
  assert.equal(one('desktop/mac/Info.plist', /<key>CFBundleName<\/key><string>([^<]*)</), BRAND);
  assert.equal(one('desktop/mac/Info.plist', /<key>CFBundleDisplayName<\/key><string>([^<]*)</), BRAND);
});

test('Windows installer: title, Start-menu entry and setup description are BRAND', () => {
  const iss = 'desktop/windows/installer/sara.iss';
  // The release block (the test-install block above it has its own title).
  const release = read(iss).split('#else')[1] ?? '';
  assert.equal(/#define AppTitle "([^"]*)"/.exec(release)?.[1], BRAND);
  assert.equal(one(iss, /^AppVerName=(\S+) \{#AppVersion\}/m), BRAND);
  assert.equal(one(iss, /^VersionInfoDescription=(\S+) setup/m), BRAND);
  assert.equal(one(iss, /Comment: "([^"]*): your own AI companion"/), BRAND);
});

test('browser extension and the NAS store page: the name is BRAND', () => {
  const dir = join(ROOT, 'extension', '_locales');
  for (const l of readdirSync(dir)) {
    const m = JSON.parse(readFileSync(join(dir, l, 'messages.json'), 'utf8')) as Record<string, { message: string }>;
    assert.equal(m.appName.message, BRAND, `${l} appName`);
    assert.match(m.extName.message, new RegExp(`^${BRAND} ?:`), `${l} extName`);
  }
  assert.equal(one('packaging/umbrel/umbrel-app.yml', /^name: (.*)$/m), BRAND);
});
