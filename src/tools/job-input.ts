// G4: job_input, text to a running background job's stdin (a REPL, an installer's y/n, a watcher's
// keys). The job's command was approved when it started; typing into it asks nothing new. Only a
// job of this conversation can be reached.
import type { AppContext } from '../chat.ts';
import { num, str, ToolError, type Tool } from './types.ts';

export function createJobInputTool(app: AppContext): Tool {
  return {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'job_input',
      description: 'Type into a running background job (started with start_job): a line for a REPL, "y" for a question, a key for a watcher. A newline is added unless newline is false; close ends its input (for a program that reads until the end). Read what it answered with job_status and since.',
      parameters: {
        type: 'object',
        properties: {
          job: { type: 'integer' },
          text: { type: 'string' },
          newline: { type: 'boolean', description: 'Add a newline after the text (default true)' },
          close: { type: 'boolean', description: 'End its input after this text' },
        },
        required: ['job'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(app.jobs),
    summarize: (a) => `job #${String(a.job)} input${a.text ? `: ${String(a.text).slice(0, 80)}` : ''}${a.close ? ' (end of input)' : ''}`,
    async run(args, ctx) {
      const id = num(args, 'job', 0);
      const j = app.jobs!.get(id);
      if (!j || (ctx.conversationId && j.conversationId !== ctx.conversationId)) throw new ToolError('No such job in this conversation.');
      const raw = str(args, 'text', false);
      if (raw.length > 20_000) throw new ToolError('That is too much text for one input (20,000 characters at most).');
      const text = raw && args.newline !== false ? `${raw}\n` : raw;
      const close = args.close === true;
      if (!text && !close) throw new ToolError('Nothing to send: give text, or close.');
      const r = app.jobs!.input(id, text, { close });
      if (r === 'not-running') return `Job #${id} is not running any more (${j.status}).`;
      if (r === 'no-input') return `Job #${id} takes no more input${j.kind === 'agent' ? ' (an agent job reads none)' : ''}.`;
      const seen = app.jobs!.output(id)?.next;
      return `${r === 'closed' ? (text ? 'Sent, and its input is closed.' : 'Its input is closed.') : 'Sent.'}${seen !== undefined ? ` Its answer comes after line ${seen}: job_status with since ${seen}.` : ''}`;
    },
  };
}
