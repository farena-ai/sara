// T117 (G13): "Export this chat" as Markdown or JSON, with its steps (tool calls) and their outputs,
// secrets scrubbed; and the JSON brought back in (Settings → Move in and export → Bring your history)
// with the same messages and steps. Never-stored chats are never exported: nothing of them may be
// written anywhere, a file included. Off the record and private chats export like anywhere else the
// owner reads them (the file goes to the person asking, no copy stays on the server).
import { BRAND } from './identity.ts';
import type { Redactor } from './redact.ts';
import { cleanTags, type Conversation, type ConversationMode, type StoredMessage } from './store.ts';
import type { AppContext } from './chat.ts';

export const CHAT_EXPORT_FORMAT = 'sara-chat';
export const CHAT_EXPORT_VERSION = 1;
/** A step's output in the Markdown file is cut here (the JSON keeps it whole). */
const MD_OUTPUT_MAX = 4000;

/** Sara's redactor plus the extra shapes the move-in collector scrubs (JWTs, chat-bot tokens). */
export function scrubSecrets(redactor: Pick<Redactor, 'redact'>, s: string): string {
  return redactor
    .redact(String(s ?? ''))
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .replace(/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, '[REDACTED]');
}

export interface ExportStep {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
export interface ExportMessage {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  at: string;
  /** Assistant: the steps she asked for in this message. */
  toolCalls?: ExportStep[];
  /** Tool: which step this is the output of. */
  tool?: { callId: string; name: string; args?: unknown; status?: string; ms?: number };
  /** Pictures sent with the message (counted; the pictures stay on the server). */
  pictures?: number;
}
export interface ChatExport {
  format: typeof CHAT_EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  /** The product the file came from, and the companion's name in it. */
  from: string;
  companion: string;
  chat: { id: string; title: string; mode: ConversationMode; private: boolean; channel: string; partner: string | null; project: string | null; tags: string[]; createdAt: string; updatedAt: string };
  messages: ExportMessage[];
  /** How many secrets were taken out. */
  scrubbed: number;
}

/** Why this chat can't be exported (undefined = it can). */
export function exportRefusal(o: { neverStored?: boolean; demo?: boolean }): string | undefined {
  if (o.neverStored) return 'Never stored chats are never exported: nothing of them is written anywhere.';
  if (o.demo) return 'Not in the demo.';
  return undefined;
}

const marks = (s: string) => (s.match(/\[REDACTED/g) ?? []).length;

/** The chat as an export (scrubbed). Notices, system rows and messages she was told to forget stay out. */
export function buildChatExport(conv: Conversation, messages: readonly StoredMessage[], deps: { redactor: Pick<Redactor, 'redact'>; companion: string; project?: string | null; now: Date }): ChatExport {
  let scrubbed = 0;
  const scrub = (s: string) => {
    const out = scrubSecrets(deps.redactor, s);
    scrubbed += Math.max(0, marks(out) - marks(String(s ?? '')));
    return out;
  };
  const scrubValue = (v: unknown): unknown => (typeof v === 'string' ? scrub(v) : Array.isArray(v) ? v.map(scrubValue) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, scrubValue(x)])) : v);
  const out: ExportMessage[] = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') continue;
    if (m.meta?.forgotten === true) continue;
    const at = m.createdAt;
    if (m.role === 'tool') {
      const meta = m.meta ?? {};
      out.push({
        role: 'tool',
        text: scrub(m.content),
        at,
        tool: { callId: String(meta.toolCallId ?? ''), name: String(meta.name ?? 'tool').slice(0, 80), ...(meta.args !== undefined ? { args: scrubValue(meta.args) } : {}), ...(typeof meta.status === 'string' ? { status: meta.status } : {}), ...(typeof meta.ms === 'number' ? { ms: meta.ms } : {}) },
      });
      continue;
    }
    const calls = Array.isArray(m.meta?.toolCalls) ? (m.meta!.toolCalls as { id?: unknown; name?: unknown; arguments?: unknown }[]) : [];
    const pictures = Array.isArray(m.meta?.images) ? (m.meta!.images as unknown[]).length : 0;
    out.push({
      role: m.role,
      text: scrub(m.content),
      at,
      ...(m.role === 'assistant' && calls.length ? { toolCalls: calls.map((c) => ({ id: String(c.id ?? ''), name: String(c.name ?? 'tool').slice(0, 80), arguments: (scrubValue(c.arguments && typeof c.arguments === 'object' ? c.arguments : {}) as Record<string, unknown>) })) } : {}),
      ...(pictures ? { pictures } : {}),
    });
  }
  return {
    format: CHAT_EXPORT_FORMAT,
    version: CHAT_EXPORT_VERSION,
    exportedAt: deps.now.toISOString(),
    from: BRAND,
    companion: deps.companion.slice(0, 60),
    chat: { id: conv.id, title: scrub(conv.title).slice(0, 200), mode: conv.mode, private: conv.private, channel: conv.channel, partner: conv.partner, project: deps.project ?? null, tags: conv.tags ?? [], createdAt: conv.createdAt, updatedAt: conv.updatedAt },
    messages: out,
    scrubbed,
  };
}

/** A code fence longer than any run of backticks in the text. */
function fence(text: string, lang = ''): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((x) => x.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

const when = (iso: string) => iso.replace('T', ' ').slice(0, 16);

/** The same export as a Markdown file someone can read. */
export function chatMarkdown(e: ChatExport): string {
  const lines: string[] = [`# ${e.chat.title.replace(/\s+/g, ' ') || 'Chat'}`, ''];
  const facts = [`Exported from ${e.from} on ${e.exportedAt.slice(0, 10)}`, `with ${e.companion}`];
  if (e.chat.mode === 'coding') facts.push('coding chat');
  if (e.chat.project) facts.push(`project ${e.chat.project}`);
  if (e.chat.private) facts.push('private');
  lines.push(`_${facts.join(' · ')}. Started ${when(e.chat.createdAt)}._`, '');
  if (e.scrubbed) lines.push(`_${e.scrubbed} secret${e.scrubbed === 1 ? ' was' : 's were'} taken out ([REDACTED])._`, '');
  for (const m of e.messages) {
    if (m.role === 'tool') {
      const t = m.tool!;
      const about = [t.status, typeof t.ms === 'number' ? `${t.ms} ms` : ''].filter(Boolean).join(', ');
      const text = m.text.length > MD_OUTPUT_MAX ? `${m.text.slice(0, MD_OUTPUT_MAX)}\n… (cut here; the JSON export has all of it)` : m.text;
      lines.push(`Output of **${t.name}**${about ? ` (${about})` : ''}:`, '', fence(text || '(no output)'), '');
      continue;
    }
    lines.push(`### ${m.role === 'user' ? 'You' : e.companion} · ${when(m.at)}`, '');
    if (m.text.trim()) lines.push(m.text.trim(), '');
    if (m.pictures) lines.push(`_${m.pictures} picture${m.pictures === 1 ? '' : 's'} sent (not in this file)._`, '');
    for (const c of m.toolCalls ?? []) lines.push(`Step: **${c.name}**`, '', fence(JSON.stringify(c.arguments, null, 2), 'json'), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export const isChatExport = (v: unknown): v is ChatExport => Boolean(v && typeof v === 'object' && (v as { format?: unknown }).format === CHAT_EXPORT_FORMAT);

const str = (v: unknown, max: number, fallback = ''): string => (typeof v === 'string' ? v.slice(0, max) : fallback);
const iso = (v: unknown, fallback: string): string => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : fallback);

/** Checks a file someone uploads (any shape) and returns a clean export, or throws in plain words. */
export function readChatExport(v: unknown, now: Date): ChatExport {
  if (!isChatExport(v)) throw new Error(`Not a ${BRAND} chat export.`);
  if (typeof v.version !== 'number' || v.version > CHAT_EXPORT_VERSION) throw new Error(`This chat export is from a newer ${BRAND} (version ${String(v.version)}). Update first, then bring it in.`);
  const c = (v.chat && typeof v.chat === 'object' ? v.chat : {}) as Partial<ChatExport['chat']>;
  const at0 = now.toISOString();
  const messages: ExportMessage[] = [];
  for (const raw of Array.isArray(v.messages) ? v.messages : []) {
    const m = (raw && typeof raw === 'object' ? raw : {}) as Partial<ExportMessage>;
    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') continue;
    const at = iso(m.at, messages.at(-1)?.at ?? iso(c.createdAt, at0));
    if (m.role === 'tool') {
      const t = (m.tool && typeof m.tool === 'object' ? m.tool : {}) as Partial<NonNullable<ExportMessage['tool']>>;
      messages.push({ role: 'tool', text: str(m.text, 200_000), at, tool: { callId: str(t.callId, 200), name: str(t.name, 80, 'tool'), ...(t.args !== undefined ? { args: t.args } : {}), ...(typeof t.status === 'string' ? { status: t.status.slice(0, 40) } : {}), ...(typeof t.ms === 'number' && Number.isFinite(t.ms) ? { ms: t.ms } : {}) } });
      continue;
    }
    const calls = m.role === 'assistant' && Array.isArray(m.toolCalls) ? m.toolCalls.filter((x) => x && typeof x === 'object').map((x) => ({ id: str(x.id, 200), name: str(x.name, 80, 'tool'), arguments: x.arguments && typeof x.arguments === 'object' && !Array.isArray(x.arguments) ? x.arguments : {} })) : [];
    messages.push({ role: m.role, text: str(m.text, 200_000), at, ...(calls.length ? { toolCalls: calls } : {}), ...(typeof m.pictures === 'number' && m.pictures > 0 ? { pictures: Math.floor(m.pictures) } : {}) });
  }
  const id = str(c.id, 100).trim();
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(id)) throw new Error('This chat export has no chat id.');
  return {
    format: CHAT_EXPORT_FORMAT,
    version: v.version,
    exportedAt: iso(v.exportedAt, at0),
    from: str(v.from, 60, BRAND),
    companion: str(v.companion, 60),
    chat: {
      id,
      title: str(c.title, 120).replace(/\s+/g, ' ').trim() || 'Imported chat',
      mode: c.mode === 'coding' ? 'coding' : 'chat',
      // Private stays private (local models only); only an explicit false is not private.
      private: c.private !== false,
      channel: str(c.channel, 40, 'web'),
      partner: typeof c.partner === 'string' && c.partner.trim() ? c.partner.slice(0, 80) : null,
      project: typeof c.project === 'string' && c.project.trim() ? c.project.trim().slice(0, 80) : null,
      tags: cleanTags(Array.isArray(c.tags) ? c.tags.slice(0, 8) : []),
      createdAt: iso(c.createdAt, messages[0]?.at ?? at0),
      updatedAt: iso(c.updatedAt, messages.at(-1)?.at ?? at0),
    },
    messages,
    scrubbed: typeof v.scrubbed === 'number' ? v.scrubbed : 0,
  };
}

/**
 * Brings an export back as a chat of this server, with the same messages and steps. The chat keeps
 * its id, so bringing the same file twice adds nothing. Her lines are her own (`herPast`); every
 * message is marked imported, so nothing in it counts as something the owner just said. Secrets are
 * scrubbed again on the way in.
 */
export function importChatExport(app: AppContext, e: ChatExport): { id: string; already: boolean; messages: number } {
  const db = app.store.db;
  if (app.store.getConversation(e.chat.id)) return { id: e.chat.id, already: true, messages: 0 };
  const scrub = (s: string) => scrubSecrets(app.redactor, s);
  // A plain channel name comes back as itself (an adult or group chat stays one); anything else is a web chat.
  const channel = /^[a-z][a-z0-9-]{0,39}$/.test(e.chat.channel) && !e.chat.channel.startsWith('import-') ? e.chat.channel : 'web';
  let projectId: number | null = null;
  if (e.chat.project && app.planner) {
    try {
      projectId = app.planner.projectId(e.chat.project);
    } catch {
      projectId = null;
    }
  }
  const mark = { importedFrom: CHAT_EXPORT_FORMAT, herPast: true };
  const ins = db.prepare('INSERT INTO messages (conversation_id, role, content, created_at, meta) VALUES (?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO conversations (id, title, provider_id, model, workspace, mode, private, channel, channel_key, partner, project_id, archived_at, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?)').run(
      e.chat.id,
      scrub(e.chat.title),
      'main',
      e.chat.mode,
      e.chat.private ? 1 : 0,
      channel,
      e.chat.partner,
      projectId,
      e.chat.createdAt,
      e.chat.updatedAt,
    );
    if (e.chat.tags.length) db.prepare('UPDATE conversations SET tags = ? WHERE id = ?').run(JSON.stringify(e.chat.tags), e.chat.id);
    let last = 0;
    for (const m of e.messages) {
      const meta: Record<string, unknown> =
        m.role === 'tool'
          ? { ...mark, toolCallId: m.tool!.callId, name: m.tool!.name, ...(m.tool!.args !== undefined ? { args: app.redactor.redactValue(m.tool!.args) } : {}), ...(m.tool!.status ? { status: m.tool!.status } : {}), ...(m.tool!.ms !== undefined ? { ms: m.tool!.ms } : {}) }
          : { ...mark, ...(m.toolCalls?.length ? { toolCalls: app.redactor.redactValue(m.toolCalls) } : {}), ...(m.pictures ? { attachments: [`${m.pictures} picture${m.pictures === 1 ? '' : 's'}`] } : {}) };
      last = Number(ins.run(e.chat.id, m.role, scrub(m.text), m.at, JSON.stringify(meta)).lastInsertRowid);
    }
    db.exec('COMMIT');
    // Her everyday memory job leaves it alone (it was hers already; learning is the importer's choice).
    if (last) app.memory?.setState(e.chat.id, { summarizedThrough: last, lastError: null });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { id: e.chat.id, already: false, messages: e.messages.length };
}
