// T208 D: her tools for platforms and foundations (items 22 to 28, 40, 41). Owner only (main.ts leaves
// them out for household members and the demo; every call checks again). Installs, builds, imports and
// the mock API run through the chat's approval card ('ask'); the rest only read or write project files
// and settings. Secret values never pass through a tool: she sees names, the owner types values.
import { readFileSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { getBrief } from '../project-brief.ts';
import { PrereqRefused } from '../prereqs/service.ts';
import { prereqService } from '../routes/prereqs.ts';
import { ToolError, type Tool } from '../tools/types.ts';
import { build, buildsText, recipe, recipes, recipeTemplates, removeRecipe, saveRecipe, signingSteps, startBuild, TARGETS } from './builds.ts';
import { findProject, needWorkspace, PlatformError, workspaceOf } from './common.ts';
import { apiFromModel, dataText, getApi, getModel, mermaidEr, runMockApi, saveApi, saveModel, tablesFromBrief, writeMigration, writeMockApi } from './data-api.ts';
import { designFromReferences, designOrDefault, designText, designFilesWritten, saveDesign, writeDesignFiles, COLOR_KEYS } from './design.ts';
import { importProject, tourOf, tourText } from './import.ts';
import { docsAuto, docsText, refreshDocs, setDocsAuto, writeApiMarkdown, type ApiDocs } from './apidocs.ts';
import { healthText, startHealth } from './health.ts';
import { getConfig } from './db.ts';
import { listSecrets, SecretError, writeEnvExample } from './secrets.ts';
import { projectStacks } from './stack.ts';
import { draftListing, privacyToBrief, saveListing, SHOT_SIZES, shotDeps, storeScreenshots, storeText, type ShotSize } from './store-helper.ts';
import { checkMac, installDevtools, toolchainStatus, toolchainText } from './toolchain.ts';
import { tauriMobile } from '../langs/mobile.ts';
import { isProgramId } from '../prereqs/catalog.ts';
import { projectPageLink } from '../project-page.ts';

export const PLATFORM_TOOLS = ['build_recipes', 'build_run', 'data_model', 'design_system', 'mock_api', 'mock_api_run', 'project_api_docs', 'project_import', 'project_secrets', 'store_helper', 'toolchain_check', 'toolchain_install'] as const;

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

const PROJECT = { type: 'string', description: "Project name or id (default: this chat's project)" } as const;

function owner(app: AppContext): void {
  if (app.member || app.demo || app.offRecord) throw new ToolError('Only the owner of this server can use this.');
}

async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PlatformError || err instanceof SecretError || err instanceof PrereqRefused) throw new ToolError(err.message);
    throw err;
  }
}

const asObject = (v: unknown, what: string): Record<string, unknown> => {
  if (v === undefined || v === null) return {};
  if (typeof v === 'string') {
    try {
      return asObject(JSON.parse(v), what);
    } catch {
      throw new ToolError(`"${what}" must be an object.`);
    }
  }
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError(`"${what}" must be an object.`);
  return v as Record<string, unknown>;
};

const projectLink = (id: number): string => `/#view=project:${id}`;

export function createPlatformTools(getApp: () => AppContext): Tool[] {
  const ctxProject = (args: Record<string, unknown>, conv?: string) => {
    const app = getApp();
    owner(app);
    try {
      return { app, p: findProject(app, args.project, conv) };
    } catch (err) {
      if (err instanceof PlatformError) throw new ToolError(err.message);
      throw err;
    }
  };

  const toolchainCheck: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'toolchain_check',
      description: 'The toolchain doctor: which programs the project needs to build (from its files and brief), which are on this computer, and what is missing. mac: true also checks the Mac build server over SSH (Xcode, CocoaPods, notarytool, how many signing identities; never their names). Install what is missing with toolchain_install.',
      parameters: { type: 'object', properties: { project: PROJECT, mac: { type: 'boolean', description: 'Also check the Mac build server (SSH)' } }, additionalProperties: false },
    },
    summarize: (a) => (a.mac ? 'toolchain + Mac check' : 'toolchain check'),
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      if (args.mac === true) await wrap(() => checkMac(app));
      return toolchainText(await wrap(() => toolchainStatus(app, p.id)), p.name);
    },
  };

  const toolchainInstall: Tool = {
    defaultPermission: 'ask',
    runsCommands: true,
    changes: true,
    spec: {
      name: 'toolchain_install',
      description: "Installs one missing program of the toolchain on this computer (winget on Windows, Homebrew on a Mac, the package manager on Linux), after the owner allows it. program: the id toolchain_check shows (node, python, git, dotnet, rust, jdk, go, androidstudio, ...), or devtools for the whole developer tools step of this server (.NET SDK, Rust, the Tauri build packages; on a Linux server the root updater installs them in the background). Programs with a manual install come back as the steps for the owner. Never asks for or types a password.",
      parameters: { type: 'object', properties: { program: { type: 'string' } }, required: ['program'], additionalProperties: false },
    },
    summarize: (a) => `install ${str(a.program)}`,
    async run(args) {
      const app = getApp();
      owner(app);
      const id = str(args.program).trim().toLowerCase();
      // T209: the whole developer tools step (the owner allowed this tool's card).
      if (id === 'devtools' || id === 'developer-tools') return await wrap(() => installDevtools(app, 'her'));
      if (!isProgramId(id)) throw new ToolError(`Unknown program "${id}". Use an id from toolchain_check.`);
      const svc = prereqService(app);
      const card = await wrap(() => svc.propose(id, 'her'));
      if (!('id' in card)) return `${card.name} is installed by hand${card.manual ? ` (${card.manual.url}): ${card.manual.lines.join(' ')}` : ''}. Tell the owner the steps.`;
      const job = await wrap(() => svc.approve(card.id, 'her'));
      const end = await svc.settled(job.id);
      if (!end) return `Started installing ${card.name}.`;
      return end.state === 'ok' ? `${card.name} is installed${end.version ? ` (${end.version})` : ''}.` : `Installing ${card.name} ended: ${end.state}. Last lines:\n${end.lines.slice(-8).join('\n')}`;
    },
  };

  const buildRecipes: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'build_recipes',
      description: `Build and installer recipes of a project (item 23 and 41). Actions: list (default: recipes and latest builds), templates (recipes that fit its stack: Windows, Mac over SSH, Linux, Android, iOS, MSIX/MSI, DMG, AppImage/deb), add, update, remove, signing (what needs the owner's identity for a recipe). A recipe: name, kind build|installer, target ${TARGETS.join('|')}, place local|ssh, server (SSH server name, for ssh), remoteDir, commands (lines), artifacts (result file patterns like dist/*.exe). Signing passwords and certificates stay with the owner: recipes read them from the environment (project secrets) or the Mac's keychain.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'templates', 'add', 'update', 'remove', 'signing'] },
          project: PROJECT,
          id: { type: 'number', description: 'update/remove/signing: the recipe id' },
          recipe: { type: 'object', description: 'add/update: the fields (update: only those that change)' },
          template: { type: 'string', description: 'add: a template key from templates (the recipe fields override it)' },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `recipes: ${str(a.action) || 'list'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'list';
      const facts = () => projectStacks(workspaceOf(app, p), { kind: getBrief(app, p.id).kind ?? '', stack: { choice: getBrief(app, p.id).stack.choice ?? '' } });
      if (action === 'list') return buildsText(app, p.id);
      if (action === 'templates') {
        const ts = recipeTemplates(facts(), { tauriMobile: tauriMobile(app).ok });
        return ts.length ? ts.map((t) => `- ${t.key}: ${t.kind} “${t.name}” for ${t.target} (${t.place}): ${t.commands.join(' && ')} → ${t.artifacts.join(', ')}`).join('\n') : 'No template fits this project yet. Add a recipe with your own commands.';
      }
      if (action === 'signing') {
        if (!args.id) throw new ToolError('Give the recipe id.');
        const r = await wrap(() => recipe(app, p.id, Number(args.id)));
        return `What needs the owner for “${r.name}”:\n${signingSteps(r).map((s) => `- ${s}`).join('\n') || '- nothing to sign'}`;
      }
      if (action === 'remove') {
        if (!args.id) throw new ToolError('Give the recipe id.');
        return (await wrap(() => removeRecipe(app, p.id, Number(args.id)))) ? `Removed recipe #${String(args.id)}.` : 'No such recipe.';
      }
      const body = asObject(args.recipe, 'recipe');
      if (action === 'add') {
        const key = str(args.template);
        const t = key ? recipeTemplates(facts(), { tauriMobile: tauriMobile(app).ok }).find((x) => x.key === key) : undefined;
        if (key && !t) throw new ToolError(`No template "${key}" for this project.`);
        const r = await wrap(() => saveRecipe(app, p.id, { ...(t ?? {}), ...body }));
        return `Added recipe #${r.id} “${r.name}”. Run it with build_run.${r.place === 'ssh' ? ' It runs on the other computer after the owner allows it.' : ''}`;
      }
      if (action === 'update') {
        if (!args.id) throw new ToolError('Give the recipe id.');
        const cur = await wrap(() => recipe(app, p.id, Number(args.id)));
        const r = await wrap(() => saveRecipe(app, p.id, { ...cur, ...body }, cur.id));
        return `Saved recipe #${r.id} “${r.name}”.`;
      }
      throw new ToolError('action must be list, templates, add, update, remove or signing.');
    },
  };

  const buildRun: Tool = {
    defaultPermission: 'ask',
    runsCommands: true,
    changes: true,
    spec: {
      name: 'build_run',
      description: 'Runs a build or installer recipe as a background job (after the owner allows it), keeps its log and result files, and reports when it ends. A recipe on another computer copies the last commit there over SSH. wait: seconds to wait for the end (0 to 600, default 0: returns at once; the job reports when done). Or status: a build id to look at.',
      parameters: { type: 'object', properties: { project: PROJECT, recipe: { type: 'number' }, wait: { type: 'number' }, status: { type: 'number', description: 'A build id: its state instead of a new run' } }, additionalProperties: false },
    },
    summarize: (a) => (a.status ? `build #${String(a.status)}` : `run recipe #${String(a.recipe ?? '')}`),
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      if (args.status) {
        const b = build(app, Number(args.status));
        if (!b || b.projectId !== p.id) throw new ToolError('No such build.');
        return `Build #${b.id} ${b.title}: ${b.status}${b.artifacts.length ? `. Files: ${b.artifacts.map((a) => a.name).join(', ')}` : ''}\n${b.output.slice(-1500)}`;
      }
      if (!args.recipe) throw new ToolError(`Give the recipe id. ${recipes(app, p.id).map((r) => `#${r.id} ${r.name}`).join(', ') || 'There are none yet: add one with build_recipes.'}`);
      const { build: b, done } = await wrap(() => startBuild(app, p.id, Number(args.recipe)));
      const wait = Math.max(0, Math.min(600, Number(args.wait) || 0));
      if (!wait) return `Started build #${b.id} (${b.title}). It runs in the background; the result shows on the project page and you get its report.`;
      let timer: number | undefined;
      const fin = await Promise.race([done, new Promise<undefined>((r) => (timer = setTimeout(r, wait * 1000) as unknown as number))]);
      clearTimeout(timer);
      if (!fin) return `Build #${b.id} is still running after ${wait} s.`;
      return `Build #${fin.id}: ${fin.status}${fin.artifacts.length ? `. Files: ${fin.artifacts.map((a) => a.name).join(', ')}` : ''}\n${fin.output.slice(-1500)}`;
    },
  };

  const projectImport: Tool = {
    defaultPermission: 'ask',
    changes: true,
    spec: {
      name: 'project_import',
      description: 'Imports an existing project: a folder on this computer (mode copy, or link to work in place) or a git address such as any GitHub repository (cloned). Makes the project with its own coding chat, a code map, a guided tour of the folders, and a first brief whose guesses are unconfirmed assumptions for the owner to check. check true: in the same step also install what it needs, run its tests and write a health report (the owner allows this one card for all of it). action tour: show the tour of an imported project; action health: install, test and report the health of an imported project again.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['import', 'tour', 'health'] }, source: { type: 'string', description: 'Folder path or git address' }, mode: { type: 'string', enum: ['copy', 'link'] }, name: { type: 'string' }, check: { type: 'boolean', description: 'Also install, run the tests and report health (default true for a git address)' }, project: PROJECT }, additionalProperties: false },
    },
    summarize: (a) => (a.action === 'tour' ? 'project tour' : a.action === 'health' ? 'install what the project needs, run its tests and report its health' : `import ${str(a.source)}${a.check === true || (a.check !== false && /^(https:|git@|ssh:)/.test(str(a.source))) ? ', install what it needs, run its tests and report its health' : ''}`),
    async run(args, ctx) {
      if (args.action === 'tour') {
        const { app, p } = ctxProject(args, ctx.conversationId);
        const t = tourOf(app, p.id);
        return t ? tourText(t) : 'This project was not imported, so it has no tour. scan_project describes its code.';
      }
      if (args.action === 'health') {
        const { app, p } = ctxProject(args, ctx.conversationId);
        return healthText(await wrap(() => startHealth(app, p.id, { install: true })));
      }
      const app = getApp();
      owner(app);
      const r = await wrap(() => importProject(app, { source: args.source, mode: args.mode, name: args.name }));
      const head = `Imported as project #${r.projectId} (workspace ${r.workspace}). ${projectLink(r.projectId)}\n${tourText(r.tour)}\nGuesses added to the brief as unconfirmed assumptions:\n${r.assumptions.map((s) => `- ${s}`).join('\n') || '- none'}`;
      // T212 B (C20): the owner allowed this call's card, which named the install and tests too.
      const check = args.check === true || (args.check !== false && /^(https:|git@|ssh:)/.test(str(args.source)));
      if (!check) return head;
      const h = await wrap(() => startHealth(app, r.projectId, { install: true }));
      return `${head}\n\n${healthText(h)}`;
    },
  };

  const designSystem: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'design_system',
      description: `The project's design system (item 26): colors (${COLOR_KEYS.join(', ')}; hex like #3355ff), fonts {heading, body, mono}, type {base px, ratio 1.125 to 1.5}, space (base px), radius {small, medium, large} px, components [{name, notes}]. Actions: show (default), set (only what changes), from_references (colors and a picture from the brief's references), write (tokens.css, tokens.json, tokens.js and preview.html in design/ of the workspace, shared by web, mobile and desktop code). Use these tokens in the code you write.`,
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['show', 'set', 'from_references', 'write'] }, project: PROJECT, design: { type: 'object' } }, additionalProperties: false },
    },
    summarize: (a) => `design: ${str(a.action) || 'show'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'show';
      const dir = workspaceOf(app, p);
      if (action === 'set') {
        const d = await wrap(() => saveDesign(app, p.id, asObject(args.design, 'design'), 'manual'));
        return `Saved. ${designText(d, designFilesWritten(dir))}`;
      }
      if (action === 'from_references') {
        const r = await wrap(() => designFromReferences(app, p));
        return `Made from ${r.used.join(', ')}. ${designText(r.design, designFilesWritten(dir))} The owner can adjust it on the project page.`;
      }
      if (action === 'write') {
        const files = await wrap(() => writeDesignFiles(app, p));
        return `Wrote ${files.join(', ')}.`;
      }
      if (action !== 'show') throw new ToolError('action must be show, set, from_references or write.');
      const d = designOrDefault(app, p.id);
      return `${d.saved ? '' : 'Not set yet; these are the defaults. '}${designText(d, designFilesWritten(dir))}`;
    },
  };

  const dataModel: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'data_model',
      description: 'The project\'s data design (item 27): db sqlite|postgres, orm none|prisma|drizzle, tables [{name, note, columns [{name, type id|text|int|real|bool|date|datetime|json|uuid, required, unique, ref "table.column"}]}]. Actions: show (default), set (tables replaces the whole list, so show first), from_brief (starting tables from the brief\'s glossary), diagram (Mermaid ER), migration (writes the next SQL migration from the change since the last one, plus the Prisma or Drizzle schema).',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['show', 'set', 'from_brief', 'diagram', 'migration'] }, project: PROJECT, model: { type: 'object' }, name: { type: 'string', description: 'migration: a short name' } }, additionalProperties: false },
    },
    summarize: (a) => `data: ${str(a.action) || 'show'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'show';
      if (action === 'set') {
        const m = await wrap(() => saveModel(app, p, asObject(args.model, 'model')));
        return `Saved. ${dataText(m, getApi(app, p))}`;
      }
      if (action === 'from_brief') {
        const tables = tablesFromBrief(getBrief(app, p.id));
        if (!tables.length) return 'The brief has no glossary terms to start from. Design the tables with set.';
        const m = await wrap(() => saveModel(app, p, { tables }));
        return `Started ${m.tables.length} tables from the glossary. ${dataText(m, getApi(app, p))}`;
      }
      if (action === 'diagram') return `\`\`\`mermaid\n${mermaidEr(getModel(app, p).tables)}\n\`\`\``;
      if (action === 'migration') {
        const r = await wrap(() => writeMigration(app, p, str(args.name) || 'design'));
        return `${r.note}${r.files.length ? ` Files: ${r.files.join(', ')}.` : ''}${r.sql.length ? `\n${r.sql.slice(0, 30).join('\n')}` : ''}`;
      }
      if (action !== 'show') throw new ToolError('action must be show, set, from_brief, diagram or migration.');
      return dataText(getModel(app, p), getApi(app, p));
    },
  };

  const mockApi: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'mock_api',
      description: 'The project\'s API design and mock (item 27): endpoints [{method GET|POST|PUT|PATCH|DELETE, path like /items/:id, summary, status, response (example JSON)}]. Actions: show (default), set (endpoints replaces the list), from_model (REST endpoints for every table), write (mock-api/spec.json, openapi.json and a mock server with no packages). Start it in the preview with mock_api_run.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['show', 'set', 'from_model', 'write'] }, project: PROJECT, endpoints: { type: 'array', items: { type: 'object' } } }, additionalProperties: false },
    },
    summarize: (a) => `mock api: ${str(a.action) || 'show'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'show';
      if (action === 'set') {
        const s = await wrap(() => saveApi(app, p, { endpoints: args.endpoints }));
        return `Saved ${s.endpoints.length} endpoints.`;
      }
      if (action === 'from_model') {
        const s = await wrap(() => saveApi(app, p, { endpoints: apiFromModel(getModel(app, p).tables) }));
        return `Made ${s.endpoints.length} endpoints from the tables.`;
      }
      if (action === 'write') return `Wrote ${(await wrap(() => writeMockApi(app, p))).join(', ')}.`;
      if (action !== 'show') throw new ToolError('action must be show, set, from_model or write.');
      return dataText(getModel(app, p), getApi(app, p));
    },
  };

  const mockApiRun: Tool = {
    defaultPermission: 'ask',
    runsCommands: true,
    spec: {
      name: 'mock_api_run',
      description: 'Starts the project\'s mock API (written by mock_api write) as a kept job and opens it in the live preview. Returns its address.',
      parameters: { type: 'object', properties: { project: PROJECT }, additionalProperties: false },
    },
    summarize: () => 'start the mock API',
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      needWorkspaceTool(app, p);
      const r = await wrap(() => runMockApi(app, p));
      return `The mock API runs (job #${r.jobId}, port ${r.port})${r.url ? ` at ${r.url}` : ''}.`;
    },
  };

  const projectSecrets: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_secrets',
      description: "The project's secrets (item 28): names only, never values. They are in the environment of your commands and builds for this project. Actions: list (default), env_example (writes .env.example with names only), request (ask the owner to add a value: give name and why; he types it on the project page). A commit whose added lines contain a secret's value is refused.",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'env_example', 'request'] }, project: PROJECT, name: { type: 'string' }, why: { type: 'string' } }, additionalProperties: false },
    },
    summarize: (a) => `secrets: ${str(a.action) || 'list'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'list';
      if (action === 'env_example') {
        const dir = await wrap(() => needWorkspace(app, p));
        const r = await wrap(() => writeEnvExample(app, p.id, dir));
        return `Wrote .env.example with ${r.names.length} names: ${r.names.join(', ') || 'none'}.`;
      }
      if (action === 'request') {
        const name = str(args.name).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) throw new ToolError('Give the name in capitals, like STRIPE_KEY.');
        return `Ask the owner to add ${name} under Secrets on the project page's Build tab (${projectPageLink(p.id, 'build')})${str(args.why) ? `: ${str(args.why)}` : ''}. Never ask him to paste the value in the chat.`;
      }
      if (action !== 'list') throw new ToolError('action must be list, env_example or request.');
      const s = listSecrets(app, p.id);
      return s.length ? s.map((x) => `- ${x.name}${x.set ? '' : ' (no value yet)'}${x.note ? `: ${x.note}` : ''}`).join('\n') : 'No secrets yet. The owner adds them on the project page.';
    },
  };

  const storeHelper: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'store_helper',
      description: `App store helper (item 40). Actions: checklist (default: what is ready before review, and the owner's own steps), draft (listing text for Google Play and the App Store from the brief), save (listing fields: playTitle, playShort, playFull, appleName, appleSubtitle, applePromo, appleKeywords, appleDescription, whatsNew, privacyUrl, supportUrl), privacy (scans the code for data it collects; findings go in the brief as unconfirmed assumptions), screenshots (store sizes ${Object.keys(SHOT_SIZES).join(', ')} from the running preview, the Android emulator or upload ids). You never submit to a store: that is the owner's.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['checklist', 'draft', 'save', 'privacy', 'screenshots'] },
          project: PROJECT,
          listing: { type: 'object' },
          from: { type: 'string', enum: ['preview', 'emulator', 'uploads'] },
          uploads: { type: 'array', items: { type: 'string' } },
          sizes: { type: 'array', items: { type: 'string', enum: Object.keys(SHOT_SIZES) } },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `store: ${str(a.action) || 'checklist'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'checklist';
      if (action === 'draft') {
        const l = await wrap(() => saveListing(app, p.id, { ...draftListing(app, p) }));
        return `Drafted and saved (the owner checks it on the project page):\nPlay: ${l.playTitle} / ${l.playShort}\nApp Store: ${l.appleName} / ${l.appleSubtitle}\n${l.playFull.slice(0, 600)}`;
      }
      if (action === 'save') {
        await wrap(() => saveListing(app, p.id, asObject(args.listing, 'listing')));
        return 'Saved the listing.';
      }
      if (action === 'privacy') {
        const r = await wrap(() => privacyToBrief(app, p));
        return r.findings.length ? `Found ${r.findings.length} kinds of data (${r.added} new assumptions in the brief for the owner to confirm):\n${r.findings.map((f) => `- ${f.data}: ${f.evidence}`).join('\n')}` : 'Found nothing that collects personal data. The owner still answers the store forms.';
      }
      if (action === 'screenshots') {
        const sizes = (Array.isArray(args.sizes) && args.sizes.length ? args.sizes.map(String) : ['play-phone', 'ios-6.9']) as ShotSize[];
        const from = str(args.from) || 'preview';
        let pictures: Buffer[];
        if (from === 'uploads') {
          const ids = Array.isArray(args.uploads) ? args.uploads.map(String) : [];
          pictures = ids.map((id) => {
            const u = app.uploads?.get(id);
            if (!u) throw new ToolError(`No upload ${id}.`);
            return readFileSync(u.path);
          });
        } else pictures = [await wrap(() => (from === 'emulator' ? shotDeps.emulator(app, p) : shotDeps.preview(app, p)))];
        const r = await wrap(() => storeScreenshots(app, p, pictures, sizes));
        return `Made ${r.files.length} screenshots: ${r.files.join(', ')}.`;
      }
      if (action !== 'checklist') throw new ToolError('action must be checklist, draft, save, privacy or screenshots.');
      return storeText(app, p);
    },
  };

  // T212 B (C14): API docs from the code, with the tour and the diagram, fresh after each merge.
  const apiDocs: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_api_docs',
      description: "A coding project's API docs made from its code (TypeDoc, rustdoc, DocFX or pydoc style by its stack: each exported function, class and type with its signature and doc comment), together with its guided tour and architecture diagram. Actions: show (default), make (fresh now; the first time also keeps them fresh after each merge to the main branch), write (docs/API.md in the workspace), auto_on / auto_off (keeping them fresh after each merge).",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['show', 'make', 'write', 'auto_on', 'auto_off'] }, project: PROJECT }, additionalProperties: false },
    },
    summarize: (a) => `API docs: ${str(a.action) || 'show'}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      needWorkspaceTool(app, p);
      const action = str(args.action) || 'show';
      if (action === 'auto_on' || action === 'auto_off') {
        const a = await wrap(() => setDocsAuto(app, p.id, action === 'auto_on'));
        return a.on ? 'The API docs, tour and diagram will be made again after each merge to the main branch.' : 'Keeping the docs fresh after each merge is off.';
      }
      if (action === 'make') await wrap(() => refreshDocs(app, p));
      if (action === 'write') return `Wrote ${await wrap(() => writeApiMarkdown(app, p.id))} in the workspace (not committed).`;
      const d = getConfig<ApiDocs>(app, p.id, 'apidocs');
      return d ? `${docsText(d, p.name, docsAuto(app, p.id))}\n${projectPageLink(p.id, 'build')}` : 'No API docs yet. Use action make.';
    },
  };

  return [toolchainCheck, toolchainInstall, buildRecipes, buildRun, projectImport, designSystem, dataModel, mockApi, mockApiRun, projectSecrets, storeHelper, apiDocs];
}

function needWorkspaceTool(app: AppContext, p: Parameters<typeof needWorkspace>[1]): void {
  try {
    needWorkspace(app, p);
  } catch (err) {
    if (err instanceof PlatformError) throw new ToolError(err.message);
    throw err;
  }
}

