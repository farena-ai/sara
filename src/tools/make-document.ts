// make_document (docs/DOCUMENTS.md): she makes real files. Word, PDF, Excel, PowerPoint, Markdown,
// CSV or a web page, from Markdown (the one thing every model needs to write) or, for spreadsheets
// and slides, from sheets or slides directly. The file is saved in her Library and arrives in the
// chat as a card with Download, Open and Make changes; chat apps (Telegram, Discord) get the file
// itself. Built in, for the owner and every household member (each in their own space), and it
// works in private local mode: nothing is fetched and nothing leaves the server.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { fileQuotaHit, recordShared, sha256, sharedDir } from '../bridges/media.ts';
import { DocError, FORMAT_LABEL, madeDocs, makeDocument } from '../documents/make.ts';
import { FORMATS, isHtmlPage, TEMPLATES } from '../documents/spec.ts';
import { humanize, isAssignment, isChild, proseWords, writingFor, type WritingStyle } from '../humanize.ts';
import { minorSexualMatch } from '../safety.ts';
import { humanSize } from './send-file.ts';
import { ToolError, type Tool, type ToolContext } from './types.ts';
import type { MadeDoc } from '../documents/make.ts';
import type { Conversation } from '../store.ts';

export const MAKE_DOCUMENT = 'make_document';

export function createMakeDocumentTool(getApp: () => AppContext): Tool {
  return {
    spec: {
      name: MAKE_DOCUMENT,
      description:
        'Make a real file the owner can download and open: a Word document (docx), PDF, Excel spreadsheet (xlsx), PowerPoint presentation (pptx), Markdown (md), CSV or web page (html). Use it whenever they ask for a document, report, letter, resume/CV, invoice, table, spreadsheet, slides or any file: you CAN make these, so never say you can\'t. Make it right away: if details are missing (a resume for someone you know little about), write a good first draft with [placeholders] to fill in, then say what to fill in. Write content as Markdown: # title, ## headings, paragraphs, **bold**, *italic*, - bullets, 1. numbers, | tables |, > quotes, a line [page break], and pictures from their uploads or library as ![caption](upload:ID) or ![caption](library:ID). Spreadsheets: each Markdown table becomes a sheet (cells starting with = are formulas). Slides: each # or ## heading starts a slide; its bullets are the slide; a line "Notes: …" is the speaker notes. For an interactive web page (a game, an animation, WebGL, a chart with scripts), use format html and put the whole self-contained page in content, starting with <!doctype html>: inline scripts and styles, no outside files (the page runs in a sandbox with no internet unless the owner allows it). The file arrives in the chat with Download and Open buttons, opens beside the chat, and is kept in the Library. To change a document, call it with basedOn (its number) and the whole new content; call with only basedOn to read its current content first.',
      parameters: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: [...FORMATS], description: 'docx (Word), pdf, xlsx (Excel), pptx (PowerPoint), md, csv or html.' },
          title: { type: 'string', description: 'The document title (also its file name).' },
          content: { type: 'string', description: 'The whole document as Markdown (for an interactive html page: the whole page, starting with <!doctype html>).' },
          template: { type: 'string', enum: [...TEMPLATES], description: 'Optional look: report, letter, resume or plain. Picked from the request when left out.' },
          basedOn: { type: 'number', description: 'Optional: the number of a document you made, to make a new version of it.' },
          style: { type: 'string', enum: ['natural', 'as-written'], description: 'Optional (S11): natural rewrites the prose in plain, human words first (facts kept exactly); as-written keeps your words. Left out: the person\'s default in Settings.' },
          sheets: { type: 'array', description: 'Optional for xlsx: [{"name":"Budget","rows":[["Item","Cost"],["Rent",1200],["Total","=SUM(B2:B2)"]]}].', items: { type: 'object' } },
          slides: { type: 'array', description: 'Optional for pptx: [{"title":"…","bullets":["…"],"notes":"…","image":"upload:ID"}].', items: { type: 'object' } },
        },
        required: ['format'],
      },
    },
    defaultPermission: 'auto',
    summarize: (a) => `Make ${String(a.title ?? 'a document').slice(0, 100)} (${String(a.format ?? '?')})`,
    run: async (args, ctx) => {
      const app = getApp();
      const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
      if (conv?.partner) throw new ToolError("Documents can't be made in this chat (a chat with another companion or person): ask the owner to ask for it in their own chat with you.");
      const has = (k: string) => args[k] !== undefined && args[k] !== null && args[k] !== '' && !(Array.isArray(args[k]) && !(args[k] as unknown[]).length);
      // Read a document's content first (to change it).
      if (has('basedOn') && !has('content') && !has('sheets') && !has('slides')) {
        const m = madeDocs(app).get(Number(args.basedOn));
        if (!m) throw new ToolError(`There is no document #${String(args.basedOn)} here.`);
        const extra = m.spec.sheets ? `\nSheets (JSON): ${JSON.stringify(m.spec.sheets).slice(0, 20_000)}` : m.spec.slides ? `\nSlides (JSON): ${JSON.stringify(m.spec.slides).slice(0, 20_000)}` : '';
        if (m.spec.filled) return `Document #${m.id} “${m.title}” is the person's own form “${m.spec.filled.fromName}”, filled in with fill_document (${m.spec.filled.filled} of ${m.spec.filled.fields} fields). It reads:\n\n${m.spec.content.slice(0, 60_000)}\n\nTo change it, call fill_document again on the original form “${m.spec.filled.fromName}” with all the values (the corrected ones too); don't remake it with make_document (that would lose its layout).`;
        return `Document #${m.id} “${m.title}” (${FORMAT_LABEL[m.format]}, version ${m.version}). Its content now:\n\n${m.spec.content.slice(0, 60_000)}${extra}\n\nTo change it, call make_document with basedOn: ${m.id} and the whole changed content.`;
      }
      const text = `${String(args.title ?? '')}\n${String(args.content ?? '').slice(0, 200_000)}`;
      if (minorSexualMatch(text, { fromHer: true })) throw new ToolError("I won't make that.");
      // S11 kid mode (docs/WRITING_STYLE.md): she coaches a child's school assignment instead of writing it.
      if (isChild(app) && isAssignment(`${String(args.title ?? '')}\n${String(args.content ?? '').slice(0, 400)}`) && proseWords(String(args.content ?? '')) > 80) {
        throw new ToolError("This looks like a school assignment, so don't write it for them. Coach instead: make an outline (headings, bullet points and guiding questions), or read their own draft and give suggestions. The report has to be in their own words.");
      }
      // S11: "Make it sound human" as a style option (prose formats; the person's default when left out).
      let styled = '';
      const style: WritingStyle = args.style === 'natural' || args.style === 'as-written' ? args.style : writingFor(app).get().style;
      if (style === 'natural' && !isChild(app) && ['docx', 'pdf', 'md', 'html'].includes(String(args.format ?? '')) && String(args.content ?? '').split(/\s+/).length >= 12 && !has('sheets') && !has('slides') && !isHtmlPage(String(args.content ?? ''))) {
        try {
          const r = await humanize(app, String(args.content), { voice: Boolean(writingFor(app).get().card), ...(conv ? { conv } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}) });
          if (r.kept !== 'original') {
            args = { ...args, content: r.after };
            styled = ` It was made to sound human first (reads natural ${r.check.after.score}/100, was ${r.check.before.score}; every number, name, quote and citation kept).`;
          }
        } catch {
          // As written when the rewrite can't run (no model, too long).
        }
      }
      let out;
      try {
        out = makeDocument(app, args, { ...(conv ? { conversationId: conv.id } : {}), keep: !conv?.private });
      } catch (err) {
        if (err instanceof DocError) throw new ToolError(err.message);
        throw err;
      }
      const { made, data, mime } = out;
      const shared = shareMade(app, ctx, conv, made, data, mime);
      const where = [shared ? (made.spec.rawHtml ? 'it is in the chat and opens beside it, running in a sandbox (no internet unless the owner allows it)' : 'it is in the chat with Download, Open and Make changes buttons') : '', made.libraryId ? `it is saved in the Library (document ${made.libraryId})` : ''].filter(Boolean).join(', and ');
      return `Made “${made.title}” as a ${FORMAT_LABEL[made.format]} (${made.name}, ${humanSize(data.length)}), document #${made.id}${made.version > 1 ? `, version ${made.version}` : ''}.${where ? ` ${where[0].toUpperCase()}${where.slice(1)}.` : ''}${styled} Tell the owner in a sentence; don't paste the content again. To change it later, call make_document with basedOn: ${made.id}.`;
    },
  };
}

/** The chat card for a made document (and the real file in Telegram, Discord and plugin chats). */
export function shareMade(app: AppContext, ctx: ToolContext, conv: Conversation | undefined, made: MadeDoc, data: Buffer, mime: string): boolean {
  if (!conv || !ctx.attachFile || fileQuotaHit(app, data.length)) return false;
  const hash = sha256(data);
  const copy = join(sharedDir(app), hash);
  if (!existsSync(copy)) writeFileSync(copy, data, { mode: 0o600 });
  const keep = (app.settings.get() as { chats?: { media?: { sentKeepDays?: number } } }).chats?.media?.sentKeepDays;
  const days = [7, 30, 90].includes(Number(keep)) ? Number(keep) : 30;
  const ch = conv.channel;
  const id = recordShared(app, { conversationId: conv.id, direction: 'out', bridge: ch.startsWith('telegram') ? 'telegram' : ch.startsWith('discord') ? 'discord' : ch.startsWith('plugin-') ? ch : 'web', chatKey: conv.channelKey ?? conv.id, sender: 'her', kind: 'file', name: made.name, mime, bytes: data.length, path: copy, status: 'ok', expiresAt: new Date(app.now().getTime() + days * 86_400_000).toISOString() });
  ctx.attachFile({ id, name: made.name, mime, bytes: data.length, made: { id: made.id, format: made.format, version: made.version, title: made.title, ...(made.spec.edited && made.spec.edited.kind !== 'draft' ? { kept: true } : {}), ...(made.spec.rawHtml ? { live: true } : {}) } });
  return true;
}
