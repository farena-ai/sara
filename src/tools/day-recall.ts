// T207 (17): "What did I do last Tuesday?" Her read-only look at one day (src/day-recall.ts):
// conversations, calendar, commits, finished to-dos, moments; the journal only as a count.
import type { AppContext } from '../chat.ts';
import { parseDay, recallDay, recallText } from '../day-recall.ts';
import { localDay } from '../family.ts';
import { ToolError, type Tool } from './types.ts';

export function createDayRecallTools(getApp: () => AppContext): Tool[] {
  return [
    {
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      spec: {
        name: 'day_recall',
        description:
          'Look back at one day: "what did I do last Tuesday?", "what happened on Nov 3?". Returns that day\'s conversations (titles and summaries), calendar events, finished to-dos, commits in the coding workspaces and moments/photos. Pass the day as YYYY-MM-DD (work it out from today\'s date) or as words like "yesterday", "last tuesday", "3 days ago". The journal stays private: you only see how many entries there are. Tell it as a short story of the day, not a list dump.',
        parameters: { type: 'object', properties: { day: { type: 'string', description: 'YYYY-MM-DD or words ("yesterday", "last tuesday").' } }, required: ['day'] },
      },
      summarize: (a) => `Look back at ${String(a.day ?? '')}`,
      run: async (a) => {
        const app = getApp();
        const tz = app.settings.get().timeZone || undefined;
        const today = localDay(app.now(), tz);
        const day = parseDay(a.day, today);
        if (!day) throw new ToolError(`Which day is "${String(a.day ?? '')}"? Give it as YYYY-MM-DD (today is ${today}); days after today have not happened yet.`);
        const r = await recallDay(app, day, { forModel: true, member: Boolean(app.member) });
        const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
        return `${recallText(r, weekday)}\nThey can open this day in the Calendar (What happened this day) to see it all, journal included.`;
      },
    },
  ];
}
