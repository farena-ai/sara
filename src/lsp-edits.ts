// G10 (T115): a language server's workspace edit (a rename, a code action) written to the files
// through the same guards as edit_file (src/tools/builtin.ts): inside the workspace and writable,
// the stale-write guard (refused when a file changed since she last read it), every file worked out
// in memory first, then written; a failed write puts the earlier ones back (all or nothing). After
// it, each file is noted as seen and parsed (the syntax line), like an edit. The snapshot before the
// call, the timeline's Undo, the receipts and the project's checks come from the tool-call path,
// which knows these tools by name (src/lsp-writes.ts).
import { readFile, writeFile } from 'node:fs/promises';
import type { FileEdit, LspPosition, LspTextEdit } from './lsp.ts';
import { assertFresh, noteSeen, syntaxNote } from './tools/edit-guard.ts';
import { ToolError, type ToolContext } from './tools/types.ts';
import { assertWritable, displayPath, resolveInside } from './tools/workspace.ts';

/** The offset of each line's start, and of its end before the line break (LSP: \r\n, \n or \r). */
function lineTable(text: string): { starts: number[]; ends: number[] } {
  const starts = [0];
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 || ch === 10) {
      ends.push(i);
      if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    }
  }
  ends.push(text.length);
  return { starts, ends };
}

/** Applies LSP text edits (UTF-16 positions, as JavaScript strings count) to a text. Overlapping edits are refused. */
export function applyTextEdits(text: string, edits: readonly LspTextEdit[]): string {
  const { starts, ends } = lineTable(text);
  const off = (p: LspPosition): number => {
    const line = Math.max(0, Math.floor(Number(p?.line) || 0));
    if (line >= starts.length) return text.length;
    return Math.min(starts[line] + Math.max(0, Math.floor(Number(p?.character) || 0)), ends[line]);
  };
  const list = edits.map((e, i) => ({ s: off(e.range.start), e: off(e.range.end), t: e.newText, i })).map((x) => (x.e < x.s ? { ...x, e: x.s } : x));
  list.sort((a, b) => a.s - b.s || a.e - b.e || a.i - b.i);
  let out = '';
  let at = 0;
  for (const x of list) {
    if (x.s < at) throw new ToolError('The language server sent edits that overlap, so nothing was changed.');
    out += text.slice(at, x.s) + x.t;
    at = x.e;
  }
  return out + text.slice(at);
}

export interface AppliedEdits {
  files: { path: string; edits: number }[];
  /** Absolute paths written (for the servers to hear about). */
  written: string[];
  /** Syntax lines (and anything else the result should say). */
  notes: string;
}

/** Writes a workspace edit through edit_file's guards (see the top of this file). */
export async function applyFileEdits(ctx: ToolContext, files: readonly FileEdit[]): Promise<AppliedEdits> {
  const plan: { abs: string; shown: string; before: string; after: string; edits: number }[] = [];
  for (const f of files) {
    const abs = resolveInside(ctx.workspaceDir, f.path);
    assertWritable(ctx.workspaceDir, abs);
    const shown = displayPath(ctx.workspaceDir, abs);
    await assertFresh(ctx, abs, shown, { overwrite: false });
    const before = await readFile(abs, 'utf8').catch(() => {
      throw new ToolError(`File not found: ${shown}`);
    });
    const after = applyTextEdits(before, f.edits);
    if (after !== before) plan.push({ abs, shown, before, after, edits: f.edits.length });
  }
  const done: typeof plan = [];
  try {
    for (const p of plan) {
      await writeFile(p.abs, p.after);
      done.push(p);
    }
  } catch (err) {
    // All or nothing: put back what was already written.
    for (const p of done) await writeFile(p.abs, p.before).catch(() => {});
    throw new ToolError(`Could not write the change (${(err as Error).message}); nothing was changed.`);
  }
  let notes = '';
  for (const p of plan) {
    await noteSeen(ctx, p.abs);
    const n = await syntaxNote(p.abs, p.after);
    if (n) notes += n.replace('the file as it is now', `${p.shown} as it is now`);
  }
  return { files: plan.map((p) => ({ path: p.shown, edits: p.edits })), written: plan.map((p) => p.abs), notes };
}
