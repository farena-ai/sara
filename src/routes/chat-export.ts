// T117 (G13): GET /api/conversations/<id>/export?format=md|json: the chat as a file, with its steps
// and their outputs, secrets scrubbed (src/chat-export.ts). Never-stored chats are refused; the demo
// has no exports. Bringing the JSON back in goes through Bring your history (src/history-import/).
import { audit } from '../audit-trail.ts';
import { buildChatExport, chatMarkdown, exportRefusal } from '../chat-export.ts';
import { HttpError, SECURITY_HEADERS } from '../http.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** A plain file name from the chat's title ("fix-the-login-test"). */
export function exportFileName(title: string, day: string, ext: 'md' | 'json'): string {
  const slug = title.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').toLowerCase().slice(0, 60).replace(/-$/, '');
  return `${slug || 'chat'}-${day}.${ext}`;
}

export function createChatExportRoutes(ctx: RouteCtx): RouteHandler {
  const { opts, app, ctxOf } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c] = parts;
    if (a !== 'conversations' || !b || c !== 'export' || parts.length !== 3 || method !== 'GET') return NEXT;
    const why = exportRefusal({ neverStored: ctx.neverStored?.(b) === true, demo: Boolean(opts.demo || app.demo) });
    if (why) throw new HttpError(opts.demo || app.demo ? 403 : 409, why, { refused: true });
    const cx = ctxOf(b);
    const conv = cx.store.getConversation(b);
    if (!conv) throw new HttpError(404, 'Conversation not found');
    const format = new URL(req.url ?? '/', 'http://x').searchParams.get('format') === 'json' ? 'json' : 'md';
    const project = conv.projectId !== null ? (app.planner?.projects(true).find((p) => p.id === conv.projectId)?.name ?? null) : null;
    const e = buildChatExport(conv, cx.store.messages(b), { redactor: app.redactor, companion: app.persona.name, project, now: app.now() });
    const body = format === 'json' ? `${JSON.stringify(e, null, 1)}\n` : chatMarkdown(e);
    // The audit row names the chat and the format, never its words.
    audit({ action: 'chat.export', target: `conversation:${cx === app ? b : 'off-record'}`, keys: [format] });
    const name = exportFileName(e.chat.title, app.now().toISOString().slice(0, 10), format);
    res.writeHead(200, { 'content-type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', ...SECURITY_HEADERS });
    res.end(body);
    return true;
  };
}
