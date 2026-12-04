// T212 D item I2 (docs/IMAGE_STUDIO.md "Workflows and styles"): the owner's ComfyUI workflow library.
// Browse: his own workflows (pasted or uploaded in API format, taken from the ones saved inside ComfyUI,
// or from a share file). Run: the prompt goes into the node that takes it, new seeds, on the GPU host in
// its turn (src/imaging/studio.ts). Share: a small JSON file without secrets that another Noetrel (or a
// friend) can import. Checks: missing nodes and models against the GPU host's /object_info.
// Style presets: words, a negative, a LoRA, a workflow and a picture model under one name.
import { cleanWorkflow, promptNodes, type ComfyWorkflow } from '../image-engines.ts';
import { ToolError } from '../tools/types.ts';
import type { ImagingStore, SavedWorkflow, Style } from './store.ts';

export const SHARE_FORMAT = 'noetrel-comfy-workflow';
export const WORKFLOW_KINDS = ['image', 'video', 'train', 'other'] as const;
/** Input names that may hold a key or password in a custom node: emptied before saving or sharing. */
const SECRET_INPUT = /(api[_-]?key|token|secret|password|passwd|auth|bearer|cookie)/i;

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A copy with every secret-looking text input emptied (custom API nodes keep keys in the workflow). */
export function stripSecrets(wf: ComfyWorkflow): { workflow: ComfyWorkflow; removed: string[] } {
  const out = structuredClone(wf);
  const removed: string[] = [];
  for (const [id, n] of Object.entries(out)) {
    for (const [k, v] of Object.entries(n.inputs ?? {})) {
      if (typeof v === 'string' && v && SECRET_INPUT.test(k)) {
        n.inputs![k] = '';
        removed.push(`${id}.${k}`);
      }
    }
  }
  return { workflow: out, removed };
}

/** The node that takes the prompt: the asked one when it fits, else the first text box that is not a negative. */
export function promptTarget(wf: ComfyWorkflow, asked?: string): { node: string; input: string } {
  const all = promptNodes(wf);
  if (asked) {
    const [node, input] = asked.split('.');
    const hit = all.find((x) => x.id === node && (!input || x.input === input));
    if (hit) return { node: hit.id, input: hit.input };
  }
  const titled = all.find((x) => /SARA_PROMPT/.test(x.label));
  const first = titled ?? all.find((x) => !/neg/i.test(x.label)) ?? all[0];
  return first ? { node: first.id, input: first.input } : { node: '', input: 'text' };
}

/** Checks and saves one workflow (API format) in the library. */
export function saveWorkflow(store: ImagingStore, body: { name?: unknown; workflow?: unknown; notes?: unknown; kind?: unknown; prompt?: unknown }, source: SavedWorkflow['source'] = 'own'): { saved: SavedWorkflow; removed: string[] } {
  const name = clean(body.name, 80);
  if (!name) throw new ToolError('Give the workflow a name.');
  if (store.workflows().length >= 200) throw new ToolError('The library holds 200 workflows; remove one first.');
  const { workflow, removed } = stripSecrets(cleanWorkflow(body.workflow));
  const kind = (WORKFLOW_KINDS as readonly string[]).includes(String(body.kind)) ? (String(body.kind) as SavedWorkflow['kind']) : guessKind(workflow);
  const target = promptTarget(workflow, typeof body.prompt === 'string' ? body.prompt : undefined);
  const saved = store.addWorkflow({ name, kind, notes: clean(body.notes, 500), workflow, promptNode: target.node, promptInput: target.input, source });
  return { saved, removed };
}

/** image, video or train, from the nodes it has. */
export function guessKind(wf: ComfyWorkflow): SavedWorkflow['kind'] {
  const cls = Object.values(wf).map((n) => String(n.class_type));
  if (cls.some((c) => /Train/i.test(c))) return 'train';
  if (cls.some((c) => /Video|WEBM|Animated|VHS_/i.test(c))) return 'video';
  if (cls.some((c) => /SaveImage|PreviewImage/.test(c))) return 'image';
  return 'other';
}

/** The share file: name, notes, the workflow without secrets and the styles that use it. Nothing else. */
export function shareFile(store: ImagingStore, w: SavedWorkflow): { name: string; json: string } {
  const styles = store.styles().filter((s) => s.workflowId === w.id).map((s) => ({ name: s.name, words: s.words, negative: s.negative, lora: s.lora, loraStrength: s.loraStrength }));
  const body = { format: SHARE_FORMAT, version: 1, name: w.name, kind: w.kind, notes: w.notes, prompt: w.promptNode ? `${w.promptNode}.${w.promptInput}` : '', workflow: stripSecrets(w.workflow).workflow, styles };
  const file = `${w.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'workflow'}.comfy.json`;
  return { name: file, json: `${JSON.stringify(body, null, 2)}\n` };
}

/** Imports a share file (or a plain API-format workflow with a name). Styles in it come along. */
export function importShare(store: ImagingStore, raw: unknown, name?: unknown): { saved: SavedWorkflow; styles: Style[]; removed: string[] } {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      throw new ToolError('That file is not JSON.');
    }
  }
  const o = (v ?? {}) as Record<string, unknown>;
  if (o.format === SHARE_FORMAT) {
    const { saved, removed } = saveWorkflow(store, { name: name ?? o.name, workflow: o.workflow, notes: o.notes, kind: o.kind, prompt: o.prompt }, 'shared');
    const styles = (Array.isArray(o.styles) ? o.styles : []).slice(0, 20).map((s) => saveStyle(store, { ...(s as object), workflowId: saved.id }));
    return { saved, styles, removed };
  }
  const { saved, removed } = saveWorkflow(store, { name: name || 'Imported workflow', workflow: o }, 'shared');
  return { saved, styles: [], removed };
}

/** The workflow with the prompt (when it takes one), and every seed set to `seed`. */
export function fillSaved(w: SavedWorkflow, prompt: string, seed: number): ComfyWorkflow {
  const wf = structuredClone(w.workflow);
  if (w.promptNode) {
    const n = wf[w.promptNode];
    if (!n?.inputs || typeof n.inputs[w.promptInput] !== 'string') throw new ToolError(`The workflow "${w.name}" has no text box ${w.promptNode}.${w.promptInput} any more; pick the prompt node again.`);
    if (prompt) n.inputs[w.promptInput] = prompt;
  }
  for (const n of Object.values(wf)) for (const k of ['seed', 'noise_seed']) if (typeof n.inputs?.[k] === 'number') n.inputs[k] = seed;
  return wf;
}

/** A style preset, checked. */
export function saveStyle(store: ImagingStore, b: Record<string, unknown> & { id?: unknown }): Style {
  const name = clean(b.name, 60);
  if (!name) throw new ToolError('Give the style a name.');
  const id = Number(b.id) || undefined;
  const cur = id ? store.style(id) : undefined;
  if (id && !cur) throw new ToolError('That style is gone.');
  if (!cur && store.styles().length >= 100) throw new ToolError('There are 100 styles; remove one first.');
  const wfId = b.workflowId === null || b.workflowId === '' ? null : Number(b.workflowId) || (cur?.workflowId ?? null);
  if (wfId && !store.workflow(wfId)) throw new ToolError('That workflow is not in the library.');
  const strength = Number(b.loraStrength);
  return store.saveStyle({
    ...(id ? { id } : {}),
    name,
    words: b.words === undefined ? (cur?.words ?? '') : clean(b.words, 600),
    negative: b.negative === undefined ? (cur?.negative ?? '') : clean(b.negative, 400),
    lora: b.lora === undefined ? (cur?.lora ?? '') : clean(b.lora, 200),
    loraStrength: Number.isFinite(strength) && b.loraStrength !== undefined ? Math.min(2, Math.max(-2, strength)) : (cur?.loraStrength ?? 0.8),
    workflowId: wfId,
    checkpoint: b.checkpoint === undefined ? (cur?.checkpoint ?? '') : clean(b.checkpoint, 200),
    trainingId: cur?.trainingId ?? (Number(b.trainingId) || null),
  });
}

/** The prompt and negative with a style's words. */
export function styledPrompt(prompt: string, style?: Pick<Style, 'words' | 'negative'>): { prompt: string; negative?: string } {
  const p = [prompt.trim(), style?.words?.trim()].filter(Boolean).join(', ');
  return { prompt: p, ...(style?.negative?.trim() ? { negative: style.negative.trim() } : {}) };
}

/** One line per workflow for her (the library in chat). */
export function workflowLine(w: SavedWorkflow): string {
  const c = w.lastCheck;
  return `#${w.id} ${w.name} (${w.kind}${w.promptNode ? '' : ', no prompt box'})${c ? (c.ok ? ' — ready on the GPU host' : ` — not ready: ${[...c.missingNodes, ...c.missingModels].slice(0, 4).join(', ') || c.problems[0] || 'see its check'}`) : ''}`;
}
