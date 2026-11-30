// T117 (G13): coding sessions from Claude Code and Codex CLI, brought in as coding chats in a project.
// Both write one JSON object per line (JSONL). Formats as observed and publicly described (checked
// 2026-11):
// - Claude Code (~/.claude/projects/<folder>/<session>.jsonl): lines { type: 'user' | 'assistant' |
//   'summary' | 'system' | …, sessionId, cwd, timestamp, isMeta?, isSidechain?, message: { role,
//   content: string | [{ type: 'text' | 'thinking' | 'tool_use' | 'tool_result', … }] } }. One
//   reply is often split over several lines (one content block each).
// - Codex CLI (~/.codex/sessions/YYYY/MM/DD/rollout-….jsonl): lines { timestamp, type:
//   'session_meta' | 'response_item' | 'event_msg' | 'turn_context', payload }, where a response item
//   is { type: 'message', role, content: [{ type: 'input_text' | 'output_text', text }] },
//   { type: 'function_call', name, arguments, call_id }, { type: 'function_call_output' },
//   { type: 'reasoning' } … Older files have no envelope (the items are the lines; the first line is
//   { id, timestamp, instructions }).
// Only the folder's last name is kept (it names the project); the full path never is. What the
// steps did comes in as one short "Steps:" line under her reply; their outputs are counted, not kept.
import { clipText, type ImportedConversation, type ImportedMessage, isoTime, noSkips, type ParsedExport, type SkipCounts } from './types.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined);
const MAX_STEPS_SHOWN = 12;
const CODEX_ITEMS = new Set(['message', 'function_call', 'function_call_output', 'reasoning', 'local_shell_call', 'custom_tool_call', 'custom_tool_call_output', 'web_search_call']);

/** A file (or one of several) of session lines, with its name for a fallback id. */
export interface SessionFile {
  name: string;
  lines: unknown[];
}

export function looksLikeClaudeCode(lines: unknown[]): boolean {
  return lines.some((l) => {
    const o = obj(l);
    return Boolean(o && (o.type === 'user' || o.type === 'assistant') && obj(o.message) && typeof o.sessionId === 'string');
  });
}

export function looksLikeCodex(lines: unknown[]): boolean {
  return lines.some((l) => {
    const o = obj(l);
    if (!o) return false;
    if (o.type === 'session_meta' || (o.type === 'response_item' && obj(o.payload))) return true;
    return o.type === 'message' && typeof o.role === 'string' && Array.isArray(o.content) && o.content.some((b) => /^(input|output)_text$/.test(String(obj(b)?.type ?? '')));
  });
}

/** The project's name: the last part of the folder the session ran in. */
export function projectOf(cwd: unknown): string | null {
  if (typeof cwd !== 'string' || !cwd.trim()) return null;
  const last = cwd.trim().replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '';
  if (/^[A-Za-z]:$/.test(last)) return null;
  const name = last.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 80);
  return name || null;
}

/** "Bash: npm test" for a step (the one argument that says what it did). */
export function stepLabel(name: string, args: unknown): string {
  const a = obj(args) ?? {};
  let what: unknown = a.command ?? a.cmd ?? a.file_path ?? a.path ?? a.pattern ?? a.url ?? a.query ?? a.description;
  if (Array.isArray(what)) {
    const parts = what.map(String);
    // ["bash", "-lc", "npm test"] → npm test
    what = parts.length === 3 && /(^|\/)(ba|z)?sh$/.test(parts[0]) && parts[1].startsWith('-') ? parts[2] : parts.join(' ');
  }
  const text = typeof what === 'string' ? what.replace(/\s+/g, ' ').trim() : '';
  return text ? `${name}: ${text.length > 80 ? `${text.slice(0, 79)}…` : text}` : name;
}

/** The files an apply_patch touched ("*** Update File: src/a.ts"). */
function patchLabel(input: unknown): string {
  const files = [...String(input ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1].trim());
  return files.length ? `apply_patch: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}` : 'apply_patch';
}

function stepsLine(steps: string[]): string {
  if (!steps.length) return '';
  const shown = steps.slice(0, MAX_STEPS_SHOWN).join(' · ');
  return `Steps (${steps.length}): ${shown}${steps.length > MAX_STEPS_SHOWN ? ` · and ${steps.length - MAX_STEPS_SHOWN} more` : ''}`;
}

/** Collects a session's turns: her consecutive lines become one reply, with their steps under it. */
export class Turns {
  readonly messages: ImportedMessage[] = [];
  #texts: string[] = [];
  #steps: string[] = [];
  #at = '';
  #last: string;
  constructor(start: string) {
    this.#last = start;
  }
  time(v: unknown): string {
    let at = isoTime(v) ?? this.#last;
    if (at < this.#last) at = this.#last;
    this.#last = at;
    return at;
  }
  user(text: string, at: string): void {
    this.flush();
    this.messages.push({ role: 'user', text: clipText(text), createdAt: at });
  }
  text(text: string, at: string): void {
    this.#at ||= at;
    this.#texts.push(text);
  }
  step(label: string, at: string): void {
    this.#at ||= at;
    this.#steps.push(label);
  }
  flush(): void {
    const text = [this.#texts.join('\n\n').trim(), stepsLine(this.#steps)].filter(Boolean).join('\n\n');
    if (text) this.messages.push({ role: 'assistant', text: clipText(text), createdAt: this.#at || this.#last });
    this.#texts = [];
    this.#steps = [];
    this.#at = '';
  }
}

const titleOf = (msgs: ImportedMessage[]) => msgs.find((m) => m.role === 'user')?.text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Coding session';
/** Lines Claude Code writes for slash commands and their output (not something the person said). */
const CC_COMMAND = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr)>/;
/** Context Codex puts in front of a session as user lines. */
const CODEX_CONTEXT = /^\s*(<environment_context>|<user_instructions>|<user_shell_command>|# AGENTS\.md instructions)/;

export function finish(id: string, title: string | undefined, cwd: unknown, t: Turns, created: string, skipped: SkipCounts, out: ImportedConversation[]): void {
  t.flush();
  if (!t.messages.some((m) => m.role === 'user')) {
    skipped.emptyConversations++;
    return;
  }
  out.push({
    sourceId: id,
    title: (title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || titleOf(t.messages),
    createdAt: created,
    updatedAt: t.messages.at(-1)!.createdAt,
    messages: t.messages,
    coding: { project: projectOf(cwd) },
  });
}

export function parseClaudeCode(files: SessionFile[], now: Date): ParsedExport {
  const skipped = noSkips();
  const conversations: ImportedConversation[] = [];
  // A session can be split over files (a resumed session): lines are grouped by sessionId.
  const sessions = new Map<string, { lines: Obj[]; summary?: string }>();
  const summaries = new Map<string, string>();
  for (const f of files) {
    const fallback = f.name.replace(/^.*\//, '').replace(/\.jsonl$/i, '') || 'session';
    for (const raw of f.lines) {
      const l = obj(raw);
      if (!l) continue;
      if (l.type === 'summary') {
        if (typeof l.summary === 'string' && typeof l.leafUuid === 'string') summaries.set(l.leafUuid, l.summary);
        continue;
      }
      if (l.type !== 'user' && l.type !== 'assistant') continue;
      const id = typeof l.sessionId === 'string' && l.sessionId ? l.sessionId : fallback;
      const s = sessions.get(id) ?? { lines: [] };
      s.lines.push(l);
      sessions.set(id, s);
    }
  }
  for (const [id, s] of sessions) {
    const lines = [...s.lines].sort((a, b) => String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')));
    const created = isoTime(lines[0]?.timestamp) ?? now.toISOString();
    const t = new Turns(created);
    let cwd: unknown;
    let title: string | undefined;
    for (const l of lines) {
      cwd ??= l.cwd;
      if (typeof l.uuid === 'string' && summaries.has(l.uuid)) title = summaries.get(l.uuid);
      // Side tasks (sub-agents) and lines the tool wrote for itself are not the conversation.
      if (l.isSidechain === true) {
        skipped.hidden++;
        continue;
      }
      if (l.isMeta === true) {
        skipped.system++;
        continue;
      }
      const m = obj(l.message) ?? {};
      const at = t.time(l.timestamp);
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content.map(obj).filter((b): b is Obj => Boolean(b)) : [];
      if (l.type === 'user') {
        const texts: string[] = [];
        for (const b of blocks) {
          if (b.type === 'tool_result') skipped.tool++;
          else if (b.type === 'image') skipped.images++;
          else if (b.type === 'text' && typeof b.text === 'string') {
            if (CC_COMMAND.test(b.text)) skipped.system++;
            else if (b.text.trim()) texts.push(b.text);
          }
        }
        if (texts.length) t.user(texts.join('\n').trim(), at);
        continue;
      }
      for (const b of blocks) {
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) t.text(b.text.trim(), at);
        else if (b.type === 'tool_use' || b.type === 'server_tool_use') t.step(stepLabel(String(b.name ?? 'tool'), b.input), at);
        else if (b.type === 'thinking' || b.type === 'redacted_thinking') skipped.hidden++;
      }
    }
    finish(id, title ?? s.summary, cwd, t, created, skipped, conversations);
  }
  return { source: 'claudecode', conversations, skipped };
}

export function parseCodex(files: SessionFile[], now: Date): ParsedExport {
  const skipped = noSkips();
  const conversations: ImportedConversation[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    let id = f.name.replace(/^.*\//, '').replace(/\.jsonl$/i, '').replace(/^rollout-/, '') || 'session';
    let cwd: unknown;
    let created: string | undefined;
    const items: { item: Obj; at: unknown }[] = [];
    for (const raw of f.lines) {
      const l = obj(raw);
      if (!l) continue;
      if (l.type === 'session_meta') {
        const p = obj(l.payload) ?? {};
        if (typeof p.id === 'string' && p.id) id = p.id;
        cwd ??= p.cwd;
        created ??= isoTime(p.timestamp) ?? isoTime(l.timestamp);
        continue;
      }
      if (l.type === 'turn_context') {
        cwd ??= obj(l.payload)?.cwd;
        continue;
      }
      if (l.type === 'response_item' && obj(l.payload)) {
        items.push({ item: obj(l.payload)!, at: l.timestamp });
        continue;
      }
      if (typeof l.type === 'string' && CODEX_ITEMS.has(l.type)) {
        items.push({ item: l, at: l.timestamp });
        continue;
      }
      // The older first line: { id, timestamp, instructions }.
      if (!l.type && typeof l.id === 'string' && 'instructions' in l) {
        id = l.id;
        created ??= isoTime(l.timestamp);
      }
      // event_msg lines repeat what the response items say; state lines hold nothing to read.
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const start = created ?? isoTime(items[0]?.at) ?? now.toISOString();
    const t = new Turns(start);
    for (const { item, at: rawAt } of items) {
      const at = t.time(rawAt);
      const type = String(item.type ?? '');
      if (type === 'message') {
        const texts = (Array.isArray(item.content) ? item.content : []).map(obj).filter((b): b is Obj => Boolean(b) && typeof b!.text === 'string').map((b) => String(b.text));
        if (item.role === 'user') {
          const said = texts.filter((x) => {
            if (CODEX_CONTEXT.test(x)) {
              skipped.system++;
              return false;
            }
            return Boolean(x.trim());
          });
          if (said.length) t.user(said.join('\n').trim(), at);
        } else if (item.role === 'assistant') {
          const text = texts.join('\n').trim();
          if (text) t.text(text, at);
        } else skipped.system++;
      } else if (type === 'function_call') {
        let args: unknown = item.arguments;
        try {
          if (typeof args === 'string') args = JSON.parse(args);
        } catch {
          /* not JSON: shown by name */
        }
        t.step(stepLabel(String(item.name ?? 'tool'), args), at);
      } else if (type === 'local_shell_call') {
        t.step(stepLabel('shell', obj(item.action) ?? {}), at);
      } else if (type === 'custom_tool_call') {
        t.step(item.name === 'apply_patch' ? patchLabel(item.input) : String(item.name ?? 'tool'), at);
      } else if (type === 'web_search_call') {
        t.step(stepLabel('web_search', obj(item.action) ?? {}), at);
      } else if (type === 'function_call_output' || type === 'custom_tool_call_output') skipped.tool++;
      else if (type === 'reasoning') skipped.hidden++;
    }
    finish(id, undefined, cwd, t, start, skipped, conversations);
  }
  return { source: 'codex', conversations, skipped };
}
