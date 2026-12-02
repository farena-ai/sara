// T207 (19): "what should I do next?" in chat: the same single answer as the app's What's next button
// (src/whats-next.ts), read only. Approvals are left out here: they show as cards in the chat itself.
import type { AppContext } from '../chat.ts';
import { nextText, whatsNext } from '../whats-next.ts';
import type { Tool } from './types.ts';

const fill = (key: string, params?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));

export function createWhatsNextTools(getApp: () => AppContext): Tool[] {
  return [
    {
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      spec: {
        name: 'whats_next',
        description: 'The single most useful next thing for them right now, with why: a running focus block, a calendar event starting soon, an overdue to-do, a card in Doing, a to-do due today, a goal step due soon, the next event, or their most important to-do. Use for "what should I do next?", "what now?". Answer with the one thing and why in a sentence; mention what comes after only if they ask.',
        parameters: { type: 'object', properties: {} },
      },
      summarize: () => 'What’s next',
      run: async () => nextText(await whatsNext(getApp()), fill),
    },
  ];
}
