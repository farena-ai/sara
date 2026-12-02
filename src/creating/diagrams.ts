// T207 item 8 (docs/DIAGRAMS.md): diagrams she draws. In the app a ```mermaid code block in her reply (or
// in a Markdown note in the Library) is drawn as a diagram by the browser (web/diagrams.js, Mermaid
// vendored under web/vendor/mermaid, loaded on first use, securityLevel strict, nothing fetched).
// Here: the code_diagram tool, which draws a project's architecture from its code map (src/codemap):
// folders (or the files of one folder) as boxes, with an arrow where one imports from another, the
// arrow's label how many files do. Built from the map, not from the model's memory, so it is true to
// the code as it is now.
import { posix } from 'node:path';
import type { CodeMaps } from '../codemap/index.ts';
import type { CodeMapStore } from '../codemap/store.ts';
import { normRel } from '../codemap/store.ts';
import { num, str, ToolError, type Tool } from '../tools/types.ts';

export const DIAGRAM = { maxBoxes: 24, maxArrows: 60 } as const;

/** A Mermaid node id from a path (letters, digits and _ only). */
const idOf = (p: string) => `n_${p.replace(/[^A-Za-z0-9]/g, '_')}`.slice(0, 60);
/** A label Mermaid shows as written (quotes and brackets taken out). */
const label = (s: string) => s.replace(/["[\]{}()<>|#;`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || '.';

/**
 * The architecture as Mermaid flowchart code. `path`: a folder to look inside (its files), else the
 * whole workspace grouped by folders `depth` levels deep. Boxes are the busiest groups (most files).
 */
export function architectureMermaid(store: CodeMapStore, path = '', depth = 1): { code: string; boxes: number; arrows: number } {
  const rel = normRel(path);
  const files = store.files().filter((f) => !rel || f.path.startsWith(`${rel}/`));
  if (!files.length) throw new ToolError(rel ? `Nothing mapped under "${rel}".` : 'The workspace has no source files yet.');
  const base = rel ? rel.split('/').length : 0;
  const d = Math.max(1, Math.min(3, Math.floor(depth)));
  /** The box a file belongs to: its folder `d` levels below the start, or the file itself when it sits higher. */
  const groupOf = (p: string): string => {
    const parts = p.split('/');
    if (parts.length - 1 <= base) return p;
    return parts.slice(0, Math.min(parts.length - 1, base + d)).join('/');
  };
  const size = new Map<string, number>();
  for (const f of files) size.set(groupOf(f.path), (size.get(groupOf(f.path)) ?? 0) + 1);
  const boxes = [...size.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, DIAGRAM.maxBoxes).map(([k]) => k);
  const shown = new Set(boxes);
  const inside = new Set(files.map((f) => f.path));
  const edges = new Map<string, Set<string>>();
  const rows = store.db.prepare('SELECT f.path AS src, i.resolved AS dst FROM imports i JOIN files f ON f.id = i.file_id WHERE i.resolved IS NOT NULL').all() as { src: string; dst: string }[];
  for (const r of rows) {
    if (!inside.has(r.src)) continue;
    const dst = String(r.dst).replace(/\/$/, '');
    const to = inside.has(dst) ? groupOf(dst) : [...shown].find((b) => dst === b || dst.startsWith(`${b}/`));
    const from = groupOf(r.src);
    if (!to || from === to || !shown.has(from) || !shown.has(to)) continue;
    const k = `${from}\u0000${to}`;
    if (!edges.has(k)) edges.set(k, new Set());
    edges.get(k)!.add(r.src);
  }
  const arrows = [...edges.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, DIAGRAM.maxArrows);
  const lines = ['flowchart LR'];
  for (const b of boxes) {
    const name = b === rel ? posix.basename(b) : rel ? b.slice(rel.length + 1) : b;
    const isFile = !files.every((f) => f.path !== b);
    lines.push(`  ${idOf(b)}${isFile ? `["${label(name)}"]` : `[["${label(`${name}/`)} (${size.get(b)})"]]`}`);
  }
  for (const [k, from] of arrows) {
    const [a, b] = k.split('\u0000');
    lines.push(`  ${idOf(a)} -->|${from.size}| ${idOf(b)}`);
  }
  return { code: lines.join('\n'), boxes: boxes.length, arrows: arrows.length };
}

/** Her tool: the architecture of the conversation's workspace as a diagram she puts in her reply. */
export function createCodeDiagramTool(maps: () => CodeMaps | undefined): Tool {
  return {
    defaultPermission: 'auto',
    isAvailable: () => Boolean(maps()),
    changes: false,
    spec: {
      name: 'code_diagram',
      description:
        'Draws the architecture of the project in your workspace from its code map: folders (or the files of one folder) as boxes, an arrow where one imports from another. Returns a Mermaid diagram; put the ```mermaid block in your reply exactly as given and the app draws it. Use it when asked to draw, diagram or show the architecture or structure of the code.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional folder to look inside, e.g. "src/library". Default: the whole workspace.' },
          depth: { type: 'integer', description: 'Folder levels per box (1-3, default 1).' },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `draw the architecture${a.path ? ` of ${String(a.path)}` : ''}`,
    async run(args, ctx) {
      const m = maps();
      if (!m) throw new ToolError('The code map is not available here.');
      const r = await m.until(ctx.workspaceDir, 8000);
      const d = architectureMermaid(r.store, str(args, 'path', false), num(args, 'depth', 1));
      const note = r.done ? '' : '(The map is still being built, so this may be incomplete.)\n';
      return `${note}${d.boxes} boxes, ${d.arrows} arrows (the number on an arrow is how many files import that way). Put this in your reply as it is:\n\n\`\`\`mermaid\n${d.code}\n\`\`\``;
    },
  };
}
