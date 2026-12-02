// T207 (15): her habit tools. habit_list shows today's ticks, this week's count and streaks;
// habit_check ticks one off (or takes the tick back); habit_add starts a new one. Everything stays in
// the person's own space (src/habits.ts). Kind words only: she never scolds about a missed day.
import type { AppContext } from '../chat.ts';
import { HabitError, habitLine, habitsFor } from '../habits.ts';
import { ToolError, type Tool } from './types.ts';

const guard = <T>(f: () => T): T => {
  try {
    return f();
  } catch (err) {
    if (err instanceof HabitError) throw new ToolError(err.message);
    throw err;
  }
};

export function createHabitTools(getApp: () => AppContext): Tool[] {
  const book = () => habitsFor(getApp());
  return [
    {
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      spec: {
        name: 'habit_list',
        description: 'List their habits: ticked today or not, this week\'s count, and streaks. Use for "how are my habits", "did I do my reading this week". Talk about it kindly: celebrate streaks, never count missed days or make them feel guilty.',
        parameters: { type: 'object', properties: {} },
      },
      summarize: () => 'Habits',
      run: async () =>
        guard(() => {
          const all = book().all();
          if (!all.length) return 'No habits yet. habit_add starts one (every day, or a number of times a week).';
          return all.map(habitLine).join('\n');
        }),
    },
    {
      defaultPermission: 'auto',
      changes: true,
      spec: {
        name: 'habit_check',
        description: 'Tick off a habit for today (or a day this past week) when they say they did it ("I went for my walk", "done with meditation"). undo: true takes the tick back. Then say something warm and short; mention the streak when there is one.',
        parameters: {
          type: 'object',
          properties: {
            habit: { type: 'string', description: 'The habit\'s name or number.' },
            day: { type: 'string', description: 'YYYY-MM-DD, at most 6 days back (default today).' },
            undo: { type: 'boolean' },
          },
          required: ['habit'],
        },
      },
      summarize: (a) => `${a.undo ? 'Untick' : 'Tick off'} ${String(a.habit ?? '')}`,
      run: async (a) =>
        guard(() => {
          const b = book();
          const h = b.find(a.habit);
          if (!h) {
            const names = b.list().map((x) => x.name).join(', ');
            throw new ToolError(names ? `No habit called "${String(a.habit)}". Their habits: ${names}.` : 'They have no habits yet. Offer to start one with habit_add.');
          }
          const s = b.check(h.id, { ...(typeof a.day === 'string' ? { day: a.day } : {}), done: a.undo !== true, via: 'chat' });
          return `${a.undo ? 'Took the tick back' : 'Ticked off'}: ${habitLine(s)}`;
        }),
    },
    {
      defaultPermission: 'auto',
      spec: {
        name: 'habit_add',
        description: 'Start a habit they want to keep ("I want to read every day", "gym 3 times a week"). per_week: 7 for every day (the default), or 1-6 times a week. It shows on the Today tile and the Habits page.',
        parameters: { type: 'object', properties: { name: { type: 'string' }, per_week: { type: 'number', description: '1-7 (7 = every day).' } }, required: ['name'] },
      },
      summarize: (a) => `New habit: ${String(a.name ?? '')}`,
      run: async (a) =>
        guard(() => {
          const h = book().add({ name: a.name, perWeek: a.per_week ?? 7 });
          return `Habit #${h.id} "${h.name}" (${h.daily ? 'every day' : `${h.perWeek}× a week`}). They can tick it off on Today, on the Habits page, here, or with /habit in Telegram and Discord. An optional gentle evening check-in is on the Habits page.`;
        }),
    },
  ];
}
