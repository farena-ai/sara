// T84: checks a ComfyUI workflow (API format) against ComfyUI's GET /object_info, the way ComfyUI's own
// validation would, without queueing anything: every node class is installed, every required input is there,
// every link points at a node output of the right type, and every typed value fits (a listed option, a whole
// number in range, a yes/no, words). Plain words for each problem. Used by the tests against a saved
// /object_info snapshot of the owner's ComfyUI, so a template change that would not start is caught early.
import type { ComfyWorkflow } from './image-engines.ts';

type Spec = [unknown, Record<string, unknown>?];
interface NodeInfo {
  input?: { required?: Record<string, Spec>; optional?: Record<string, Spec>; hidden?: Record<string, unknown> };
  output?: string[];
  output_node?: boolean;
}

/** The listed options of a combo input (old list form, or the newer COMBO form), else undefined. */
function options(spec: Spec): string[] | undefined {
  if (Array.isArray(spec[0])) return (spec[0] as unknown[]).map(String);
  const o = spec[1]?.options;
  return spec[0] === 'COMBO' && Array.isArray(o) ? o.map(String) : undefined;
}

/** May an output of type `out` feed an input of type `want`? ("*" is any; "A,B" is either.) */
function fits(out: string, want: unknown): boolean {
  if (typeof want !== 'string') return false;
  if (out === '*' || want === '*') return true;
  return want.split(',').includes(out) || out.split(',').includes(want);
}

/** The extra inputs VideoHelperSuite's Video Combine takes for its chosen format (pix_fmt, crf, ...). */
function formatWidgets(info: NodeInfo, inputs: Record<string, unknown>): Map<string, Spec> {
  const spec = info.input?.required?.format;
  const formats = spec?.[1]?.formats as Record<string, [string, ...unknown[]][]> | undefined;
  const list = formats && typeof inputs.format === 'string' ? formats[inputs.format] : undefined;
  return new Map((list ?? []).map(([name, ...rest]) => [name, rest as Spec]));
}

/** Problems that would stop ComfyUI from taking or running this workflow, in plain words (empty: none found). */
export function checkComfyWorkflow(objectInfo: Record<string, unknown>, wf: ComfyWorkflow): string[] {
  const problems: string[] = [];
  let outputs = 0;
  for (const [id, node] of Object.entries(wf)) {
    const cls = String(node?.class_type);
    const info = objectInfo[cls] as NodeInfo | undefined;
    const label = `node ${id} (${node?._meta?.title ?? cls})`;
    if (!info) {
      problems.push(`${label}: ${cls} is not installed`);
      continue;
    }
    if (info.output_node) outputs++;
    const inputs = node.inputs ?? {};
    const required = info.input?.required ?? {};
    const optional = info.input?.optional ?? {};
    const extra = formatWidgets(info, inputs);
    for (const k of Object.keys(required)) if (!(k in inputs)) problems.push(`${label}: the input ${k} is missing`);
    for (const [k, v] of Object.entries(inputs)) {
      const spec = required[k] ?? optional[k] ?? extra.get(k);
      if (!spec) {
        if (!(k in (info.input?.hidden ?? {}))) problems.push(`${label}: ${cls} has no input called ${k}`);
        continue;
      }
      if (Array.isArray(v)) {
        const [from, slot] = v as [unknown, unknown];
        const src = wf[String(from)];
        const srcInfo = objectInfo[String(src?.class_type)] as NodeInfo | undefined;
        if (!src) problems.push(`${label}: ${k} is linked to node ${String(from)}, which is not in the workflow`);
        else if (!srcInfo) continue; // that node's own problem is already said
        else if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= (srcInfo.output?.length ?? 0)) problems.push(`${label}: ${k} is linked to output ${String(slot)} of node ${String(from)}, which has no such output`);
        else if (!options(spec) && !fits(srcInfo.output![slot]!, spec[0])) problems.push(`${label}: ${k} wants ${String(spec[0])} but node ${String(from)} gives ${srcInfo.output![slot]}`);
        continue;
      }
      const opts = options(spec);
      const o = spec[1] ?? {};
      if (opts) {
        // A picture input (LoadImage) is checked by ComfyUI against the uploaded files, not this list.
        if (o.image_upload) {
          if (typeof v !== 'string') problems.push(`${label}: ${k} must be a file name`);
        } else if (!opts.includes(String(v))) problems.push(`${label}: ${k} is "${String(v)}", which ComfyUI does not list`);
        continue;
      }
      const type = spec[0];
      const range = (n: number) => (typeof o.min === 'number' && n < o.min) || (typeof o.max === 'number' && n > o.max);
      if (type === 'INT') {
        if (typeof v !== 'number' || !Number.isInteger(v)) problems.push(`${label}: ${k} must be a whole number`);
        else if (range(v)) problems.push(`${label}: ${k} is ${v}, outside ${String(o.min)} to ${String(o.max)}`);
      } else if (type === 'FLOAT') {
        if (typeof v !== 'number' || !Number.isFinite(v)) problems.push(`${label}: ${k} must be a number`);
        else if (range(v)) problems.push(`${label}: ${k} is ${v}, outside ${String(o.min)} to ${String(o.max)}`);
      } else if (type === 'BOOLEAN') {
        if (typeof v !== 'boolean') problems.push(`${label}: ${k} must be true or false`);
      } else if (type === 'STRING') {
        if (typeof v !== 'string') problems.push(`${label}: ${k} must be words`);
      } else if (typeof type === 'string' && /^[A-Z_]+$/.test(type) && !type.startsWith('COMFY_')) {
        problems.push(`${label}: ${k} needs a link from a node that gives ${type}`);
      }
    }
  }
  if (!outputs) problems.push('the workflow has no output node (Save Image or Video Combine), so ComfyUI would not run it');
  return problems;
}
