// T212 D (docs/IMAGE_STUDIO.md): what the Image studio keeps (the owner's space's own store.db):
//   image_workflows   I2 the workflow library: his own ComfyUI workflows (API format), checked and shared
//   image_styles      I2/I4 style presets (words, a LoRA, a workflow); a trained style is one too
//   image_characters  I3 characters: reference pictures, a reference sheet, IP-Adapter or LoRA
//   image_trainings   I4 "Train a style": the pictures, the consent, the job and its LoRA file
// The pictures themselves stay in the Library (rows hold Library ids), never a second copy.
import type { DatabaseSync } from 'node:sqlite';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import type { ComfyWorkflow } from '../image-engines.ts';

const SCHEMA = defineSchema('imaging', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS image_workflows (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'image', notes TEXT NOT NULL DEFAULT '',
    workflow TEXT NOT NULL, prompt_node TEXT NOT NULL DEFAULT '', prompt_input TEXT NOT NULL DEFAULT 'text',
    source TEXT NOT NULL DEFAULT 'own', last_check TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS image_styles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, words TEXT NOT NULL DEFAULT '', negative TEXT NOT NULL DEFAULT '',
    lora TEXT NOT NULL DEFAULT '', lora_strength REAL NOT NULL DEFAULT 0.8, workflow_id INTEGER, checkpoint TEXT NOT NULL DEFAULT '',
    training_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS image_characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', outfit TEXT NOT NULL DEFAULT '',
    refs TEXT NOT NULL DEFAULT '[]', sheet_id INTEGER, method TEXT NOT NULL DEFAULT 'reference', weight REAL NOT NULL DEFAULT 0.8,
    lora TEXT NOT NULL DEFAULT '', lora_strength REAL NOT NULL DEFAULT 0.8, seed INTEGER, companion INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS image_trainings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, trigger TEXT NOT NULL, pictures TEXT NOT NULL,
    consent TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready', steps INTEGER NOT NULL, rank INTEGER NOT NULL,
    workflow_id INTEGER, lora_file TEXT NOT NULL DEFAULT '', lora_place TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', gpu_job INTEGER,
    created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT);`);
});

type Row = Record<string, unknown>;
const parse = <T>(v: unknown, fallback: T): T => {
  try {
    return v === null || v === undefined ? fallback : (JSON.parse(String(v)) as T);
  } catch {
    return fallback;
  }
};
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export interface SavedWorkflow {
  id: number;
  name: string;
  kind: 'image' | 'video' | 'train' | 'other';
  notes: string;
  workflow: ComfyWorkflow;
  /** The node and input that take the prompt ('' = none: it runs as it is). */
  promptNode: string;
  promptInput: string;
  /** own (pasted or uploaded), comfyui (taken from ComfyUI's saved workflows), shared (a share file). */
  source: 'own' | 'comfyui' | 'shared';
  lastCheck: { at: string; ok: boolean; missingNodes: string[]; missingModels: string[]; problems: string[] } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Style {
  id: number;
  name: string;
  /** Words added to every prompt in this style. */
  words: string;
  negative: string;
  /** A LoRA file as ComfyUI lists it ('' = none). */
  lora: string;
  loraStrength: number;
  /** A library workflow to draw with instead of the built-in one. */
  workflowId: number | null;
  /** A picture model to use with it ('' = the studio's). */
  checkpoint: string;
  /** Made by "Train a style". */
  trainingId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Character {
  id: number;
  name: string;
  description: string;
  outfit: string;
  /** Library picture ids of the reference pictures (the first is the main one). */
  refs: number[];
  /** The Library id of the reference sheet she made. */
  sheetId: number | null;
  /** reference: IP-Adapter from the reference picture; lora: a LoRA; words: only the words. */
  method: 'reference' | 'lora' | 'words';
  weight: number;
  lora: string;
  loraStrength: number;
  /** A fixed seed keeps the look steadier ('' = a new one each time). */
  seed: number | null;
  /** Made from a companion's own look. */
  companion: boolean;
  createdAt: string;
  updatedAt: string;
}

/** "missing-nodes": the GPU host's ComfyUI lacks a node the training needs (named in `error`); nothing ran. */
export type TrainingStatus = 'ready' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'missing-nodes';
/** Where the finished LoRA is on the GPU host: in a loras folder ComfyUI lists, or only in its output folder. */
export type LoraPlace = '' | 'loras' | 'output';
export interface Consent {
  /** The owner confirmed every picture is his own (he took or made it). */
  own: true;
  /** No other person can be recognised in them, or they agreed. */
  others: true;
  /** The version of the words he agreed to. */
  version: number;
  at: string;
}
export interface Training {
  id: number;
  name: string;
  trigger: string;
  /** Library picture ids and their file hashes at the time of consent (a changed file is not trained). */
  pictures: { id: number; sha: string }[];
  consent: Consent;
  status: TrainingStatus;
  steps: number;
  rank: number;
  workflowId: number | null;
  loraFile: string;
  loraPlace: LoraPlace;
  error: string;
  gpuJob: number | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

const toWorkflow = (r: Row): SavedWorkflow => ({
  id: Number(r.id),
  name: String(r.name),
  kind: String(r.kind) as SavedWorkflow['kind'],
  notes: String(r.notes ?? ''),
  workflow: parse<ComfyWorkflow>(r.workflow, {}),
  promptNode: String(r.prompt_node ?? ''),
  promptInput: String(r.prompt_input ?? 'text'),
  source: String(r.source) as SavedWorkflow['source'],
  lastCheck: parse(r.last_check, null),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
const toStyle = (r: Row): Style => ({
  id: Number(r.id),
  name: String(r.name),
  words: String(r.words ?? ''),
  negative: String(r.negative ?? ''),
  lora: String(r.lora ?? ''),
  loraStrength: Number(r.lora_strength ?? 0.8),
  workflowId: num(r.workflow_id),
  checkpoint: String(r.checkpoint ?? ''),
  trainingId: num(r.training_id),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
const toCharacter = (r: Row): Character => ({
  id: Number(r.id),
  name: String(r.name),
  description: String(r.description ?? ''),
  outfit: String(r.outfit ?? ''),
  refs: parse<number[]>(r.refs, []).filter((x) => Number.isInteger(x)),
  sheetId: num(r.sheet_id),
  method: String(r.method) as Character['method'],
  weight: Number(r.weight ?? 0.8),
  lora: String(r.lora ?? ''),
  loraStrength: Number(r.lora_strength ?? 0.8),
  seed: num(r.seed),
  companion: Number(r.companion) === 1,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});
const toTraining = (r: Row): Training => ({
  id: Number(r.id),
  name: String(r.name),
  trigger: String(r.trigger),
  pictures: parse(r.pictures, []),
  consent: parse(r.consent, { own: true, others: true, version: 0, at: '' }),
  status: String(r.status) as TrainingStatus,
  steps: Number(r.steps),
  rank: Number(r.rank),
  workflowId: num(r.workflow_id),
  loraFile: String(r.lora_file ?? ''),
  loraPlace: (String(r.lora_place ?? '') as LoraPlace),
  error: String(r.error ?? ''),
  gpuJob: num(r.gpu_job),
  createdAt: String(r.created_at),
  startedAt: (r.started_at as string | null) ?? null,
  endedAt: (r.ended_at as string | null) ?? null,
});

/** The studio's rows. Plain CRUD; the checks live with each part (workflows.ts, characters.ts, train.ts). */
export class ImagingStore {
  readonly db: DatabaseSync;
  readonly #now: () => Date;
  constructor(db: DatabaseSync, now: () => Date) {
    this.db = db;
    this.#now = now;
    ensureSchema(db, SCHEMA);
  }
  #ts = () => this.#now().toISOString();

  // ---------------- workflows
  workflows(): SavedWorkflow[] {
    return (this.db.prepare('SELECT * FROM image_workflows ORDER BY name COLLATE NOCASE, id').all() as Row[]).map(toWorkflow);
  }
  workflow(id: number): SavedWorkflow | undefined {
    const r = this.db.prepare('SELECT * FROM image_workflows WHERE id = ?').get(id) as Row | undefined;
    return r ? toWorkflow(r) : undefined;
  }
  addWorkflow(w: Pick<SavedWorkflow, 'name' | 'kind' | 'notes' | 'workflow' | 'promptNode' | 'promptInput' | 'source'>): SavedWorkflow {
    const t = this.#ts();
    const r = this.db.prepare('INSERT INTO image_workflows (name, kind, notes, workflow, prompt_node, prompt_input, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(w.name, w.kind, w.notes, JSON.stringify(w.workflow), w.promptNode, w.promptInput, w.source, t, t);
    return this.workflow(Number(r.lastInsertRowid))!;
  }
  updateWorkflow(id: number, p: Partial<Pick<SavedWorkflow, 'name' | 'kind' | 'notes' | 'promptNode' | 'promptInput' | 'lastCheck'>>): SavedWorkflow | undefined {
    const cur = this.workflow(id);
    if (!cur) return undefined;
    const n = { ...cur, ...p };
    this.db.prepare('UPDATE image_workflows SET name = ?, kind = ?, notes = ?, prompt_node = ?, prompt_input = ?, last_check = ?, updated_at = ? WHERE id = ?').run(n.name, n.kind, n.notes, n.promptNode, n.promptInput, n.lastCheck ? JSON.stringify(n.lastCheck) : null, this.#ts(), id);
    return this.workflow(id);
  }
  removeWorkflow(id: number): boolean {
    this.db.prepare('UPDATE image_styles SET workflow_id = NULL WHERE workflow_id = ?').run(id);
    return Number(this.db.prepare('DELETE FROM image_workflows WHERE id = ?').run(id).changes) > 0;
  }

  // ---------------- styles
  styles(): Style[] {
    return (this.db.prepare('SELECT * FROM image_styles ORDER BY name COLLATE NOCASE, id').all() as Row[]).map(toStyle);
  }
  style(id: number): Style | undefined {
    const r = this.db.prepare('SELECT * FROM image_styles WHERE id = ?').get(id) as Row | undefined;
    return r ? toStyle(r) : undefined;
  }
  saveStyle(s: Omit<Style, 'id' | 'createdAt' | 'updatedAt'> & { id?: number }): Style {
    const t = this.#ts();
    if (s.id && this.style(s.id)) {
      this.db.prepare('UPDATE image_styles SET name = ?, words = ?, negative = ?, lora = ?, lora_strength = ?, workflow_id = ?, checkpoint = ?, training_id = ?, updated_at = ? WHERE id = ?').run(s.name, s.words, s.negative, s.lora, s.loraStrength, s.workflowId, s.checkpoint, s.trainingId, t, s.id);
      return this.style(s.id)!;
    }
    const r = this.db.prepare('INSERT INTO image_styles (name, words, negative, lora, lora_strength, workflow_id, checkpoint, training_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(s.name, s.words, s.negative, s.lora, s.loraStrength, s.workflowId, s.checkpoint, s.trainingId, t, t);
    return this.style(Number(r.lastInsertRowid))!;
  }
  removeStyle(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM image_styles WHERE id = ?').run(id).changes) > 0;
  }

  // ---------------- characters
  characters(): Character[] {
    return (this.db.prepare('SELECT * FROM image_characters ORDER BY name COLLATE NOCASE, id').all() as Row[]).map(toCharacter);
  }
  character(id: number): Character | undefined {
    const r = this.db.prepare('SELECT * FROM image_characters WHERE id = ?').get(id) as Row | undefined;
    return r ? toCharacter(r) : undefined;
  }
  saveCharacter(c: Omit<Character, 'id' | 'createdAt' | 'updatedAt'> & { id?: number }): Character {
    const t = this.#ts();
    const vals = [c.name, c.description, c.outfit, JSON.stringify(c.refs), c.sheetId, c.method, c.weight, c.lora, c.loraStrength, c.seed, c.companion ? 1 : 0];
    if (c.id && this.character(c.id)) {
      this.db.prepare('UPDATE image_characters SET name = ?, description = ?, outfit = ?, refs = ?, sheet_id = ?, method = ?, weight = ?, lora = ?, lora_strength = ?, seed = ?, companion = ?, updated_at = ? WHERE id = ?').run(...vals, t, c.id);
      return this.character(c.id)!;
    }
    const r = this.db.prepare('INSERT INTO image_characters (name, description, outfit, refs, sheet_id, method, weight, lora, lora_strength, seed, companion, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, t, t);
    return this.character(Number(r.lastInsertRowid))!;
  }
  removeCharacter(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM image_characters WHERE id = ?').run(id).changes) > 0;
  }

  // ---------------- trainings
  trainings(): Training[] {
    return (this.db.prepare('SELECT * FROM image_trainings ORDER BY id DESC LIMIT 50').all() as Row[]).map(toTraining);
  }
  training(id: number): Training | undefined {
    const r = this.db.prepare('SELECT * FROM image_trainings WHERE id = ?').get(id) as Row | undefined;
    return r ? toTraining(r) : undefined;
  }
  addTraining(x: Pick<Training, 'name' | 'trigger' | 'pictures' | 'consent' | 'steps' | 'rank' | 'workflowId'>): Training {
    const r = this.db.prepare('INSERT INTO image_trainings (name, trigger, pictures, consent, status, steps, rank, workflow_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(x.name, x.trigger, JSON.stringify(x.pictures), JSON.stringify(x.consent), 'ready', x.steps, x.rank, x.workflowId, this.#ts());
    return this.training(Number(r.lastInsertRowid))!;
  }
  setTraining(id: number, p: Partial<Pick<Training, 'status' | 'loraFile' | 'loraPlace' | 'error' | 'gpuJob' | 'startedAt' | 'endedAt'>>): Training | undefined {
    const cur = this.training(id);
    if (!cur) return undefined;
    const n = { ...cur, ...p };
    this.db.prepare('UPDATE image_trainings SET status = ?, lora_file = ?, lora_place = ?, error = ?, gpu_job = ?, started_at = ?, ended_at = ? WHERE id = ?').run(n.status, n.loraFile, n.loraPlace, n.error.slice(0, 500), n.gpuJob, n.startedAt, n.endedAt, id);
    return this.training(id);
  }
  removeTraining(id: number): boolean {
    return Number(this.db.prepare("DELETE FROM image_trainings WHERE id = ? AND status NOT IN ('queued', 'running')").run(id).changes) > 0;
  }
}
