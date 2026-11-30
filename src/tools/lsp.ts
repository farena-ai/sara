// C13 (docs/ops/C13_DESIGN.md): her read-only language-server tools (src/lsp.ts): diagnostics for
// a file, go to definition, find references, hover. They run on their own (nothing changes); when
// no server for the language is on this computer they say so instead of failing.
// G10 (T115): code_rename and code_actions change files. The server's workspace edit is written by
// src/lsp-edits.ts through edit_file's guards, as one call (one snapshot, one Undo on the timeline);
// they follow the owner's choice for edit_file (Ask there asks here too; Off there is off here).
import { type CodeActionItem, EditRefused, type LspEngine, NoServer } from '../lsp.ts';
import { applyFileEdits } from '../lsp-edits.ts';
import { displayPath, resolveInside } from './workspace.ts';
import { hostLabel } from '../workspace-host.ts';
import { clip, num, str, ToolError, type Permission, type Tool, type ToolContext } from './types.ts';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const at = { path: { type: 'string', description: 'File inside the workspace' }, line: { type: 'integer', description: '1-based line' }, column: { type: 'integer', description: '1-based column (the start of the name)' } };

/** G10: the code-action kinds she can ask for, as the server names them. */
const KINDS: Record<string, string[] | undefined> = { all: undefined, quickfix: ['quickfix'], organize_imports: ['source.organizeImports'], refactor: ['refactor'], source: ['source'] };

export interface LspToolOptions {
  /** G10: the permission edit_file has now (the writing tools follow it). Default: run. */
  writePermission?: () => Permission;
}

export function createLspTools(engine: () => LspEngine | undefined, o: LspToolOptions = {}): Tool[] {
  const rel = (args: Record<string, unknown>, ctx: ToolContext) => {
    // G15: language servers run on this computer; a workspace on another machine has no files here.
    const on = hostLabel(ctx.workspaceDir);
    if (on) throw new ToolError(`This workspace runs on ${on}; language servers run on this computer only. Use read_file, search and the project's own checks (shell) there instead.`);
    return displayPath(ctx.workspaceDir, resolveInside(ctx.workspaceDir, str(args, 'path')));
  };
  const writePerm = () => o.writePermission?.() ?? 'auto';
  const guard = async (fn: () => Promise<string>): Promise<string> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof NoServer) return `${err.message} Use read_file and search instead.`;
      if (err instanceof EditRefused) throw new ToolError(err.message);
      if (err instanceof ToolError) throw err;
      throw new ToolError((err as Error).message);
    }
  };
  const need = () => {
    const e = engine();
    if (!e) throw new ToolError('Language servers are not available here.');
    return e;
  };
  const pos = (args: Record<string, unknown>) => ({ line: Math.max(1, num(args, 'line', 1)), column: Math.max(1, num(args, 'column', 1)) });
  const locs = (list: { path: string; line: number; column: number }[]) => list.map((l) => `${l.path}:${l.line}:${l.column}`).join('\n');

  const diagnostics: Tool = {
    defaultPermission: 'auto',
    spec: { name: 'code_diagnostics', description: "The language server's errors and warnings for one file (TypeScript/JavaScript, Python, Go, Rust when their server is installed). Read only.", parameters: obj({ path: at.path }, ['path']) },
    summarize: (a) => `problems in ${String(a.path ?? '')}`,
    run: (args, ctx) =>
      guard(async () => {
        const p = rel(args, ctx);
        const d = await need().diagnostics(ctx.workspaceDir, p);
        if (!d.length) return `${p}: no problems reported.`;
        return clip(`${d.length} problem${d.length === 1 ? '' : 's'}:\n${d.map((x) => `${p}:${x.line}:${x.column} ${x.severity} ${x.message}${x.source ? ` (${x.source})` : ''}`).join('\n')}`, 20_000);
      }),
  };
  const definition: Tool = {
    defaultPermission: 'auto',
    spec: { name: 'code_definition', description: 'Where the name at a position is defined (language server). Read only.', parameters: obj(at, ['path', 'line', 'column']) },
    summarize: (a) => `definition at ${String(a.path ?? '')}:${String(a.line ?? '')}`,
    run: (args, ctx) =>
      guard(async () => {
        const { line, column } = pos(args);
        const l = await need().definition(ctx.workspaceDir, rel(args, ctx), line, column);
        return l.length ? `Defined at:\n${locs(l)}` : 'No definition found there.';
      }),
  };
  const references: Tool = {
    defaultPermission: 'auto',
    spec: { name: 'code_references', description: 'Every place the name at a position is used (language server). Read only.', parameters: obj(at, ['path', 'line', 'column']) },
    summarize: (a) => `references at ${String(a.path ?? '')}:${String(a.line ?? '')}`,
    run: (args, ctx) =>
      guard(async () => {
        const { line, column } = pos(args);
        const l = await need().references(ctx.workspaceDir, rel(args, ctx), line, column);
        return l.length ? clip(`${l.length} reference${l.length === 1 ? '' : 's'}:\n${locs(l)}`, 20_000) : 'No references found.';
      }),
  };
  const hover: Tool = {
    defaultPermission: 'auto',
    spec: { name: 'code_hover', description: 'The type and documentation of the name at a position (language server). Read only.', parameters: obj(at, ['path', 'line', 'column']) },
    summarize: (a) => `type info at ${String(a.path ?? '')}:${String(a.line ?? '')}`,
    run: (args, ctx) =>
      guard(async () => {
        const { line, column } = pos(args);
        return (await need().hover(ctx.workspaceDir, rel(args, ctx), line, column)) ?? 'Nothing to show there.';
      }),
  };

  // ---------- G10: tools that change files ----------
  const writesOff = () => {
    if (writePerm() === 'never') throw new ToolError('Changing files is turned off (edit_file is set to Off), so nothing was changed.');
  };
  const changedLines = (files: { path: string; edits: number }[]) => files.map((f) => `${f.path} (${f.edits} edit${f.edits === 1 ? '' : 's'})`).join('\n');
  const apply = async (e: LspEngine, ctx: ToolContext, files: Parameters<typeof applyFileEdits>[1]) => {
    const r = await applyFileEdits(ctx, files);
    e.filesChanged(ctx.workspaceDir, r.written);
    return r;
  };
  const rename: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: () => writePerm() === 'ask',
    spec: {
      name: 'code_rename',
      description: 'Rename a variable, function, class or other symbol everywhere it is used, through the language server (exact, unlike a text search). Point at the name with path, line and column. All files change as one step that can be undone.',
      parameters: obj({ ...at, new_name: { type: 'string', description: 'The new name' } }, ['path', 'line', 'column', 'new_name']),
    },
    summarize: (a) => `rename at ${String(a.path ?? '')}:${String(a.line ?? '')} to ${String(a.new_name ?? '')}`,
    run: (args, ctx) =>
      guard(async () => {
        writesOff();
        const newName = str(args, 'new_name').trim();
        if (!newName || /\s/.test(newName)) throw new ToolError('new_name must be a single name without spaces.');
        const { line, column } = pos(args);
        const e = need();
        const files = await e.rename(ctx.workspaceDir, rel(args, ctx), line, column, newName);
        if (!files.length) return 'Nothing to rename there (the language server found no symbol at that position). Check the line and column with read_file.';
        const r = await apply(e, ctx, files);
        if (!r.files.length) return `Nothing changed: it is already called ${newName}.`;
        const n = r.files.reduce((s, f) => s + f.edits, 0);
        return `Renamed to ${newName}: ${n} place${n === 1 ? '' : 's'} in ${r.files.length} file${r.files.length === 1 ? '' : 's'}:\n${changedLines(r.files)}${r.notes}`;
      }),
  };
  const actions: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.apply !== undefined && a.apply !== null && a.apply !== '' && writePerm() === 'ask',
    spec: {
      name: 'code_actions',
      description: "The language server's quick fixes and source actions (organise imports, fix all, refactors) for a line or range. Without apply it lists them (nothing changes); with apply set to a number from that list it makes that change in the files.",
      parameters: obj(
        {
          path: at.path,
          line: { type: 'integer', description: '1-based line (not needed for organize_imports)' },
          column: { type: 'integer', description: '1-based column, default 1' },
          end_line: { type: 'integer', description: 'Last line of the range, default line' },
          end_column: { type: 'integer', description: 'Column on the last line, default the end of that line' },
          kind: { type: 'string', enum: Object.keys(KINDS), description: 'Only this kind of action (default all)' },
          apply: { type: 'integer', description: 'Make the change with this number from the list' },
        },
        ['path'],
      ),
    },
    summarize: (a) => (a.apply !== undefined && a.apply !== null && a.apply !== '' ? `apply code action ${String(a.apply)} in ${String(a.path ?? '')}` : `code actions in ${String(a.path ?? '')}${a.line ? `:${String(a.line)}` : ''}`),
    run: (args, ctx) =>
      guard(async () => {
        const kind = typeof args.kind === 'string' && args.kind in KINDS ? args.kind : 'all';
        if (args.kind !== undefined && args.kind !== null && args.kind !== '' && !(String(args.kind) in KINDS)) throw new ToolError(`kind must be one of: ${Object.keys(KINDS).join(', ')}.`);
        const applying = args.apply !== undefined && args.apply !== null && args.apply !== '';
        if (applying) writesOff();
        const p = rel(args, ctx);
        const whole = kind === 'organize_imports' || args.line === undefined || args.line === null;
        const line = Math.max(1, num(args, 'line', 1));
        const column = Math.max(1, num(args, 'column', 1));
        const endLine = Math.max(line, num(args, 'end_line', line));
        const endColumn = Math.max(1, num(args, 'end_column', 10_000));
        const e = need();
        const list: CodeActionItem[] = await e.codeActions(ctx.workspaceDir, p, { line, column, endLine, endColumn, ...(KINDS[kind] ? { only: KINDS[kind] } : {}), whole });
        const where = whole ? p : `${p}:${line}`;
        if (!applying) {
          if (!list.length) return `No code actions for ${where}.`;
          const rows = list.map((a, i) => `${i + 1}. ${a.title}${a.kind ? ` (${a.kind}${a.preferred ? ', preferred' : ''})` : a.preferred ? ' (preferred)' : ''}`);
          return clip(`${list.length} code action${list.length === 1 ? '' : 's'} for ${where}:\n${rows.join('\n')}\nCall code_actions again with the same path and line and apply: <number> to make one of these changes.`, 20_000);
        }
        const n = Math.floor(num(args, 'apply', 0));
        const item = list[n - 1];
        if (!item) throw new ToolError(list.length ? `apply must be a number from 1 to ${list.length} (the list may have changed; call code_actions without apply to see it). Nothing was changed.` : `No code actions for ${where} now, so nothing was changed.`);
        const files = await e.actionEdits(ctx.workspaceDir, p, item);
        if (!files.length) return `"${item.title}" made no change to the files.`;
        const r = await apply(e, ctx, files);
        if (!r.files.length) return `"${item.title}" made no change to the files.`;
        return `Applied "${item.title}" in ${r.files.length} file${r.files.length === 1 ? '' : 's'}:\n${changedLines(r.files)}${r.notes}`;
      }),
  };
  return [diagnostics, definition, references, hover, rename, actions];
}
