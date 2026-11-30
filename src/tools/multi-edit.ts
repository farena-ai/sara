// G9 (fewer steps per change): edit_file with a list of edits, across one or more files, applied
// all or none, with one combined diff. The single-edit call ({ path, old_string, new_string,
// replace_all }) stays exactly as it was (src/tools/builtin.ts); a call with `edits` comes here.
//
// Every edit is worked out in memory first, in order (two edits to one file see each other's
// result). Only when all of them match are the files written; a failed write puts back the files
// already written, so the workspace is never left half-changed. The stale-write guard, the syntax
// check after a write and the CRLF handling are the same as for a single edit.
//
// The rest of the app sees every file through `editPaths` (the run record, the checks after an
// edit, the rule check, the read-back line, team and review summaries).
import { readFile, writeFile } from './workspace-fs.ts';
import { unifiedDiff } from '../run-diff.ts';
import { assertFresh, noteSeen, syntaxNote } from './edit-guard.ts';
import { ToolError, type ToolContext } from './types.ts';
import { assertWritable, displayPath, resolveInside } from './workspace.ts';

export const MULTI_EDIT = { maxEdits: 100, maxFiles: 30, diffChars: 6_000 };

export interface OneEdit {
  path: string;
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

const s = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A call that uses the list shape (an `edits` array). */
export const isMultiEdit = (args: Record<string, unknown>): boolean => Array.isArray(args.edits);

/**
 * The edits of an edit_file call, in order, whichever shape it has. In the list shape an edit
 * without its own `path` uses the call's `path`; a top-level old_string next to `edits` is the first edit.
 */
export function editList(args: Record<string, unknown>): OneEdit[] {
  const top = s(args.path ?? args.file);
  const one = (e: Record<string, unknown>, path: string): OneEdit => ({ path, old_string: s(e.old_string), new_string: s(e.new_string), ...(e.replace_all === true ? { replace_all: true } : {}) });
  if (!isMultiEdit(args)) return top || s(args.old_string) ? [one(args, top)] : [];
  const out: OneEdit[] = [];
  if (s(args.old_string)) out.push(one(args, top));
  for (const e of args.edits as unknown[]) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const r = e as Record<string, unknown>;
    out.push(one(r, s(r.path ?? r.file) || top));
  }
  return out;
}

/** Every file an edit_file call names (once each, in order). */
export function editPaths(args: Record<string, unknown>): string[] {
  return [...new Set(editList(args).map((e) => e.path).filter(Boolean))];
}

/** The step's one-line summary for the list shape: "edit a.ts, b.ts (3 changes)". */
export function editSummary(args: Record<string, unknown>): string {
  const paths = editPaths(args);
  const n = editList(args).length;
  const shown = paths.slice(0, 4).join(', ') + (paths.length > 4 ? ` +${paths.length - 4} more` : '');
  return `edit ${shown || '(no file)'} (${n} change${n === 1 ? '' : 's'})`;
}

/** One replacement on a file's text (the same rules as the single edit, CRLF files included). */
export function applyEdit(text: string, e: OneEdit): { text: string; count: number } {
  let find = e.old_string;
  let put = e.new_string;
  let count = text.split(find).length - 1;
  if (count === 0 && text.includes('\r\n') && find.includes('\n') && !find.includes('\r\n')) {
    find = find.replace(/\n/g, '\r\n');
    put = put.replace(/\r?\n/g, '\r\n');
    count = text.split(find).length - 1;
  }
  if (count === 0) throw new ToolError('old_string was not found in the file. Read the file again and copy the text exactly.');
  if (count > 1 && e.replace_all !== true) throw new ToolError(`old_string matches ${count} places. Add more context or set replace_all.`);
  return { text: e.replace_all === true ? text.split(find).join(put) : text.replace(find, () => put), count: e.replace_all === true ? count : 1 };
}

interface FileWork {
  abs: string;
  shown: string;
  edits: { e: OneEdit; n: number }[];
  before: string;
  after: string;
  count: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Runs the list shape of edit_file. */
export async function runEdits(args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const edits = editList(args);
  if (!edits.length) throw new ToolError('edits is empty: give at least one { path, old_string, new_string }.');
  if (edits.length > MULTI_EDIT.maxEdits) throw new ToolError(`Too many edits in one call (${edits.length}; at most ${MULTI_EDIT.maxEdits}).`);
  // Grouped by file, in the order the files first appear.
  const files = new Map<string, FileWork>();
  edits.forEach((e, i) => {
    const where = `Edit ${i + 1}`;
    if (!e.path) throw new ToolError(`${where} has no path (give "path" on the edit or on the call). Nothing was changed.`);
    if (!e.old_string) throw new ToolError(`${where} (${e.path}) has no old_string. Nothing was changed.`);
    let abs: string;
    try {
      abs = resolveInside(ctx.workspaceDir, e.path);
      assertWritable(ctx.workspaceDir, abs);
    } catch (err) {
      throw new ToolError(`${where} (${e.path}): ${(err as Error).message} Nothing was changed.`);
    }
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    const f = files.get(key) ?? { abs, shown: displayPath(ctx.workspaceDir, abs), edits: [], before: '', after: '', count: 0 };
    f.edits.push({ e, n: i + 1 });
    files.set(key, f);
  });
  if (files.size > MULTI_EDIT.maxFiles) throw new ToolError(`Too many files in one call (${files.size}; at most ${MULTI_EDIT.maxFiles}).`);
  const list = [...files.values()];
  // Work every edit out in memory first: one that misses changes nothing anywhere.
  for (const f of list) {
    await assertFresh(ctx, f.abs, f.shown, { overwrite: false }).catch((err: Error) => {
      throw new ToolError(`${err.message} Nothing was changed.`);
    });
    f.before = await readFile(f.abs, 'utf8').catch(() => {
      throw new ToolError(`Edit ${f.edits[0].n}: file not found: ${f.edits[0].e.path}. Nothing was changed.`);
    });
    let text = f.before;
    for (const { e, n } of f.edits) {
      try {
        const r = applyEdit(text, e);
        text = r.text;
        f.count += r.count;
      } catch (err) {
        throw new ToolError(`Edit ${n} (${f.shown}): ${(err as Error).message} Nothing was changed: no file was written.`);
      }
    }
    f.after = text;
  }
  if (ctx.signal.aborted) throw new ToolError('Cancelled. Nothing was changed.');
  // Then write them all; a write that fails puts the earlier ones back.
  const written: FileWork[] = [];
  try {
    for (const f of list) {
      await writeFile(f.abs, f.after);
      written.push(f);
    }
  } catch (err) {
    for (const f of written) await writeFile(f.abs, f.before).catch(() => undefined);
    throw new ToolError(`Could not write ${list[written.length]?.shown ?? 'a file'} (${(err as Error).message}). The files already written were put back: nothing was changed.`);
  }
  let notes = '';
  for (const f of list) {
    await noteSeen(ctx, f.abs);
    notes += await syntaxNote(f.abs, f.after);
  }
  const total = list.reduce((n, f) => n + f.count, 0);
  const head = list.length === 1
    ? `Edited ${list[0].shown} (${plural(total, 'replacement')}).`
    : `Edited ${list.length} files (${plural(total, 'replacement')}): ${list.map((f) => f.shown).join(', ')}.`;
  let diff = list.map((f) => unifiedDiff(f.shown, f.before, f.after)).filter(Boolean).join('\n');
  if (diff.length > MULTI_EDIT.diffChars) diff = `${diff.slice(0, MULTI_EDIT.diffChars)}\n[diff cut; read the files for the rest]`;
  return `${head}${notes}${diff ? `\n${diff}` : ''}`;
}
