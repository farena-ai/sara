// T207 (owner, 2026-12-02): her tools for the project home (item 1), the daily dev log (item 2) and
// starting from one of the owner's own projects (item 10). Owner only (main.ts leaves them out for
// household members and the demo). All read his own records; set_next writes only the project's next
// step, and project_from_mine writes only a new workspace folder of hers.
import type { AppContext } from '../chat.ts';
import { devLog, devLogText } from '../dev-log.ts';
import { codingProjects, projectById, projectHome, projectHomeText, setNextStep } from '../project-home.ts';
import { copyFromProject, copyText } from '../project-copy.ts';
import { isProjectTab, PROJECT_TAB_HOLDS, PROJECT_TABS, projectPageLink, tabFor } from '../project-page.ts';
import { str, ToolError, type Tool } from './types.ts';

export const PROJECT_HOME_TOOLS = ['project_home', 'dev_log', 'project_from_mine'] as const;

/** The project a name, an id or this chat points at (a coding project with a workspace first). */
export function findProject(app: AppContext, raw: unknown, conversationId?: string) {
  const v = String(raw ?? '').trim();
  const all = app.planner?.projects() ?? [];
  if (v) {
    const byId = /^#?\d+$/.test(v) ? projectById(app, Number(v.replace('#', ''))) : undefined;
    const byName = all.find((p) => !p.builtin && p.name.toLowerCase() === v.toLowerCase()) ?? all.find((p) => !p.builtin && p.workspace?.toLowerCase() === v.toLowerCase());
    const p = byId ?? byName;
    if (!p) throw new ToolError(`No project called "${v}". Coding projects: ${codingProjects(app).map((x) => x.name).join(', ') || 'none'}.`);
    return p;
  }
  const conv = conversationId ? app.store.getConversation(conversationId) : undefined;
  const here = conv?.projectId ? projectById(app, conv.projectId) : undefined;
  if (here) return here;
  const ws = conv?.workspace ? codingProjects(app).find((p) => p.workspace === conv.workspace) : undefined;
  if (ws) return ws;
  throw new ToolError(`Which project? Coding projects: ${codingProjects(app).map((x) => x.name).join(', ') || 'none (a project needs a workspace)'}.`);
}

/** T209 E: the link to a project's page at a tab (asked by name, or found from what the owner looks for). */
export function projectLinkText(id: number, name: string, tab: unknown, about: unknown): string {
  const asked = String(tab ?? '').trim().toLowerCase();
  const found = isProjectTab(asked) ? asked : tabFor(String(about ?? ''));
  if (!found) return `${name}'s page: ${projectPageLink(id)} (it opens on the tab used last). Tabs: ${PROJECT_TABS.map((x) => `${x} (${PROJECT_TAB_HOLDS[x]})`).join('; ')}.`;
  const note = found === 'write' ? ' Only document projects have Write; others open on Overview.' : found === 'build' || found === 'ship' ? ' Document projects have Write instead and open on Overview.' : '';
  return `${name}'s ${found} tab: ${projectPageLink(id, found)}. It holds: ${PROJECT_TAB_HOLDS[found]}.${note}`;
}

export function createProjectHomeTools(app: () => AppContext): Tool[] {
  const home: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_home',
      description: 'A coding project\'s home: status, open to-dos (its board cards), latest checks and tests, branches and recent commits, what is running, and the next step. Actions: show (default), set_next (store your suggested next step; the owner sees and can edit it), list (the coding projects), link (a link that opens a project\'s page at a tab: overview, plan, build, write, ship, people, chats, map, workspace; give tab, or about = what the owner looks for, like "budget" or "secrets"). Project: a name or id; default the project of this chat.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['show', 'set_next', 'list', 'link'] },
          project: { type: 'string', description: 'Project name or id (default: this chat\'s project)' },
          next: { type: 'string', description: 'set_next: the one next step, in a short sentence (empty clears it)' },
          tab: { type: 'string', enum: [...PROJECT_TABS], description: 'link: the tab to open' },
          about: { type: 'string', description: 'link: what the owner wants to find on the page (budget, secrets, share, deploy...), when no tab is given' },
        },
        additionalProperties: false,
      },
    },
    isAvailable: () => codingProjects(app()).length > 0,
    summarize: (a) => (a.action === 'set_next' ? `next step: ${String(a.next ?? '').slice(0, 80)}` : a.action === 'link' ? 'project page link' : 'project home'),
    async run(args, ctx) {
      const a = app();
      const action = String(args.action ?? 'show');
      if (action === 'list') {
        const list = codingProjects(a);
        return list.length ? `Coding projects:\n${list.map((p) => `- #${p.id} ${JSON.stringify(p.name)} (workspace ${p.workspace})`).join('\n')}` : 'There are no coding projects yet (a project needs a workspace).';
      }
      const p = findProject(a, args.project, ctx.conversationId);
      if (action === 'link') return projectLinkText(p.id, p.name, args.tab, args.about);
      if (action === 'set_next') {
        const n = setNextStep(a, p.id, str(args, 'next', false), 'sara');
        return n ? `Saved the next step of ${p.name}: ${JSON.stringify(n.text)}. The owner sees it on the project home and can change it.` : `Cleared the next step of ${p.name}.`;
      }
      return projectHomeText(await projectHome(a, p.id), a.now());
    },
  };
  const log: Tool = {
    defaultPermission: 'auto',
    interruptible: true,
    changes: false,
    spec: {
      name: 'dev_log',
      description: 'The daily dev log (stand-up) of the owner\'s coding projects: yesterday\'s commits, finished jobs, test runs and board moves, next for today, and what is blocked. Use it for "standup", "what did we do yesterday", "what\'s next on my projects". Project: one project (name or id) or leave out for all.',
      parameters: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'One project (name or id); leave out for all coding projects' },
          day: { type: 'string', description: 'The day to look back on, YYYY-MM-DD (default yesterday)' },
        },
        additionalProperties: false,
      },
    },
    isAvailable: () => codingProjects(app()).length > 0,
    summarize: () => 'dev log',
    async run(args) {
      const a = app();
      const p = args.project ? findProject(a, args.project) : undefined;
      return devLogText(await devLog(a, { ...(p ? { projectId: p.id } : {}), ...(args.day ? { day: String(args.day) } : {}), words: false }));
    },
  };
  const copy: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_from_mine',
      description: 'Start a new project from one of the owner\'s own projects: its files are copied into a new workspace (without .git, dependencies, build output, .env and other secrets, big binaries), the package name is renamed, and a project with a coding chat is made. Use when he says "start a new one like <project>" or "use <project> as a template".',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'The project (name) or workspace to copy' },
          name: { type: 'string', description: 'The new workspace name, e.g. "shop-v2" (letters, digits, . - _)' },
        },
        required: ['from', 'name'],
        additionalProperties: false,
      },
    },
    summarize: (a) => `new project "${String(a.name ?? '')}" from "${String(a.from ?? '')}"`,
    async run(args) {
      const a = app();
      const from = str(args, 'from');
      const p = (a.planner?.projects() ?? []).find((x) => !x.builtin && x.workspace && (x.name.toLowerCase() === from.toLowerCase() || x.workspace.toLowerCase() === from.toLowerCase()));
      const ws = p?.workspace ?? from;
      try {
        return copyText(copyFromProject(a, { from: ws, to: str(args, 'name') }), ws);
      } catch (err) {
        throw new ToolError((err as Error).message);
      }
    },
  };
  return [home, log, copy];
}
