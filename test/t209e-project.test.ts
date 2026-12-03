// T209 E (owner, 2026-12-03): the project page in tabs. The rules (web/project-tabs-core.js), her links
// into the page (src/project-page.ts and the project_home tool's link action) and the page's wiring:
// every card in a fixed slot of its tab, the tab loads in web/project-home.js, links between cards.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';
import { HOME_TABS, PAGE_TABS, isHomeTab, mainAction, nextCard, nextSection, normTab, pickTab, projectKind, rememberKey, tabFromHash, tabLink, tabsFor } from '../web/project-tabs-core.js';
import { isProjectTab, PROJECT_TAB_HOLDS, PROJECT_TABS, projectPageLink, tabFor } from '../src/project-page.ts';
import { createProjectHomeTools, projectLinkText } from '../src/tools/project-home.ts';
import type { AppContext } from '../src/chat.ts';
import type { ToolContext } from '../src/tools/types.ts';

const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');

test('T209e tabs: a code project, a document project, a project without a workspace, the household and a chat app', () => {
  assert.deepEqual(tabsFor({ kind: 'code', owner: true, workspace: true }), ['overview', 'plan', 'build', 'ship', 'people', 'chats', 'map', 'workspace']);
  assert.deepEqual(tabsFor({ kind: 'doc', owner: true, workspace: false }), ['overview', 'plan', 'write', 'people', 'chats'], 'Write replaces Build and Ship');
  assert.deepEqual(tabsFor({ kind: 'code', owner: true, workspace: false }), ['overview', 'plan', 'build', 'ship', 'people', 'chats'], 'no Map or Workspace without a workspace');
  // A household member (or the demo, or a chat app's project): not the owner's page, no home tabs.
  assert.deepEqual(tabsFor({ kind: 'code', owner: false, workspace: true, member: true }), ['chats', 'map']);
  assert.deepEqual(tabsFor({ owner: false, workspace: false }), ['chats']);
  assert.ok(HOME_TABS.every((x) => isHomeTab(x)) && !isHomeTab('chats') && !isHomeTab('map'));
  assert.deepEqual(PAGE_TABS, [...HOME_TABS, 'chats', 'map', 'workspace']);
});

test('T209e kind: the brief decides; no kind and no workspace is a document', () => {
  assert.equal(projectKind('document', true), 'doc');
  assert.equal(projectKind('creative', false), 'doc');
  assert.equal(projectKind('web', false), 'code', 'a web app without a workspace yet is still built');
  assert.equal(projectKind('', true), 'code');
  assert.equal(projectKind(null, false), 'doc');
  assert.equal(projectKind('other', false), 'code');
  assert.deepEqual(mainAction('code'), { key: 'build-next', tab: 'build' });
  assert.deepEqual(mainAction('doc'), { key: 'write-next', tab: 'write' });
});

test('T209e picking the tab: asked, else remembered, else the first; old names still work', () => {
  const code = tabsFor({ kind: 'code', owner: true, workspace: true });
  const doc = tabsFor({ kind: 'doc', owner: true });
  assert.equal(pickTab(code, 'ship', 'plan'), 'ship', 'a link wins');
  assert.equal(pickTab(code, '', 'plan', 'overview'), 'plan', 'then the remembered tab');
  assert.equal(pickTab(code, '', '', 'overview'), 'overview');
  assert.equal(pickTab(doc, 'build', 'ship', 'overview'), 'overview', 'a code tab asked of a document falls back');
  assert.equal(pickTab(code, 'home'), 'overview', 'At a glance was "home"');
  assert.equal(pickTab(code, 'brief'), 'plan', 'the Project brief tab is now Plan');
  assert.equal(pickTab(['chats'], 'overview', 'plan'), 'chats', 'the household lands on Chats and files');
  assert.equal(pickTab([], 'x'), 'chats');
  assert.equal(normTab('BUILD'), 'build');
  assert.equal(normTab('nope'), '');
  assert.equal(normTab(undefined), '');
  assert.equal(rememberKey(12), 'sara.projectTab.12');
});

test('T209e links: #project/<id>/<tab> and #view=project:<id>:<tab>, bad ones refused', () => {
  assert.deepEqual(tabFromHash('#project/12/build'), { id: 12, tab: 'build' });
  assert.deepEqual(tabFromHash('#project/12'), { id: 12, tab: '' });
  assert.deepEqual(tabFromHash('#project/12/'), { id: 12, tab: '' });
  assert.deepEqual(tabFromHash('#project/3/nonsense'), { id: 3, tab: '' }, 'an unknown tab opens the page on its usual tab');
  assert.deepEqual(tabFromHash('#view=project:7:people'), { id: 7, tab: 'people' });
  assert.deepEqual(tabFromHash('#view=project:7'), { id: 7, tab: '' });
  assert.deepEqual(tabFromHash('#view=project:7:brief'), { id: 7, tab: 'plan' });
  for (const bad of ['#project/0/build', '#project/x/build', '#project/12/build/more', '#c=abc', '', '#project/', '#project/1234567890/plan']) assert.equal(tabFromHash(bad), null, bad);
  assert.equal(tabLink(12, 'ship'), '/#project/12/ship');
  assert.equal(tabLink(12, 'home'), '/#project/12/overview');
  assert.equal(tabLink(12, 'x'), '/#project/12');
  assert.deepEqual(tabFromHash(tabLink(5, 'write').slice(1)), { id: 5, tab: 'write' }, 'a link the page hands out opens again');
});

test('T209e main action: the next card to build and the next section to write', () => {
  assert.equal(nextCard(null), null);
  assert.equal(nextCard({ cards: [], runs: [] }), null);
  const data = { cards: [{ id: 1, title: 'Login' }, { id: 2, title: 'Cart' }], runs: [{ taskId: 1, state: 'building' }, { taskId: 2, state: 'merged' }] };
  assert.equal(nextCard(data)?.id, 2, 'a card being built is skipped; a merged run does not block');
  assert.equal(nextCard({ cards: [{ id: 1 }], runs: [{ taskId: 1, state: 'review' }] }), null);
  assert.equal(nextSection(null), null);
  const doc = { sections: [{ id: 1, stage: 'final' }, { id: 2, stage: 'draft' }, { id: 3, stage: 'outline' }] };
  assert.equal(nextSection(doc)?.id, 3, 'an outline first');
  assert.equal(nextSection({ sections: [{ id: 1, stage: 'final' }, { id: 2, stage: 'review' }] })?.id, 2);
  assert.equal(nextSection({ sections: [{ id: 1, stage: 'final' }] }), null);
});

test('T209e her links: the same tabs on both sides, a tab from plain words, the project_home link action', async () => {
  assert.deepEqual([...PROJECT_TABS], PAGE_TABS, 'src/project-page.ts and web/project-tabs-core.js agree');
  for (const tab of PROJECT_TABS) assert.ok(PROJECT_TAB_HOLDS[tab].length > 10, tab);
  assert.equal(projectPageLink(12, 'build'), '/#project/12/build');
  assert.equal(projectPageLink(12), '/#project/12');
  assert.equal(projectPageLink(12, 'evil"/><x'), '/#project/12');
  assert.ok(isProjectTab('people') && !isProjectTab('home') && !isProjectTab(3));
  assert.equal(tabFor('where is the budget'), 'overview');
  assert.equal(tabFor('add a secret'), 'build');
  assert.equal(tabFor('share it with Alex'), 'people');
  assert.equal(tabFor('set up a deploy'), 'ship');
  assert.equal(tabFor('the readers of my report'), 'write');
  assert.equal(tabFor('the brief'), 'plan');
  assert.equal(tabFor('banana'), undefined);
  assert.match(projectLinkText(4, 'Shop', 'ship', ''), /^Shop's ship tab: \/#project\/4\/ship\. It holds: code only: CI/);
  assert.match(projectLinkText(4, 'Shop', '', 'budget'), /\/#project\/4\/overview/);
  assert.match(projectLinkText(4, 'Shop', '', ''), /^Shop's page: \/#project\/4 \(it opens on the tab used last\)\. Tabs: overview \(/);
  assert.match(projectLinkText(4, 'Shop', 'write', ''), /Only document projects have Write/);
  // The tool: action link, by tab or by what the owner looks for (a fake planner, no model).
  const projects = [{ id: 4, name: 'Shop', builtin: false, workspace: 'shop', updatedAt: '2026-12-01' }];
  const app = { planner: { projects: () => projects }, store: { getConversation: () => undefined } } as unknown as AppContext;
  const home = createProjectHomeTools(() => app).find((x) => x.spec.name === 'project_home')!;
  const props = (home.spec.parameters as { properties: Record<string, { enum?: string[] }> }).properties;
  assert.deepEqual(props.action.enum, ['show', 'set_next', 'list', 'link']);
  assert.deepEqual(props.tab.enum, [...PROJECT_TABS]);
  const ctx = { signal: new AbortController().signal } as ToolContext;
  assert.match(String(await home.run({ action: 'link', project: 'Shop', about: 'secrets' }, ctx)), /Shop's build tab: \/#project\/4\/build/);
  assert.match(String(await home.run({ action: 'link', project: '4', tab: 'people' }, ctx)), /\/#project\/4\/people/);
  assert.equal(home.summarize?.({ action: 'link' }), 'project page link');
  await assert.rejects(Promise.resolve().then(() => home.run({ action: 'link', project: 'Nope' }, ctx)), /No project called "Nope"/);
  // The secrets hint of the platform tools points at the Build tab.
  assert.match(src('src/platform/tools.ts'), /under Secrets on the project page's Build tab \(\$\{projectPageLink\(p\.id, 'build'\)\}\)/);
});

test('T209e page: one panel per home tab, each card in a fixed slot of its tab', () => {
  const html = src('web/index.html');
  const page = html.slice(html.indexOf('<dialog id="project-page">'), html.indexOf('<!-- Phase 52: a new project from a tested starter template -->'));
  // The tab bar in order, one button per tab.
  assert.deepEqual([...page.matchAll(/data-pp-tab="([a-z]+)"/g)].map((m) => m[1]), PAGE_TABS);
  const panel = (tab: string) => {
    const start = page.indexOf(`<div id="phm-tab-${tab}"`);
    assert.ok(start > 0, `panel ${tab}`);
    const next = page.indexOf('<div id="phm-tab-', start + 10);
    return page.slice(start, next > 0 ? next : page.indexOf('</section>\n      <!-- C13'));
  };
  const slots: Record<string, string[]> = {
    overview: ['pe-top', 'phm-next', 'phm-next-input', 'phm-brief-sum', 'phm-todos', 'phm-devlog', 'phm-time'],
    plan: ['pp-brief', 'phm-intent', 'phm-plan'],
    build: ['bl-root', 'phm-checks', 'phm-git', 'phm-platform'],
    write: ['phm-doc'],
    ship: ['phm-more', 'phm-platform-ship', 'pe-site'],
    people: ['phm-asks', 'phm-asks-list', 'pe-more'],
  };
  assert.deepEqual(Object.keys(slots), HOME_TABS);
  for (const [tab, ids] of Object.entries(slots)) {
    const p = panel(tab);
    let at = -1;
    for (const id of ids) {
      const i = p.indexOf(`id="${id}"`);
      assert.ok(i > at, `${id} sits on ${tab}, in order`);
      at = i;
    }
  }
  assert.equal((page.match(/data-phm-tab="/g) ?? []).length, HOME_TABS.length);
  assert.doesNotMatch(page, /id="phm-now"/, 'Working now is folded into Right now');
  assert.doesNotMatch(page, /style=/, 'no inline style');
  // The header: kind, health, the main action, Share; every control has its tip.
  for (const id of ['pp-kind', 'pp-health', 'pp-main', 'pp-share', 'pp-main-status']) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /<button id="pp-main" type="button" class="small" hidden>Build next card<\/button>/);
  // Code-only and document-only panels, expert-only cards.
  assert.match(page, /<div id="phm-tab-build" class="phm-tab phm-code-tab"/);
  assert.match(page, /<div id="phm-tab-write" class="phm-tab phm-doc-tab"/);
  assert.match(page, /data-pp-tab="map" role="tab" id="pp-map-tab" data-expert/);
  // The stylesheet before refresh.css and settings3.css (they stay last); tokens only.
  const links = [...html.matchAll(/<link rel="stylesheet" href="\/([\w.-]+\.css)">/g)].map((m) => m[1]);
  assert.ok(links.indexOf('project-tabs.css') > -1 && links.indexOf('project-tabs.css') < links.indexOf('refresh.css'));
  assert.deepEqual(links.slice(-2), ['refresh.css', 'settings3.css']);
  assert.doesNotMatch(src('web/project-tabs.css'), /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, 'theme tokens, no colours');
});

test('T209e page: each tab draws its own cards once, links between cards open their tab first', () => {
  const home = src('web/project-home.js');
  const branch = (tab: string) => {
    const i = home.indexOf(tab === 'overview' ? "if (tab === 'overview') {" : `} else if (tab === '${tab}') {`);
    assert.ok(i > 0, tab);
    const rest = home.slice(i + 5);
    return rest.slice(0, rest.search(/\} else if \(tab === |\n {2}\}\n/));
  };
  assert.match(branch('overview'), /facts\(\);[\s\S]*ease\(\);[\s\S]*loadBriefSummary\(p\);[\s\S]*loadDevlog\(p\.id\);[\s\S]*loadTime\(p\.id\);/);
  assert.match(branch('plan'), /loadBrief\(\);[\s\S]*mountIntentPanels\(box, p\);[\s\S]*mountPlanning\(box, p\);/);
  assert.match(branch('build'), /facts\(\);[\s\S]*blMountBuildLoop\(p, ctx\);[\s\S]*platform\(\);/);
  assert.match(branch('write'), /mountDocPanel\(box, p\);/);
  assert.match(branch('ship'), /loadShipping\(p\);[\s\S]*platform\(\);[\s\S]*ease\(\);/);
  assert.match(branch('people'), /ease\(\);[\s\S]*loadAsks\(p\);/);
  assert.match(home, /if \(drawn\.tabs\.has\(tab\)\) return;/, 'a tab is drawn once per opening');
  assert.match(home, /if \(HOME_TABS\.includes\(e\.detail\)\) void loadProjectHome\(e\.detail\);/);
  assert.doesNotMatch(home, /renderNow|#phm-now/);
  // Links into cards switch to the right tab first.
  assert.match(src('web/build-loop.js'), /showProjectCard\('#phm-platform \.plf-toolchain', 'build'\)/);
  assert.match(src('web/intent.js'), /await ctx\.openProjectPage\?\.\(projectId, 'plan'\);/);
  assert.doesNotMatch(src('web/intent.js'), /pp-brief-tab/);
  // The modules keep their fixed slots: no card is removed or moved by its own module.
  const doc = src('web/doc-project.js');
  assert.doesNotMatch(doc.slice(doc.indexOf('export async function renderDocPanel'), doc.indexOf('async function startCard')), /box\.remove\(\)/);
  assert.match(src('web/project-ease.js'), /\(fn === siteCard && site \? site : grid\)\.append\(c\);/);
  assert.match(src('web/project-ease.js'), /new CustomEvent\('pe-health'/);
  assert.match(src('web/platform.js'), /renderBuilds\(ship, v, pid, reload\);[\s\S]*renderStores\(ship, v, pid\);/);
  // web/app.js: the deep link, the tab passed through, a prefixed import (no name clash in the big module).
  const app = src('web/app.js');
  assert.match(app, /^import \{ tabFromHash as projectTabFromHash \} from '\.\/project-tabs-core\.js';$/m);
  assert.match(app, /async function openProjectPage\(id, tab\) \{/);
  assert.match(app, /openProjectPage: \(id, tab\) => openProjectPage\(id, tab\),/);
  assert.match(app, /const pt = \/\^#project\\\/\/\.test\(location\.hash\) \? projectTabFromHash\(location\.hash\) : null;/);
  // New web files: text only, no inline styles, no em-dashes.
  for (const f of ['web/project-tabs.js', 'web/project-tabs-core.js', 'web/project-tabs.css', 'docs/PROJECT_PAGE.md']) {
    const s = src(f);
    assert.doesNotMatch(s, /innerHTML|insertAdjacentHTML/, `${f}: text only`);
    assert.doesNotMatch(s, /\.style\.|setAttribute\('style'/, `${f}: no inline style`);
    assert.doesNotMatch(s, /—/, `${f}: no em-dashes`);
  }
});
