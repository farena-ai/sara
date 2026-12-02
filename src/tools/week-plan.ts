// T207 (16): next week's top three in chat. week_plan shows what can be picked (goal steps, cards,
// to-dos) and what was picked; with `picks` it keeps the three and dates them (a to-do's due date, a
// goal step's date: the person's own planner, nothing outside). A calendar event is a separate
// calendar_add call, which asks for the OK as it always does.
import type { AppContext } from '../chat.ts';
import { WeekPlanError, weekPlanFor } from '../week-plan.ts';
import { ToolError, type Tool } from './types.ts';

export function createWeekPlanTools(getApp: () => AppContext): Tool[] {
  return [
    {
      defaultPermission: 'auto',
      changes: true,
      spec: {
        name: 'week_plan',
        description:
          'Plan next week\'s top three, the step after the weekly review. Without picks: lists what can be picked (key, title, why: overdue, due next week, in Doing, a goal\'s next step) and any three already chosen. With picks (at most 3, each {key, day: YYYY-MM-DD in next week, time?: HH:MM}): keeps them and dates them (to-do due dates, goal step dates). Ask them which three and when first; never pick for them. To put one on their calendar too, call calendar_add afterwards (it asks them).',
        parameters: {
          type: 'object',
          properties: {
            picks: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, day: { type: 'string' }, time: { type: 'string' } }, required: ['key', 'day'] } },
          },
        },
      },
      summarize: (a) => (Array.isArray(a.picks) ? 'Keep next week’s top three' : 'Next week’s top three'),
      run: async (a) => {
        const w = weekPlanFor(getApp());
        if (!Array.isArray(a.picks)) {
          const week = w.week();
          const saved = w.saved(week);
          const cands = w.candidates();
          return [
            `Next week starts ${week} (days ${w.days(week)[0]} to ${w.days(week)[6]}).`,
            saved.length ? `Already picked: ${saved.map((p) => `${p.title} (${p.day}${p.time ? ` ${p.time}` : ''})`).join('; ')}` : 'Nothing picked yet.',
            cands.length ? `Can pick from:\n${cands.slice(0, 25).map((c) => `- ${c.key}: ${c.title}${c.from ? ` [${c.from}]` : ''} (${c.why.toLowerCase()}${c.due ? `, now ${c.due}` : ''})`).join('\n')}` : 'Nothing open to pick from: offer to add to-dos or a goal first.',
          ].join('\n');
        }
        try {
          const r = await w.save(a.picks);
          return `Kept next week's top three:\n${r.picks.map((p) => `- ${p.title}: ${p.day}${p.time ? ` ${p.time}` : ''}`).join('\n')}${r.results.some((x) => !x.ok) ? `\nCould not date: ${r.results.filter((x) => !x.ok).map((x) => `${x.key} (${x.text})`).join('; ')}` : ''}`;
        } catch (err) {
          if (err instanceof WeekPlanError) throw new ToolError(err.message);
          throw err;
        }
      },
    },
  ];
}
