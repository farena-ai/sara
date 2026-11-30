// G10 (T115): which language-server tool calls change files (no imports: the write path, the
// timeline, the receipts and the checks all ask here). code_rename always does; code_actions only
// with `apply` (without it, it lists what the server offers and nothing changes).
export const LSP_EDIT_TOOLS: ReadonlySet<string> = new Set(['code_rename', 'code_actions']);

export function lspWrites(name: string, args: Record<string, unknown> | undefined): boolean {
  if (name === 'code_rename') return true;
  return name === 'code_actions' && args?.apply !== undefined && args.apply !== null && args.apply !== '';
}
