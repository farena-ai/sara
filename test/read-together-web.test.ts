// E5b: the Read together view. Static checks (no build step): no inline styles, every string
// through t() and translated, the Follow and Stop tips within 260 characters, positions and hashes
// only in what the browser sends, and the browser hash equal to the server's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { LANGS } from '../scripts/i18n-extract.ts';
import { textHash } from '../src/read-together.ts';
import { ROOT } from './helpers.ts';

const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

test('read together web: the view sits in the chat with Follow (off), Share, Stop and their tips', () => {
  const html = web('index.html');
  const panel = /<section id="rt-panel"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  assert.ok(panel, 'the panel is in index.html');
  assert.ok(html.indexOf('id="rt-panel"') < html.indexOf('id="messages"'), 'above the messages, inside the chat');
  assert.match(panel, /<input id="rt-follow" type="checkbox">/, 'Follow is off by default');
  assert.doesNotMatch(panel, /rt-follow"[^>]*checked/);
  for (const id of ['rt-share', 'rt-stop', 'rt-now', 'rt-note', 'rt-private', 'rt-text']) assert.match(panel, new RegExp(`id="${id}"`));
  const tips = [...panel.matchAll(/class="tip" data-tip="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tips.length, 7, 'Stop, (F7) Web page, Follow, (E6) Feed and (T80) the video address, Paste the transcript and She follows the video');
  for (const tip of tips) assert.ok(tip.length <= 260, tip);
  assert.match(tips[0], /can.t be unsent/);
  assert.match(tips[1], /only when you press Open/);
  assert.match(tips[2], /^Off by default/);
  assert.doesNotMatch(panel, /style=/);
  assert.match(html, /<button id="lib-doc-together" type="button" class="ghost small" title="[^"]{20,260}" hidden>Read together<\/button>/);
});

test('read together web: no inline styles, strings through t(), and only positions and hashes are sent', () => {
  const js = web('read-together.js');
  assert.doesNotMatch(js, /style=|\.style\.|innerHTML/);
  assert.doesNotMatch(js, /(textContent = |note\()['"`]/, 'user-visible text goes through t()');
  assert.doesNotMatch(js, /\btext: /, 'the text itself is never sent');
  assert.match(js, /sha256Hex\(text\)/);
  assert.match(js, /1500/);
  assert.match(js, /5000/);
  // Every string is translated in each language.
  const keys = [...js.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(keys.length >= 8);
  for (const lang of LANGS) {
    const dict = JSON.parse(web(`i18n/${lang}.json`)) as Record<string, string>;
    for (const k of keys) assert.ok(dict[k], `${lang}: ${k}`);
  }
  // Wiring: the Library button (text/Markdown kept documents) and the chat switch.
  assert.match(web('library.js'), /\$\('#lib-doc-together'\)\.hidden = !\(d\.keep && !d\.readOnly && d\.status === 'ready' && d\.passages > 0\)/);
  const app = web('app.js');
  assert.match(app, /initReadTogether\(\{ api, current: \(\) => state\.currentId \}\)/);
  assert.match(app, /readTogetherSwitched\(conv\.id\)/);
});

test('read together web: the browser hash is the server hash (NFC, UTF-8) and excerpts join the same way', async () => {
  const src = web('read-together.js')
    .replace("import { t } from './naming.js';", 'const t = (s) => s;')
    .replace(/import \{([^}]*)\} from '\.\/watch-together\.js';/, (_m, names: string) => `const { ${names} } = new Proxy({}, { get: () => () => undefined });`); // T80: the Video tab is not needed here
  const m = (await import(`data:text/javascript,${encodeURIComponent(src)}`)) as { sha256Hex: (s: string) => string; excerptOf: (t: string[], a: number, b: number) => string };
  for (const s of ['', 'Plug the heater in.', 'Café ✓ 😀 e\u0301', 'x'.repeat(55), 'y'.repeat(64), 'long '.repeat(900)]) assert.equal(m.sha256Hex(s), textHash(s));
  assert.equal(m.excerptOf(['abcdef'], 1, 4), 'bcd');
  assert.equal(m.excerptOf(['abc', 'mid', 'xyz'], 1, 2), 'bc\n\nmid\n\nxy');
});

test('read together web (E6b): the Feed tab has an address, Open, Reload, an item list and one tip', () => {
  const html = web('index.html');
  const panel = /<section id="rt-panel"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  for (const id of ['rt-tab-doc', 'rt-tab-feed', 'rt-doc-pane', 'rt-feed-pane', 'rt-feed-url', 'rt-feed-go', 'rt-feed-reload', 'rt-feed-items']) assert.match(panel, new RegExp(`id="${id}"`), id);
  const pane = /<div id="rt-feed-pane"[\s\S]*?<ul id="rt-feed-items"[^>]*><\/ul>/.exec(panel)?.[0] ?? '';
  const tips = [...pane.matchAll(/class="tip" data-tip="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(tips.length, 1, 'one ? tip on the Feed tab');
  assert.ok(tips[0].length <= 260, tips[0]);
  assert.match(tips[0], /only when you press Open or Reload/);
  assert.match(pane, /<input id="rt-feed-url" type="url"/);
  assert.match(pane, /id="rt-feed-reload"[^>]*hidden/, 'Reload appears once a feed is open');
  assert.doesNotMatch(panel, /style=|<iframe|<img/);
  assert.match(html, /<button id="lib-feed-together" type="button" class="ghost small" title="[^"]{20,260}" data-owner-only>Read a feed together<\/button>/);
});

test('read together web (E6b): items are drawn as text, links open only on a click, only keys and hashes are sent, no timers fetch', () => {
  const js = web('read-together.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML|createElement\('(img|iframe)'\)|\.src = /);
  assert.match(js, /title\.textContent = item\.title/);
  assert.match(js, /rel = 'noopener noreferrer'/);
  assert.match(js, /\^https\?:\\\/\\\//, 'only http(s) links become links');
  assert.match(js, /\{ source: 'feed', rev: open\.feed\.rev, key: item\.key, textSha: item\.textSha \}/);
  assert.doesNotMatch(js, /setInterval/);
  // The feed is fetched in one place only, by Open or Reload.
  assert.equal([...js.matchAll(/\/feed`/g)].length, 1);
  assert.match(js, /\$\('#rt-feed-go'\)\.addEventListener\('click', \(\) => void loadFeed\(\$\('#rt-feed-url'\)\.value\)\)/);
  assert.match(js, /\$\('#rt-feed-reload'\)\.addEventListener\('click', \(\) => void loadFeed\(open\?\.feed\?\.url\)\)/);
  assert.match(web('library.js'), /openReadFeed\(\)/);
});

test('read together web (T80): the Video tab plays only the privacy-enhanced YouTube player, trusts only its messages, sends only the time; strings translated', () => {
  const html = web('index.html');
  const pane = /<div id="rt-video-pane"[\s\S]*?<ol id="rt-captions"[^>]*><\/ol>/.exec(html)?.[0] ?? '';
  for (const id of ['rt-video-url', 'rt-video-go', 'rt-video-box', 'rt-video-follow', 'rt-captions', 'rt-transcript', 'rt-transcript-text', 'rt-transcript-go']) assert.match(pane, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(pane, /<iframe|style=/, 'the frame is made only once a video is opened');
  for (const tip of [...pane.matchAll(/class="tip" data-tip="([^"]+)"/g)].map((m) => m[1])) {
    for (const lang of LANGS) assert.ok((JSON.parse(web(`i18n/${lang}.json`))[tip] ?? tip).length <= 260, `${lang}: ${tip}`);
  }
  const js = web('watch-together.js');
  assert.equal([...js.matchAll(/createElement\('iframe'\)/g)].length, 1);
  assert.match(js, /const YT_ORIGIN = 'https:\/\/www\.youtube-nocookie\.com';/);
  assert.match(js, /frame\.src = `\$\{YT_ORIGIN\}\/embed\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(js, /e\.origin !== YT_ORIGIN \|\| e\.source !== player\.frame\.contentWindow/, 'only the player’s own messages count');
  assert.doesNotMatch(js, /postMessage\([^)]*'\*'\)/, 'messages go to the player’s origin only');
  assert.doesNotMatch(js, /<script|createElement\('script'\)|iframe_api|innerHTML/, 'no outside script');
  assert.match(js, /\{ source: 'video', rev: open\.video\.rev, time, playing/, 'the time and the revision only');
  assert.doesNotMatch(js, /setInterval\([^)]*report/, 'no timer sends the time');
  assert.doesNotMatch(js, /(textContent = |note\()['"`]/);
  const keys = [...js.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  for (const lang of LANGS) {
    const dict = JSON.parse(web(`i18n/${lang}.json`)) as Record<string, string>;
    for (const k of keys) assert.ok(dict[k], `${lang}: ${k}`);
  }
  assert.match(web('library.js'), /openWatchVideo\(\)/);
});
