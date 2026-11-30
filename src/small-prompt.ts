// T174: her instructions and the short tool list sized to a small context.
//
// On an Ollama daemon that runs the model on the processor, Noetrel asks for an 8k context
// (src/model-context.ts CPU_CTX): more makes every turn there much slower. Her instructions plus the
// short tool list had grown to fill most of 8k, so the prompt check (src/providers/openai-compatible.ts
// fitOllamaCall) raised the context on every turn (16k with a few tools; 32k on a full install, whose
// instructions and tools were about 46,000 characters). Here, when the context is that small, the
// base prompt is sized to a share of it: the short tool list is used even when the tools would
// otherwise all be sent, guidance sections follow the tools actually offered, the least needed
// optional sections go first, then the least likely tools (a coding chat keeps its file, command,
// to-do and reminder tools, up to 55%). Her identity, the honesty rule, her
// boundaries, the crisis and danger guidance, the safety notes for this reply and every tool's own
// rules stay whole. Tools left out stay findable with find_tools (the directory lists them).
import { CHARS_PER_TOKEN } from './model-context.ts';
import { FIND_TOOLS, searchTools, type Reason, type TurnTools } from './lean.ts';
import type { Tool } from './tools/types.ts';
import type { ToolSpec } from './providers/types.ts';

export const SMALL_PROMPT = {
  /** At or below this context (tokens) the base prompt is sized to fit. */
  maxCtx: 8_192,
  /** Instructions plus tools: at most this share of the context. */
  share: 0.45,
  /** The everyday tools may take them up to this share (then the rest of the tools give way). */
  everydayShare: 0.55,
  /** Of that, the instructions take at most this share (the tools get what they leave). */
  instructions: 0.65,
  /** Room kept for the turn's short system notes added after her instructions (the model and time lines). */
  notes: 600,
  /** The tools that match the message best, kept whatever the size. */
  keepBest: 2,
  /** A match this strong (a word of the tool's name) keeps a tool past the ones the message does not name. */
  strong: 2,
};

/** Characters the instructions and tools may take together this turn, or undefined when the context is not small. */
export function smallPromptChars(numCtx: number | undefined): number | undefined {
  if (!numCtx || numCtx > SMALL_PROMPT.maxCtx) return undefined;
  return Math.floor(numCtx * SMALL_PROMPT.share * CHARS_PER_TOKEN);
}

/**
 * Optional sections, the first one left out first. Anything not named here stays: who she is, the
 * honesty rule, boundaries, the hard-talk and danger guidance, what she can do, the time, what she
 * remembers, the project and coding steps, the language, the safety notes, and the rules that go
 * with a tool she is offered (money, health, bets, shopping, servers, her computer…).
 */
const OPTIONAL: RegExp[] = [
  /^## What you're into lately\b/,
  /^## Lately in your other conversations\b/,
  /^## Your life\b/,
  /^## Coming up\b/,
  /^## Your day\b/,
  /^## Skills\b/,
  /^## Web apps: see it run\b/,
  /^## Questions about this app\b/,
  /^## Ask how it went\b/,
  /^## He asked you to bring this up\b/,
  /^## While you work together\b/,
  /^## How you feel\b/,
  /^## Making documents\b/,
  /^## Asking .+ to pick\b/,
  /^## Looking things up on the web\b/,
  /^## Keeping track of things\b/,
  /^## Doing something together\b/,
  /^## Getting facts right\b/,
];

/** Leaves out optional sections (in OPTIONAL's order) until the instructions fit `maxChars`. */
export function fitSections(system: string, maxChars: number): string {
  if (system.length <= maxChars) return system;
  const parts = system.split(/\n\n(?=## )/);
  let len = system.length;
  for (const re of OPTIONAL) {
    if (len <= maxChars) break;
    const i = parts.findIndex((p) => re.test(p));
    if (i < 1) continue; // never the opening part
    len -= parts[i]!.length + 2;
    parts.splice(i, 1);
  }
  return parts.join('\n\n');
}

/** Characters one tool takes in the request (as the provider sends it). */
export const specChars = (spec: ToolSpec): number => JSON.stringify({ type: 'function', function: { name: spec.name, description: spec.description, parameters: spec.parameters } }).length + 1;

/** Reasons a tool may be left out for, the first left out first; the others (pins, references, skills, finds, use) stay. */
const DROP_ORDER: Reason[] = ['recent', 'meant', 'goal', 'safety', 'core', 'asked'];
/** Always offered: stopping what she started. */
const ALWAYS = new Set([FIND_TOOLS, 'stop_job']);
/**
 * A coding chat's everyday tools at a small context: the files and commands, then the planner's
 * to-dos and reminders; offered and never left out (the tail gives way, up to everydayShare). A
 * plain chat has none: its tools compete by how well they match the message (that offered more).
 */
export const EVERYDAY_CODING = ['read_file', 'edit_file', 'write_file', 'shell', 'search', 'list_dir', 'todo', 'remind'] as const;

/** The everyday tools this turn can have (eligible): a coding chat's set, none in a plain chat. */
export function everydayFor(turnTools: TurnTools, coding = false): string[] {
  return coding ? EVERYDAY_CODING.filter((n) => turnTools.isEligible(n)) : [];
}

/**
 * Leaves the least likely offered tools out until the offered specs fit `maxChars`. First the
 * pinned stop/revoke tools the message does not name (stop_job itself always stays), then tools
 * whose names the message does not use before those it does; within each, older recent loads,
 * meaning matches, the core list and asked-for tools, in that order, the latest in the list first
 * (the lists are ranked). The best few matches for the message go last, only past `hardMax`;
 * find_tools, stop_job and `keep` (the everyday tools) are never left out. Left-out tools are listed
 * in her directory and can be loaded with find_tools. Returns what was left out.
 */
export function trimOffered(turnTools: TurnTools, current: Tool[], maxChars: number, text: string, keep: ReadonlySet<string> = new Set(), hardMax = maxChars): string[] {
  if (!turnTools.lean) return [];
  const specs = turnTools.offeredSpecs(current);
  let size = specs.reduce((n, s) => n + specChars(s), 0);
  if (size <= maxChars) return [];
  const sizeOf = new Map(specs.map((s) => [s.name, specChars(s)]));
  const score = new Map(searchTools(current, text).map((h) => [h.tool.spec.name, h.score]));
  const sc = (n: string): number => score.get(n) ?? 0;
  const rank = (why: Reason): number => DROP_ORDER.indexOf(why);
  const order = [...turnTools.offered.entries()].map(([name, why], i) => ({ name, why, i })).filter((x) => sizeOf.has(x.name) && !ALWAYS.has(x.name) && !keep.has(x.name) && rank(x.why) >= 0);
  // The best matches: the strongest name matches, then the first asked-for tools (the lean list ranks them).
  const best = new Set([...order.filter((x) => sc(x.name) >= SMALL_PROMPT.strong).sort((a, b) => sc(b.name) - sc(a.name) || a.i - b.i), ...order.filter((x) => x.why === 'asked')].map((x) => x.name).slice(0, SMALL_PROMPT.keepBest));
  const strong = (x: { name: string }): number => (sc(x.name) >= SMALL_PROMPT.strong ? 1 : 0);
  const pin = (x: { name: string; why: Reason }): number => (x.why === 'safety' && !strong(x) ? 0 : 1);
  const dropOrder = order.sort((a, b) => pin(a) - pin(b) || strong(a) - strong(b) || rank(a.why) - rank(b.why) || b.i - a.i);
  const dropped: string[] = [];
  // The best matches go last of all (only when the everyday tools need their room).
  for (const x of [...dropOrder.filter((y) => !best.has(y.name)), ...dropOrder.filter((y) => best.has(y.name)).reverse()]) {
    if (size <= maxChars) break;
    if (best.has(x.name) && size <= hardMax) break;
    size -= sizeOf.get(x.name)!;
    dropped.push(x.name);
  }
  turnTools.leaveOut(dropped);
  return dropped;
}

/**
 * One step's instructions sized to a small context: built from the tools offered (so guidance for a
 * tool that is not offered is left out), optional sections left out to the instructions' share, the
 * offered tools trimmed to what is left, then built again so the names line matches the tools sent.
 */
export function fitSmallPrompt(build: (offered: Tool[]) => string, turnTools: TurnTools, tools: Tool[], fitChars: number, text: string, coding = false): { system: string; dropped: string[] } {
  const offered = () => (turnTools.lean ? tools.filter((t) => turnTools.isOffered(t.spec.name)) : tools);
  const cap = Math.floor(fitChars * SMALL_PROMPT.instructions);
  // The everyday tools first: offered and kept; the tools' room grows up to everydayShare for them.
  const everyday = turnTools.lean ? everydayFor(turnTools, coding) : [];
  turnTools.add(everyday, 'core');
  let system = fitSections(build(offered()), cap);
  const room = fitChars - system.length - SMALL_PROMPT.notes;
  const keep = new Set(everyday);
  const keptSize = tools.filter((t) => keep.has(t.spec.name) || ALWAYS.has(t.spec.name)).reduce((n, t) => n + (turnTools.isOffered(t.spec.name) ? specChars(t.spec) : 0), 0);
  const hard = Math.floor((fitChars * SMALL_PROMPT.everydayShare) / SMALL_PROMPT.share) - system.length - SMALL_PROMPT.notes;
  const dropped = trimOffered(turnTools, tools, Math.min(Math.max(room, keptSize), hard), text, keep, hard);
  if (dropped.length) system = fitSections(build(offered()), cap);
  return { system, dropped };
}
