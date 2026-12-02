// T207 group E (docs/CREATING.md): her tools for the Create place, so she can do it when asked in chat.
//   find_creations    search everything she made (prompt, engine, model, date)              auto
//   make_another      "make another like this" through the same engine                      asks first (money or GPU)
//   overnight_batch   N variations in the owner's quiet hours, with a cost or GPU-time limit asks first
//   creative_project  creative projects: pieces by stage (idea, draft, finished), versions  auto
//   thinking_board    a mind map: add and link ideas; turn it into a plan, goal or board     auto; turn_into asks first
//   writing_project   chapters, outline, word goals, margin notes, export                    auto; replacing words asks first
// code_diagram (src/creating/diagrams.ts) is added with the code tools.
import type { AppContext } from '../chat.ts';
import { str, ToolError, type Tool } from '../tools/types.ts';
import { againPlan, runAgain } from './again.ts';
import { BatchError, batchesFor } from './batches.ts';
import { creationsFor } from './creations.ts';
import { CREATIVE_KINDS, creativeFor, STAGES } from './creative.ts';
import { THINK, thinkingFor, TURN_INTO } from './thinking.ts';
import { EXPORT_FORMATS, writingProjectsFor } from './writing-projects.ts';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const int = (a: Record<string, unknown>, k: string): number | undefined => {
  const n = Number(a[k]);
  return a[k] === undefined || a[k] === null || a[k] === '' || !Number.isFinite(n) ? undefined : Math.floor(n);
};
/** The stores throw errors with plain messages and a status; the model gets the message. */
async function plain<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ToolError) throw err;
    throw new ToolError((err as Error).message);
  }
}

export function createCreatingTools(app: () => AppContext, o: { member?: boolean } = {}): Tool[] {
  const tools: Tool[] = [];
  if (!o.member) {
    tools.push({
      defaultPermission: 'auto',
      changes: false,
      spec: {
        name: 'find_creations',
        description: 'Search everything you made: pictures (Grok Imagine, OpenAI images, ComfyUI, image tools), edits and clips from the picture studio, and documents you wrote. Finds words in the prompt, title, engine or model. Returns ids, what made each one and when.',
        parameters: obj({ query: { type: 'string', description: 'Words to find, e.g. "beach sunset" or "comfyui". Empty: the newest.' }, kind: { type: 'string', enum: ['picture', 'video', 'document'] } }),
      },
      summarize: (a) => `search what I made${a.query ? `: ${String(a.query).slice(0, 60)}` : ''}`,
      async run(args) {
        const a = app();
        const store = creationsFor(a);
        store.sync(a);
        const r = store.list({ q: str(args, 'query', false), kind: str(args, 'kind', false), limit: 15 });
        if (!r.items.length) return 'Nothing found in Everything you made.';
        return [`${r.total} found${r.total > 15 ? ' (newest 15)' : ''}:`, ...r.items.map((c) => `#${c.id} ${c.kind}, ${c.engine || 'unknown engine'}${c.model ? ` (${c.model})` : ''}, ${c.createdAt.slice(0, 10)}${c.state === 'favourite' ? ', a favourite' : ''}: ${(c.prompt || c.title).slice(0, 160)}${c.seed ? ` [seed ${c.seed}]` : ''}`)].join('\n');
      },
    });
    tools.push({
      defaultPermission: 'ask',
      cost: null,
      spec: {
        name: 'make_another',
        description: 'Make another like one of the things you made (find its id with find_creations), through the same engine: a new picture with the same words, or the same edit or clip in ComfyUI with a new seed. Costs money or GPU time, so the owner is asked first. For documents, write the new one yourself instead.',
        parameters: obj({ id: { type: 'integer', description: 'The id from find_creations.' } }, ['id']),
      },
      summarize: (a) => {
        try {
          const c = creationsFor(app()).get(Number(a.id));
          return c ? againPlan(app(), c).summary : `Make another like #${String(a.id)}`;
        } catch {
          return `Make another like #${String(a.id)}`;
        }
      },
      async run(args, ctx) {
        const a = app();
        const c = creationsFor(a).get(Number(args.id));
        if (!c) throw new ToolError(`There is no #${String(args.id)} in Everything you made.`);
        const plan = await plain(() => againPlan(a, c));
        if (plan.way === 'document') throw new ToolError('Documents: write the new one yourself with make_document.');
        const { made } = await plain(() => runAgain(a, c, { signal: ctx.signal }));
        if (made.kind === 'picture' && /^[0-9a-f]{32}\.\w+$/.test(made.ref)) ctx.attachImage?.(made.ref);
        return `Made #${made.id} (${made.engine}${made.model ? `, ${made.model}` : ''}). ${made.kind === 'picture' ? 'It appears with your reply.' : 'It is in the Library and in Everything you made.'}`;
      },
    });
    tools.push({
      defaultPermission: 'ask',
      cost: null,
      spec: {
        name: 'overnight_batch',
        description: 'Make many variations by morning: a count (1-50) of new pictures like one you made (its id) or from new words, made one at a time during the owner\'s quiet hours, stopping at a dollar limit (paid picture engines) or minutes of GPU time (ComfyUI). In the morning the owner picks favourites in Create → Overnight. The owner is asked first.',
        parameters: obj({
          id: { type: 'integer', description: 'Something you made, from find_creations.' },
          prompt: { type: 'string', description: 'Or new words for a picture of you.' },
          count: { type: 'integer', description: 'How many (1-50).' },
          max_usd: { type: 'number', description: 'Most dollars to spend (paid engines). Default: the count times the price.' },
          max_minutes: { type: 'integer', description: 'Most minutes of GPU time (ComfyUI). Default 120.' },
          now: { type: 'boolean', description: 'Start now instead of in the quiet hours.' },
        }, ['count']),
      },
      summarize: (a) => {
        try {
          return batchesFor(app()).plan({ creationId: int(a, 'id') ?? null, prompt: str(a, 'prompt', false), count: Number(a.count), maxUsd: a.max_usd === undefined ? undefined : Number(a.max_usd), maxMinutes: int(a, 'max_minutes'), now: a.now === true }).summary;
        } catch {
          return `Make ${String(a.count)} variations overnight`;
        }
      },
      async run(args, ctx) {
        const b = await plain(() => batchesFor(app()).create({ creationId: int(args, 'id') ?? null, prompt: str(args, 'prompt', false), count: Number(args.count), maxUsd: args.max_usd === undefined ? undefined : Number(args.max_usd), maxMinutes: int(args, 'max_minutes'), now: args.now === true }, { approved: true, conversationId: ctx.conversationId ?? null }));
        return `Batch #${b.id} set: ${b.count} variations${b.now ? ', starting now' : ' in the quiet hours'}, ${b.maxUsd > 0 ? `up to $${b.maxUsd.toFixed(2)}` : `up to ${b.maxMinutes} minutes of GPU time`}. The results wait in Create → Overnight.`;
      },
    });
  }

  tools.push({
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'creative_project',
      description: 'Creative projects (a song, an art series, a story, a video): each is a board with pieces moving from idea to draft to finished, and versions of each piece. Actions: list; show (a project\'s pieces); create (name, kind); add_piece (project, title, stage); move (piece, stage); add_version (piece, creation id from find_creations, note).',
      parameters: obj({
        action: { type: 'string', enum: ['list', 'show', 'create', 'add_piece', 'move', 'add_version'] },
        project: { type: 'integer', description: 'The project\'s id (from list).' },
        name: { type: 'string' },
        kind: { type: 'string', enum: [...CREATIVE_KINDS] },
        title: { type: 'string', description: 'A piece\'s title.' },
        piece: { type: 'integer', description: 'A piece\'s id (from show).' },
        stage: { type: 'string', enum: [...STAGES] },
        creation: { type: 'integer', description: 'Something you made (find_creations id), as a new version.' },
        note: { type: 'string' },
      }, ['action']),
    },
    summarize: (a) => `creative project: ${String(a.action)}${a.name ? ` ${String(a.name).slice(0, 40)}` : a.title ? ` ${String(a.title).slice(0, 40)}` : ''}`,
    async run(args) {
      const s = await plain(() => creativeFor(app()));
      const act = str(args, 'action');
      const project = int(args, 'project');
      return plain(() => {
        if (act === 'list') return s.text();
        if (act === 'show') return s.text(project ?? -1);
        if (act === 'create') {
          const p = s.create(str(args, 'name'), str(args, 'kind', false) || 'art');
          return `Creative project #${p.boardId} “${p.name}” made (${p.kind}), with Idea, Draft and Finished. It is also on the Board.`;
        }
        if (act === 'add_piece') {
          const p = s.addPiece(project ?? -1, str(args, 'title'), str(args, 'stage', false) || 'idea', 'sara');
          return `Piece [${p.id}] “${p.title}” added as ${p.stage}.`;
        }
        if (act === 'move') {
          const p = s.move(int(args, 'piece') ?? -1, str(args, 'stage'), 'sara');
          return `“${p.title}” is now ${p.stage}.`;
        }
        if (act === 'add_version') {
          const v = s.addVersion(int(args, 'piece') ?? -1, { creationId: int(args, 'creation'), note: str(args, 'note', false) });
          return `Version ${v.version} added.`;
        }
        throw new ToolError('Unknown action.');
      });
    },
  });

  tools.push({
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'turn_into',
    spec: {
      name: 'thinking_board',
      description: `A thinking board (mind map) the owner sees in Create → Thinking. Actions: list; show (board); create (title, idea: the main idea); add (board, text, near: the idea it belongs to, by id or words; it is linked to it); link (board, from, to, label); remove (board, node); turn_into (board, into: plan = Planner to-dos, goal = a goal with milestones, board = a board of cards). Up to ${THINK.nodes} ideas a board.`,
      parameters: obj({
        action: { type: 'string', enum: ['list', 'show', 'create', 'add', 'link', 'remove', 'turn_into'] },
        board: { type: 'integer' },
        title: { type: 'string' },
        idea: { type: 'string', description: 'create: the main idea in the middle (default: the title).' },
        text: { type: 'string', description: 'add: the new idea.' },
        note: { type: 'string' },
        near: { type: 'string', description: 'add: the idea it belongs to (id or words).' },
        from: { type: 'string', description: 'link: an idea (id or words).' },
        to: { type: 'string', description: 'link: another idea (id or words).' },
        label: { type: 'string' },
        node: { type: 'string', description: 'remove: the idea (id or words).' },
        into: { type: 'string', enum: [...TURN_INTO] },
      }, ['action']),
    },
    summarize: (a) => (a.action === 'turn_into' ? `Turn thinking board #${String(a.board)} into a ${String(a.into)}` : `thinking board: ${String(a.action)}${a.text ? ` ${String(a.text).slice(0, 40)}` : a.title ? ` ${String(a.title).slice(0, 40)}` : ''}`),
    async run(args, ctx) {
      const s = thinkingFor(app());
      const act = str(args, 'action');
      const id = int(args, 'board') ?? -1;
      const node = (k: string) => {
        const n = s.find(id, args[k]);
        if (!n) throw new ToolError(`No idea "${String(args[k] ?? '')}" on board #${id}. Use show to see them.`);
        return n;
      };
      return plain(() => {
        if (act === 'list') {
          const list = s.boards();
          return list.length ? list.map((b) => `#${b.id} ${b.title} (${b.nodes} ideas)`).join('\n') : 'No thinking boards yet.';
        }
        if (act === 'show') return s.text(id);
        if (act === 'create') return s.text(s.create(str(args, 'title'), str(args, 'idea', false), 'sara').board.id);
        if (act === 'add') {
          const near = args.near !== undefined && args.near !== '' ? node('near') : undefined;
          const n = s.addNode(id, { text: str(args, 'text'), note: str(args, 'note', false), near: near?.id }, 'sara');
          return `Added [${n.id}] ${n.text}${near ? `, linked to ${near.text}` : ''}.`;
        }
        if (act === 'link') {
          const a = node('from');
          const b = node('to');
          s.link(id, a.id, b.id, str(args, 'label', false));
          return `Linked ${a.text} → ${b.text}.`;
        }
        if (act === 'remove') {
          const n = node('node');
          s.removeNode(n.id);
          return `Removed ${n.text}.`;
        }
        if (act === 'turn_into') return s.turnInto(id, str(args, 'into'), { conversationId: ctx.conversationId ?? null }).text;
        throw new ToolError('Unknown action.');
      });
    },
  });

  tools.push({
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'replace',
    spec: {
      name: 'writing_project',
      description: 'The owner\'s writing projects (a book, a long story): chapters, an outline, word goals and progress, your notes in the margin. Actions: list; show (project: chapters, words, open notes); read (project, chapter: its words and notes); create (title, goal_words, daily_words); add_chapter (project, title, outline, text); append (project, chapter, text: adds to its end); replace (project, chapter, text: asks first); outline (project, chapter, outline); note (project, chapter, text, quote: the exact words it is about); export (project, format docx/pdf). The owner writes: suggest in notes rather than rewriting.',
      parameters: obj({
        action: { type: 'string', enum: ['list', 'show', 'read', 'create', 'add_chapter', 'append', 'replace', 'outline', 'note', 'export'] },
        project: { type: 'integer' },
        chapter: { type: 'string', description: 'A chapter by id, number (1, 2…) or title.' },
        title: { type: 'string' },
        text: { type: 'string' },
        outline: { type: 'string' },
        quote: { type: 'string', description: 'note: the exact words in the chapter the note is about.' },
        goal_words: { type: 'integer' },
        daily_words: { type: 'integer' },
        format: { type: 'string', enum: EXPORT_FORMATS.filter((f) => f !== 'md') },
      }, ['action']),
    },
    summarize: (a) => (a.action === 'replace' ? `Replace the words of chapter ${String(a.chapter)} in writing project #${String(a.project)}` : `writing project: ${String(a.action)}${a.title ? ` ${String(a.title).slice(0, 40)}` : ''}`),
    async run(args) {
      const a = app();
      const s = writingProjectsFor(a);
      const act = str(args, 'action');
      const pid = int(args, 'project') ?? -1;
      const chapter = () => {
        const c = s.findChapter(pid, args.chapter);
        if (!c) throw new ToolError(`No chapter "${String(args.chapter ?? '')}" in project #${pid}. Use show to see them.`);
        return c;
      };
      if (act === 'export') {
        const r = await plain(() => s.export(pid, str(args, 'format', false) || 'docx'));
        return `Exported as ${r.name}. It is in the Library.`;
      }
      return plain(() => {
        if (act === 'list') return s.text();
        if (act === 'show') return s.text(pid);
        if (act === 'read') {
          const c = chapter();
          const notes = s.notes(c.id);
          return [`[${c.id}] ${c.title} (${c.words} words)`, c.outline ? `Outline: ${c.outline}` : '', c.text || '(no words yet)', notes.length ? `Open margin notes:\n${notes.map((n) => `- ${n.quote ? `“${n.quote}”: ` : ''}${n.text}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
        }
        if (act === 'create') {
          const p = s.create({ title: str(args, 'title'), goalWords: int(args, 'goal_words'), dailyWords: int(args, 'daily_words') });
          return `Writing project #${p.id} “${p.title}” made, with a first chapter. It is in Create → Writing.`;
        }
        if (act === 'add_chapter') {
          const c = s.addChapter(pid, { title: str(args, 'title', false), outline: str(args, 'outline', false), text: str(args, 'text', false) });
          return `Chapter [${c.id}] “${c.title}” added.`;
        }
        if (act === 'append') {
          const c = s.appendChapter(chapter().id, str(args, 'text'));
          return `Added to “${c.title}” (${c.words} words now).`;
        }
        if (act === 'replace') {
          const c = s.saveChapter(chapter().id, { text: str(args, 'text') });
          return `“${c.title}” replaced (${c.words} words).`;
        }
        if (act === 'outline') {
          const c = s.saveChapter(chapter().id, { outline: str(args, 'outline') });
          return `Outline of “${c.title}” saved.`;
        }
        if (act === 'note') {
          const n = s.addNote(chapter().id, { text: str(args, 'text'), quote: str(args, 'quote', false) }, 'sara');
          return `Note added in the margin${n.quote ? ` next to “${n.quote.slice(0, 60)}”` : ' (the quoted words weren\'t found, so it sits at the top)'}.`;
        }
        throw new ToolError('Unknown action.');
      });
    },
  });
  return tools;
}

export { BatchError };
