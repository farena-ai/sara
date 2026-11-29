// F7: reading_point. While the owner shares a passage of a document or a web article with her
// (Read together), she can point at a passage: the panel beside the chat scrolls to it and marks
// it. Only in the turn's tool list while such a share is open (src/read-together.ts
// readTogetherTools); it changes nothing but that mark.
// T80: while they watch a video together she can point at a caption line or a time; the video jumps there.
import type { AppContext } from '../chat.ts';
import { ReadTogetherError, readTogetherAllowed } from '../read-together.ts';
import { parseTime } from '../watch-together.ts';
import { ToolError, type Tool } from './types.ts';

export function createReadingPointTool(get: () => AppContext | undefined): Tool {
  return {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: false,
    isAvailable: () => Boolean(get()?.readTogether),
    spec: {
      name: 'reading_point',
      description:
        'While you and the owner read a document or a web page together: point at one passage so his reading view scrolls to it and marks it. Give a few words exactly as they stand in the text (a sentence or less), and optionally a short note on why. While you watch a video together: give a few words of its captions, or a time like 12:34, and the video jumps there.',
      parameters: {
        type: 'object',
        properties: {
          quote: { type: 'string', description: 'A few words from the passage (or the captions), exactly as written in it' },
          time: { type: 'string', description: 'Only for a video, instead of a quote: a time like 12:34 or 1:02:03' },
          note: { type: 'string', description: 'Optional: a few words on why you point at it' },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => (typeof a.quote === 'string' && a.quote.trim() ? `Point at “${a.quote.slice(0, 60)}”` : `Point at ${String(a.time ?? '').slice(0, 12)}`),
    async run(args, ctx) {
      const app = get();
      const conv = ctx.conversationId ? app?.store.getConversation(ctx.conversationId) : undefined;
      if (!app?.readTogether || !conv || !readTogetherAllowed(app, conv)) throw new ToolError('Reading together is not open in this chat.');
      const quote = typeof args.quote === 'string' ? args.quote : '';
      const rawTime = typeof args.time === 'string' || typeof args.time === 'number' ? args.time : undefined;
      const time = rawTime === undefined || rawTime === '' ? undefined : parseTime(rawTime);
      if (rawTime !== undefined && rawTime !== '' && time === undefined && !quote.trim()) throw new ToolError('Give the time like 12:34 or 1:02:03.');
      if (!quote.trim() && time === undefined) throw new ToolError('Give a few words of the text (quote), or for a video a time.');
      try {
        const mark = app.readTogether.point(app, conv.id, quote, typeof args.note === 'string' ? args.note : '', time);
        if (mark.time !== undefined) return `Pointed at ${mark.place}: the video jumps there${mark.ord >= 0 && quote.trim() ? ' and marks that line' : ''}.`;
        return `Pointed at it${mark.place ? ` (${mark.place})` : ''}: his reading view scrolls there and marks it.`;
      } catch (err) {
        if (err instanceof ReadTogetherError) throw new ToolError(err.message);
        throw err;
      }
    },
  };
}
