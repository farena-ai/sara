// T43 / T101 (C11): MCP tool pinning. A tool server describes its own tools, and an owner who let a
// tool run on its own did so for that description. What a tool said about itself (its description,
// its read-only / destructive hints, its inputs) is kept as a short hash: when the tool was first
// seen, and again whenever the owner allows it. If it says something else later, the tool asks
// again, once, on a quiet card; the owner's OK keeps the new version.
// T101: the hash ignores what doesn't change meaning (spacing, the order of keys, of `required` and
// of `enum`), and pins kept by an older version are moved over to it without asking (an update
// never makes an allowed tool ask again by itself).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { en } from '../i18n.ts';

export interface PinnedToolInfo {
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** The first words of an approval card's summary for a tool that changed (the web app reads it). */
export const MCP_CHANGED_NOTE = en('Changed since you allowed it.');

const space = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A schema with its keys sorted, spacing in its text evened out, and set-like lists in order. */
function canonical(v: unknown, key = ''): unknown {
  if (typeof v === 'string') return space(v);
  if (Array.isArray(v)) {
    const items = v.map((x) => canonical(x));
    // `required` and `enum` are sets: their order means nothing.
    if ((key === 'required' || key === 'enum') && items.every((x) => typeof x !== 'object' || x === null)) return [...items].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    return items;
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = canonical((v as Record<string, unknown>)[k], k);
    return out;
  }
  return v;
}

/** What a tool says about itself, as a hash (spacing and order left out). */
export function mcpToolPrint(t: PinnedToolInfo): string {
  return createHash('sha256').update(JSON.stringify(['v2', space(t.description ?? ''), t.annotations?.readOnlyHint === true, t.annotations?.destructiveHint === true, canonical(t.inputSchema ?? null)])).digest('hex').slice(0, 32);
}

/** The hash T43 kept (3.43.0 to this version), only to move old pins over. */
export function mcpToolPrintV1(t: PinnedToolInfo): string {
  return createHash('sha256').update(JSON.stringify([t.description ?? '', t.annotations?.readOnlyHint === true, t.annotations?.destructiveHint === true, t.inputSchema ?? null])).digest('hex').slice(0, 32);
}

export class McpPins {
  readonly #file: string;
  #pins: Record<string, string> = {};
  /** Pins written by the older version (T43), moved over the first time each tool is seen. */
  readonly #legacy = new Set<string>();
  /** Tools whose print differs from the one kept. */
  readonly changed = new Set<string>();
  /** Each tool's print as it is now (for "allowed now"). */
  readonly #current = new Map<string, string>();

  constructor(dataDir: string) {
    this.#file = join(dataDir, 'mcp-pins.json');
    try {
      const j = JSON.parse(readFileSync(this.#file, 'utf8')) as unknown;
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        const o = j as Record<string, unknown>;
        const v2 = o.v === 2 && o.pins && typeof o.pins === 'object' && !Array.isArray(o.pins);
        const old = v2 ? (o.legacy && typeof o.legacy === 'object' && !Array.isArray(o.legacy) ? (o.legacy as Record<string, unknown>) : {}) : o;
        for (const [k, v] of Object.entries(old)) if (typeof v === 'string') (this.#pins[k] = v), this.#legacy.add(k);
        if (v2) for (const [k, v] of Object.entries(o.pins as Record<string, unknown>)) if (typeof v === 'string') (this.#pins[k] = v), this.#legacy.delete(k);
      }
    } catch {
      /* none kept yet */
    }
  }

  /**
   * Seen for the first time: kept. Seen again and different: marked as changed. `info` lets a pin
   * from the older version move over: the same text as then is kept quietly in the new form.
   */
  see(name: string, print: string, info?: PinnedToolInfo): void {
    this.#current.set(name, print);
    const was = this.#pins[name];
    if (was !== undefined && this.#legacy.has(name)) {
      this.#legacy.delete(name);
      if (!info || was === mcpToolPrintV1(info)) {
        this.#pins[name] = print;
        this.changed.delete(name);
        this.#save();
        return;
      }
      // It had already changed before the update: it still asks, as it did before.
      this.changed.add(name);
      return;
    }
    if (was === undefined) {
      this.#pins[name] = print;
      this.#save();
    } else if (was !== print) this.changed.add(name);
    else this.changed.delete(name);
  }

  /** The owner said yes to the changed tool: this version is the one allowed from now on. */
  accept(name: string, print: string): void {
    this.#legacy.delete(name);
    if (!this.changed.delete(name) && this.#pins[name] === print) return;
    this.#pins[name] = print;
    this.#save();
  }

  /** The owner allowed the tool just now (it runs on its own): pinned at what it says now. */
  allowedNow(name: string): void {
    const print = this.#current.get(name);
    if (print) this.accept(name, print);
  }

  /** The server was removed: its tools are forgotten (added again, they are new). */
  forget(prefix: string): void {
    let any = false;
    for (const k of Object.keys(this.#pins)) if (k.startsWith(prefix)) (delete this.#pins[k], this.changed.delete(k), this.#legacy.delete(k), this.#current.delete(k), (any = true));
    if (any) this.#save();
  }

  #save(): void {
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // Pins not seen since the update stay in the older form until their tool is seen.
      const pins: Record<string, string> = {};
      const legacy: Record<string, string> = {};
      for (const [k, v] of Object.entries(this.#pins)) (this.#legacy.has(k) ? legacy : pins)[k] = v;
      writeFileSync(`${this.#file}.tmp`, JSON.stringify({ v: 2, pins, ...(Object.keys(legacy).length ? { legacy } : {}) }));
      renameSync(`${this.#file}.tmp`, this.#file);
    } catch {
      /* a read-only data folder: the pins live for this run */
    }
  }
}

/** The tool-server tools an owner's change just set to run on their own (they did not before). */
export function newlyAllowed(before: Record<string, string> | undefined, after: Record<string, string> | undefined): string[] {
  return Object.entries(after ?? {}).filter(([n, v]) => n.startsWith('mcp_') && v === 'auto' && before?.[n] !== 'auto').map(([n]) => n);
}
