// F7: reading_point. While the owner shares a passage of a document or a web article with her
// (Read together), she can point at a passage: the panel beside the chat scrolls to it and marks
// it. Only in the turn's tool list while such a share is open (src/read-together.ts
// readTogetherTools); it changes nothing but that mark.
import type { AppContext } from '../chat.ts';
import { ReadTogetherError, readTogetherAllowed } from '../read-together.ts';
import { str, ToolError, type Tool } from './types.ts';

export function createReadingPointTool(get: () => AppContext | undefined): Tool {
  return {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: false,
    isAvailable: () => Boolean(get()?.readTogether),
    spec: {
      name: 'reading_point',
      description:
        'While you and the owner read a document or a web page together: point at one passage so his reading view scrolls to it and marks it. Give a few words exactly as they stand in the text (a sentence or less), and optionally a short note on why.',
      parameters: {
        type: 'object',
        properties: {
          quote: { type: 'string', description: 'A few words from the passage, exactly as written in it' },
          note: { type: 'string', description: 'Optional: a few words on why you point at it' },
        },
        required: ['quote'],
        additionalProperties: false,
      },
    },
    summarize: (a) => `Point at “${String(a.quote ?? '').slice(0, 60)}”`,
    async run(args, ctx) {
      const app = get();
      const conv = ctx.conversationId ? app?.store.getConversation(ctx.conversationId) : undefined;
      if (!app?.readTogether || !conv || !readTogetherAllowed(app, conv)) throw new ToolError('Reading together is not open in this chat.');
      try {
        const mark = app.readTogether.point(app, conv.id, str(args, 'quote'), typeof args.note === 'string' ? args.note : '');
        return `Pointed at it${mark.place ? ` (${mark.place})` : ''}: his reading view scrolls there and marks it.`;
      } catch (err) {
        if (err instanceof ReadTogetherError) throw new ToolError(err.message);
        throw err;
      }
    },
  };
}
