import type { ToolSpec } from '../providers/types.ts';
import type { SandboxInfo } from './sandbox.ts';

export type Permission = 'auto' | 'ask' | 'never';
/** make_document: the made document a shared file is (the chat's document card). */
export interface MadeRef {
  id: number;
  format: string;
  version: number;
  title: string;
  /** S7: the person's own Word file kept exactly (filled, revised, made ready to sign): no remaking. */
  kept?: boolean;
  /** T90: a whole web page she wrote (its scripts run in the chat's sandboxed viewer). */
  live?: boolean;
}
export const PERMISSIONS: readonly Permission[] = ['auto', 'ask', 'never'];

/** T172 (G1): what a picture handed to the picture model is: a web page's screenshot, any picture (a workspace file, a photo), a device's screen. */
export type DescribeKind = 'page' | 'picture' | 'screen';

export interface ToolContext {
  /** Absolute path of the conversation's workspace directory (created if missing). */
  workspaceDir: string;
  signal: AbortSignal;
  sandbox: SandboxInfo;
  /** Allow web_fetch to reach private/loopback addresses (off by default). */
  allowPrivateNetwork?: boolean;
  /** 3.1.2: this reply's web reading tally (not-found guesses, bot walls, how many pages). */
  webTurn?: import('../web-guard.ts').WebTurn;
  /** X0 (src/taint.ts): other people's words (a page, an email, an MCP answer) are in play in this chat. */
  outsideWords?: boolean;
  /** T180: tells the chat how far a long step is (bytes or items done, of the total); live only, never stored. */
  progress?: import('../tool-progress.ts').ProgressReport;
  /** Conversation the call came from (planner tools deliver reminders there). */
  conversationId?: string;
  /** The companion's name (git commits in the workspace are made under it). */
  companionName?: string;
  /** T208 D item 28: the chat's project secrets as environment values for her commands (src/platform/secrets.ts). */
  commandEnv?: () => Record<string, string>;
  /** Attach a stored picture (upload id) to Sara's reply (share_photo / take_photo). */
  attachImage?: (uploadId: string) => void;
  /** B2: saves picture bytes from a tool (an MCP image block) as an upload; returns its id (throws if not a picture). */
  saveImage?: (bytes: Buffer) => string;
  /** Phase 115 (BR1): a file send_file shared (its `shared_files` id): a chip on her reply, sent by chat apps after the turn. */
  attachFile?: (file: { id: string; name: string; mime: string; bytes: number; caption?: string; made?: MadeRef }) => void;
  /** Phase 49: a picture the model looks at together with this tool's result (upload id). */
  showModel?: (uploadId: string) => void;
  /** Phase 49: a screenshot for the proof strip on her final message (upload id). */
  attachProof?: (uploadId: string) => void;
  /** Phase 49: whether this turn's model can see pictures. */
  canSee?: boolean;
  /** Phase 49: a short description of a picture from the owner's picture (vision) model, if set. */
  /** T172: `kind` says what the picture is (default 'page': a screenshot of a web page), so the prompt fits it; T173: any other text is a question of its own. */
  describeImage?: (img: { mime: string; data: string }, kind?: DescribeKind | (string & {})) => Promise<string | undefined>;
  /** Phase 49: the testing browser may open public web addresses (web tools allowed, not private). */
  webAllowed?: boolean;
  /**
   * Phase 87: this turn's model runs on the owner's own hardware (a local provider, not an Ollama
   * cloud model). Pictures of the owner's screen marked "local models only" (and everything in
   * private local mode) go to the model only when this is true.
   */
  modelLocal?: boolean;
  /** Phase 87: a step thumbnail for the run record (320 px JPEG, already redacted on the device). */
  recordThumb?: (img: { mime: string; data: Buffer }) => void;
  /** Phase 87: the run this call belongs to (sent to the hands with each op). */
  runId?: number;
  /**
   * Phase 92: the "Seeing your screen" model (route `screen`, else Looking at pictures) describes a
   * desktop picture for a talking model that can't see it; `local` says whether that model runs on
   * the owner's own hardware (pictures marked local-only never go to one that doesn't).
   */
  screenModel?: { local: boolean; describe: (img: { mime: string; data: string }) => Promise<string | undefined> };
  /** C3: an MCP tool's app (MCP Apps), shown with the result in the web chat. */
  attachAppCard?: (card: import('./mcp.ts').McpAppCard) => void;
  /** Phase 98: a plugin tool's own card (data in Sara's card schema) shown under the step. */
  attachCard?: (card: import('../hooks.ts').PluginCard) => void;
  /** Phase 123 (LEAN §4.7): this turn's lean tool list (find_tools loads into it). */
  lean?: { find: (args: Record<string, unknown>) => string };
  /** Host-bound current owner-session authority; never reconstructed from model arguments. */
  sessionContinuity?: {
    context: (args: { action: 'list' } | { action: 'read'; conversationId: string; before?: number }) => Promise<string>;
    handoff: (args: { targetId: string; text: string; expectedId: number }) => Promise<string>;
  };
  /** R1B2: host-bound shared-scene canon of the current owner seat; never reconstructed from model arguments. */
  sceneCanon?: {
    read: () => Promise<string>;
    set: (args: { key: string; text: string; expectedRevision: number }) => Promise<string>;
    retire: (args: { key: string; expectedRevision: number }) => Promise<string>;
  };
}

export interface Tool {
  spec: ToolSpec;
  defaultPermission: Permission;
  /** Hidden from the model when this returns false (e.g. not configured). */
  isAvailable?: () => boolean;
  /**
   * Runs commands the model writes (shell, background jobs, coding agents). Without a sandbox these
   * ask the owner before every run unless the owner explicitly chose otherwise (Phase 46).
   */
  runsCommands?: boolean;
  /**
   * The call only reads, searches, looks or fetches: an owner's "Interrupt now" may cancel it
   * mid-way (src/pending.ts `interruptible` also knows the built-in read-only tools by name).
   */
  interruptible?: boolean;
  /**
   * fixreceipts: true = a call changes something (it backs "I did it" claims), false = it only reads
   * or looks. Most tools need not say: src/tools/effects.ts works it out (asks first, interruptible,
   * the verb in the name); say it when the name can't tell (test/fixreceipts.test.ts lists those).
   */
  changes?: boolean;
  /**
   * Phase 73: calls that ask the owner first even when the tool is set to run on its own (the
   * "ask first" list: e.g. ssh_run with rm -rf, shutdown, a changed firewall).
   */
  asksFirst?: (args: Record<string, unknown>) => boolean;
  /**
   * Count-first tools (gmail_organize): work out what the call would touch before the approval
   * point, e.g. count the matching emails. `summary` replaces the card's line, `detail` adds a
   * structured section to the card, `ask` makes this call ask even when the tool is allowed, and
   * `refuse` ends the call with that text (nothing asked, nothing changed).
   */
  prepare?: (args: Record<string, unknown>, ctx: { signal: AbortSignal; conversationId?: string; replay?: boolean }) => Promise<Prepared>;
  /** C8: what one call costs in US dollars (null = it costs money, amount unknown; 0 or unset = free). */
  cost?: number | null;
  /** Source label for the settings UI, e.g. "built-in" or "MCP: github". */
  source?: string;
  /** Short human-readable description of a call, for the activity log and approval cards. */
  summarize(args: Record<string, unknown>): string;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<string>;
}

/** What a count-first tool found before asking (see Tool.prepare). */
export interface Prepared {
  summary?: string;
  detail?: ApprovalDetail;
  ask?: boolean;
  refuse?: string;
  /** Phase 88: a computer-use card (what she would do where; the answers it offers). */
  computer?: ComputerApproval;
  /** Phase 88: told how the owner answered the card ("Allow for this task", "Always on this site"). */
  answered?: (allowed: boolean, how?: string) => void;
  /**
   * Phase 96: the owner's own standing OK for exactly this call (a skill whose scripts he lets run
   * without asking, or "Allow for this task" on its card): a tool set to ask runs without a card.
   * Never turns "never" on, and chat.ts ignores it in turns from other apps.
   */
  auto?: boolean;
  /** Phase 96: the skill card's section (a script and its first lines, a SKILL.md draft, a change). */
  skill?: SkillCard;
}

/** Extra structured content for an approval card (drawn by the web app; every value is plain text). */
export type ApprovalDetail = GmailApproval | NpmApproval;

/** Phase 96: a skill card (a script to run, a skill to save, a change to one). */
export type SkillCard = SkillApproval | SkillDraftApproval | SkillChangeApproval;

/** Phase 96: a skill's script wants to run (the skill, where it lives, its first 40 lines, the arguments). */
export interface SkillApproval {
  kind: 'skill';
  skill: string;
  scope: string;
  source: string;
  script: string;
  head: string;
  args: string[];
  /** The skill's allowed-tools field: shown, never trusted. */
  allowedTools?: string;
  /** 3.3.0: the skill's description (what it is for), for the card's "It will: …". */
  about?: string;
  choices: ('once' | 'task')[];
}
/** Phase 96: skill_save's card shows the SKILL.md she wants to write. */
export interface SkillDraftApproval {
  kind: 'skill-draft';
  skill: string;
  skillMd: string;
  exists: boolean;
}
/** Phase 96: skill_update's card shows what changes, and why. */
export interface SkillChangeApproval {
  kind: 'skill-change';
  skill: string;
  scope: string;
  why: string;
  before: { description: string; body: string };
  after: { description: string; body: string };
}

/** Phase 88: a computer-use card: what she wants to do where, and the answers it offers. */
export interface ComputerApproval {
  kind: 'computer';
  /** click / type / select / keys / upload; Phase 90: login (sign in with a saved login, `name` = its name) */
  action: string;
  site: string;
  computer: string;
  /** What she acts on ("button “Place order”"), plain text. */
  target: string;
  /** The target's role and name (the page words it in the app's language). */
  role?: string;
  name?: string;
  /** The text she would type (secrets never; cut to 200 characters). */
  text?: string;
  /** Phase 91: login from the owner's password manager(s) on that computer (their names: \"Bitwarden\"). */
  managers?: string[];
  /** Payments and account settings ask every time (no "for this task", no "always"); so does a saved login (Phase 90). */
  risk: 'normal' | 'send' | 'payment' | 'account' | 'login';
  why: string;
  /** The answers on this card besides Don't: once, task, always, free (HANDSFREE: "Let her finish this task"). */
  choices: ('once' | 'task' | 'always' | 'free')[];
}

export type GmailApproval = {
  kind: 'gmail';
  action: string;
  count: number;
  /** The count stopped at the cap: there are at least this many. */
  capped: boolean;
  cap: number;
  query: string;
  /** What the date words were read as (e.g. "up to the end of Oct 1, 2026"). */
  dates?: string;
  label?: string;
  samples: { from: string; subject: string; date?: string }[];
  /** It will run as a background task (progress above the chat, can be stopped). */
  background: boolean;
  /** Trash and spam ask every time. */
  alwaysAsks: boolean;
  /** For an undo: what it reverses. */
  undoOf?: string;
  /** M1: another mailbox than Gmail ("Outlook", "Mail") and its address. */
  provider?: string;
  account?: string;
};

/**
 * T176 (C34): npm_install's card: what the registry says before anything runs. `source` is where
 * the name came from (a store recipe, the tool server's settings, the project's package.json, or
 * only her request); `lookAlike` is a known package the name only resembles (the card says so).
 */
export type NpmApproval = {
  kind: 'npm';
  name: string;
  version: string;
  publisher?: string;
  command: string;
  where: 'project' | 'tools';
  folder: string;
  server?: string;
  source: 'store' | 'settings' | 'package.json' | 'request';
  lookAlike?: string;
  deprecated?: string;
  /** A project install that adds the package to package.json. */
  adds: boolean;
};

/** An error whose message is shown to the model as the tool result. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

export function str(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new ToolError(`Missing required argument "${key}".`);
    return '';
  }
  if (typeof v !== 'string') throw new ToolError(`Argument "${key}" must be a string.`);
  return v;
}

export function num(args: Record<string, unknown>, key: string, fallback: number): number {
  const v = args[key];
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ToolError(`Argument "${key}" must be a number.`);
  return n;
}

/** Keeps the head and tail of long output so both the start and the end (errors) survive. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  return `${text.slice(0, half)}\n\n… [${text.length - max} characters omitted] …\n\n${text.slice(-half)}`;
}
