// U4.23 (docs/LEARNING.md "Learning coach"): her study tools. study_make turns a Library document,
// one of its chapters or pasted text into a study set (one model call, capped). study_quiz asks the
// next due card: a multiple-choice card becomes an S10 choice card in the chat (chat.ts reads it with
// takeQuizChoice); other cards are asked as a question. study_answer grades what they said (kind
// feedback; in kid mode a hint before any answer). study_list shows the sets and what is due.
// Everything stays in the person's own space; nothing leaves the server but the one model call.
import { type AppContext } from '../chat.ts';
import type { Choice } from '../choices.ts';
import { StudyError, studyFor } from '../study.ts';
import { CourseError, coursesFor } from '../courses.ts';
import { ToolError, type Tool } from './types.ts';

const quizChoices = new WeakMap<object, Choice>();
/** The choice card a study_quiz call asked (once), for chat.ts to show like ask_choice. */
export function takeQuizChoice(args: Record<string, unknown>): Choice | undefined {
  const c = quizChoices.get(args);
  quizChoices.delete(args);
  return c;
}
const guard = async <T>(f: () => Promise<T> | T): Promise<T> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof StudyError || err instanceof CourseError) throw new ToolError(err.message);
    throw err;
  }
};
const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/^#/, ''));
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export function createStudyTools(getApp: () => AppContext): Tool[] {
  const study = () => studyFor(getApp());
  return [
    {
      defaultPermission: 'auto',
      spec: {
        name: 'study_make',
        description:
          'Make a study set (flashcards, cloze cards, quiz questions and a summary sheet) from a Library document, one of its chapters (section id from the library tool\'s contents action) or text the person pasted. Use when they want to study, learn, revise or be quizzed on something. Cards then come back by spaced repetition; the Study page (Library → Study) and the Today tile show what is due.',
        parameters: {
          type: 'object',
          properties: {
            doc: { type: 'number', description: 'Library document id.' },
            section: { type: 'number', description: 'A chapter/section id of that document (optional).' },
            text: { type: 'string', description: 'Pasted text to study (when there is no document).' },
            title: { type: 'string' },
          },
        },
      },
      summarize: (a) => `Make a study set${a.title ? `: ${String(a.title)}` : ''}`,
      run: async (a, ctx) =>
        guard(async () => {
          const s = study();
          const set = await s.make({ ...(num(a.doc) ? { docId: num(a.doc) } : {}), ...(num(a.section) ? { section: num(a.section) } : {}), ...(typeof a.text === 'string' ? { text: a.text } : {}), ...(typeof a.title === 'string' ? { title: a.title } : {}), signal: ctx.signal });
          const cards = s.cards(set.id);
          const kinds = ['basic', 'cloze', 'choice', 'short'].map((k) => `${cards.filter((c) => c.kind === k).length} ${k}`).join(', ');
          return `Made study set #${set.id} "${set.title}": ${cards.length} cards (${kinds}).${set.summary.length ? `\nSummary sheet:\n${set.summary.map((x) => `- ${x}`).join('\n')}` : ''}${set.coach ? '\nThis is their homework: the cards coach with guiding steps and never hold the answers. Never give the answers yourself.' : ''}\nOffer to quiz them now (study_quiz) or to study on the Study page.`;
        }),
    },
    {
      defaultPermission: 'auto',
      interruptible: true,
      spec: {
        name: 'study_list',
        description: 'List their study sets with progress and how many cards are due today.',
        parameters: { type: 'object', properties: {} },
      },
      summarize: () => 'Study sets',
      run: async () =>
        guard(() => {
          const s = study();
          const sets = s.list();
          if (!sets.length) return 'No study sets yet. study_make makes one from a Library document or pasted text.';
          return sets.slice(0, 30).map((x) => {
            const p = s.progress(x.id);
            return `#${x.id} ${x.title}: ${p.cards} cards, ${p.learned} learned (${p.pct}%), ${p.due} due today${p.streak ? `, ${p.streak}-day streak` : ''}`;
          }).join('\n');
        }),
    },
    {
      defaultPermission: 'auto',
      changes: false,
      spec: {
        name: 'study_quiz',
        description: 'Ask them the next due card of a study set (or of all sets). A multiple-choice card is shown as a pick-an-answer card; for others ask the question in your words and wait. When they answer, call study_answer with the card number and their words. Never say the answer before they tried.',
        parameters: { type: 'object', properties: { set: { type: 'number', description: 'Study set id (optional: all sets).' } } },
      },
      summarize: () => 'Quiz',
      run: async (a) =>
        guard(() => {
          const s = study();
          const setId = num(a.set);
          if (setId && !s.get(setId)) throw new StudyError(404, 'Study set not found.');
          const c = s.next(setId);
          if (!c) return 'Nothing is due right now: every card is learned for today. Tell them when the next ones come back, or offer a new set.';
          const left = s.dueCount(setId);
          const hint = c.hint ? ` Hint if they are stuck (not before they tried): ${c.hint}` : '';
          if (c.kind === 'choice' && c.choices) {
            quizChoices.set(a, { question: c.front, options: c.choices.map((label) => ({ label })), multi: false });
            return `Asked card ${c.id} as a pick-an-answer card (${left} due). When they pick, call study_answer {card: ${c.id}, answer: <their pick>}.${hint}`;
          }
          return `Card ${c.id} (${c.kind}, ${left} due): ask them "${c.front}"${c.kind === 'cloze' ? ' (fill in the […])' : ''} and wait for their answer, then call study_answer {card: ${c.id}, answer: <their words>}.${hint}`;
        }),
    },
    {
      defaultPermission: 'auto',
      spec: {
        name: 'study_answer',
        description: 'Grade their answer to a study card (multiple choice by itself, a short answer against its rubric) and schedule the card again. Pass on the feedback kindly; then offer the next card (study_quiz).',
        parameters: { type: 'object', properties: { card: { type: 'number' }, answer: { type: 'string' } }, required: ['card', 'answer'] },
      },
      summarize: () => 'Check the answer',
      run: async (a) =>
        guard(async () => {
          const id = num(a.card);
          if (!id) throw new ToolError('Which card? Give its number from study_quiz.');
          const r = await study().answer(id, String(a.answer ?? ''));
          return `${r.correct ? 'Right.' : r.score === 1 ? 'Partly right.' : 'Not right yet.'} Feedback to pass on: ${r.feedback}${r.answer ? '' : ' (Do not give the answer: let them try again with the hint.)'}`;
        }),
    },
    // T212 W10: courses and study plans from any topic.
    {
      defaultPermission: 'auto',
      changes: true,
      spec: {
        name: 'course',
        description:
          'Courses and study plans from any topic. make: a course of short lessons in modules, on dates that fit their time (topic, level new|some|advanced, goal, weeks, per_week sessions, minutes a session, start YYYY-MM-DD); list; show (id): the lessons and dates; lesson (lesson id): one lesson to teach now; done (lesson id): mark it done; catch_up (id): move the open lessons to start today; quiz (id, module 0-based): a study set from that module for spaced repetition (then study_quiz). Teach a lesson in your own words from its text; ask before making a course.',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['make', 'list', 'show', 'lesson', 'done', 'catch_up', 'quiz'] },
            id: { type: 'number', description: 'The course (or the lesson for lesson and done).' },
            topic: { type: 'string' },
            level: { type: 'string', enum: ['new', 'some', 'advanced'] },
            goal: { type: 'string' },
            weeks: { type: 'number' },
            per_week: { type: 'number' },
            minutes: { type: 'number' },
            start: { type: 'string' },
            module: { type: 'number' },
          },
          required: ['action'],
        },
      },
      summarize: (a) => (a.action === 'make' ? `Make a course: ${String(a.topic ?? '').slice(0, 60)}` : `Course: ${String(a.action ?? 'list')}`),
      run: async (a) =>
        guard(async () => {
          const cs = coursesFor(getApp());
          const id = num(a.id);
          switch (a.action) {
            case 'make': {
              const c = await cs.make({ topic: a.topic, level: a.level, goal: a.goal, weeks: a.weeks, perWeek: a.per_week, minutes: a.minutes, start: a.start });
              return `${cs.text(c.id)}
It is on the Study page (Library → Study → Courses).${c.made === 'local' ? ' No model answered, so this is a plain outline: teach each lesson in chat when they get to it.' : ''}`;
            }
            case 'show':
              if (!id) throw new ToolError('Which course? Give its number.');
              return cs.text(id);
            case 'lesson': {
              if (!id) throw new ToolError('Which lesson? Give its number from course show.');
              const c = cs.list().find((x) => x.lessons.some((l) => l.id === id));
              const l = c?.lessons.find((x) => x.id === id);
              if (!c || !l) throw new ToolError('That lesson is not here.');
              return `Lesson ${l.id} of “${c.title}” (${c.minutes} min, due ${l.due}): ${l.title}
${l.goals.length ? `Goals:
${l.goals.map((g) => `- ${g}`).join('\n')}
` : ''}${l.body || '(No text yet: teach it from what you know, checking facts.)'}${l.practice ? `
Practice: ${l.practice}` : ''}
When they finish, course done with this lesson id.`;
            }
            case 'done':
              if (!id) throw new ToolError('Which lesson? Give its number.');
              return `Marked done. ${cs.text(cs.done(id).id).split('\n')[0]}`;
            case 'catch_up':
              if (!id) throw new ToolError('Which course? Give its number.');
              return `Moved the open lessons to start today.
${cs.text(cs.catchUp(id).id)}`;
            case 'quiz': {
              if (!id) throw new ToolError('Which course? Give its number.');
              const r = await cs.quiz(id, Number(a.module ?? 0));
              return `The quiz is study set #${r.setId}. Ask them with study_quiz (set ${r.setId}); its cards come back by spaced repetition.`;
            }
            default: {
              const all = cs.list();
              const due = cs.dueToday();
              return all.length ? `${all.map((c) => `- #${c.id} “${c.title}”: ${c.done}/${c.lessons.length} lessons done${c.next ? `, next: ${c.next.title} (${c.next.due})` : ''}`).join('\n')}${due.length ? `
Due now: ${due.map((d) => `${d.lesson.title} (${d.course})`).join('; ')}` : ''}` : 'No courses yet.';
            }
          }
        }),
    },
  ];
}
