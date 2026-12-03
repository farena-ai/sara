// T209 E (owner, 2026-12-03): links into a project's page at one tab (docs/PROJECT_PAGE.md). The page
// (web/project-tabs.js) opens /#project/<id>/<tab>; the same tab list is in web/project-tabs-core.js
// (test/t209e-project.test.ts keeps them equal). Her tools hand these links out.

/** The tabs of the project page, in the order of its tab bar. */
export const PROJECT_TABS = ['overview', 'plan', 'build', 'write', 'ship', 'people', 'chats', 'map', 'workspace'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

/** What each tab holds, for her answers ("where do I set the budget?"). */
export const PROJECT_TAB_HOLDS: Record<ProjectTab, string> = {
  overview: 'health, what she is doing right now, budget, the brief in short, next step, open to-dos, dev log, time this week',
  plan: 'the brief, Shape it, check-in, questions and assumptions, the plan, done means, options, references, stack advisor',
  build: 'build cards (and the three roles), live preview, tests, crash to fix, quality, what changed, checks, branches and commits, toolchain, design system, data and API, secrets, import',
  write: 'documents only: the document and its sections, readers and style, sources, Read it as, versions and changes, check and export',
  ship: 'code only: CI, dependencies, release, deploy, uptime, builds and installers, app stores, the website',
  people: 'what waits on the owner here, share page and sign-off, feedback, weekly report',
  chats: 'the project\'s chats, to-dos, notes, shared with friends, previews, files and changes',
  map: 'the code map of the workspace',
  workspace: 'files, editor, terminal and task worktrees',
};

/** True for a tab name. */
export const isProjectTab = (v: unknown): v is ProjectTab => typeof v === 'string' && (PROJECT_TABS as readonly string[]).includes(v);

/** The link that opens project `id` at `tab` (or on the tab the owner used last there). */
export function projectPageLink(id: number, tab?: string): string {
  return `/#project/${Math.trunc(id)}${tab && isProjectTab(tab) ? `/${tab}` : ''}`;
}

/** The tab that holds a thing, by plain words (budget, secrets, share…), or undefined. */
export function tabFor(thing: string): ProjectTab | undefined {
  const v = thing.toLowerCase();
  const order: ProjectTab[] = ['write', 'people', 'ship', 'build', 'plan', 'overview', 'chats', 'map', 'workspace'];
  const words: Record<ProjectTab, RegExp> = {
    people: /\b(share|sharing|sign-?off|feedback|weekly report|report|waiting|asks?|phone approvals?)\b/,
    ship: /\b(ci|deploy|release|uptime|dependenc|packages?|installers?|app stores?|store|website|site|shipping)\b/,
    write: /\b(document|section|readers?|sources?|citations?|redlines?|versions?|exports?|read it as)\b/,
    build: /\b(build|preview|tests?|crash|quality|roles?|toolchain|design system|data|api|secrets?|import|checks?|commits?|branch)/,
    plan: /\b(brief|shape|plan|milestones?|done means|options|references?|stack|risks?|questions?|assumptions?|check-?in)\b/,
    overview: /\b(health|budget|right now|next step|to-?dos?|dev ?log|time)\b/,
    chats: /\b(chats?|conversations?|notes?|files?)\b/,
    map: /\b(map|code map)\b/,
    workspace: /\b(workspace|editor|terminal|worktrees?)\b/,
  };
  return order.find((t) => words[t].test(v));
}
