// T209 E (owner, 2026-12-03): the rules of the project page's tabs, kept free of the browser so the
// tests can call them (web/project-tabs.js draws the page). docs/PROJECT_PAGE.md.
//   Overview  health, right now, the brief in short, next step, to-dos, dev log, time, budget
//   Plan      the brief, Shape it and the intent panels, the plan, done means, options, references, stack
//   Build     the build loop (cards, roles, previews, tests, quality), checks, git, toolchain, platforms
//   Write     (documents) the document, its readers, sources, versions, Read it as, exports
//   Ship      shipping code (CI, deps, release, deploy, uptime), builds and installers, app stores, website
//   People    share page, sign-off, feedback, weekly report, what waits on you (phone approvals)
//   Chats     the project's chats, to-dos, notes, files and changes (the page's first view before T209)
//   Map, Workspace   code only, with a workspace
// The same list is in src/project-page.ts (her links into the page); test/t209e-project.test.ts keeps them equal.

/** The tabs drawn inside #pp-home (one panel each). */
export const HOME_TABS = ['overview', 'plan', 'build', 'write', 'ship', 'people'];
/** Every tab of the page, in the order of the tab bar. */
export const PAGE_TABS = [...HOME_TABS, 'chats', 'map', 'workspace'];
/** Old names still found in links and in remembered choices. */
const ALIASES = { home: 'overview', glance: 'overview', brief: 'plan', files: 'chats', conversations: 'chats', document: 'write', share: 'people', feedback: 'people', shipping: 'ship' };
/** Kinds of the brief that are written, not built (src/project-brief.ts BRIEF_KINDS). */
const WRITTEN = new Set(['document', 'creative']);

/** A tab name from a link or a stored choice, or '' when it is not a tab. */
export function normTab(name) {
  const v = String(name ?? '').trim().toLowerCase();
  if (PAGE_TABS.includes(v)) return v;
  return ALIASES[v] ?? '';
}

/**
 * 'doc' for a project that is written (the brief says document or creative work, or it has no kind and no
 * workspace), else 'code'. The same rule as the plan's document starters (web/project-plan.js).
 */
export function projectKind(briefKind, hasWorkspace) {
  const k = String(briefKind ?? '');
  if (WRITTEN.has(k)) return 'doc';
  if (!k && !hasWorkspace) return 'doc';
  return 'code';
}

/**
 * The tabs a project shows. `owner`: the owner's own project (not a chat app's project, a household member
 * or the demo); only those have the home tabs. Map needs a workspace; Workspace also needs the owner.
 */
export function tabsFor({ kind = 'code', owner = true, workspace = false, member = false } = {}) {
  const out = [];
  if (owner) {
    out.push('overview', 'plan');
    if (kind === 'doc') out.push('write');
    else out.push('build', 'ship');
    out.push('people');
  }
  out.push('chats');
  if (workspace) out.push('map');
  if (workspace && !member && owner) out.push('workspace');
  return out;
}

/** The tab to open: the asked one, else the one remembered for this project, else the first. */
export function pickTab(shown, ...wants) {
  for (const w of wants) {
    const n = normTab(w);
    if (n && shown.includes(n)) return n;
  }
  return shown[0] ?? 'chats';
}

/** True when the tab is one of the panels inside #pp-home. */
export const isHomeTab = (name) => HOME_TABS.includes(name);

/**
 * A link that opens a project's page at a tab: `#project/<id>/<tab>`, `#project/<id>`, or the older
 * `#view=project:<id>` with an optional `:<tab>`. Returns { id, tab } or null.
 */
export function tabFromHash(hash) {
  const h = String(hash ?? '');
  const a = /^#project\/(\d{1,9})(?:\/([a-z-]{1,20}))?\/?$/i.exec(h);
  const b = a ? null : /[#&]view=project:(\d{1,9})(?::([a-z-]{1,20}))?(?:&|$)/i.exec(h);
  const m = a ?? b;
  if (!m) return null;
  const id = Number(m[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { id, tab: normTab(m[2]) };
}

/** The link for a project's tab (what the page and her tools hand out). */
export function tabLink(id, tab) {
  const n = normTab(tab);
  return `/#project/${Number(id)}${n ? `/${n}` : ''}`;
}

/** The key under which the last tab of a project is remembered on this device. */
export const rememberKey = (id) => `sara.projectTab.${Number(id)}`;

/** The header's main action for a project of this kind. */
export function mainAction(kind) {
  return kind === 'doc' ? { key: 'write-next', tab: 'write' } : { key: 'build-next', tab: 'build' };
}

/** The next board card to build: the first open card that no build is working on (build-loop data). */
export function nextCard(data) {
  if (!data?.cards?.length) return null;
  const busy = new Set((data.runs ?? []).filter((r) => ['building', 'checking', 'review'].includes(r.state)).map((r) => r.taskId));
  return data.cards.find((c) => !busy.has(c.id)) ?? null;
}

/** The next section to write: the first one still an outline, else the first not final (doc-projects data). */
export function nextSection(doc) {
  const list = doc?.sections ?? [];
  return list.find((s) => s.stage === 'outline') ?? list.find((s) => s.stage !== 'final') ?? null;
}
