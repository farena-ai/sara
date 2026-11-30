// T144 (F8, "monitoring in bounds"): file_watch, the owner's "tell me when the build log says ERROR"
// or "tell me when a new file lands in Downloads/invoices" from his own chat. It makes, lists, stops
// and removes the same watches as Planner → Routines → Watch a file (src/watch.ts), inside the same
// bounds: files and folders in his workspaces, the server's own log, and (folders only) the folders
// the app on his computer already lets her list. Reading only; nothing is changed, run or fixed.
// Matched lines are app notices the model never reads (she sees them only when he asks about one).
import { basename, dirname } from 'node:path';
import type { AppContext } from '../chat.ts';
import { describeDest, resolveTo, setItemDest } from '../destinations.ts';
import { tr } from '../i18n.ts';
import { WatchError, type Watch } from '../watch.ts';
import { whenText } from './data.ts';
import { ToolError, type Tool } from './types.ts';
import { WORKSPACE_NAME_RE } from './workspace.ts';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

/** "proj / logs/build.log", "Downloads/invoices on Office PC", "the server's own log". */
export function watchWhere(w: Watch): string {
  if (w.rootKind === 'log') return "the server's own log";
  if (w.rootKind === 'device') return `${w.folder ?? ''}${w.rel ? `/${w.rel}` : ''} on ${w.device ?? 'the computer'}`;
  return `${w.workspace ?? ''} / ${w.rel || '(the workspace folder)'}`;
}

export function createFileWatchTools(getApp: () => AppContext): Tool[] {
  const ws = () => {
    const w = getApp().watches;
    if (!w) throw new ToolError('Watching files is not available here (only the owner of this server has it).');
    return w;
  };
  const tz = () => getApp().settings.get().timeZone;
  const words = (w: Watch) => (w.patterns.length ? `${w.regex ? 'pattern' : 'words'}: ${w.patterns.map((p) => `"${p}"`).join(', ')}${w.caseIns ? ' (any case)' : ''}` : 'any new file');
  const line = (w: Watch) =>
    `#${w.id} ${w.state === 'active' ? 'on' : w.state}${w.reason && w.state !== 'active' ? ` (${w.reason})` : ''} · ${w.kind === 'folder' ? 'new files in' : 'new lines in'} ${watchWhere(w)} · ${words(w)} · every ${w.everyMin} min${w.rootKind === 'device' ? '' : ' and when the file changes'}${w.lastMatchAt ? ` · last match ${whenText(w.lastMatchAt, tz())}` : ''}${w.lastError ? ` · problem: ${w.lastError}` : ''}${w.origin === 'chat' ? ' · made in a chat' : ''}`;
  /** One watch by its number, or by words of its file or folder name. */
  const find = (a: Record<string, unknown>): Watch => {
    const list = ws().list();
    if (a.id !== undefined && a.id !== null && a.id !== '') {
      const w = list.find((x) => x.id === Number(a.id));
      if (!w) throw new ToolError(`There is no file watch #${String(a.id)}. Use action list.`);
      return w;
    }
    const q = String(a.path ?? '').trim().toLowerCase();
    if (!q) throw new ToolError('Say which watch: its number (id) from action list, or words of its file or folder (path).');
    const hits = list.filter((w) => w.state !== 'stopped' && `${watchWhere(w)} ${w.file}`.toLowerCase().includes(q));
    if (hits.length !== 1) throw new ToolError(hits.length ? `More than one watch matches: ${hits.map((w) => `#${w.id} ${watchWhere(w)}`).join('; ')}. Give its id.` : `No watch matches "${q}". Use action list.`);
    return hits[0];
  };
  const wrap = async <T,>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof WatchError) throw new ToolError(tr(err.message, 'en', err.params));
      throw err;
    }
  };
  return [
    {
      defaultPermission: 'auto',
      isAvailable: () => Boolean(getApp().watches),
      // Adding, stopping or removing a watch changes something (it backs "I've set up a watch").
      changes: true,
      spec: {
        name: 'file_watch',
        description:
          'Watch a file or a folder for the owner and tell him when something happens: new lines in a log or file with certain words or a simple pattern ("tell me when the build log says ERROR"), or new files landing in a folder ("tell me when a new file lands in Downloads/invoices"). Only inside his workspaces, the server\'s own log, or (folders only, place computer) the folders the app on his computer lets her list (Desktop, Documents, Downloads and any he added there). She only reads; nothing is changed, run or fixed. Only lines or files that come AFTER it is turned on count. Alerts: a card in this chat and a notification, at most one per watch every 10 minutes. action: add (default), list, stop (no more checks, keeps its alerts), remove (stop and delete).',
        parameters: obj({
          action: { type: 'string', enum: ['add', 'list', 'stop', 'remove'] },
          what: { type: 'string', enum: ['lines', 'new_files'], description: 'lines: new lines in one file (default). new_files: new files landing in a folder.' },
          place: { type: 'string', enum: ['workspace', 'log', 'computer'], description: 'workspace (default: this chat\'s workspace), log (the server\'s own log file), or computer (a folder on the owner\'s computer; new_files only).' },
          workspace: { type: 'string', description: 'Another workspace by name (default: this chat\'s).' },
          path: { type: 'string', description: 'The file or folder inside the workspace ("logs/build.log", "invoices", "." for the workspace itself); for place computer the folder with its allowed folder first ("Downloads/invoices"). For stop/remove: words of the watched file or folder name instead of id.' },
          folder: { type: 'string', description: 'place computer: which allowed folder (downloads, documents, desktop, or another name the app there allows), when path does not start with it.' },
          computer: { type: 'string', description: 'place computer: which computer (its name), when there is more than one.' },
          words: { type: 'array', items: { type: 'string' }, description: 'Up to 5 words or phrases (2-80 characters each). lines: a line must contain one. new_files: optional, the file name must contain one (none = every new file).' },
          regex: { type: 'boolean', description: 'true: words are simple regular expressions (like "ERROR|FATAL" or "invoice-\\\\d+\\\\.pdf"). Default false (plain text).' },
          any_case: { type: 'boolean', description: 'true: upper and lower case don\'t matter.' },
          every_min: { type: 'number', description: 'The regular check, in minutes (default 15, at least 5; a computer folder: default 30, at least 15). Local files are also checked soon after they change.' },
          id: { type: 'number', description: 'stop/remove: the watch number from action list.' },
          post_to: { type: 'string', description: 'Optional, when he says where alerts should go: a project name, one of his chat titles, here, telegram or discord. Default: this chat.' },
        }),
      },
      summarize: (a) => (a.action === 'list' ? 'Listing file watches' : a.action === 'stop' || a.action === 'remove' ? `${a.action === 'stop' ? 'Stop' : 'Remove'} file watch ${a.id ? `#${String(a.id)}` : String(a.path ?? '')}` : `Watch ${String(a.path ?? a.folder ?? (a.place === 'log' ? 'the server log' : ''))} for ${Array.isArray(a.words) && a.words.length ? a.words.join(', ') : 'new files'}`.slice(0, 160)),
      run: async (a, ctx) =>
        wrap(async () => {
          const w = ws();
          const action = a.action === 'list' || a.action === 'stop' || a.action === 'remove' ? a.action : 'add';
          if (action === 'list') {
            const list = w.list();
            return list.length ? `File and folder watches (Planner → Routines → Watch a file):\n${list.map(line).join('\n')}` : 'No file or folder watches yet.';
          }
          if (action === 'stop') {
            const got = find(a);
            w.stop(got.id);
            return `Stopped file watch #${got.id} (${watchWhere(got)}). No more checks; its alerts stay in the list until he removes it.`;
          }
          if (action === 'remove') {
            const got = find(a);
            w.forget(got.id);
            return `Removed file watch #${got.id} (${watchWhere(got)}) and its alerts.`;
          }
          const kind = a.what === 'new_files' ? 'folder' : 'lines';
          const patterns = (Array.isArray(a.words) ? a.words : typeof a.words === 'string' && a.words.trim() ? [a.words] : []).map((x) => String(x));
          const common = { kind, patterns, regex: a.regex === true, caseIns: a.any_case === true, ...(a.every_min !== undefined ? { everyMin: a.every_min } : {}), conversationId: w.ownChat(ctx.conversationId) ? ctx.conversationId : null, origin: 'chat' };
          let made: Watch;
          if (a.place === 'computer') {
            if (kind !== 'folder') throw new ToolError('On his computer she can only watch a folder for new files (what: new_files), not the lines of a file.');
            made = await w.createOnDevice({ ...common, computer: a.computer, folder: a.folder, path: a.path });
          } else if (a.place === 'log') {
            made = w.create({ ...common, root: 'log' });
          } else {
            const own = ctx.workspaceDir && basename(dirname(ctx.workspaceDir)) === 'workspaces' ? basename(ctx.workspaceDir) : '';
            const name = (typeof a.workspace === 'string' && a.workspace.trim()) || own;
            if (!WORKSPACE_NAME_RE.test(name)) throw new ToolError('Which workspace? Give workspace (its name).');
            const rel = String(a.path ?? '').trim().replace(/^\/+workspace(\/|$)/, '').replace(/^[/\\]+/, '');
            made = w.create({ ...common, root: 'workspace', workspace: name, path: rel || (kind === 'folder' ? '.' : '') });
          }
          if (a.post_to) {
            const to = resolveTo(getApp(), String(a.post_to), ctx.conversationId);
            if ('dest' in to) setItemDest(getApp(), `file:${made.id}`, to.app ? { where: 'origin', [to.app]: true } : { where: to.dest.where!, ...(to.dest.conversationId ? { conversationId: to.dest.conversationId } : {}), ...(to.dest.projectId ? { projectId: to.dest.projectId } : {}) });
          }
          const how = made.rootKind === 'device' ? `every ${made.everyMin} minutes while that computer is on (names only, never the files' contents)` : `soon after the ${made.kind === 'folder' ? 'folder' : 'file'} changes, and every ${made.everyMin} minutes as a backstop`;
          return `File watch #${made.id} is on: ${made.kind === 'folder' ? 'new files in' : 'new lines in'} ${watchWhere(made)} (${words(made)}). She checks ${how}, until ${whenText(made.endsAt, tz())}. Alerts: ${describeDest(getApp(), 'files', `file:${made.id}`, () => made.conversationId ?? undefined)} and a notification, at most one every 10 minutes (held in quiet hours). Only what comes after now counts. Confirm in a sentence; he can pause or remove it in Planner → Routines → Watch a file, or ask you to stop it. After a restart of the server it comes back paused.`;
        }),
    },
  ];
}
