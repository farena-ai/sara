// T209 C (docs/design/T209_SETTINGS.md): the Settings pass. The project and coding pages became their own
// group, Projects & building; Coding projects was split into three pages (Coding projects, Project defaults,
// Code safety checks) and Shipping code stands on its own. Storage keys and behaviour are unchanged: every
// control keeps its id, its loader and its saver, only the page it sits on changed. These tests run the
// real helpers (homeModel, crumbsFor, rankPages, showSettingsTab, cardify's block rule) in Node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { GROUP_ORDER } from '../src/guide-howto.ts';
import { ROOT } from './helpers.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');
const html = web('index.html');
const app = web('app.js');
const nav = web('settings-nav.js');
const home: Any = await import(pathToFileURL(join(ROOT, 'web', 'settings-home.js')).href);
const look: Any = await import(pathToFileURL(join(ROOT, 'web', 'settings-look.js')).href);
const search: Any = await import(pathToFileURL(join(ROOT, 'web', 'settings-search.js')).href);

/** The Settings pages of index.html with their flags and body. */
const pages = [...html.matchAll(/<section class="settings-page[^"]*" data-page="([\w-]+)" data-group="([^"]+)" data-title="([^"]+)"([^>]*)>([\s\S]*?)<\/section>/g)].map((m) => ({
  id: m[1],
  group: m[2],
  title: m[3],
  host: /data-host="([\w-]+)"/.exec(m[4])?.[1],
  tile: /data-tile="(\w+)"/.exec(m[4])?.[1],
  owner: m[4].includes('data-owner-only'),
  member: m[4].includes('data-member-only'),
  body: m[5],
}));
const page = (id: string) => pages.find((p) => p.id === id)!;
const ORDER = /const SETTINGS_ORDER = \[([\s\S]*?)\];/.exec(nav)![1].match(/'([\w-]+)'/g)!.map((s) => s.slice(1, -1));
const order = (p: { dataset: { page: string } }) => ORDER.indexOf(p.dataset.page);
const PROJECTS = ['pj-defaults', 'ab-projects', 'ab-precise', 'pj-safety', 'ab-persist', 'ab-shipping', 'pj-devloop', 'ab-ssh'];
/** A page as settings-home.js sees it (an element's dataset). */
const el = (p: (typeof pages)[number]) => ({ dataset: { page: p.id, group: p.group, title: p.title, ...(p.host ? { host: p.host } : {}), ...(p.tile ? { tile: p.tile } : {}) } });
/** What a person sees in the rail: owner pages or member pages, never merged sections or tiles. */
const visible = (who: 'owner' | 'member') => pages.filter((p) => (who === 'member' ? !p.owner : !p.member) && p.id !== 'ab-recipes');

test('T209 C: Projects & building is a group of its own with its eight pages, most used first, after Skills & tools', () => {
  const groups = [...nav.matchAll(/\{ name: '([^']+)', icon:/g)].map((m) => m[1]);
  assert.deepEqual(groups, ['Sara', 'You', 'Models & usage', 'Connections', 'Skills & tools', 'Projects & building', 'Privacy & system', 'Household']);
  assert.deepEqual(home.SETTINGS_GROUP_INFO.map((g: { name: string }) => g.name), groups, 'the home and the rail agree');
  assert.deepEqual(GROUP_ORDER, groups, 'the guide index agrees');
  const model = home.homeModel(visible('owner').map(el), order);
  const projects = model.find((g: { group: string }) => g.group === 'Projects & building');
  assert.deepEqual(projects.pages.map((p: Any) => p.dataset.page), PROJECTS);
  assert.match(projects.desc, /project/);
  // Skills & tools keeps the store, skills, plugins, other programs, tools and the library (no coding pages).
  const skills = model.find((g: { group: string }) => g.group === 'Skills & tools').pages.map((p: Any) => p.dataset.page);
  assert.deepEqual(skills, ['ab-store', 'ab-skills', 'ab-plugins', 'ab-mcp', 'ab-tools', 'ab-library']);
  assert.ok(!/coding/i.test(home.SETTINGS_GROUP_INFO.find((g: { name: string }) => g.name === 'Skills & tools').desc), 'the Skills & tools line no longer promises coding');
  // The group's name opens its first page (Project defaults); breadcrumbs say where a page lives.
  const crumbs = home.crumbsFor(el(page('pj-safety'))).map((c: { label: string }) => c.label);
  assert.deepEqual(crumbs, ['Settings', 'Projects & building', 'Code safety checks']);
  assert.deepEqual(home.crumbsFor(el(page('ab-shipping'))).map((c: { label: string }) => c.label), ['Settings', 'Projects & building', 'Shipping code'], 'Shipping code is no longer a section of Coding projects');
});

test('T209 C: no group is empty or a lonely page, for the owner and for a member; no page is listed twice or left out', () => {
  for (const who of ['owner', 'member'] as const) {
    const list = visible(who);
    const model = home.homeModel(list.map(el), order);
    const seen = model.flatMap((g: { pages: Any[] }) => g.pages.map((p) => p.dataset.page));
    assert.equal(new Set(seen).size, seen.length, `${who}: each page once`);
    assert.deepEqual([...seen].sort(), list.map((p) => p.id).sort(), `${who}: every page is on the home`);
    for (const g of model) {
      // Rail entries: pages that stand alone (+ the Apps and services hub in Connections).
      const entries = g.pages.filter((p: Any) => !p.dataset.host && !p.dataset.tile).length + (g.group === 'Connections' ? 1 : 0);
      // A member sees only their own few pages (Default model alone under Models & usage), so the
      // "no lonely page" rule is the owner's view.
      if (who === 'owner') assert.ok(entries >= 2, `${who}: ${g.group} has ${entries} entries`);
      assert.ok(entries <= 10, `${who}: ${g.group} has ${entries} entries`);
      assert.ok(g.desc, `${who}: ${g.group} has its one line`);
    }
    // The project pages are the owner's: a member never sees an empty Projects & building group.
    if (who === 'member') assert.ok(!model.some((g: { group: string }) => g.group === 'Projects & building'));
  }
  for (const id of PROJECTS) assert.ok(page(id).owner, `${id} is owner-only`);
  assert.ok(!pages.some((p) => p.host === 'ab-projects'), 'Coding projects hosts no sections now');
});

test('T209 C: every control kept its id and moved to the page a person would look on', () => {
  const on = (id: string, ctl: string[]) => {
    for (const c of ctl) assert.ok(page(id).body.includes(`id="${c}"`), `${c} on ${id}`);
  };
  on('ab-projects', ['pj-ws', 'pj-refresh', 'pj-redteam', 'pj-list', 'pj-work-dials', 'pj-work-quiet']);
  on('pj-defaults', ['phm-settings', 'phm-devlog-morning', 'phm-devlog-time', 'phm-devlog-words', 'phm-auto-time', 'phm-devlog-send', 'intent-settings', 'intent-restate', 'intent-checkin', 'intent-drift', 'intent-decisions', 'intent-brainstorm', 'pe-settings', 'pe-default-view', 'pe-at-limit']);
  on('pj-safety', ['lg-line', 'sbx-form', 'sbx-mode', 'sbx-network', 'sbx-size', 'sbx-time', 'sec-form', 'sec-mode', 'sec-reviewer', 'sec-advisories', 'sec-budget', 'sec-tests', 'sec-open', 'thr-mode', 'rt-ship', 'rt-scripts', 'rt-budget', 'rt-minutes']);
  // Each id is still on exactly one page.
  for (const c of ['sbx-mode', 'phm-devlog-morning', 'pe-default-view', 'pj-ws']) assert.equal(html.split(`id="${c}"`).length, 2, c);
  // Each page saves and loads its own part (H1: a page saves only what is on it).
  const savers = /const SETTINGS_SAVERS = \{([\s\S]*?)\n\};/.exec(app)![1];
  assert.match(savers, /'pj-safety': \[saveSandboxGate, saveSecPass, saveThreatModel, saveRedTeam\]/);
  assert.doesNotMatch(savers, /'ab-projects':/);
  assert.match(app, /markSettingsArea\('pj-safety'\);\n {2}markDirty/, 'the OSV.dev confirm marks the page it is on');
});

/** Runs the real showSettingsTab over the pages of index.html (like test/settings3-structure.test.ts); returns what it did. */
function open(id: string, member = false) {
  const start = app.indexOf('function showSettingsTab(');
  const end = app.indexOf('\n}\n', start) + 2;
  const els = pages.map((p) => ({ ...el(p), hidden: true, querySelector: () => null }));
  const node = () => ({ hidden: false, textContent: '', scrollTop: 0, value: '', classList: { add() {} }, toggleAttribute() {}, focus() {} });
  const nodes: Record<string, ReturnType<typeof node>> = {};
  const $ = (q: string) => (nodes[q] ??= node());
  const stored: Record<string, string> = {};
  const calls: string[] = [];
  const src = app.slice(start, end);
  runInNewContext(`${src}\nshowSettingsTab(${JSON.stringify(id)});`, {
    OLD_TABS: {}, OWN_PAGES: {}, OWN_RELOAD: {}, settingsPages: () => els, $, t: (s: string) => s,
    document: { querySelectorAll: () => [], getElementById: () => null, body: { classList: { contains: () => false } } },
    showSettingsHelp() {}, openGroupOf() {}, paintCrumbs() {}, showServices() {}, setTimeout() {}, requestAnimationFrame() {},
    localStorage: { setItem: (k: string, v: string) => (stored[k] = v), getItem: (k: string) => stored[k] ?? null },
    inPhoneApp: () => false, navigator: { userAgent: '' }, isMember: () => member,
    ...Object.fromEntries([...src.matchAll(/(?<![.\w])([a-z]\w*)\(/g)].filter((m) => !['showSettingsTab', 'function', 'if', 'for', 'String', 'settingsPages', 'showServices', 'setTimeout', 'requestAnimationFrame', 'isMember', 'inPhoneApp'].includes(m[1])).map((m) => [m[1], () => calls.push(m[1])])),
    readiness: { refresh() {} }, recovery: { refresh() {} }, operations: { refresh() {} }, monitoring: { refresh() {} }, secretSourcesView: { refresh() {} },
  });
  return { shown: els.filter((p) => !p.hidden).map((p) => p.dataset.page), calls, stored: stored['sara.settingsPage'] };
}

test('T209 C: each new page opens alone and loads exactly its own controls (owner); Shipping code loads its panels', () => {
  const projects = open('ab-projects');
  assert.deepEqual(projects.shown, ['ab-projects']);
  for (const f of ['loadCodeProjects', 'loadProjectDials']) assert.ok(projects.calls.includes(f), f);
  for (const f of ['loadSandboxGate', 'loadPeSettings', 'loadShippingSettings', 'intentLoadSettings']) assert.ok(!projects.calls.includes(f), `Coding projects no longer loads ${f}`);
  const defaults = open('pj-defaults');
  assert.deepEqual(defaults.shown, ['pj-defaults']);
  for (const f of ['loadProjectHomeSettings', 'loadPeSettings', 'intentLoadSettings']) assert.ok(defaults.calls.includes(f), f);
  const safety = open('pj-safety');
  assert.deepEqual(safety.shown, ['pj-safety']);
  for (const f of ['loadSandboxGate', 'loadSecPass', 'loadThreatModel', 'loadRedTeam']) assert.ok(safety.calls.includes(f), f);
  const ship = open('ab-shipping');
  assert.deepEqual(ship.shown, ['ab-shipping']);
  assert.ok(ship.calls.includes('loadShippingSettings'));
  assert.equal(ship.stored, 'ab-shipping', 'remembered as itself');
  // A member (owner-only pages are not theirs) never triggers the owner's intent or shipping reads.
  assert.ok(!open('pj-defaults', true).calls.includes('intentLoadSettings'));
  assert.ok(!open('ab-shipping', true).calls.includes('loadShippingSettings'));
});

test('T209 C: search finds the new pages by plain words, and the old answers still land', () => {
  const F = search.foldText as (s: string) => string;
  const tips = JSON.parse(web('tips.json')) as { pages: Record<string, [string, string]> };
  const howto = JSON.parse(web('howto.json')) as Record<string, { q: string }[]>;
  const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z]+;/g, ' ');
  const records = ORDER.filter((id) => !['ab-recipes', 'account', 'desktop-app'].includes(id)).map((id) => {
    const s = page(id);
    const head = [s.title, s.group, tips.pages[id]?.[0] ?? ''];
    for (const m of s.body.matchAll(/<(h3|h4|label|legend|summary)\b[^>]*>([\s\S]*?)<\/\1>/g)) head.push(strip(m[2]));
    for (const m of s.body.matchAll(/(?:data-tip|aria-label|placeholder)="([^"]*)"/g)) head.push(m[1]);
    return { id, title: F(s.title), group: F(s.group), was: '', keywords: (search.SETTINGS_KEYWORDS[id] ?? []).map(F), questions: (howto[id] ?? []).map((q) => F(q.q)), head: F(head.join(' ')), body: F(strip(s.body)) };
  });
  const first = (q: string) => search.rankPages(q, records)[0]?.id;
  for (const [q, id] of [
    ['project defaults', 'pj-defaults'], ['dev log', 'pj-defaults'], ['standup', 'pj-defaults'], ['project time', 'pj-defaults'], ['restate', 'pj-defaults'], ['simple view', 'pj-defaults'], ['toolchain', 'pj-defaults'], ['developer tools', 'pj-defaults'], ['dotnet', 'pj-defaults'], ['tauri', 'pj-defaults'],
    ['code safety', 'pj-safety'], ['red team', 'pj-safety'], ['threat model', 'pj-safety'], ['security pass', 'pj-safety'], ['try commands', 'pj-safety'], ['loop guard', 'pj-safety'],
    ['projects', 'ab-projects'], ['workspace', 'ab-projects'], ['coding projects', 'ab-projects'],
    ['shipping', 'ab-shipping'], ['deploy', 'ab-shipping'], ['uptime', 'ab-shipping'],
    ['cpanel', 'ab-ssh'], ['keep going', 'ab-persist'], ['check her edits', 'ab-precise'],
  ]) assert.equal(first(q), id, `“${q}” → ${search.rankPages(q, records).slice(0, 3).map((r: { id: string }) => r.id).join(', ')}`);
  // Every Settings page is found by its own title.
  for (const r of records) assert.equal(first(page(r.id).title), r.id, page(r.id).title);
});

test('T209 C: each page has its intro line, How do I…? answers that point at its own controls, and translations', () => {
  const tips = JSON.parse(web('tips.json')) as { pages: Record<string, [string, string]> };
  const howto = JSON.parse(web('howto.json')) as Record<string, { id: string; show?: string }[]>;
  for (const p of pages.filter((x) => x.id !== 'ab-recipes')) {
    assert.ok(tips.pages[p.id]?.[0], `${p.id}: an intro line`);
    assert.ok(howto[p.id]?.length, `${p.id}: How do I…?`);
  }
  for (const id of PROJECTS) assert.ok(tips.pages[id][0].length <= 260, `${id}: intro ≤ 260`);
  for (const id of PROJECTS) for (const q of howto[id]) if (q.show) assert.ok(page(id).body.includes(`id="${q.show.slice(1)}"`), `${id}/${q.id}: ${q.show} is on its page`);
  for (const lang of ['de', 'es', 'fr', 'pt-BR', 'it']) {
    const d = JSON.parse(web(`i18n/${lang}.json`)) as Record<string, string>;
    for (const k of ['Projects & building', 'Project defaults', 'Code safety checks', 'More options', 'Developer tools', 'Your coding projects', home.SETTINGS_GROUP_INFO.find((g: { name: string }) => g.name === 'Projects & building').desc]) assert.ok(d[k] && d[k] !== k, `${lang}: ${k}`);
  }
});

test('T209 C: no text still sends people to Skills & tools for a page that moved', () => {
  const moved = /Skills (?:&|&amp;) tools\s*(?:→|,|›)\s*(?:Coding|Check her edits|Keep going|Servers over SSH|Shipping)/;
  const files = ['web/index.html', 'web/help.html', 'web/howto.json', 'web/tips.json', 'web/app.js', 'web/shipping.js', 'web/tours.js', 'web/intent.js', 'web/project-home.js', 'src/ssh.ts', 'src/goals.ts', 'src/loops.ts', 'src/owner-checks.ts', 'src/persona.ts', 'src/tools/ssh.ts', 'src/workspace-host.ts', 'src/shipping/deploy.ts', 'src/shipping/uptime.ts', 'src/platform/toolchain.ts', 'docs/SHIPPING.md', 'docs/FOR_CODERS.md', 'docs/HOW_DO_I.md'];
  for (const f of files) assert.doesNotMatch(readFileSync(join(ROOT, f), 'utf8'), moved, f);
  // Paths to the project defaults name the page they are on now.
  for (const f of ['web/project-home.js', 'web/intent.js', 'docs/PROJECT_INTENT.md', 'docs/PROJECT_HOME.md', 'docs/PROJECT_EASE.md']) assert.doesNotMatch(readFileSync(join(ROOT, f), 'utf8'), /Settings(?: →|,) Coding projects(?! →\s*(?:Your|How she))/, f);
});

test('T209 C: block cards and the More options fold on Code safety checks', () => {
  const div = (first: string) => ({ tagName: 'DIV', firstElementChild: { tagName: first } });
  assert.equal(look.isBlock('pj-safety', div('H3')), true);
  assert.equal(look.isBlock('pj-defaults', div('H3')), true);
  assert.equal(look.isBlock('pj-safety', div('LABEL')), false);
  assert.equal(look.isBlock('ab-projects', div('H3')), false, 'only the pages that ask for it');
  // A block starts a card and so does what follows it (the cardStarts rule the other pages use).
  assert.deepEqual(look.cardStarts([{ tag: 'P' }, { tag: 'DIV', kit: true }, { tag: 'DIV', kit: true }, { tag: 'H3' }]), [0, 1, 2, 3]);
  assert.equal(look.ADVANCED['pj-safety'], 'thr-mode', 'the threat model and red team fold; the sandbox and security pass stay in view');
  assert.ok(!('ab-projects' in look.ADVANCED));
  assert.match(web('settings-look.js'), /sum\.textContent = t\('More options'\);/);
  // The fold starts after the first card, at a block of its own.
  const body = page('pj-safety').body;
  assert.ok(body.indexOf('id="sbx-form"') < body.indexOf('id="thr-form"') && body.indexOf('id="sec-form"') < body.indexOf('id="thr-form"'));
  assert.match(web('settings3.css'), /\.s3-card\.s3-block > div:first-child > h3:first-child \{/);
});
