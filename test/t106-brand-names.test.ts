// T106: the names the systems show for the product (home screen, Start menu, installer, store and
// extension titles) are BRAND. They can't read src/identity.ts themselves, so this test fails the day
// BRAND changes and one of them was not changed with it. docs/ops/RENAME.md lists each one.
// Identifiers that must never change (app ids, AUMID, cookies, data folders, sara://) are not here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { BRAND } from '../src/identity.ts';
import { allKeys } from '../scripts/i18n-extract.ts';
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

// T161: the product's name in what people read is BRAND ({brand} in built-in text), never "Sara". "Sara"
// stays only where it is the companion (her default name, "Hey Sara", Settings → Sara, her key, her
// vault, "Sara's hands") or an identifier that never changes (docs/ops/NOETREL_IDS.md). The pattern
// below only matches wording that can only mean the product: the Sara app/server/Store/browser, a
// version number after it, "comes with Sara", "in Sara", "this Sara", "update Sara".
const PRODUCT_SARA = /\b(?:Sara (?:apps?|servers?|Store|browser|desktop app|installer|plugin|character file|data|version)\b|Sara \d|Sara \{(?:sara|version|latest)\}|Sara['’]s (?:own )?(?:port|server|data folder)\b|(?:comes|ships) with Sara\b|(?:[Uu]pdate|[Ii]nstall|[Rr]einstall|[Uu]ninstall|[Rr]estart) Sara\b(?!['’])|this Sara\b(?!['’])|(?<=\s)in Sara\b(?!['’]))/;

// Kept on purpose, each for a reason (keep this list short):
// - What's new (web/whats-new.json) is release history, built from CHANGELOG.md; old entries keep their words.
// - The add-on library's qualification records quote the signed catalog (store/addons/*.json): which
//   version of the product they were checked with, and what it lacked then.
const QUALIFICATION_RECORDS = [
  'Hosted setup requires OAuth absent in Sara;',
  'Official hosted connector documented; OAuth and authenticated project tools unqualified in Sara.',
  'Remote server requires OAuth not implemented in Sara;',
  'Review Files, GitHub, Docs and Playwright individually in Sara.',
  'Qualified with Sara 2.70.0 on Windows',
  'Qualified with actual Sara 2.70.0 modules',
  'Choose the addon toolsets in main, not in Sara.',
];
const kept = (key: string, where: string) => where === 'whats-new.json' || QUALIFICATION_RECORDS.some((r) => key.includes(r));

test('T161: no English UI or server text (every translated string) calls the product "Sara"', () => {
  // allKeys(): web/index.html, help.html, tips, How do I, every t() in web/*.js, and the server's
  // en()/enf()/HttpError texts: everything the app shows and translates.
  const bad = [...allKeys()].filter(([k, where]) => PRODUCT_SARA.test(k) && !kept(k, where)).map(([k, where]) => `${where}: ${k.slice(0, 140)}`);
  assert.deepEqual(bad, [], 'write {brand} for the product (it shows BRAND); "Sara" is her name');
  // The pattern itself: it finds the product and leaves her alone.
  for (const s of ['update the Sara app there', 'It needs Sara {sara}', 'It came from the Sara Store', 'No such plugin comes with Sara.', 'Waiting for approval in Sara', 'this Sara server']) assert.match(s, PRODUCT_SARA, s);
  for (const s of ['Sara is thinking', 'Settings → Sara → Voice', 'Say “Hey Sara”', "Remove Sara’s key", 'Kept encrypted in Sara\'s vault', "Sara's hands", 'Let Sara use this computer', 'a sign-in Sara does not use', 'Used once to install Sara\'s key']) assert.doesNotMatch(s, PRODUCT_SARA, s);
});

// The server's messages that reach people without a translation key: thrown errors, refusals,
// `error:` / `why:` / `message:` fields, the API's sendError, the bridge's and CLI's usage lines.
const MESSAGE = /(?:new \w*Error\(\s*(?:\d+\s*,\s*)?(?:'[\w-]+'\s*,\s*)?|\b(?:error|why|refuse|message|detail):\s*|\b(?:refuse|usage|en|enf)\(\s*|\bsendError\(\s*\w+\s*,\s*\d+\s*,\s*)(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const codeFiles = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? codeFiles(join(dir, d.name)) : /\.(ts|mjs)$/.test(d.name) && !d.name.endsWith('.d.ts') ? [join(dir, d.name)] : []));

test('T161: server and terminal-client messages name the product BRAND, never "Sara"', () => {
  const files = [...codeFiles('src'), 'clients/cli/sara.ts', 'clients/cli/acp.ts'];
  const bad: string[] = [];
  for (const f of files) for (const m of read(f).matchAll(MESSAGE)) if (PRODUCT_SARA.test(m[2])) bad.push(`${f}: ${m[2].slice(0, 140)}`);
  assert.deepEqual(bad, []);
});

test('T161: ${BRAND} is only ever written inside a template literal (in quotes it would show as is)', () => {
  const bad: string[] = [];
  for (const f of [...codeFiles('src'), ...codeFiles('clients/cli')]) {
    for (const s of plainStrings(read(f))) if (/\$\{(?:BRAND|BRIDGE_BRAND|CLI_BRAND)\}/.test(s)) bad.push(`${f}: ${s.slice(0, 100)}`);
  }
  assert.deepEqual(bad, []);
  // The reader itself: quotes inside a template (and inside its ${…}) are told apart.
  assert.deepEqual(plainStrings("const a = 'x', b = `t ${c ? `in ${'y'}` : \"z\"} 'not' \"this\"`; // 'nor'\nconst r = /'/;"), ['x', 'y', 'z']);
});

/** The '…' and "…" literals of a source file: not comments, regex literals or a template's own text. */
function plainStrings(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  let prev = '';
  const quoted = (q: string) => {
    let s = '';
    for (i++; i < src.length && src[i] !== q && src[i] !== '\n'; i++) s += src[i] === '\\' ? src[++i] : src[i];
    i++;
    out.push(s);
  };
  // Code until an unmatched `}` (inside ${…}) or the end; templates and nested code recurse.
  const code = (): void => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) i = src.length; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; if (i < 2) i = src.length; continue; }
      if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev))) {
        // A regex literal: to its closing slash (outside a [class]).
        let cls = false;
        for (i++; i < src.length && src[i] !== '\n'; i++) {
          if (src[i] === '\\') { i++; continue; }
          if (src[i] === '[') cls = true;
          else if (src[i] === ']') cls = false;
          else if (src[i] === '/' && !cls) break;
        }
        i++;
        prev = 'x';
        continue;
      }
      if (c === "'" || c === '"') { quoted(c); prev = 'x'; continue; }
      if (c === '`') { template(); prev = 'x'; continue; }
      if (c === '{') depth++;
      if (c === '}' && depth-- === 0) return;
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  };
  const template = (): void => {
    for (i++; i < src.length && src[i] !== '`'; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; prev = '('; code(); }
    }
    i++;
  };
  code();
  return out;
}

test('T161: the standalone copies of the name and the public pages follow BRAND', async () => {
  const { CLI_BRAND } = await import('../clients/cli/sara.ts');
  assert.equal(CLI_BRAND, BRAND, 'the terminal client keeps the same brand');
  for (const page of ['web/support.html', 'web/privacy.html']) {
    const html = read(page);
    assert.match(one(page, /<title>([^<]*)<\/title>/), new RegExp(`· ${BRAND}$`), page);
    assert.doesNotMatch(html.replace(/<code>[^<]*<\/code>/g, ''), PRODUCT_SARA, page);
  }
});

test('T161 fix: the update runner (copied and run alone) imports only Node built-ins, and its brand copy is BRAND', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const src = readFileSync(join(import.meta.dirname, '..', 'src', 'update-apply.ts'), 'utf8');
  const relative = [...src.matchAll(/^import [^;]* from '(\.[^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(relative, [], 'the runner is copied alone: no imports of other Noetrel files');
  const { RUNNER_BRAND } = await import('../src/update-apply.ts');
  const { BRAND } = await import('../src/identity.ts');
  assert.equal(RUNNER_BRAND, BRAND);
});
