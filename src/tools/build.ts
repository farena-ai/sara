// T208 group C: her tools for the build loop (src/build/). Owner only (main.ts leaves them out for
// household members and the demo). Each is about the chat's own project unless one is named.
// - build_card: build a card in its own worktree (asks first), see builds, stop one. Merging stays the
//   owner's OK on the project page.
// - done_means_tests: write tests for the brief's done-means items (asks first), or show the coverage.
// - quality_pass: accessibility, speed and phone-layout checks of a preview (her testing browser, no web).
// - explain_change: her recent commits, edits and restore points, and what one of them changed and why.
// - project_preview: which previews the project has (web, Expo, Android, desktop, documents) and an
//   Android emulator screenshot through adb.
import type { AppContext } from '../chat.ts';
import { buildLine, buildRuns, startBuild, stopBuild } from '../build/card-loop.ts';
import { coverage, testsFromDoneMeans } from '../build/done-tests.ts';
import { changeList, explainChange } from '../build/explain.ts';
import { androidShot, previewOptions } from '../build/preview-kinds.ts';
import { runQualityPass } from '../build/quality-pass.ts';
import { BuildError, buildMode } from '../build/store.ts';
import { briefProject } from './project-brief.ts';
import { ToolError, type Tool } from './types.ts';

export const BUILD_TOOLS = ['build_card', 'done_means_tests', 'quality_pass', 'explain_change', 'project_preview'] as const;

const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BuildError) throw new ToolError(err.message);
    throw err;
  }
};
const projectArg = { type: 'string', description: "Project name or id (default: this chat's project)" };

export function createBuildTools(getApp: () => AppContext): Tool[] {
  const card: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'start',
    spec: {
      name: 'build_card',
      description: "Build one card of the project's board in its own git worktree: you work it in a new chat (its done means included), the project's checks run, its preview is linked and the card waits in Review for the owner's OK (he merges it on the project page). Actions: start (card: its id or exact title; roles: true for architect, builder, reviewer; crew: true for a planner, coder, tester and reviewer each in its own worktree, the reviewer merging), list (the project's builds with their red-to-green check history), stop (build: its id).",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['start', 'list', 'stop'] }, card: { type: 'string' }, build: { type: 'number' }, roles: { type: 'boolean' }, crew: { type: 'boolean' }, project: projectArg }, required: ['action'] },
    },
    summarize: (a) => (a.action === 'start' ? `Build card ${String(a.card ?? '')} in its own worktree` : a.action === 'stop' ? `Stop build #${String(a.build ?? '')}` : 'List builds'),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      if (a.action === 'list') {
        const runs = buildRuns(app, p.id, 10);
        return runs.length ? runs.map(buildLine).join('\n') : `No builds in ${p.name} yet (cards are built ${buildMode(app, p.id) === 'roles' ? 'with three roles' : buildMode(app, p.id) === 'crew' ? 'by a crew of four' : 'by you alone'}).`;
      }
      if (a.action === 'stop') return buildLine(await wrap(() => stopBuild(app, Number(a.build))));
      if (a.action !== 'start') throw new ToolError('action must be start, list or stop.');
      const ref = String(a.card ?? '').trim().replace(/^#/, '');
      const tasks = app.planner?.tasks({ projectId: p.id }) ?? [];
      const t = /^\d+$/.test(ref) ? tasks.find((x) => x.id === Number(ref)) : tasks.find((x) => x.title.toLowerCase() === ref.toLowerCase());
      if (!t) throw new ToolError(`No card "${ref}" in ${p.name}. Cards: ${tasks.filter((x) => x.status !== 'done').slice(0, 15).map((x) => `#${x.id} ${x.title}`).join('; ') || 'none'}.`);
      const run = await wrap(() => startBuild(app, p.id, t.id, a.crew === true ? { mode: 'crew' } : a.roles === undefined ? {} : { mode: a.roles ? 'roles' : 'solo' }));
      return `${buildLine(run)}. It runs in its own chat; the card moves by itself and waits in Review for the owner's OK.`;
    },
  };
  const tests: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'write',
    spec: {
      name: 'done_means_tests',
      description: "Tests from the brief's \"done means\" items: write (a new chat writes one test per item in the project's own test framework, marked with the item id, then links and runs them; ids: which items, default every item without a test), or coverage (each item with its test and whether it passes).",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['write', 'coverage'] }, ids: { type: 'array', items: { type: 'string' } }, project: projectArg }, required: ['action'] },
    },
    summarize: (a) => (a.action === 'write' ? 'Write tests for the done-means items' : 'Done-means test coverage'),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      if (a.action === 'write') {
        const ids = Array.isArray(a.ids) ? a.ids.map(String) : [];
        const r = await wrap(() => testsFromDoneMeans(app, p.id, ids));
        r.done.catch(() => undefined);
        return `Started writing tests for ${r.items.join(', ')} in a new chat (${r.conversationId}). They are linked and run when that chat's work ends.`;
      }
      const c = await wrap(() => coverage(app, p.id));
      if (!c.total) return `${p.name} has no done-means items yet.`;
      return [`${c.covered} of ${c.total} done-means items have a test, ${c.passing} pass${c.framework ? ` (${c.framework.name}: ${c.framework.command})` : ''}.`, ...c.rows.map((r) => `${r.id} ${r.text}: ${r.test ? `${r.test} (${r.state})` : 'no test'}`)].join('\n');
    },
  };
  const quality: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'quality_pass',
      description: 'Check a preview of the project (its /preview/… link) for accessibility, speed and the phone layout, all on this computer. Returns the findings; the owner sees them on the project page with Fix this.',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'The preview link (/preview/<token>/…)' }, project: projectArg }, required: ['url'] },
    },
    summarize: () => 'Quality pass on the preview',
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      const r = await wrap(() => runQualityPass(app, p.id, String(a.url ?? '')));
      if (!r.findings.length) return 'No problems found (accessibility, speed, phone layout).';
      return r.findings.map((f) => `[${f.area}, ${f.severity}] ${f.text}${f.selector ? ` (${f.selector})` : ''}`).join('\n');
    },
  };
  const explain: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'explain_change',
      description: "What changed in the project and why: list (recent commits c:<sha>, your edits e:<id> and restore points s:<id>), or explain (ref: one of those) for a plain summary from the diff and what was said. Undo is the owner's button on the project page.",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'explain'] }, ref: { type: 'string' }, project: projectArg }, required: ['action'] },
    },
    summarize: (a) => (a.action === 'explain' ? `Explain change ${String(a.ref ?? '')}` : 'Recent changes'),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      if (a.action === 'explain') {
        const e = await wrap(() => explainChange(app, p.id, String(a.ref ?? '')));
        return [`${e.title} (${e.at})`, e.summary, e.files.length ? `Files: ${e.files.slice(0, 20).join(', ')}` : ''].filter(Boolean).join('\n');
      }
      const l = await wrap(() => changeList(app, p.id));
      const line = (x: { ref: string; at: string; title: string }) => `${x.ref} ${x.at.slice(0, 16)} ${x.title}`;
      return [`Commits:`, ...l.commits.map(line), `Edits:`, ...l.edits.map(line), `Restore points:`, ...l.checkpoints.map(line)].join('\n');
    },
  };
  const preview: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'project_preview',
      description: "The project's preview kinds and whether each can be shown now: web (running previews), Expo (the Expo Go link), Android (adb), desktop, documents. android_screenshot: a picture of the connected Android emulator or phone.",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['options', 'android_screenshot'] }, project: projectArg }, required: ['action'] },
    },
    summarize: (a) => (a.action === 'android_screenshot' ? 'Screenshot of the Android emulator' : 'Preview options'),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      if (a.action === 'android_screenshot') {
        const shot = await wrap(() => androidShot(app, p.id));
        ctx.attachImage?.(shot.uploadId);
        ctx.showModel?.(shot.uploadId);
        return `Took a screenshot of ${shot.device}.`;
      }
      const list = await wrap(() => previewOptions(app, p.id));
      return list.map((o) => `${o.kind}: ${o.ready ? 'ready' : 'not ready'}${o.message ? ` (${o.message})` : ''}${o.previews?.length ? ` ${o.previews.map((x) => x.url).join(', ')}` : ''}${o.expo ? ` ${o.expo.url}` : ''}${o.docs?.length ? ` ${o.docs.map((d) => d.title).join(', ')}` : ''}`).join('\n');
    },
  };
  return [card, tests, quality, explain, preview];
}
