// T163: a Claude Code, Codex or Cursor session that went on after it was brought in. On the next Bring in
// its new messages are added to the chat that came from it (append only, no duplicates). A session file
// only grows, so the messages brought in before must be the start of the new read, in order, each with
// the same writer, time and text; the last of them may have grown (more of her reply or more steps under
// it) and gets its new text. Nothing she or the person wrote here in that chat is touched. When the old
// and new copies don't line up (the session was rewritten, or this is an older copy), nothing is added.
import type { AppContext } from '../chat.ts';
import { scrubSecrets } from '../chat-export.ts';
import type { ImportedConversation } from './types.ts';

type Row = Record<string, unknown>;

export interface Growth {
  /** The new messages, scrubbed, ready to store. */
  add: { role: 'user' | 'assistant'; content: string; createdAt: string; attachments?: string[] }[];
  /** The last message brought in before, when its text grew. */
  grown?: { id: number; content: string };
}

/** What a session that is already here has that the chat doesn't (null: nothing new, or it doesn't line up). */
export function growthOf(app: AppContext, conversationId: string, c: ImportedConversation): Growth | null {
  if (!c.coding) return null;
  const had = app.store.db
    .prepare("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? AND json_extract(meta, '$.importedFrom') IS NOT NULL ORDER BY id")
    .all(conversationId) as Row[];
  if (!had.length || c.messages.length < had.length) return null;
  const scrub = (s: string) => scrubSecrets(app.redactor, s);
  const texts = c.messages.slice(0, had.length).map((m) => scrub(m.text));
  for (let i = 0; i < had.length; i++) {
    const m = c.messages[i];
    const h = had[i];
    if (m.role !== h.role || Date.parse(m.createdAt) !== Date.parse(String(h.created_at))) return null;
    if (i < had.length - 1 && texts[i] !== String(h.content)) return null;
  }
  const last = had[had.length - 1];
  const now = texts[had.length - 1];
  const grown = now !== String(last.content) && now.length > String(last.content).length ? { id: Number(last.id), content: now } : undefined;
  const add = c.messages.slice(had.length).map((m) => ({ role: m.role, content: scrub(m.text), createdAt: m.createdAt, ...(m.attachments ? { attachments: m.attachments } : {}) }));
  if (!add.length && !grown) return null;
  return { add, ...(grown ? { grown } : {}) };
}
