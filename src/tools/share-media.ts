// T90: a video (or other file) a tool made, put in the chat it was made for, so it plays inline in
// the message (web/media-inline.js) the same way a file shared with send_file does. Kept with the
// same rules as send_file: this conversation only, the daily file limit, the "keep sent files" days.
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { fileQuotaHit, recordShared, sharedDir } from '../bridges/media.ts';
import type { ToolContext } from './types.ts';

async function fileSha(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

/** Shares the file at `path` in the tool's chat; false when there is no chat to put it in or the limit is reached. */
export async function shareFileInChat(app: AppContext, ctx: ToolContext, f: { path: string; name: string; mime: string }): Promise<boolean> {
  const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
  if (!conv || !ctx.attachFile || !existsSync(f.path)) return false;
  const bytes = statSync(f.path).size;
  if (fileQuotaHit(app, bytes)) return false;
  const copy = join(sharedDir(app), await fileSha(f.path));
  if (!existsSync(copy)) copyFileSync(f.path, copy);
  const keep = (app.settings.get() as { chats?: { media?: { sentKeepDays?: number } } }).chats?.media?.sentKeepDays;
  const days = [7, 30, 90].includes(Number(keep)) ? Number(keep) : 30;
  const ch = conv.channel;
  const id = recordShared(app, { conversationId: conv.id, direction: 'out', bridge: ch.startsWith('telegram') ? 'telegram' : ch.startsWith('discord') ? 'discord' : ch.startsWith('plugin-') ? ch : 'web', chatKey: conv.channelKey ?? conv.id, sender: 'her', kind: 'file', name: f.name, mime: f.mime, bytes, path: copy, status: 'ok', expiresAt: new Date(app.now().getTime() + days * 86_400_000).toISOString() });
  ctx.attachFile({ id, name: f.name, mime: f.mime, bytes });
  return true;
}
