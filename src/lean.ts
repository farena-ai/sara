// Phase 123 part A (docs/design/LEAN.md §3.1 L1–L5, §4): a lean tool list per turn.
//
// The turn's gates in chat.ts decide which tools are ELIGIBLE (what she may use; the run gate keeps
// checking that list, so permissions, cards, the sandbox gate, unattended rules and the loop guard
// are unchanged). This file decides, by code only and never with a model call, which eligible tools
// are OFFERED as schemas: the core for the mode, the safety-pinned tools, his pins, what his message
// names (six languages), @-references, what was used lately in this chat, a loaded skill's tools and a
// goal's earlier rounds. One ordinary tool, `find_tools`, loads up to five more for her next step.
// Lean narrows what is sent; it never removes a tool and never widens the eligible list.
import type { AppContext } from './chat.ts';
import type { Conversation } from './store.ts';
import type { Tool } from './tools/types.ts';
import type { ToolSpec } from './providers/types.ts';
import type { DatabaseSync } from 'node:sqlite';
import { checkpointAllowed } from './project-checkpoints.ts';
import { continuityAllowed, continuityForTurn } from './session-continuity.ts';
import { SESSION_TOOLS } from './session-continuity-tools.ts';
import { SCENE_CANON_TOOL } from './shared-scenes-tools.ts';
import { sceneCanonPreview } from './shared-scenes-policy.ts';
import { policy } from './policy-profile.ts';
import { accountIntentBoost, ACCOUNT_FAMILY_SHAPES, ACCOUNT_FAMILY_WORDS, CALENDAR_ON_TIME, CALENDAR_TIME, CALENDAR_WHEN, mailCopyToDrop } from './lean-accounts.ts';

// ---------------------------------------------------------------------------------------------
// Settings (owner-only; `lean` in OWNER_SETTINGS), §3.3
// ---------------------------------------------------------------------------------------------

export interface LeanSettings {
  tools: { mode: 'auto' | 'always' | 'off'; aboveTokens: number; pins: string[]; stickyTurns: number; maxLoaded: number; perFind: number; findsPerTurn: number; localCore: boolean; codeMode: boolean };
  compact: { auto: boolean; at: number; keepTurns: number; model: 'auto' | 'local' | 'quick' | 'plain'; dailyCap: { runs: number; tokens: number }; crisisKeepHours: number; partners: boolean };
}

export const LEAN_CHOICES = {
  mode: ['auto', 'always', 'off'],
  aboveTokens: [3_000, 6_000, 12_000],
  stickyTurns: [5, 10, 20],
  maxLoaded: [10, 20, 40],
  perFind: [3, 5, 8],
  findsPerTurn: [2, 4, 6],
  at: [0.75, 0.85, 0.95],
  keepTurns: [3, 6, 10],
  model: ['auto', 'local', 'quick', 'plain'],
  runs: [20, 40, 100],
  tokens: [200_000, 500_000, 1_000_000],
  crisisKeepHours: [24, 72],
} as const;

export const DEFAULT_LEAN: LeanSettings = {
  tools: { mode: 'auto', aboveTokens: 6_000, pins: [], stickyTurns: 10, maxLoaded: 20, perFind: 5, findsPerTurn: 4, localCore: true, codeMode: false },
  compact: { auto: true, at: 0.85, keepTurns: 6, model: 'auto', dailyCap: { runs: 40, tokens: 500_000 }, crisisKeepHours: 24, partners: false },
};

const pick = <T>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The owner's lean settings, every number on its list (unknown keys left out). */
export function normLean(raw: unknown, base: LeanSettings = DEFAULT_LEAN): LeanSettings {
  const r = rec(raw);
  const t = rec(r.tools);
  const c = rec(r.compact);
  const cap = rec(c.dailyCap);
  const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    tools: {
      mode: pick(t.mode, LEAN_CHOICES.mode, base.tools.mode),
      aboveTokens: pick(t.aboveTokens, LEAN_CHOICES.aboveTokens, base.tools.aboveTokens as 6000),
      pins: Array.isArray(t.pins) ? [...new Set(t.pins.map((x) => String(x).trim().slice(0, 80)).filter(Boolean))].slice(0, 60) : base.tools.pins,
      stickyTurns: pick(t.stickyTurns, LEAN_CHOICES.stickyTurns, base.tools.stickyTurns as 10),
      maxLoaded: pick(t.maxLoaded, LEAN_CHOICES.maxLoaded, base.tools.maxLoaded as 20),
      perFind: pick(t.perFind, LEAN_CHOICES.perFind, base.tools.perFind as 5),
      findsPerTurn: pick(t.findsPerTurn, LEAN_CHOICES.findsPerTurn, base.tools.findsPerTurn as 4),
      localCore: b(t.localCore, base.tools.localCore),
      // EC21: code mode (run_code), off unless the owner turns it on.
      codeMode: b(t.codeMode, base.tools.codeMode),
    },
    compact: {
      auto: b(c.auto, base.compact.auto),
      at: pick(c.at, LEAN_CHOICES.at, base.compact.at as 0.85),
      keepTurns: pick(c.keepTurns, LEAN_CHOICES.keepTurns, base.compact.keepTurns as 6),
      model: pick(c.model, LEAN_CHOICES.model, base.compact.model),
      dailyCap: { runs: pick(cap.runs, LEAN_CHOICES.runs, base.compact.dailyCap.runs as 40), tokens: pick(cap.tokens, LEAN_CHOICES.tokens, base.compact.dailyCap.tokens as 500_000) },
      crisisKeepHours: pick(c.crisisKeepHours, LEAN_CHOICES.crisisKeepHours, base.compact.crisisKeepHours as 24),
      partners: false, // §11 Q7: no folds in partner chats in 2.56
    },
  };
}

export function leanSettings(app: AppContext): LeanSettings {
  try {
    return normLean((app.settings.get() as { lean?: unknown }).lean);
  } catch {
    return DEFAULT_LEAN;
  }
}

/** PUT /api/lean: merged over the current settings; pins kept only when they name a tool or a family that exists. */
export function mergeLean(app: AppContext, body: unknown): LeanSettings {
  const cur = leanSettings(app);
  const b = rec(body);
  const next = normLean({ tools: { ...cur.tools, ...rec(b.tools) }, compact: { ...cur.compact, ...rec(b.compact), dailyCap: { ...cur.compact.dailyCap, ...rec(rec(b.compact).dailyCap) } } }, cur);
  const known = new Set<string>();
  for (const t of app.tools.list()) {
    known.add(t.spec.name);
    known.add(familyOf(t).id);
  }
  next.tools.pins = next.tools.pins.filter((p) => known.has(p));
  // EC5/EC21: the policy pin `codeMode: false` refuses turning code mode on (server side).
  if (rec(b.tools).codeMode === true) policy().guard('codeMode', true);
  if (!policy().codeModeOn) next.tools.codeMode = false;
  app.settings.update({ lean: next } as never);
  return next;
}

// ---------------------------------------------------------------------------------------------
// L1 · families and sizes
// ---------------------------------------------------------------------------------------------

export type FamilyKind = 'core' | 'cold' | 'mcp' | 'plugin' | 'a2a';
export interface Family {
  id: string;
  label: string;
  kind: FamilyKind;
}

/** Built-in families by name prefix (a tool may set `family` itself; this is the fallback). */
const PREFIX_FAMILIES: [RegExp, string, string][] = [
  [/^(list_dir|read_file|write_file|edit_file|search|find_files)$/, 'files', 'files'],
  [/^shell$/, 'shell', 'commands'],
  [/^(web_fetch|web_search|research_start)$/, 'web', 'web'],
  [/^records_report$/, 'records', 'public records'],
  [/^(todo|note|remind|tasks|add_task|list_tasks|complete_task|update_task|delete_task|add_note|list_notes|read_note|update_note|delete_note|todo_sync)$/, 'planner', 'reminders and notes'],
  [/^(recall|search_memory|remember_fact|list_facts|scrapbook|moments|session_context|session_handoff|scene_canon)$/, 'memory', 'memory'],
  [/^ssh_/, 'ssh', 'SSH servers'],
  [/^code_/, 'code', 'code map'],
  [/^(skill_|recipe_)/, 'skills', 'skills and recipes'],
  [/^(person_|people_|promise_)/, 'people', 'people'],
  // S9b: the support link (look at a linked Sara with a help pass, suggest a fix).
  [/^(support_(look|propose)|remote_(help_request|look|fix_plan))$/, 'support', 'helping another Sara'],
  // U4.26: a shared project's items (read inside that project's chats only).
  [/^shared_project_read$/, 'sharedproj', 'shared projects'],
  // V2.10: find a time with a linked friend (busy blocks only cross).
  [/^friend_time$/, 'friendtime', 'finding a time with a friend'],
  // T207 C: Your day (capture, focus blocks, do not disturb, plan my day, the evening wrap-up).
  [/^(capture|focus|do_not_disturb|plan_my_day|wrap_up)$/, 'yourday', 'your day: capture, focus, do not disturb'],
  // LINKAWARE: who is linked and who wrote (names, counts, times; never what).
  [/^linked_friends$/, 'linkedfriends', 'linked friends in Messages'],
  // ROADMAP_T: self-repair (check yourself, fix what is broken, learn to do something).
  [/^repair_(status|fix)$/, 'repair', 'fixing herself'],
  // T3: changing her own code (src/tools/self-code.ts).
  [/^self_code_fix$/, 'selfcode', 'changing her own code'],
  // E5: the decision helper and side-by-side comparisons (src/decisions.ts).
  [/^(decide|decision_(list|record|review)|compare)$/, 'decisions', 'decisions'],
  [/^(start_job|stop_job|job_status|job_input|delegate_task)$/, 'jobs', 'background jobs'],
  [/^git(_|$)/, 'git', 'git'],
  [/^preview_/, 'preview', 'preview'],
  [/^(browser_|look_at$)/, 'browser', 'testing browser'],
  // G8: Jupyter notebooks (read_file reads them; these change and run them).
  [/^(notebook_edit|run_notebook)$/, 'notebook', 'notebooks'],
  [/^pc_/, 'computer', 'your computer'],
  [/^phone_(camera|location|screen)$/, 'phone', 'your phone'],
  // E4: teams, odds comparison, the bet log and the odds calculator.
  [/^(team_follow|team_unfollow|teams_followed|schedule_to_calendar|team_news|odds_compare|odds_math|bet_add|bet_settle|bet_list|bet_stats|bet_limits)$/, 'sports', 'sports and bets'],
  // N7: shared household lists (before /^team/), clients and time tracking.
  [/^(household_lists|list_share|task_assign)$/, 'teamwork', 'shared lists and assignees'],
  [/^(client_add|client_stage|clients_pipeline|time_start|time_stop|time_add|time_report|time_invoice)$/, 'clients', 'clients and hours'],
  [/^team/, 'team', 'team'],
  [/^(board_|card_)/, 'board', 'board'],
  [/^(gmail_|mail_|calendar_|calendar$)/, 'google', 'Email and calendar'],
  [/^(github_|work_on_issue$)/, 'github', 'GitHub (built-in)'],
  // T207 B: shipping a project (CI, packages, releases, deploys, uptime checks).
  [/^ship_/, 'shipping', 'shipping: CI, packages, releases, deploys, uptime'],
  [/^home_/, 'home', 'Home Assistant'],
  [/^(share_photo|take_photo|change_outfit)$/, 'photos', 'photos'],
  [/^tune_personality$/, 'personality', 'personality'],
  [/^(review_code|review_pr|redteam_)/, 'review', 'code review'],
  [/^(starter_create|project_note)$/, 'starter', 'starters'],
  [/^shared_list$/, 'shared', 'shared lists'],
  // F7: pointing at a passage while reading together (only listed while a passage is shared).
  [/^reading_point$/, 'reading', 'reading together'],
  [/^(safety_report|suggest_routine)$/, 'safety', 'safety'],
  [/^(settings_guide|find_tools)$/, 'help', 'help'],
  // S10 (docs/CHOICES.md): pick-an-answer cards.
  [/^ask_choice$/, 'choices', 'pick-an-answer cards'],
  [/^(find_product|stores_near|product_watch_add|product_watch_list|product_watch_remove)$/, 'shopping', 'shopping'],
  [/^change_setting$/, 'settings', 'everyday settings'],
  [/^(market_quote|sports_scores|sports_schedule|sports_standings|odds_lines)$/, 'live-data', 'prices, scores and odds'],
  [/^(watch_(add|list|remove)|file_watch)$/, 'live-watch', 'tell me when'], // T144: file_watch too (logs, folders)
  // ALERTDEST: where alerts and results go (docs/ALERTS_DESTINATIONS.md).
  [/^alerts_route$/, 'alerts', 'where alerts go'],
  // N2: automations ("When ___, do ___").
  [/^automation_\w+$/, 'automations', 'automations'],
  // R3: errands, start to finish (docs/ERRANDS.md).
  [/^errand_\w+$/, 'errands', 'errands'],
  // S3: long-running goals (docs/GOALS.md).
  [/^goal_(create|status|update)$/, 'goals', 'goals over days'],
  // U4.23: the learning coach (docs/LEARNING.md).
  [/^(study_(make|list|quiz|answer)|course)$/, 'study', 'study cards and quizzes'],
  // T207 (D): habits, Read later, any day, what's next, next week's top three.
  [/^habit_(list|check|add)$/, 'habits', 'habits and streaks'],
  [/^later_(save|list|mark)$/, 'later', 'read later'],
  // T212 F: the Work desk (inbox zero, comparison tables, sheets, agendas, social posts, support).
  [/^(desk_(inbox|reply_send|unsubscribe)|compare_table|sheet|meeting_agenda|social_posts|social_post_now|support_desk|support_reply)$/, 'desk', 'the work desk: inbox, compare, sheets, agendas, social posts and support'],
  [/^(day_recall|whats_next|week_plan)$/, 'days', 'your days: what happened, what is next, next week'],
  [/^app_(keep|edit|undo|read|list)$/, 'myapps', 'apps she built for you'],
  // D3: live views in chat (docs/design/LIVE_CANVAS.md).
  [/^canvas_(post|update|list)$/, 'canvas', 'live checklists, tables and charts in the chat'],
  // U4.28: picture editing and short video with ComfyUI (docs/PICTURES.md).
  [/^(picture_edit|video_make)$/, 'media', 'picture editing and video'],
  // S2: meeting notes (docs/MEETINGS.md).
  [/^meeting_(list|summarize)$/, 'meetings', 'meeting notes'],
  // R5: phone calls in her own voice (docs/PHONE_CALLS.md).
  [/^phone_call$/, 'calls', 'phone calls'],
  // R6: Google Docs/Sheets, Word/Excel online, Slack/Teams actions, accounting exports (docs/WORK_APPS.md).
  [/^(gdoc_|gsheet_|excel_|word_|slack_|teams_post$|accounting_export$)/, 'workapps', 'work apps'],
  // R8: chores and allowance; a child's safe search (docs/FAMILY.md).
  [/^(chore_(add|list|done)|allowance_(balance|pay)|kid_search|kid_ask_parent|meal_plan_(get|set)|meal_shopping|family_calendar)$/, 'family', 'chores, allowance and the family planner'],
  // N4: My details (name, addresses, sizes, vehicle, insurance and loyalty numbers).
  [/^(my_details_get|upkeep_(list|log))$/, 'details', 'my details and car and house upkeep'],
  // N6: what she knows about their world (facts with sources; forget one).
  [/^(facts_list|fact_forget|renewal_add)$/, 'facts', 'what she knows'],
  // S6: the travel assistant (docs/TRAVEL.md).
  [/^trip_(list|status|plan)$/, 'travel', 'trips and flights'],
  // U4.22: the private health log (docs/HEALTH.md).
  [/^health_(log|read)$/, 'health', 'health log'],
  // N3: from your inbox (packages, trips, suggestions, filing rules).
  [/^(packages_list|trips_list|inbox_suggestions|inbox_file_rule)$/, 'inbox', 'from your inbox'],
  [/^analyze_table$/, 'tables', 'spreadsheet totals'],
  [/^(agenda_)/, 'agenda', 'plans'],
  [/^(library|search_library)$/, 'library', 'library'],
  [/^send_file$/, 'files-out', 'send a file'],
  [/^(make_document|fill_document|humanize_text|doc_from_template|doc_revise|doc_checklist|doc_to_sign|esign_handoff|esign_send)$/, 'documents', 'make documents'],
  // E6: invoices and quotes, follow-ups, contracts, expenses, action items.
  [/^(invoice_\w+|follow_ups|contract_review|expense_\w+|action_items)$/, 'business', 'business and documents'],
  // E3: portfolio, budget and bills.
  [/^(portfolio_\w+|budget_\w+|bill_\w+|purchases?_\w+)$/, 'money', 'money'],
];

const MCP_LABELS: Record<string, string> = { github: 'GitHub', playwright: 'Playwright browser', filesystem: 'files server', files: 'files server', memory: 'memory server', fetch: 'fetch server', everything: 'test server' };

export function familyOf(tool: Pick<Tool, 'spec' | 'source'> & { family?: string }): Family {
  const name = tool.spec.name;
  const src = tool.source ?? '';
  if (src.startsWith('MCP: ') || name.startsWith('mcp_')) {
    const server = src.startsWith('MCP: ') ? src.slice(5).trim() : (name.split('_')[1] ?? 'mcp');
    return { id: `mcp:${server}`, label: MCP_LABELS[server.toLowerCase()] ?? server, kind: 'mcp' };
  }
  if (src.startsWith('Plugin: ')) {
    const p = src.slice(8).trim();
    return { id: `plugin:${p}`, label: p, kind: 'plugin' };
  }
  if (name.startsWith('a2a_')) return { id: 'a2a', label: 'other agents', kind: 'a2a' };
  if (tool.family) return { id: tool.family, label: tool.family, kind: 'cold' };
  for (const [re, id, label] of PREFIX_FAMILIES) if (re.test(name)) return { id, label, kind: 'cold' };
  return { id: name, label: name.replace(/_/g, ' '), kind: 'cold' };
}

// T166: kept per spec object, so a turn no longer turns every schema into JSON to find its size. A spec
// counts as the same while its name, description and parameters object are the same (a tool that builds
// a new spec, or changes one of these, is counted again); McpManager clears all of it when a list changes.
let sizeCache = new WeakMap<ToolSpec, { name: string; description: string; parameters: unknown; n: number }>();
/** Estimated tokens of a tool's schema: ceil(JSON chars / 4) (Sara's unit; no tokenizer). */
export function specTokens(tool: { spec: ToolSpec }): number {
  const spec = tool.spec;
  const hit = sizeCache.get(spec);
  if (hit && hit.name === spec.name && hit.description === spec.description && hit.parameters === spec.parameters) return hit.n;
  const n = Math.ceil(JSON.stringify(spec).length / 4);
  sizeCache.set(spec, { name: spec.name, description: spec.description, parameters: spec.parameters, n });
  return n;
}
/** McpManager.start: a server's list changed (the prefix is kept for callers; every size is counted again). */
export function clearSizes(_prefix?: string): void {
  sizeCache = new WeakMap();
}
export const tokensOf = (tools: { spec: ToolSpec }[]): number => tools.reduce((n, t) => n + specTokens(t), 0);

// ---------------------------------------------------------------------------------------------
// §4.2 core, safety pins
// ---------------------------------------------------------------------------------------------

export const CORE_CHAT = ['todo', 'note', 'remind', 'recall', 'session_context', 'library', 'send_file', 'make_document', 'share_photo', 'person_lookup', 'skill_use', 'settings_guide', 'web_fetch', 'web_search', 'research_start', 'ask_choice', 'ask_everything'] as const;
export const CORE_CODING = ['list_dir', 'read_file', 'write_file', 'edit_file', 'search', 'find_files', 'shell', 'code_map', 'code_find', 'code_refs', 'git', 'git_commit', 'start_job', 'job_input', 'web_fetch', 'skill_use', 'todo', 'remind', 'session_context', 'work_plan'] as const;
/** Tools whose absence could leave something running or reachable: always offered when eligible. */
export const SAFETY_PINS = ['stop_job', 'job_status', 'preview_stop', 'ssh_revoke_key', 'ssh_forget_password', 'safety_report'] as const;
const SAFETY_SET = new Set<string>(SAFETY_PINS);
/** Families offered whole once any working tool of theirs is offered (never half a remote session). */
const WHOLE_FAMILIES = new Set(['ssh', 'computer']);
/** Z7: families that are offered whole (one tool brings the rest): never added on a guess (src/tool-meaning.ts). */
export const WHOLE_FAMILY_IDS: ReadonlySet<string> = WHOLE_FAMILIES;
export const FIND_TOOLS = 'find_tools';
/**
 * 3.6.x (do it for them): a doing word (remove, uninstall, clean, fix, delete, disable…) about something on the
 * computer (an extension, an app, startup, files, the browser…) or about a check-up suggestion (\"#3\", \"s2\") loads
 * her computer tools, so the desktop actions and approved commands are there to do it. Six languages, folded.
 */
export const DO_WORDS = /\b(?:remove|uninstall|clean|cleanup|clear|fix|delete|disable|turn off|switch off|get rid of|speed up|take care of|quitar|eliminar|desinstalar|limpiar|borrar|arreglar|desactivar|supprimer|desinstaller|nettoyer|effacer|reparer|desactiver|entfernen|deinstallieren|bereinigen|loschen|reparieren|deaktivieren|remover|limpar|apagar|consertar|rimuovere|disinstallare|pulire|cancellare|riparare|disattivare)\b/;
export const PC_THINGS = /\b(?:uninstall|desinstalar|desinstaller|deinstallieren|disinstallare|extensions?|add ?ons?|startup|startup apps|temp|temporary files|cache|browser|computer|pc|laptop|disk|disk space|downloads|recycle bin|trash|updates?|edge|chrome|firefox|brave|toolbar|antivirus|bloatware|webadvisor|extension(?:es)?|extensao|extensoes|estension[ei]|erweiterung(?:en)?|navegador|navigateur|ordinateur|ordenador|rechner|computador|descargas|telechargements|papelera|corbeille|papierkorb|lixeira|cestino|demarrage|autostart|inicio)\b/;
export const CHECKUP_REF = /#\s?\d{1,2}\b|\bs\d{1,2}\b|\b(?:number|suggestion|numero|nummer|vorschlag|sugerencia|suggestion|sugestao|suggerimento) \d{1,2}\b/i;

// ---------------------------------------------------------------------------------------------
// §4.4 words in six languages (folded, no accents)
// ---------------------------------------------------------------------------------------------

export const FAMILY_WORDS: Readonly<Record<string, readonly string[]>> = {
  github: ['github', 'issue', 'issues', 'pull request', 'pull requests', 'repo', 'repository', 'repositorio', 'depot', 'depot git', 'demande de tirage', 'ticket', 'probleme github', 'incidencia', 'solicitud de extraccion', 'problema', 'repositorium', 'repository', 'pr', ...ACCOUNT_FAMILY_WORDS.github!],
  browser: ['browser', 'click', 'screenshot', 'web page', 'navegador', 'clic', 'captura', 'navigateur', 'cliquer', 'capture d ecran', 'klicken', 'bildschirmfoto', 'navegador', 'clicar', 'captura de tela', 'clicca', 'schermata', 'pagina web', 'webseite'],
  notebook: ['notebook', 'notebooks', 'ipynb', 'jupyter'],
  ssh: ['ssh', 'server', 'servers', 'servidor', 'servidores', 'serveur', 'serveurs', 'servidor', 'server remoto'],
  board: ['board', 'card', 'cards', 'kanban', 'tablero', 'tarjeta', 'tableau', 'carte', 'tafel', 'karte', 'quadro', 'cartao', 'bacheca', 'scheda'],
  google: ['email', 'emails', 'gmail', 'calendar', 'inbox', 'correo', 'calendario', 'courriel', 'calendrier', 'agenda google', 'outlook', 'hotmail', 'yahoo', 'icloud', 'e mail', 'kalender', 'posteingang', 'caixa de entrada', 'posta', ...ACCOUNT_FAMILY_WORDS.google!],
  home: ['home assistant', 'lights', 'light', 'thermostat', 'luces', 'lumiere', 'lumieres', 'licht', 'lichter', 'luzes', 'luci', 'termostato', 'unlock', 'lock the', 'front door', 'garage door', 'cerradura', 'serrure', 'turschloss', 'fechadura', 'serratura', ...ACCOUNT_FAMILY_WORDS.home!],
  // "look at my browser tabs" means the owner's own computer (computer use), not her testing browser on the server.
  computer: ['web form', 'this form', 'form on this page', 'form in my browser', 'sign up form', 'signup form', 'check in my browser', 'in my browser', 'my details', 'my computer', 'my pc', 'desktop', 'mi ordenador', 'mi computadora', 'mon ordinateur', 'mein computer', 'meu computador', 'il mio computer', 'computer use', 'my laptop', 'my mac', 'my screen', 'my browser', 'my tabs', 'browser tabs', 'open tabs', 'my windows', 'mi navegador', 'mis pestanas', 'mi pantalla', 'mon navigateur', 'mes onglets', 'mon ecran', 'mein browser', 'meine tabs', 'mein bildschirm', 'meu navegador', 'minhas abas', 'minha tela', 'il mio browser', 'le mie schede', 'il mio schermo',
    // 3.4.x: the owner's own open things and files on that computer (pc_my_tabs, pc_files).
    'what i have open', 'what do i have open', 'whats open', 'what s open', 'what is open', 'my open',
    // 3.5.x (reach): the screen, its apps, programs, windows and browsers, in six languages.
    'the computer', 'whole computer', 'your computer', 'her computer', 'his computer', 'the pc', 'the laptop', 'the screen', 'whole screen', 'on screen', 'my apps', 'open apps', 'apps that are open', 'programs', 'my programs', 'open programs', 'software', 'open windows', 'browsers', 'my browsers', 'tabs', 'what am i doing', 'what i m doing', 'this app', 'that app', 'this window', 'that window', 'this program', 'notepad', 'use chrome', 'use edge', 'use firefox', 'in chrome', 'in edge', 'in firefox', 'switch to the tab', 'switch tabs',
    'el ordenador', 'la computadora', 'la pantalla', 'ventanas', 'programas', 'aplicaciones', 'pestanas', 'l ordinateur', 'l ecran', 'fenetres', 'logiciels', 'les applications', 'onglets', 'den computer', 'den rechner', 'den bildschirm', 'fenster', 'programme', 'anwendungen', 'o computador', 'a tela', 'janelas', 'aplicativos', 'abas', 'il computer', 'lo schermo', 'finestre', 'programmi', 'applicazioni', 'schede', 'my files', 'my folders', 'my documents', 'my downloads', 'my desktop', 'on my desktop', 'my file', 'mis archivos', 'mis documentos', 'mis descargas', 'mi escritorio', 'mes fichiers', 'mes documents', 'mes telechargements', 'mon bureau', 'meine dateien', 'meine dokumente', 'meine downloads', 'mein desktop', 'meus arquivos', 'meus documentos', 'meus downloads', 'minha area de trabalho', 'i miei file', 'i miei documenti', 'i miei download', 'la mia scrivania'],
  records: ['public records', 'background check', 'records report', 'find more sources', 'osint', 'look up a person', 'registros publicos', 'antecedentes', 'archives publiques', 'verification d antecedents', 'offentliche register', 'hintergrundprufung', 'registros publicos', 'verificacao de antecedentes', 'registri pubblici', 'controllo dei precedenti'],
  preview: ['preview', 'vista previa', 'apercu', 'vorschau', 'pre visualizacao', 'anteprima'],
  team: ['team', 'equipo', 'equipe', 'squadra'],
  review: ['review', 'code review', 'red team', 'revision', 'revue', 'revisao', 'revisione', 'uberprufung'],
  photos: ['photo', 'selfie', 'picture', 'foto', 'photo de toi', 'bild'],
  repair: ['fix yourself', 'repair yourself', 'is broken', 's broken', 'not working', 'doesnt work', 'doesn t work', 'stopped working', 'check yourself', 'self repair', 'learn to', 'arreglate', 'no funciona', 'esta roto', 'repare toi', 'ne marche pas', 'ne fonctionne pas', 'reparier dich', 'funktioniert nicht', 'ist kaputt', 'conserte se', 'nao funciona', 'esta quebrado', 'aggiustati', 'non funziona', 'e rotto'],
  linkedfriends: ['reach out', 'reached out', 'wrote', 'write me', 'wrote me', 'written me', 'heard from', 'message from', 'messages from', 'messaged me', 'linked with', 'linked sara', 'who is linked', 'escribio', 'me escribio', 'mensaje de', 'mensajes de', 'vinculad', 'ecrit', 'm a ecrit', 'message de', 'messages de', 'lie avec', 'geschrieben', 'nachricht von', 'nachrichten von', 'verknupft', 'escreveu', 'mensagem de', 'mensagens de', 'vinculad', 'scritto', 'messaggio da', 'messaggi da', 'collegat'],
  // T207 C: Your day, in six languages (folded, no accents).
  yourday: ['capture', 'capture this', 'for later', 'capture inbox', 'focus', 'focus block', 'pomodoro', 'do not disturb', 'dnd', 'plan my day', 'time block', 'time blocks', 'wrap up', 'wrap-up', 'evening wrap', 'capturar', 'enfoque', 'no molestar', 'planificar mi dia', 'cierre de la tarde', 'capturer', 'concentration', 'ne pas deranger', 'planifier ma journee', 'bilan du soir', 'notieren', 'fokus', 'nicht storen', 'meinen tag planen', 'abendruckblick', 'foco', 'nao perturbe', 'planejar meu dia', 'fechamento da noite', 'cattura', 'concentrazione', 'non disturbare', 'pianifica la mia giornata', 'riepilogo serale'],
  friendtime: ['find a time', 'a time with', 'time to meet', 'when can we meet', 'free busy', 'schedule with', 'buscar un hora', 'buscar una hora', 'cuando podemos', 'encontrar un hueco', 'trouver un moment', 'trouver un creneau', 'un creneau avec', 'termin finden', 'einen termin mit', 'zeit finden', 'encontrar um horario', 'marcar com', 'trovare un orario', 'trovare un momento'],
  sharedproj: ['shared project', 'shared notes', 'shared files', 'shared to do', 'proyecto compartido', 'notas compartidas', 'projet partage', 'notes partagees', 'geteiltes projekt', 'gemeinsames projekt', 'geteilte notizen', 'projeto compartilhado', 'notas compartilhadas', 'progetto condiviso', 'note condivise'],
  support: ['help pass', 'fix pass', 'have sara fix', 'fix it remotely', 'pase de arreglo', 'pass de réparation', 'reparaturpass', 'passe de conserto', 'pass di riparazione', 'whats wrong with', 'what s wrong with', 'look at his sara', 'look at her sara', 'their sara', 'support link', 'pase de ayuda', 'que le pasa a', 'pass d aide', 'qu est ce qui ne va pas', 'hilfepass', 'was stimmt nicht', 'passe de ajuda', 'o que ha de errado', 'pass di aiuto', 'cosa non va'],
  selfcode: ['your code', 'your own code', 'your source code', 'change your code', 'fix your code', 'tu codigo', 'tu propio codigo', 'ton code', 'votre code', 'ton propre code', 'deinen code', 'dein code', 'deinen eigenen code', 'seu codigo', 'seu proprio codigo', 'il tuo codice', 'tuo codice'],
  people: ['person', 'people', 'persona', 'personne', 'pessoa',
    // S4: keeping in touch (promises, waiting replies, who to call), six languages folded.
    'i promised', 'my promises', 'promised', 'keep in touch', 'get in touch', 'waiting for my reply', 'who needs me', 'who should i call', 'prometi', 'mis promesas', 'he prometido', 'j ai promis', 'mes promesses', 'ich habe versprochen', 'versprochen', 'meine versprechen', 'minhas promessas', 'ho promesso', 'le mie promesse',
    // V2.7: gifts and cards for people (six languages, folded).
    'gift', 'gifts', 'gift idea', 'gift ideas', 'birthday present', 'birthday card', 'anniversary card', 'regalo', 'regalos', 'ideas de regalo', 'tarjeta de cumpleanos', 'cadeau', 'cadeaux', 'idee cadeau', 'carte d anniversaire', 'geschenk', 'geschenke', 'geschenkidee', 'geburtstagskarte', 'presente de aniversario', 'ideia de presente', 'cartao de aniversario', 'regali', 'idea regalo', 'biglietto di auguri'],
  // E5 (decide, compare): weighing options, in six languages (folded, no accents).
  decisions: ['should i', 'decide', 'decision', 'which is better', 'which one is better', 'compare', 'comparison', 'pros and cons', 'choose between', 'vs', 'versus', 'side by side', 'decidir', 'decision', 'cual es mejor', 'comparar', 'pros y contras', 'elegir entre', 'dois je', 'decider', 'quel est le meilleur', 'comparer', 'avantages et inconvenients', 'choisir entre', 'soll ich', 'entscheiden', 'entscheidung', 'was ist besser', 'vergleichen', 'vor und nachteile', 'wahlen zwischen', 'decisao', 'qual e melhor', 'pros e contras', 'escolher entre', 'decidere', 'decisione', 'quale e meglio', 'confrontare', 'pro e contro', 'scegliere tra'],
  // make_document: documents and files she makes (all six languages, folded, no accents).
  documents: ['document', 'documents', 'word', 'word document', 'docx', 'pdf', 'report', 'resume', 'cv', 'letter', 'cover letter', 'spreadsheet', 'excel', 'xlsx', 'slides', 'slide deck', 'powerpoint', 'pptx', 'presentation', 'invoice', 'table', 'csv', 'markdown', 'file', 'documento', 'informe', 'carta', 'curriculum', 'hoja de calculo', 'diapositivas', 'presentacion', 'factura', 'tabla', 'rapport', 'lettre', 'tableur', 'feuille de calcul', 'diaporama', 'facture', 'tableau', 'dokument', 'bericht', 'brief', 'lebenslauf', 'tabelle', 'prasentation', 'folien', 'rechnung', 'relatorio', 'planilha', 'apresentacao', 'fatura', 'tabela', 'relazione', 'lettera', 'foglio di calcolo', 'presentazione', 'fattura', 'tabella',
    // S7: contracts, proposals and letters from templates; tracked changes; clauses; ready to sign.
    'contract', 'contracts', 'agreement', 'proposal', 'nda', 'statement of work', 'sow', 'template', 'my template', 'tracked changes', 'track changes', 'redline', 'clause', 'clauses', 'checklist', 'sign', 'signature', 'ready to sign', 'contrato', 'propuesta', 'plantilla', 'clausula', 'firma', 'contrat', 'proposition', 'modele', 'clause', 'signature', 'vertrag', 'angebot', 'vorlage', 'klausel', 'unterschrift', 'proposta', 'modelo', 'assinatura', 'contratto', 'modello', 'clausola', 'firma',
    // U3.15: comments instead of edits, moved paragraphs (six languages, folded).
    'add a comment', 'leave a comment', 'a comment asking', 'comment on the', 'move the paragraph', 'move this paragraph', 'move that paragraph', 'anade un comentario', 'deja un comentario', 'mueve el parrafo', 'ajoute un commentaire', 'laisse un commentaire', 'deplace le paragraphe', 'kommentar hinzufugen', 'einen kommentar', 'absatz verschieben', 'adicione um comentario', 'deixe um comentario', 'mova o paragrafo', 'aggiungi un commento', 'lascia un commento', 'sposta il paragrafo',
    // fill_document: forms and templates to fill in.
    // S11 humanize_text: "make it sound human" (six languages, folded).
    // Z6: "a robot wrote this", "sound like a person".
    'like a robot', 'robot wrote', 'sounds like a robot', 'like a person', 'like a human', 'like a real person', 'como un robot', 'como una persona', 'comme un robot', 'comme une personne', 'wie ein roboter', 'wie ein mensch', 'como um robo', 'como uma pessoa', 'come un robot', 'come una persona',
    'sound human', 'sound natural', 'more natural', 'less stiff', 'sounds like ai', 'sound like me',
    // U1.1 real-model run: everyday phrasings that missed ("sound more human", "less robotic", "like AI").
    'more human', 'sound more human', 'less robotic', 'too robotic', 'sounds robotic', 'like ai', 'humanise', 'my voice', 'humanize', 'rewrite', 'reword', 'mas natural', 'reescribe', 'reescribir', 'mi voz', 'plus naturel', 'reecris', 'reecrire', 'ma voix', 'naturlicher', 'umschreiben', 'schreib um', 'meine stimme', 'mais natural', 'reescreva', 'reescrever', 'minha voz', 'piu naturale', 'riscrivi', 'riscrivere', 'la mia voce',
    'form', 'forms', 'fill', 'fill in', 'fill out', 'template', 'time sheet', 'timesheet', 'application form', 'formulario', 'plantilla', 'rellena', 'rellenar', 'llena', 'llenar', 'formulaire', 'modele', 'remplis', 'remplir', 'formular', 'vorlage', 'ausfullen', 'preencha', 'preencher', 'modulo', 'compila', 'compilare'],
  // E6: invoices and quotes, follow-ups, contracts, expenses, action items (six languages, folded).
  business: ['invoice', 'invoices', 'quote', 'quotes', 'estimate', 'bill', 'paid', 'overdue', 'unpaid', 'follow up', 'follow ups', 'followup', 'reply', 'replies', 'owe a reply', 'contract', 'agreement', 'lease', 'receipt', 'receipts', 'expense', 'expenses', 'reimburse', 'reimbursement', 'action items', 'action item',
    'factura', 'facturas', 'presupuesto', 'cotizacion', 'pagada', 'pagado', 'vencida', 'seguimiento', 'responder', 'contrato', 'acuerdo', 'arrendamiento', 'recibo', 'gasto', 'gastos', 'reembolso', 'puntos de accion',
    'facture', 'factures', 'devis', 'payee', 'en retard', 'relance', 'relancer', 'repondre', 'contrat', 'bail', 'recu', 'ticket de caisse', 'depense', 'depenses', 'note de frais', 'rembourser', 'remboursement', 'actions a mener',
    'rechnung', 'rechnungen', 'angebot', 'kostenvoranschlag', 'bezahlt', 'uberfallig', 'nachfassen', 'antworten', 'vertrag', 'vereinbarung', 'mietvertrag', 'quittung', 'beleg', 'kassenbon', 'ausgabe', 'ausgaben', 'spesen', 'erstattung', 'aufgaben',
    'fatura', 'faturas', 'orcamento', 'cotacao', 'atrasada', 'acompanhamento', 'acordo', 'aluguel', 'despesa', 'despesas', 'reembolsar', 'itens de acao',
    'fattura', 'fatture', 'preventivo', 'pagata', 'scaduta', 'rispondere', 'contratto', 'accordo', 'locazione', 'ricevuta', 'scontrino', 'spesa', 'spese', 'rimborso', 'rimborsare', 'azioni da fare'],
  // 3.3.0 (ezplain): settings by asking (change_setting).
  settings: ['text', 'font', 'bigger', 'larger', 'smaller', 'zoom', 'dark mode', 'light mode', 'night mode', 'day mode', 'theme', 'color', 'colour', 'your voice', 'voice', 'mute', 'call me', 'my name', 'texto', 'letra', 'modo oscuro', 'tema', 'voz', 'llamame', 'texte', 'police', 'mode sombre', 'couleur', 'voix', 'appelle moi', 'schrift', 'grosser', 'dunkelmodus', 'farbe', 'stimme', 'nenn mich', 'fonte', 'maior', 'modo escuro', 'cor', 'me chame', 'testo', 'carattere', 'piu grande', 'tema scuro', 'colore', 'voce', 'chiamami'],
  // E1 (docs/DATA.md): live prices, scores and odds; "tell me when"; totals from their spreadsheets.
  'live-data': [
    // Z6: how people ask about a game without the word "score" (six languages, folded).
    'win', 'won', 'who won', 'play next', 'plays next', 'playing tonight', 'next game', 'next match', 'final score', 'gano', 'ganaron', 'quien gano', 'proximo partido', 'a gagne', 'ont gagne', 'qui a gagne', 'prochain match', 'gewonnen', 'wer hat gewonnen', 'nachstes spiel', 'ganhou', 'ganharam', 'quem ganhou', 'proximo jogo', 'ha vinto', 'hanno vinto', 'chi ha vinto', 'prossima partita',
    'stock', 'stocks', 'share price', 'shares', 'ticker', 'portfolio', 'stock price', 'market', 'score', 'scores', 'game', 'games', 'standings', 'schedule', 'odds', 'spread', 'line', 'moneyline', 'over under',
    'accion', 'acciones', 'precio de la accion', 'cartera', 'bolsa', 'marcador', 'partido', 'clasificacion', 'cuotas', 'apuestas',
    'action', 'actions', 'cours', 'cours de bourse', 'portefeuille', 'bourse', 'match', 'classement', 'cotes', 'paris',
    'aktie', 'aktien', 'aktienkurs', 'kurs', 'depot', 'borse', 'spielstand', 'spiel', 'tabelle', 'quoten', 'wetten',
    'acao', 'acoes', 'preco da acao', 'carteira', 'placar', 'jogo', 'classificacao', 'odds', 'apostas',
    'azione', 'azioni', 'prezzo delle azioni', 'portafoglio', 'borsa', 'punteggio', 'partita', 'classifica', 'quote', 'scommesse'],
  // N2 (docs/AUTOMATIONS.md): "every Friday at 3…", "whenever…", "when X then Y".
  automations: ['automate', 'automation', 'automations', 'every day', 'every week', 'every friday', 'every monday', 'every morning', 'whenever', 'when x then', 'schedule', 'recurring', 'remind me every', 'each week', 'each day', 'time sheet', 'timesheet',
    'automatizar', 'automatizacion', 'cada dia', 'cada semana', 'cada viernes', 'siempre que', 'programar', 'recurrente', 'recuerdame cada',
    'automatiser', 'automatisation', 'chaque jour', 'chaque semaine', 'chaque vendredi', 'a chaque fois que', 'planifier', 'recurrent', 'rappelle moi chaque',
    'automatisieren', 'automatisierung', 'jeden tag', 'jede woche', 'jeden freitag', 'immer wenn', 'planen', 'wiederkehrend', 'erinnere mich jeden',
    'automatizar', 'automacao', 'todo dia', 'toda semana', 'toda sexta', 'sempre que', 'agendar', 'recorrente', 'me lembre todo',
    'automatizzare', 'automazione', 'ogni giorno', 'ogni settimana', 'ogni venerdi', 'ogni volta che', 'programmare', 'ricorrente', 'ricordami ogni'],
  // R6 (docs/WORK_APPS.md): documents and spreadsheets online, Slack/Teams, accounting files.
  workapps: ['google doc', 'google docs', 'google sheet', 'google sheets', 'spreadsheet', 'sheet', 'docs.google.com', 'onedrive', 'sharepoint', 'excel', 'word document', 'workbook', 'slack', 'teams', 'channel', 'post in', 'set my status', 'quickbooks', 'xero', 'accounting', 'bookkeeper', 'export my invoices', 'csv',
    'documento de google', 'hoja de calculo', 'hoja de google', 'canal', 'publica en', 'mi estado', 'contabilidad', 'contador', 'exportar facturas',
    'document google', 'feuille de calcul', 'tableur', 'canal', 'publie dans', 'mon statut', 'comptabilite', 'comptable', 'exporter les factures',
    'google dokument', 'tabelle', 'tabellenblatt', 'kanal', 'poste in', 'meinen status', 'buchhaltung', 'steuerberater', 'rechnungen exportieren',
    'documento do google', 'planilha', 'canal', 'publique no', 'meu status', 'contabilidade', 'contador', 'exportar faturas',
    'documento google', 'foglio di calcolo', 'foglio google', 'canale', 'pubblica in', 'il mio stato', 'contabilita', 'commercialista', 'esportare fatture'],
  // R8 (docs/FAMILY.md): chores, allowance, and a child's safe search.
  family: ['dinners', 'dinner plan', 'meal plan', 'plan meals', 'for dinner', 'family calendar', 'family week', 'cenas', 'diners', 'repas de la semaine', 'abendessen', 'jantares', 'cene', 'chore', 'my chores', 'add a chore', 'allowance', 'pocket money', 'points', 'paid out', 'pay out', 'i did the', 'i finished', 'mark it done', 'how much money do i have', 'my balance', 'homework', 'search for', 'look up',
    'ask my mom', 'ask my dad', 'ask my parent', 'ask a parent', 'more time', 'more minutes', 'mas tiempo', 'pregunta a mi mama', 'plus de temps', 'demande a maman', 'mehr zeit', 'frag mama', 'mais tempo', 'pergunta a mae', 'piu tempo', 'chiedi a mamma',
    'tarea de casa', 'quehaceres', 'mesada', 'paga semanal', 'puntos', 'ya termine', 'cuanto dinero tengo', 'deberes', 'buscar',
    'corvee', 'corvees', 'argent de poche', 'points', 'j ai fini', 'combien j ai', 'devoirs', 'chercher',
    'hausarbeit', 'hausarbeiten', 'taschengeld', 'punkte', 'ich bin fertig', 'wie viel geld habe ich', 'hausaufgaben', 'suchen',
    'tarefa domestica', 'tarefas de casa', 'mesada', 'pontos', 'terminei', 'quanto dinheiro eu tenho', 'licao de casa', 'pesquisar',
    'faccenda', 'faccende', 'paghetta', 'punti', 'ho finito', 'quanti soldi ho', 'compiti', 'cercare'],
  // S3 (docs/GOALS.md): long-running goals over days or weeks.
  meetings: ['meeting', 'meetings', 'the meeting', 'meeting notes', 'action items', 'the call', 'reunion', 'reuniones', 'acta', 'reunion de', 'compte rendu', 'besprechung', 'protokoll', 'sitzung', 'reuniao', 'reunioes', 'ata da reuniao', 'riunione', 'riunioni', 'verbale'],
  // U4.28 (docs/PICTURES.md): picture editing and short video with ComfyUI.
  media: ['edit the picture', 'edit this picture', 'edit the photo', 'edit this photo', 'remove the', 'erase the', 'upscale', 'make it 4k', '4k', 'higher resolution', 'background', 'outpaint', 'extend the picture', 'extend the photo', 'watercolor', 'in the style of', 'restyle', 'video', 'clip', 'animate', 'make a video',
    'editar la foto', 'editar la imagen', 'quita', 'quitar', 'borra', 'fondo', 'ampliar', 'video corto', 'animar',
    'retouche', 'retoucher', 'enleve', 'efface', 'arriere plan', 'agrandir', 'video courte', 'animer',
    'bild bearbeiten', 'foto bearbeiten', 'entferne', 'hintergrund', 'hochskalieren', 'kurzes video', 'animieren',
    'editar a foto', 'editar a imagem', 'remova', 'apague', 'fundo', 'aumentar', 'video curto',
    'modifica la foto', 'rimuovi', 'cancella', 'sfondo', 'ingrandisci', 'video breve', 'animare'],
  // D3 (docs/design/LIVE_CANVAS.md): live checklists, tables and charts in the chat.
  canvas: ['checklist', 'check list', 'live view', 'live list', 'live table', 'live chart', 'canvas', 'chart', 'graph', 'table of', 'packing list', 'to do list', 'todo list', 'tick off', 'keep track', 'track my', 'show my tasks', 'my to dos',
    'lista de verificacion', 'lista de tareas', 'grafico', 'tabla', 'lista para empacar',
    'liste de controle', 'liste de taches', 'graphique', 'tableau', 'liste a cocher',
    'checkliste', 'abhakliste', 'diagramm', 'tabelle', 'packliste', 'aufgabenliste',
    'lista de verificacao', 'lista de tarefas', 'grafico', 'tabela',
    'lista di controllo', 'lista delle cose', 'grafico', 'tabella', 'lista da spuntare'],
  // V3.1 (docs/MY_APPS.md): small web apps she builds and keeps on Library → My apps.
  myapps: ['make me an app', 'build me an app', 'build an app', 'make an app', 'an app for', 'little app', 'small app', 'mini app', 'web app', 'my apps', 'keep the app', 'keep this app', 'save the app', 'the app you made', 'the app you built', 'undo the app', 'tracker app',
    'hazme una app', 'crea una app', 'una aplicacion', 'mis apps', 'mis aplicaciones',
    'fais moi une app', 'cree une app', 'une application', 'mes apps', 'mes applications',
    'bau mir eine app', 'erstelle eine app', 'eine app', 'meine apps', 'kleine app',
    'faca um app', 'crie um app', 'um aplicativo', 'meus apps', 'meus aplicativos',
    'fammi una app', 'crea un app', 'un applicazione', 'le mie app', 'mie app'],
  // T207 (D): habits (six languages, folded).
  habits: ['habit', 'habits', 'streak', 'streaks', 'every day', 'times a week', 'tick off', 'did my', 'i went for', 'meditate', 'meditation', 'workout', 'my walk', 'drink water',
    'habito', 'habitos', 'racha', 'cada dia', 'veces por semana',
    'habitude', 'habitudes', 'serie', 'chaque jour', 'fois par semaine',
    'gewohnheit', 'gewohnheiten', 'serie', 'jeden tag', 'mal pro woche',
    'habito', 'habitos', 'sequencia', 'todo dia', 'vezes por semana',
    'abitudine', 'abitudini', 'serie', 'ogni giorno', 'volte a settimana'],
  desk: ['work desk', 'unsubscribe', 'reply drafts', 'draft replies', 'inbox zero', 'compare', 'comparison', 'vendors', 'price watch', 'spreadsheet', 'sheet', 'csv', 'clean the data', 'live sheet', 'agenda', 'social post', 'social media', 'post on', 'mastodon', 'bluesky', 'support desk', 'support question', 'customers',
    'darse de baja', 'comparar', 'hoja de calculo', 'orden del dia', 'redes sociales', 'soporte',
    'desabonner', 'se desinscrire', 'comparer', 'tableur', 'ordre du jour', 'reseaux sociaux', 'assistance',
    'abbestellen', 'vergleichen', 'tabelle', 'tagesordnung', 'soziale medien', 'kundensupport',
    'cancelar inscricao', 'comparar', 'planilha', 'pauta', 'redes sociais', 'suporte',
    'disiscriviti', 'confrontare', 'foglio di calcolo', 'ordine del giorno', 'social network', 'assistenza'],
  later: ['read later', 'for later', 'save this', 'save this link', 'save the link', 'reading list', 'saved links', 'what did i save',
    'leer despues', 'para despues', 'guarda este enlace', 'lista de lectura',
    'lire plus tard', 'pour plus tard', 'garde ce lien', 'liste de lecture',
    'spater lesen', 'fur spater', 'speicher den link', 'leseliste',
    'ler depois', 'para depois', 'guarda este link', 'lista de leitura',
    'leggi dopo', 'per dopo', 'salva questo link', 'lista di lettura'],
  days: ['what did i do', 'what happened', 'last monday', 'last tuesday', 'last wednesday', 'last thursday', 'last friday', 'last saturday', 'last sunday', 'yesterday', 'that day', 'what next', 'what now', 'whats next', 'what should i do', 'next week', 'top three', 'plan my week', 'plan next week',
    'que hice', 'que paso', 'ayer', 'que sigue', 'que hago ahora', 'la proxima semana', 'semana que viene',
    'qu ai je fait', 'que s est il passe', 'hier', 'et maintenant', 'la semaine prochaine',
    'was habe ich', 'was war', 'gestern', 'was jetzt', 'was als nachstes', 'nachste woche',
    'o que fiz', 'o que aconteceu', 'ontem', 'e agora', 'proxima semana',
    'cosa ho fatto', 'cosa e successo', 'ieri', 'e adesso', 'cosa faccio', 'prossima settimana'],
  // U4.23 (docs/LEARNING.md): study sets, flashcards and quizzes.
  study: ['study', 'studying', 'flashcards', 'flash cards', 'flashcard', 'quiz me', 'quiz', 'test me', 'revise', 'revision', 'exam', 'study set', 'cards due', 'learn this', 'memorize',
    'estudiar', 'tarjetas', 'examen', 'repasar', 'cuestionario',
    'etudier', 'reviser', 'fiches', 'interro', 'questionnaire',
    'lernen', 'karteikarten', 'abfragen', 'prufung', 'wiederholen',
    'estudar', 'cartoes', 'revisar', 'prova',
    'studiare', 'ripassare', 'interrogami', 'esame', 'schede'],
  goals: ['my goal', 'my goals', 'a goal', 'goal', 'goals', 'milestone', 'milestones', 'by december', 'by january', 'by the end of', 'over the next', 'weeks', 'on track', 'weekly summary', 'progress',
    'mi meta', 'mis metas', 'mi objetivo', 'objetivo', 'meta', 'hito', 'progreso',
    'mon objectif', 'mes objectifs', 'objectif', 'etape', 'progres',
    'mein ziel', 'meine ziele', 'ziel', 'meilenstein', 'fortschritt',
    'minha meta', 'minhas metas', 'marco', 'progresso',
    'il mio obiettivo', 'i miei obiettivi', 'obiettivo', 'traguardo', 'progressi'],
  // R3 (docs/ERRANDS.md): errands she takes care of from start to finish.
  errands: ['errand', 'errands', 'take care of', 'handle this', 'handle it', 'get a refund', 'refund', 'refunded', 'money back', 'book', 'book an', 'schedule an appointment', 'make an appointment', 'cancel my subscription', 'cancel my membership', 'find someone to', 'find me a', 'get quotes', 'quotes', 'complaint letter', 'dispute', 'oil change', 'plumber',
    'recado', 'encargate', 'ocupate de', 'reembolso', 'devolucion', 'reservar', 'pedir cita', 'cancelar mi suscripcion', 'busca a alguien', 'presupuestos', 'carta de queja',
    'course', 'occupe toi de', 'remboursement', 'rembourser', 'reserver', 'prendre rendez vous', 'resilier mon abonnement', 'trouve quelqu un', 'devis', 'lettre de reclamation',
    'besorgung', 'kummere dich um', 'erstattung', 'geld zuruck', 'buchen', 'termin vereinbaren', 'abo kundigen', 'kundige mein abo', 'finde jemanden', 'angebote einholen', 'beschwerdebrief',
    'tarefa', 'cuide disso', 'reembolso', 'estorno', 'agendar', 'marcar consulta', 'cancelar minha assinatura', 'encontre alguem', 'orcamentos', 'carta de reclamacao',
    'commissione', 'occupati di', 'rimborso', 'prenotare', 'fissare un appuntamento', 'disdire l abbonamento', 'trova qualcuno', 'preventivi', 'lettera di reclamo'],
  // R5 (docs/PHONE_CALLS.md): she places a phone call (asks first on a card).
  calls: ['call', 'phone call', 'give them a call', 'ring', 'call me', 'call them', 'call the',
    'llama a', 'llamar', 'llamada', 'llamame', 'appelle', 'appeler', 'appel telephonique', 'appelle moi', 'ruf an', 'anrufen', 'ruf mich an', 'telefonat', 'ligue', 'ligar', 'ligacao', 'liga para', 'me liga', 'chiama', 'chiamare', 'telefonata', 'chiamami'],
  // N4 (docs/MY_DETAILS.md): my saved details, and filling a web form with them (pc_fill_form is in 'computer').
  details: ['my details', 'my address', 'my addresses', 'my shipping address', 'my phone number', 'my email address', 'my size', 'my sizes', 'shoe size', 'shirt size', 'my vin', 'license plate', 'policy number', 'insurance number', 'loyalty number', 'rewards number', 'emergency contact', 'fill out the form', 'fill in the form', 'fill this form', 'web form', 'sign up form', 'signup form',
    'mis datos', 'mi direccion', 'mi talla', 'numero de poliza', 'rellena el formulario', 'llena el formulario',
    'mes coordonnees', 'mon adresse', 'ma taille', 'numero de police', 'remplis le formulaire',
    'meine daten', 'meine adresse', 'meine grosse', 'policennummer', 'fulle das formular aus',
    'meus dados', 'meu endereco', 'meu tamanho', 'numero da apolice', 'preencha o formulario',
    'i miei dati', 'il mio indirizzo', 'la mia taglia', 'numero di polizza', 'compila il modulo',
    // V2.6: car and house upkeep (upkeep_list / upkeep_log).
    'upkeep', 'maintenance', 'oil change', 'tire rotation', 'furnace filter', 'ac filter', 'air filter', 'gutters', 'smoke alarm', 'smoke alarms', 'smoke detector', 'water heater', 'dryer vent', 'odometer', 'mileage',
    'cambio de aceite', 'mantenimiento', 'vidange', 'entretien', 'olwechsel', 'wartung', 'troca de oleo', 'manutencao', 'cambio olio', 'manutenzione'],
  // N6 (docs/WHAT_SARA_KNOWS.md): what she knows about them, their policies, lease and dates (six languages, folded).
  facts: ['what do you know about me', 'what you know about me', 'about me', 'my deductible', 'my policy', 'my policies', 'my lease', 'my insurance', 'when does', 'expire', 'expires', 'expiry', 'expiration', 'renewal', 'renew', 'warranty', 'remember that', 'forget that', 'not true', 'my documents',
    'que sabes de mi', 'mi deducible', 'mi poliza', 'mi contrato de alquiler', 'cuando vence', 'caduca', 'renovacion', 'garantia', 'recuerda que', 'olvida que',
    'que sais tu de moi', 'ma franchise', 'ma police', 'mon bail', 'quand expire', 'renouvellement', 'garantie', 'souviens toi que', 'oublie que',
    'was weisst du uber mich', 'meine selbstbeteiligung', 'meine police', 'mein mietvertrag', 'wann lauft', 'lauft ab', 'verlangerung', 'garantiezeit', 'merk dir', 'vergiss dass',
    'o que voce sabe sobre mim', 'minha franquia', 'minha apolice', 'meu contrato de aluguel', 'quando vence', 'expira', 'renovacao', 'lembre se de que', 'esqueca que',
    'cosa sai di me', 'la mia franchigia', 'la mia polizza', 'il mio contratto d affitto', 'quando scade', 'scade', 'rinnovo', 'garanzia', 'ricorda che', 'dimentica che'],
  // N3 (docs/INBOX_HELPER.md): packages, trips, what came in by email (six languages, folded).
  // S6 (docs/TRAVEL.md): trips, flights and their status.
  // U4.22 (docs/HEALTH.md): the private health log (six languages, folded).
  health: ['health', 'my health', 'health log', 'headache', 'migraine', 'pain', 'symptom', 'symptoms', 'mood', 'slept', 'sleep', 'blood pressure', 'bp', 'weight', 'glucose', 'blood sugar', 'pulse', 'heart rate', 'temperature', 'fever', 'medicine', 'medicines', 'medication', 'meds', 'pill', 'pills', 'dose', 'refill', 'took my', 'skipped my', 'doctor', 'appointment',
    'salud', 'dolor de cabeza', 'dolor', 'sintoma', 'presion', 'peso', 'medicina', 'medicamento', 'pastilla', 'dosis', 'medico', 'cita',
    'sante', 'mal de tete', 'douleur', 'symptome', 'tension', 'poids', 'medicament', 'comprime', 'medecin', 'rendez-vous',
    'gesundheit', 'kopfschmerzen', 'schmerzen', 'symptom', 'blutdruck', 'gewicht', 'medikament', 'tablette', 'dosis', 'arzt', 'termin',
    'saude', 'dor de cabeca', 'dor', 'sintoma', 'pressao', 'remedio', 'comprimido', 'dose', 'consulta',
    'salute', 'mal di testa', 'dolore', 'sintomo', 'pressione', 'farmaco', 'pillola', 'dose', 'visita'],
  travel: ['trip', 'trips', 'my trip', 'flight', 'flights', 'my flight', 'itinerary', 'travel', 'gate', 'delayed', 'delay', 'cancelled', 'check in', 'boarding', 'hotel', 'rental car', 'packing',
    'viaje', 'vuelo', 'vuelos', 'itinerario', 'puerta de embarque', 'retrasado', 'cancelado', 'equipaje',
    'voyage', 'vol', 'vols', 'itineraire', 'porte', 'retarde', 'annule', 'bagages',
    'reise', 'flug', 'fluge', 'reiseplan', 'gate', 'verspatet', 'annulliert', 'packliste',
    'viagem', 'voo', 'voos', 'itinerario', 'portao', 'atrasado', 'cancelado', 'mala',
    'viaggio', 'volo', 'voli', 'itinerario', 'gate', 'in ritardo', 'cancellato', 'valigia'],
  inbox: ['package', 'packages', 'tracking', 'tracking number', 'delivery', 'delivered', 'shipped', 'flight', 'trip', 'itinerary', 'hotel', 'reservation', 'appointment', 'receipt', 'bill', 'inbox', 'email me', 'from my email', 'file pdfs', 'file attachments',
    'paquete', 'paquetes', 'seguimiento', 'entrega', 'vuelo', 'viaje', 'itinerario', 'hotel', 'reserva', 'cita', 'recibo', 'factura', 'bandeja de entrada', 'enviame un correo',
    'colis', 'suivi', 'livraison', 'vol', 'voyage', 'itineraire', 'hotel', 'reservation', 'rendez vous', 'recu', 'facture', 'boite de reception', 'envoie moi un mail',
    'paket', 'pakete', 'sendungsverfolgung', 'lieferung', 'flug', 'reise', 'reiseplan', 'hotel', 'reservierung', 'termin', 'quittung', 'rechnung', 'posteingang', 'schick mir eine mail',
    'pacote', 'pacotes', 'rastreio', 'entrega', 'voo', 'viagem', 'itinerario', 'hotel', 'reserva', 'consulta', 'recibo', 'boleto', 'caixa de entrada', 'me mande um email',
    'pacco', 'pacchi', 'tracciamento', 'consegna', 'volo', 'viaggio', 'itinerario', 'albergo', 'prenotazione', 'appuntamento', 'ricevuta', 'bolletta', 'posta in arrivo', 'mandami una mail'],
  alerts: ['alerts', 'my alerts', 'stock alerts', 'post them', 'post it in', 'put them in', 'put my', 'send them to', 'goes to', 'go to the', 'alertas', 'ponlas en', 'publicalas en', 'mandalas a', 'alertes', 'mets les dans', 'envoie les dans', 'benachrichtigungen', 'warnungen', 'leg sie in', 'schick sie an', 'coloque em', 'manda para', 'avisos', 'avvisi', 'mettili in', 'mandali a'],
  'live-watch': ['tell me when', 'alert me', 'let me know when', 'watch', 'notify me when', 'avisame cuando', 'alertame', 'vigila', 'dis moi quand', 'previens moi', 'alerte moi', 'surveille', 'sag mir wann', 'benachrichtige mich', 'beobachte', 'me avise quando', 'me alerte', 'vigie', 'dimmi quando', 'avvisami', 'tieni d occhio'],
  // E3 (docs/MONEY.md): portfolio, budget, subscriptions and bills (six languages, folded).
  money: ['portfolio', 'my stocks', 'stocks', 'holdings', 'investments', 'budget', 'spending', 'spend', 'spent', 'subscriptions', 'subscription', 'bills', 'bill', 'due', 'bank statement', 'bank export', 'transactions',
    'purchases', 'purchase', 'receipt', 'receipts', 'return window', 'return it', 'can i return', 'start a return', 'warranty', 'i bought', 'compras', 'garantia', 'achats', 'garantie', 'kaufe', 'einkaufe', 'acquisti', 'reso',
    'cartera', 'mis acciones', 'inversiones', 'presupuesto', 'gastos', 'gaste', 'suscripciones', 'facturas', 'vence', 'extracto bancario', 'estado de cuenta',
    'portefeuille', 'mes actions', 'placements', 'budget', 'depenses', 'depense', 'abonnements', 'factures', 'echeance', 'releve bancaire', 'releve de compte',
    'depot', 'meine aktien', 'anlagen', 'budget', 'ausgaben', 'ausgegeben', 'abos', 'abonnements', 'rechnungen', 'fallig', 'kontoauszug',
    'carteira', 'minhas acoes', 'investimentos', 'orcamento', 'gastos', 'gastei', 'assinaturas', 'contas', 'vence', 'extrato bancario',
    'portafoglio', 'le mie azioni', 'investimenti', 'budget', 'spese', 'speso', 'abbonamenti', 'bollette', 'scadenza', 'estratto conto'],
  // E4 (docs/SPORTS.md): followed teams, odds comparison, the bet log and the odds calculator; six languages, folded.
  sports: ['my team', 'my teams', 'follow', 'game tonight', 'score', 'schedule', 'standings', 'injury', 'injuries', 'odds', 'line', 'spread', 'moneyline', 'over under', 'parlay', 'bet', 'bets', 'wager', 'bankroll', 'roi', 'sportsbook', 'implied probability', 'kelly',
    'mi equipo', 'seguir', 'partido esta noche', 'marcador', 'calendario', 'clasificacion', 'lesion', 'lesiones', 'cuotas', 'linea', 'diferencial', 'linea de dinero', 'mas menos', 'parlay', 'apuesta', 'apuestas', 'banca', 'casa de apuestas',
    'mon equipe', 'suivre', 'match ce soir', 'score', 'calendrier', 'classement', 'blessure', 'blessures', 'cotes', 'ligne', 'ecart', 'plus moins', 'combine', 'pari', 'paris', 'mise', 'bankroll', 'bookmaker',
    'mein team', 'meine mannschaft', 'folgen', 'spiel heute abend', 'spielstand', 'spielplan', 'tabelle', 'verletzung', 'verletzungen', 'quoten', 'linie', 'handicap', 'uber unter', 'kombiwette', 'wette', 'wetten', 'einsatz', 'wettkasse', 'buchmacher',
    'meu time', 'seguir', 'jogo hoje a noite', 'placar', 'calendario', 'classificacao', 'lesao', 'lesoes', 'odds', 'linha', 'handicap', 'mais menos', 'multipla', 'aposta', 'apostas', 'banca', 'casa de apostas',
    'la mia squadra', 'seguire', 'partita stasera', 'punteggio', 'calendario', 'classifica', 'infortunio', 'infortuni', 'quote', 'linea', 'handicap', 'sopra sotto', 'multipla', 'scommessa', 'scommesse', 'puntata', 'cassa', 'bookmaker'],
  tables: ['spreadsheet', 'csv', 'xlsx', 'excel', 'total', 'totals', 'sum', 'average', 'hoja de calculo', 'suma', 'promedio', 'tableur', 'somme', 'moyenne', 'tabelle', 'summe', 'durchschnitt', 'planilha', 'soma', 'media', 'foglio di calcolo', 'somma'],
  // Z6: her own plans (agenda_*): the family had no words, so "what do you have planned" found nothing.
  agenda: ['your plans', 'you planned', 'you have planned', 'planning to ask', 'check in with me', 'checking in with me', 'follow up with me', 'your follow ups', 'keep at it', 'help me stick', 'tus planes', 'tienes planeado', 'tes projets', 'tu as prevu', 'deine plane', 'hast du geplant', 'seus planos', 'voce planejou', 'i tuoi piani', 'hai in programma'],
  personality: [
    // Z6: asking her to act differently, without the word "personality".
    'less formal', 'more formal', 'less serious', 'more serious', 'be nicer', 'be funnier', 'be more', 'be less', 'be a bit', 'be a little', 'your tone', 'tone it down', 'talk to me like', 'menos formal', 'mas formal', 'se mas', 'se menos', 'moins formel', 'plus formel', 'sois plus', 'sois moins', 'weniger formell', 'formeller', 'lockerer', 'sei etwas', 'mais formal', 'seja mais', 'seja menos', 'meno formale', 'piu formale', 'sii piu', 'sii meno',
    'personality', 'personalidad', 'personnalite', 'personlichkeit', 'personalidade', 'personalita'],
  skills: ['skill', 'skills', 'recipe', 'habilidad', 'receta', 'competence', 'recette', 'fahigkeit', 'rezept', 'habilidade', 'receita', 'abilita', 'ricetta'],
  // E2: the shopping assistant (find_product, stores_near, product watches), six languages, folded.
  shopping: ['check in my browser', 'check it in my browser', 'check them in my browser', 'check the store in my browser', 'where can i buy', 'where to buy', 'in stock', 'near me', 'price of', 'cheapest', 'store', 'stores', 'amazon', 'walmart', 'target', 'home depot', 'best buy', 'lowes', 'buy', 'find me', 'back in stock', 'price drop',
    'donde comprar', 'donde puedo comprar', 'en stock', 'en existencia', 'cerca de mi', 'precio de', 'mas barato', 'tienda', 'tiendas', 'comprar', 'busca',
    'ou acheter', 'ou puis je acheter', 'en stock', 'pres de chez moi', 'prix de', 'moins cher', 'magasin', 'magasins', 'acheter', 'trouve',
    'wo kaufen', 'wo kann ich', 'auf lager', 'vorratig', 'in meiner nahe', 'preis von', 'am billigsten', 'gunstigste', 'laden', 'geschaft', 'kaufen', 'finde',
    'onde comprar', 'onde posso comprar', 'em estoque', 'perto de mim', 'preco de', 'mais barato', 'loja', 'lojas', 'comprar', 'encontre',
    'dove comprare', 'dove posso comprare', 'disponibile', 'vicino a me', 'prezzo di', 'piu economico', 'negozio', 'negozi', 'comprare', 'trova'],
  // N7 (docs/WORK_AND_TEAMS.md): shared household lists and assignees; six languages, folded.
  teamwork: ['share the list', 'share my list', 'shared lists', 'household list', 'grocery list', 'groceries', 'chores', 'assign', 'assigned', 'assign to', 'give it to', 'who is doing', 'whose turn', 'shared with me', 'shared with you',
    'compartir la lista', 'lista de la compra', 'tareas de casa', 'asignar', 'asignado', 'compartido conmigo',
    'partager la liste', 'liste de courses', 'taches menageres', 'assigner', 'attribuer', 'partage avec moi',
    'liste teilen', 'einkaufsliste', 'hausarbeit', 'zuweisen', 'zugewiesen', 'mit mir geteilt',
    'compartilhar a lista', 'lista de compras', 'tarefas de casa', 'atribuir', 'atribuido', 'compartilhado comigo',
    'condividi la lista', 'lista della spesa', 'faccende', 'assegna', 'assegnato', 'condiviso con me'],
  // N7: clients (pipeline) and time tracking; six languages, folded.
  clients: [
    // Z6: the timer by other names.
    'start the clock', 'stop the clock', 'on the clock', 'clock in', 'clock out', 'clocking in', 'clocking out', 'start timing', 'stop timing', 'empieza a contar', 'para el reloj', 'lance le chrono', 'arrete le chrono', 'stoppuhr', 'zeit stoppen', 'comeca a contar', 'para o relogio', 'fai partire il cronometro', 'ferma il cronometro',
    'client', 'clients', 'customer', 'customers', 'lead', 'leads', 'pipeline', 'deal', 'deals', 'next step', 'timer', 'start a timer', 'stop the timer', 'stop my timer', 'track time', 'log time', 'hours', 'my hours', 'time report', 'billable', 'invoice my hours', 'rate', 'hourly',
    'cliente', 'clientes', 'embudo', 'oportunidad', 'temporizador', 'cronometro', 'horas', 'mis horas', 'registrar horas', 'facturar mis horas', 'tarifa',
    'clients', 'prospect', 'minuteur', 'chronometre', 'heures', 'mes heures', 'saisir des heures', 'facturer mes heures', 'tarif horaire',
    'kunde', 'kunden', 'auftrag', 'zeiterfassung', 'stoppuhr', 'stunden', 'meine stunden', 'stunden abrechnen', 'stundensatz',
    'clientes', 'funil', 'cronometro', 'horas', 'minhas horas', 'lancar horas', 'faturar minhas horas', 'valor da hora',
    'clienti', 'trattativa', 'cronometro', 'ore', 'le mie ore', 'registra ore', 'fattura le mie ore', 'tariffa oraria'],
  shared: ['shared list', 'shopping list', 'lista compartida', 'liste partagee', 'einkaufsliste', 'lista compartilhada', 'lista condivisa'],
  'mcp:playwright': ['playwright', 'browser', 'click', 'screenshot', 'navegador', 'navigateur', 'klicken', 'clicca'],
  'mcp:filesystem': ['files server', 'filesystem'],
  'mcp:memory': ['memory server', 'knowledge graph'],
};

/** Words a find_tools query maps to a family (synonyms; the same table). */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = (s: string): string[] => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const hasPhrase = (text: string, phrase: string): boolean => ` ${text} `.includes(` ${phrase} `);
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'on', 'in', 'for', 'and', 'or', 'with', 'my', 'me', 'it', 'is', 'that', 'this', 'do', 'use', 'some', 'un', 'una', 'el', 'la', 'le', 'les', 'de', 'des', 'du', 'der', 'die', 'das', 'ein', 'eine', 'um', 'uma', 'o', 'il', 'lo', 'di', 'per', 'en', 'et', 'y', 'e', 'und', 'zu']);

// ---------------------------------------------------------------------------------------------
// tool_loads (§4.12)
// ---------------------------------------------------------------------------------------------

/** Z7: 'meant' = near what the message means (src/tool-meaning.ts); for this turn only, not kept like 'asked'. */
export type Reason = 'core' | 'safety' | 'pinned' | 'asked' | 'meant' | 'ref' | 'recent' | 'skill' | 'goal' | 'find' | 'used';

export function ensureLeanTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS tool_loads (
  conversation_id TEXT NOT NULL, tool TEXT NOT NULL, family TEXT NOT NULL, how TEXT NOT NULL,
  first_at TEXT NOT NULL, last_at TEXT NOT NULL, last_turn INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (conversation_id, tool));
CREATE INDEX IF NOT EXISTS tool_loads_recent ON tool_loads(conversation_id, last_turn DESC);`);
}

export interface LoadRow {
  tool: string;
  family: string;
  how: string;
  lastTurn: number;
  uses: number;
  pinned: boolean;
  lastAt: string;
}

export function loadRows(db: DatabaseSync, conversationId: string): LoadRow[] {
  return (db.prepare('SELECT tool, family, how, last_turn, uses, pinned, last_at FROM tool_loads WHERE conversation_id = ? ORDER BY last_turn DESC, last_at DESC').all(conversationId) as Record<string, unknown>[]).map((r) => ({ tool: String(r.tool), family: String(r.family), how: String(r.how), lastTurn: Number(r.last_turn), uses: Number(r.uses), pinned: Number(r.pinned) === 1, lastAt: String(r.last_at) }));
}

export function writeLoad(db: DatabaseSync, conversationId: string, tool: string, family: string, how: string, turn: number, at: string, used = false): void {
  db.prepare(`INSERT INTO tool_loads (conversation_id, tool, family, how, first_at, last_at, last_turn, uses, pinned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
ON CONFLICT(conversation_id, tool) DO UPDATE SET last_at = excluded.last_at, last_turn = MAX(last_turn, excluded.last_turn), uses = uses + excluded.uses, how = CASE WHEN excluded.how = 'used' THEN how ELSE excluded.how END`).run(conversationId, tool, family, how, at, at, turn, used ? 1 : 0);
}

/** /tools +x and -x: a chat's own pins (a tool name, a family id or a server name). */
export function setChatPin(db: DatabaseSync, conversationId: string, name: string, on: boolean, turn: number, at: string): void {
  if (on) db.prepare(`INSERT INTO tool_loads (conversation_id, tool, family, how, first_at, last_at, last_turn, uses, pinned) VALUES (?, ?, ?, 'pin', ?, ?, ?, 0, 1) ON CONFLICT(conversation_id, tool) DO UPDATE SET pinned = 1`).run(conversationId, name, name, at, at, turn);
  else db.prepare('UPDATE tool_loads SET pinned = 0 WHERE conversation_id = ? AND tool = ?').run(conversationId, name);
}

export function leanOff(db: DatabaseSync, conversationId: string): boolean {
  const r = db.prepare('SELECT lean_off FROM conversations WHERE id = ?').get(conversationId) as { lean_off?: number | null } | undefined;
  return Number(r?.lean_off ?? 0) === 1;
}
export function setLeanOff(db: DatabaseSync, conversationId: string, off: boolean): void {
  db.prepare('UPDATE conversations SET lean_off = ? WHERE id = ?').run(off ? 1 : null, conversationId);
}

// ---------------------------------------------------------------------------------------------
// L4 · search (code only)
// ---------------------------------------------------------------------------------------------

interface Scored {
  tool: Tool;
  score: number;
}

/** Scores eligible tools for a query: name words, family label/words, source, description start. */
export function searchTools(eligible: Tool[], query: string, recent: Map<string, number> = new Map()): Scored[] {
  const q = fold(query).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const qw = words(query).filter((w) => !STOP.has(w));
  if (!qw.length) return [];
  // Families whose words the query uses.
  const famHit = new Map<string, number>();
  for (const [fam, list] of Object.entries(FAMILY_WORDS)) for (const p of list) if (hasPhrase(q, p)) famHit.set(fam, (famHit.get(fam) ?? 0) + (p.includes(' ') ? 3 : 2));
  const out: Scored[] = [];
  for (const t of eligible) {
    if (t.spec.name === FIND_TOOLS) continue;
    const f = familyOf(t);
    const nameW = words(t.spec.name.replace(/_/g, ' '));
    const labelW = words(`${f.label} ${f.id.replace(/[:]/g, ' ')} ${t.source ?? ''}`);
    const desc = ` ${words((t.spec.description ?? '').slice(0, 300)).join(' ')} `;
    let s = 0;
    for (const w of qw) {
      const stem = w.length > 5 ? w.slice(0, w.length - 1) : w;
      if (nameW.includes(w)) s += 3;
      else if (nameW.some((n) => n.startsWith(stem) || (n.length > 3 && w.startsWith(n)))) s += 2;
      if (labelW.includes(w)) s += 2;
      if (desc.includes(` ${w} `)) s += 1;
      else if (stem.length >= 4 && desc.includes(` ${stem}`)) s += 0.5;
    }
    s += famHit.get(f.id) ?? famHit.get(f.id.replace(/^mcp:/, '')) ?? 0;
    if (s > 0) out.push({ tool: t, score: s });
  }
  return out.sort((a, b) => b.score - a.score || (recent.get(b.tool.spec.name) ?? 0) - (recent.get(a.tool.spec.name) ?? 0) || a.tool.spec.name.localeCompare(b.tool.spec.name));
}

// ---------------------------------------------------------------------------------------------
// L2/L3 · the turn's tools
// ---------------------------------------------------------------------------------------------

export interface LeanInput {
  /** His message (words and @-references are read from it). */
  text: string;
  mode: 'chat' | 'coding';
  /** The model runs on this computer (the smaller core with `localCore`). */
  local: boolean;
  /** The id of his message this turn (tool_loads.last_turn). */
  turnId: number;
  /** Ids of his last messages in this chat, newest first (stickiness counts his turns). */
  ownerTurnIds: number[];
  /** Text of skills loaded for this turn (tool names in them are offered). */
  skillText?: string;
  /** A goal round or loop tick: earlier rounds' tools are offered. */
  goal?: boolean;
  /** Forced: 'off' (today's list), 'on' (lean whatever the size). */
  force?: 'off' | 'on';
  /** The tool's permission as the owner has it (falls back to the tool's default). */
  permission?: (name: string) => string;
}

// B2: when only part of a big server's tools fit, read-only and status tools come first.
/** Tools that install, download, restart, remove or file things publicly (short names). */
const RISKY_TOOL = /^(install|download|restart|delete|uninstall|deploy|publish)_|^report_issue$|_(remove|delete)$/;
/** His message asks whether something is there or working. */
const STATUS_INTENT = /\b(check|checking|see|running|status|health|healthy|installed|installation|working|online|connected|reachable|alive|up)\b/;
const STATUS_NAME = /stat|health|status|system/;

/** A family's tools in the order to offer them: what his words name, read-only before ask, installers last. */
export function rankFamily(members: Tool[], text: string, permission?: (name: string) => string): string[] {
  const hit = new Map(searchTools(members, text).map((h) => [h.tool.spec.name, h.score]));
  const folded = fold(text).replace(/[^\p{L}\p{N}@]+/gu, ' ');
  const status = STATUS_INTENT.test(fold(text));
  const score = (t: Tool): number => {
    const short = t.spec.name.replace(/^mcp_[^_]+_/, '');
    let s = hit.get(t.spec.name) ?? 0;
    if ((permission?.(t.spec.name) ?? t.defaultPermission) === 'auto') s += 4;
    if (RISKY_TOOL.test(short)) s -= 4;
    s += accountIntentBoost(short, folded);
    if (status && STATUS_NAME.test(short)) s += 8;
    else if (status && STATUS_NAME.test(fold((t.spec.description ?? '').slice(0, 200)))) s += 2;
    return s;
  };
  return members.map((t, i) => ({ n: t.spec.name, s: score(t), i })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.n);
}

export class TurnTools {
  readonly lean: boolean;
  readonly eligible: Tool[];
  /** Offered names in order, with the first reason. */
  readonly offered = new Map<string, Reason>();
  /** Loads made during this turn (the run record and the step line). */
  readonly loaded: { name: string; why: Reason }[] = [];
  finds = 0;
  readonly #queries = new Set<string>();
  readonly #byName = new Map<string, Tool>();
  readonly #set: LeanSettings['tools'];
  readonly #recent: Map<string, number>;
  #sentBefore: string[] | undefined;

  constructor(eligible: Tool[], lean: boolean, set: LeanSettings['tools'], recent: Map<string, number> = new Map()) {
    this.eligible = eligible;
    this.lean = lean;
    this.#set = set;
    this.#recent = recent;
    for (const t of eligible) this.#byName.set(t.spec.name, t);
  }

  get eligibleTokens(): number { return tokensOf(this.eligible); }

  isEligible(name: string): boolean {
    return this.#byName.has(name);
  }
  /** Revocation narrows this turn permanently, including late explicit find_tools loads. */
  revoke(names: ReadonlySet<string>): void {
    for (const name of names) { this.#byName.delete(name); this.offered.delete(name); }
    for (let i = this.eligible.length - 1; i >= 0; i--) if (names.has(this.eligible[i].spec.name)) this.eligible.splice(i, 1);
  }
  /** T174: no longer offered (still eligible: listed in the directory, loadable with find_tools). */
  leaveOut(names: string[]): void {
    for (const n of names) if (n !== FIND_TOOLS) this.offered.delete(n);
  }
  isOffered(name: string): boolean {
    return !this.lean || this.offered.has(name);
  }
  get settings(): LeanSettings['tools'] {
    return this.#set;
  }

  /** Adds tools (eligible only), keeping order (appends). Whole families for SSH and the computer. */
  add(names: string[], why: Reason, record = false): string[] {
    const added: string[] = [];
    for (const n of names) {
      const t = this.#byName.get(n);
      if (!t || this.offered.has(n)) continue;
      this.offered.set(n, why);
      added.push(n);
      if (record) this.loaded.push({ name: n, why });
      const fam = familyOf(t).id;
      if (WHOLE_FAMILIES.has(fam) && !SAFETY_SET.has(n)) {
        for (const o of this.eligible) {
          if (familyOf(o).id !== fam || this.offered.has(o.spec.name)) continue;
          this.offered.set(o.spec.name, why);
          added.push(o.spec.name);
          if (record) this.loaded.push({ name: o.spec.name, why });
        }
      }
    }
    return added;
  }

  /** Loads for the next step (a find, a call to an eligible tool that wasn't offered). */
  load(names: string[], why: Reason): string[] {
    return this.add(names, why, true);
  }

  /** The specs to send now: offered ∩ the turn's current tools (a crisis or a pause can empty them). */
  offeredSpecs(current: Tool[]): ToolSpec[] {
    if (!this.lean) return current.map((t) => t.spec);
    const cur = new Set(current.map((t) => t.spec.name));
    return [...this.offered.keys()].filter((n) => cur.has(n)).map((n) => this.#byName.get(n)!.spec);
  }
  offeredNames(current?: Tool[]): string[] {
    if (!this.lean) return (current ?? this.eligible).map((t) => t.spec.name);
    const cur = current ? new Set(current.map((t) => t.spec.name)) : undefined;
    return [...this.offered.keys()].filter((n) => !cur || cur.has(n));
  }
  offeredTokens(): number {
    return this.lean ? tokensOf([...this.offered.keys()].map((n) => this.#byName.get(n)!)) : this.eligibleTokens;
  }

  /** Preview without consuming the delta; commit once at the actual provider boundary. */
  stepRecord(current = this.eligible, commit = true): { lean: boolean; offered: string[]; loaded: { name: string; why: Reason }[]; eligible: number; eligibleTokens: number; offeredTokens: number } {
    const specs = this.offeredSpecs(current);
    const now = specs.map(spec => spec.name);
    const prev = this.#sentBefore;
    if (commit) this.#sentBefore = now;
    const offered = prev ? [...now.filter(n => !prev.includes(n)).map(n => `+${n}`), ...prev.filter(n => !now.includes(n)).map(n => `-${n}`)] : now;
    return { lean: this.lean, offered, loaded: [...this.loaded], eligible: current.length, eligibleTokens: tokensOf(current), offeredTokens: tokensOf(specs.map(spec => ({ spec }))) };
  }

  /** Deferred families: eligible but not offered, with counts. */
  deferred(): { id: string; label: string; count: number; total: number; names: string[] }[] {
    const fams = new Map<string, { id: string; label: string; count: number; total: number; names: string[]; recent: number }>();
    for (const t of this.eligible) {
      const f = familyOf(t);
      const e = fams.get(f.id) ?? { id: f.id, label: f.label, count: 0, total: 0, names: [], recent: 0 };
      e.total++;
      if (!this.offered.has(t.spec.name)) {
        e.count++;
        e.names.push(t.spec.name);
      }
      e.recent = Math.max(e.recent, this.#recent.get(t.spec.name) ?? 0);
      fams.set(f.id, e);
    }
    return [...fams.values()].filter((f) => f.count > 0).sort((a, b) => b.recent - a.recent || b.count - a.count || a.label.localeCompare(b.label)).map(({ recent: _r, ...f }) => f);
  }

  /** L5: one line per family not (fully) offered, ≤ 600 characters. */
  directory(): string {
    const fams = this.deferred();
    const parts: string[] = [];
    let len = 0;
    for (let i = 0; i < fams.length; i++) {
      const f = fams[i];
      const sample = f.names.slice(0, 4).map((n) => shortName(n)).join(', ');
      const part = `${f.label} (${f.count < f.total ? `${f.count} more of ${f.total}` : f.count}: ${sample})`;
      if (len + part.length > 600) {
        parts.push(`… and ${fams.length - i} more groups`);
        break;
      }
      parts.push(part);
      len += part.length + 3;
    }
    return parts.join(' · ');
  }

  /** find_tools (§4.7). */
  find(args: Record<string, unknown>, owner: string): string {
    this.finds++;
    if (this.finds > this.#set.findsPerTurn) return `You've looked ${this.finds - 1} times this turn. Ask ${owner} which tool they mean, or carry on with what you have.`;
    const want = Array.isArray(args.load) ? args.load.map((x) => String(x)).filter((n) => this.#byName.has(n)) : [];
    const query = String(args.query ?? '').trim().slice(0, 200);
    if (want.length) {
      const got = this.load(want.slice(0, this.#set.perFind), 'find');
      return got.length ? `Loaded for your next step (${got.length}): ${got.map((n) => this.#line(n)).join(', ')}.` : 'Those are already loaded.';
    }
    if (!query) return 'Say what you want to do in a few words, like find_tools("create a GitHub issue").';
    const key = fold(query);
    if (this.#queries.has(key)) return `You already looked for '${query}' this turn; what it found is loaded. Use those tools, or ask ${owner}.`;
    this.#queries.add(key);
    const hits = searchTools(this.eligible, query, this.#recent).slice(0, 8);
    if (!hits.length) return `Nothing here matches '${query}'. These groups exist: ${this.directory() || 'none'}`;
    const toLoad = hits.filter((h) => !this.offered.has(h.tool.spec.name)).slice(0, this.#set.perFind).map((h) => h.tool.spec.name);
    const loaded = this.load(toLoad, 'find');
    const have = hits.filter((h) => this.offered.has(h.tool.spec.name) && !loaded.includes(h.tool.spec.name)).map((h) => h.tool.spec.name);
    const rest = hits.map((h) => h.tool.spec.name).filter((n) => !loaded.includes(n) && !have.includes(n));
    const lines: string[] = [];
    if (loaded.length) lines.push(`Loaded for your next step (${loaded.length}): ${loaded.map((n) => this.#line(n)).join(', ')}.`);
    if (have.length) lines.push(`Already yours: ${have.join(', ')}.`);
    if (rest.length) lines.push(`Also found (not loaded): ${rest.join(', ')}.`, 'Say find_tools with load: [...] to load any of these.');
    return lines.join('\n');
  }

  #line(n: string): string {
    const t = this.#byName.get(n)!;
    const d = (t.spec.description ?? '').replace(/^\[[^\]]+\]\s*/, '').replace(/\s+/g, ' ').split(/(?<=\.)\s/)[0].slice(0, 80);
    return d ? `${n} (${d})` : n;
  }
}

const shortName = (n: string): string => n.replace(/^mcp_[^_]+_/, '').replace(/^(pc|ssh|browser|board|card|gmail|calendar|github|home|team|redteam)_/, '').replace(/_/g, ' ');

/**
 * L2: whether this turn is lean, and its first offered set with a reason per tool. Pure apart from
 * reading tool_loads; code only.
 */
export function leanFor(set: LeanSettings['tools'], eligible: Tool[], input: LeanInput, loads: LoadRow[] = [], chatPins: string[] = []): TurnTools {
  const recentRank = new Map<string, number>();
  loads.forEach((r, i) => recentRank.set(r.tool, loads.length - i));
  const total = tokensOf(eligible.filter((t) => t.spec.name !== FIND_TOOLS));
  const on = input.force === 'off' ? false : input.force === 'on' ? true : set.mode === 'off' ? false : set.mode === 'always' ? true : total > set.aboveTokens;
  const usable = on ? eligible : eligible.filter((t) => t.spec.name !== FIND_TOOLS);
  const tt = new TurnTools(usable, on, set, recentRank);
  if (!on) return tt;
  const names = new Set(eligible.map((t) => t.spec.name));
  // 1. core, safety, pins
  let core: string[] = input.mode === 'coding' ? [...CORE_CODING] : [...CORE_CHAT];
  if (set.localCore && input.local) core = core.filter((n) => names.has(n)).slice(0, 7);
  tt.add(core, 'core');
  tt.add([...SAFETY_PINS], 'safety');
  const pinNames = (pins: string[]) => eligible.filter((t) => pins.includes(t.spec.name) || pins.includes(familyOf(t).id) || pins.includes(familyOf(t).id.replace(/^(mcp|plugin):/, ''))).map((t) => t.spec.name);
  tt.add(pinNames(set.pins), 'pinned');
  tt.add(pinNames(chatPins), 'pinned');
  // 2. asked: a tool, a server/plugin, a family by its words
  const text = fold(input.text).replace(/[^\p{L}\p{N}@:_]+/gu, ' ');
  const plain = text.replace(/[_:@]/g, ' ');
  const asked: string[] = [];
  const famAsked = new Set<string>();
  for (const t of eligible) {
    const n = t.spec.name;
    const short = n.replace(/^mcp_[^_]+_/, '');
    if (hasPhrase(text, n) || (short !== n && short.includes('_') && short.length >= 6 && hasPhrase(text, short))) asked.push(n);
    const f = familyOf(t);
    if (f.kind === 'mcp' || f.kind === 'plugin') {
      const server = fold(f.id.split(':')[1] ?? '');
      if ((server.length >= 3 && hasPhrase(plain, server)) || hasPhrase(plain, fold(f.label))) famAsked.add(f.id);
    }
  }
  for (const [fam, list] of Object.entries(FAMILY_WORDS)) if (list.some((p) => hasPhrase(plain, p))) famAsked.add(fam);
  // T165: everyday asks as shapes ("has the school sent anything", "reply to Maria's note"), src/lean-accounts.ts.
  for (const [fam, shapes] of Object.entries(ACCOUNT_FAMILY_SHAPES)) if (shapes.some((re) => re.test(plain))) famAsked.add(fam);
  if (DO_WORDS.test(plain) && (PC_THINGS.test(plain) || CHECKUP_REF.test(fold(input.text)))) famAsked.add('computer');
  tt.add(asked, 'asked');
  // T157: a day or a time brings the connected calendar's two tools (src/lean-accounts.ts).
  if (CALENDAR_TIME.test(plain) || CALENDAR_WHEN.test(plain)) tt.add(CALENDAR_ON_TIME.filter((n) => names.has(n)), 'asked');
  for (const fam of famAsked) {
    const all = eligible.filter((t) => familyOf(t).id === fam || (fam === 'github' && familyOf(t).id === 'mcp:github') || (fam === 'browser' && familyOf(t).id === 'mcp:playwright'));
    // T165: two mailboxes: one copy (gmail_* or mail_*) of each mail tool takes a place, not both.
    const twin = mailCopyToDrop(all.map((t) => t.spec.name), plain);
    const members = twin.size ? all.filter((t) => !twin.has(t.spec.name)) : all;
    if (!members.length) continue;
    if (members.length <= 12) tt.add(members.map((t) => t.spec.name), 'asked');
    else tt.add(rankFamily(members, input.text, input.permission).slice(0, 12), 'asked');
  }
  // 3. @-references
  if (/@url:/i.test(input.text)) tt.add(['web_fetch'], 'ref');
  if (/@(file|folder|diff|branch|problem)\b/i.test(input.text)) tt.add(['read_file', 'list_dir', 'search', 'edit_file', ...(/@(diff|branch)\b/i.test(input.text) ? ['git'] : [])], 'ref');
  // 4. recent (sticky) / 6. goal
  const oldest = input.ownerTurnIds[Math.min(set.stickyTurns, input.ownerTurnIds.length) - 1] ?? 0;
  const recent = loads.filter((r) => !r.pinned && (input.goal || r.lastTurn >= oldest)).slice(0, set.maxLoaded).map((r) => r.tool);
  tt.add(recent, input.goal ? 'goal' : 'recent');
  // 5. skill
  if (input.skillText) {
    const sk = input.skillText;
    tt.add(eligible.filter((t) => t.spec.name.length >= 4 && new RegExp(`\\b${t.spec.name}\\b`).test(sk)).map((t) => t.spec.name), 'skill');
  }
  // 7. find_tools last
  tt.add([FIND_TOOLS], 'core');
  return tt;
}

/**
 * EC21: whether run_code is offered in this step: the setting is on (and no policy pin), not a
 * partner or group chat, and the turn needs many tool calls: a coding chat, or 2+ calls already.
 */
export function codeModeOffer(o: { on: boolean; mode: 'chat' | 'coding'; callsThisTurn: number; partner?: boolean; group?: boolean }): boolean {
  if (!o.on || o.partner || o.group) return false;
  return o.mode === 'coding' || o.callsThisTurn >= 2;
}

/** The find_tools tool (family help, runs on its own; offered only in lean turns). */
export function findToolsTool(): Tool {
  return {
    spec: {
      name: FIND_TOOLS,
      description: "Look up tools you don't have yet and load them for your next step. Use plain words for the job ('create a GitHub issue', 'click a button on a web page'). Only tools the owner allows here can be found.",
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What you want to do, in a few words.' },
          load: { type: 'array', items: { type: 'string' }, description: 'Exact tool names from an earlier find_tools result to load.' },
        },
      },
    },
    defaultPermission: 'auto',
    source: 'built-in',
    summarize: (a) => `Looked up tools: ${String(a.query ?? (Array.isArray(a.load) ? a.load.join(', ') : '')).slice(0, 80)}`,
    run: async (args, ctx) => (ctx.lean ? ctx.lean.find(args) : 'Every tool you may use here is already in your list.'),
  };
}

/** A schema line for an eligible tool she called without having it ("Here are the fields it takes"). */
export function schemaHint(tool: Tool): string {
  return `Here are the fields it takes: ${JSON.stringify(tool.spec.parameters ?? {}).slice(0, 1000)}`;
}

// B2: an argument error that lists allowed values (zod's "expected one of", JSON-schema enum errors).
const ENUM_ERROR = /expected one of|one of the allowed values|invalid enum value|must be one of|allowed values:/i;
export const ARG_RETRY = 'Your arguments were invalid and nothing ran. Fix them using the allowed values above and call the tool again, or use find_tools for a better tool, before answering.';

/** The failing field's allowed values from the tool's own schema, then the retry line ('' for other errors). */
export function argErrorHint(tool: Tool, output: string): string {
  if (!ENUM_ERROR.test(output)) return '';
  const path = (/\bat ([A-Za-z_][\w.]*)\s*$/m.exec(output)?.[1]?.split('.') ?? /(?:\bat |data|instancePath["': ]*)\/([\w/]+)/.exec(output)?.[1]?.split('/') ?? []).filter((k) => k && !/^\d+$/.test(k));
  let node = rec(tool.spec.parameters);
  for (const k of path) node = rec(rec(node.properties)[k] ?? rec(rec(node.items).properties)[k]);
  const allowed = Array.isArray(node.enum) ? node.enum : [];
  const line = path.length && allowed.length ? `Allowed values for "${path.join('.')}": ${allowed.map((v) => JSON.stringify(v)).join(', ')}.\n` : '';
  return `${line}${ARG_RETRY}`;
}

// ---------------------------------------------------------------------------------------------
// Outside a turn: /tools, GET /api/conversations/:id/tools, GET /api/lean/measure
// ---------------------------------------------------------------------------------------------

/** The eligible list for an owner chat, the main gates of runTurn applied (no model, no turn). */
export function eligibleFor(app: AppContext, conv: Pick<Conversation, 'private' | 'partner' | 'channel' | 'mode'> & Partial<Pick<Conversation, 'channelKey' | 'id'>>): Tool[] {
  if (conv.partner) return [];
  const s = app.settings.get();
  const OFF = (n: string) => n.startsWith('errand_') || n.startsWith('support_') || n.startsWith('remote_') || ['gdoc_', 'gsheet_', 'excel_', 'word_', 'slack_'].some((p) => n.startsWith(p)) || n === 'teams_post' || n === 'phone_call' || n === 'send_file' || n === 'web_fetch' || n === 'web_search' || n === 'find_product' || n === 'stores_near' || n.startsWith('product_watch_') || n === 'delegate_task' || n === 'git_push' || /^(market_quote|sports_scores|sports_schedule|sports_standings|odds_lines|watch_add|portfolio_show|team_follow|schedule_to_calendar|team_news|odds_compare|list_share|task_assign|invoice_send)$/.test(n) || /^(home_|mcp_|gmail_|mail_|calendar_|github_)/.test(n) || n === 'friend_time' || n === 'records_report';
  const work = conv.channel.endsWith('-work');
  let tools = app.tools.enabled(s.toolPermissions).filter((t) => !(conv.private && OFF(t.spec.name)));
  if (!checkpointAllowed(app, conv)) tools = tools.filter(t => t.spec.name !== 'project_checkpoint');
  if (!continuityAllowed(app, conv as Conversation) || conv.id && !continuityForTurn(app, conv.id)) tools = tools.filter(t => !SESSION_TOOLS.has(t.spec.name));
  // R1B2: the same owner-seat binding the turn uses (no seat, paused setting, adult off: not offered).
  if (!sceneCanonPreview(app, conv as Partial<Conversation>)) tools = tools.filter(t => t.spec.name !== SCENE_CANON_TOOL);
  if (conv.private || work) tools = tools.filter((t) => !t.spec.name.startsWith('ssh_'));
  if (work) tools = tools.filter((t) => !t.spec.name.startsWith('pc_') && t.spec.name !== 'moments');
  if (conv.private) tools = tools.filter((t) => !t.spec.name.startsWith('agenda_'));
  if (!app.tools.get(FIND_TOOLS)) tools.push(findToolsTool());
  return tools;
}

/** What this chat's turn would be offered now (no message): the /tools answer and the fill. */
export function planFor(app: AppContext, conv: Conversation, text = ''): TurnTools {
  const set = leanSettings(app).tools;
  ensureLeanTables(app.store.db);
  const loads = loadRows(app.store.db, conv.id);
  const ownerIds = app.store.messages(conv.id).filter((m) => m.role === 'user').map((m) => m.id).reverse();
  return leanFor(set, eligibleFor(app, conv), { text, mode: conv.mode === 'coding' ? 'coding' : 'chat', local: false, turnId: ownerIds[0] ?? 0, ownerTurnIds: ownerIds, force: leanOff(app.store.db, conv.id) ? 'off' : undefined }, loads, loads.filter((r) => r.pinned).map((r) => r.tool));
}

const kTok = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** /tools (zero model calls), §4.9. */
export function toolsReport(app: AppContext, conv: Conversation): string {
  const tt = planFor(app, conv);
  const all = tt.eligible.filter((t) => t.spec.name !== FIND_TOOLS);
  if (!all.length) return 'No tools in this chat.';
  if (!tt.lean) return `Tools here: all ${all.length} offered (about ${kTok(tt.eligibleTokens)} tokens a step).${leanOff(app.store.db, conv.id) ? '\n/tools lean: back to the short list' : ''}`;
  const byFam = (names: string[]) => {
    const m = new Map<string, string[]>();
    for (const n of names) {
      const t = all.find((x) => x.spec.name === n);
      if (!t) continue;
      const l = familyOf(t).label;
      m.set(l, [...(m.get(l) ?? []), shortName(n)]);
    }
    return [...m.entries()];
  };
  const offered = tt.offeredNames();
  const safety = offered.filter((n) => tt.offered.get(n) === 'safety');
  const main = offered.filter((n) => tt.offered.get(n) !== 'safety' && n !== FIND_TOOLS);
  const looked = loadRows(app.store.db, conv.id).filter((r) => (r.how === 'find' || r.how === 'used') && offered.includes(r.tool)).map((r) => r.tool);
  const lines = [
    `Tools here: ${offered.length} of ${all.length + 1} offered (about ${kTok(tt.offeredTokens())} of ${kTok(tt.eligibleTokens)} tokens a step).`,
    `Offered: ${byFam(main).map(([l]) => l).join(', ')}${safety.length ? ` · safety: ${safety.map(shortName).join(', ')}` : ''}`,
  ];
  if (looked.length) lines.push(`Looked up lately: ${byFam(looked).map(([l, n]) => `${l} (${n.join(', ')})`).join('; ')}.`);
  const more = tt.deferred().slice(0, 8).map((f) => `${f.label} (${f.count})`);
  if (more.length) lines.push(`More on request: ${more.join(', ')}${tt.deferred().length > 8 ? '…' : ''}`);
  lines.push('/tools all: every tool in this chat · /tools lean: back to the short list · /tools +github: always offer here');
  return lines.join('\n');
}

/** GET /api/conversations/:id/tools. */
export function toolsView(app: AppContext, conv: Conversation): Record<string, unknown> {
  const tt = planFor(app, conv);
  const loads = loadRows(app.store.db, conv.id);
  return {
    lean: tt.lean,
    leanOff: leanOff(app.store.db, conv.id),
    offered: tt.offeredNames().map((n) => {
      const t = tt.eligible.find((x) => x.spec.name === n)!;
      return { name: n, family: familyOf(t).label, familyId: familyOf(t).id, why: tt.offered.get(n) ?? 'core', tokens: specTokens(t) };
    }),
    deferred: tt.deferred().map((f) => ({ id: f.id, label: f.label, count: f.count })),
    pins: loads.filter((r) => r.pinned).map((r) => r.tool),
    eligible: tt.eligible.length,
    eligibleTokens: tt.eligibleTokens,
    offeredTokens: tt.offeredTokens(),
  };
}

/** GET /api/lean/measure: an everyday chat and a coding chat as they'd be now. */
export function measure(app: AppContext): Record<string, unknown> {
  const set = leanSettings(app).tools;
  const one = (mode: 'chat' | 'coding') => {
    const el = eligibleFor(app, { private: false, partner: null, channel: 'web', mode });
    const tt = leanFor(set, el, { text: '', mode, local: false, turnId: 0, ownerTurnIds: [] });
    const fams = new Map<string, { label: string; tools: number; tokens: number }>();
    for (const t of el) {
      const f = familyOf(t);
      const e = fams.get(f.id) ?? { label: f.label, tools: 0, tokens: 0 };
      e.tools++;
      e.tokens += specTokens(t);
      fams.set(f.id, e);
    }
    return { tools: el.filter((t) => t.spec.name !== FIND_TOOLS).length, tokens: tokensOf(el.filter((t) => t.spec.name !== FIND_TOOLS)), lean: tt.lean, offered: tt.offeredNames().length, offeredTokens: tt.offeredTokens(), families: [...fams.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.tokens - a.tokens) };
  };
  return { chat: one('chat'), coding: one('coding'), settings: set };
}
