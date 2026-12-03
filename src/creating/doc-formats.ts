// T208 item 35 (docs/DOC_PROJECTS.md "Learn your formats"): past documents become a reusable format.
// The owner picks a few of his own documents from the Library (Word, Markdown, text, PDF…); code reads
// their headings and finds the sections they share (in order), the boilerplate paragraphs that come
// back word for word, and how they are written (sentence length, "we" or "I", lists, numbered
// headings). The format is offered when a document project starts (its sections become the outline,
// its boilerplate goes into the matching sections) and its tone notes guide her drafts. No model call:
// what it says is measured, never guessed.
//
// Table (additive, the space's own store.db): doc_formats.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { docxToMarkdown } from '../documents/sign.ts';
import { decodeText, readDocument } from '../library/read.ts';

export const FORMAT_LIMITS = { formats: 60, docs: 8, sections: 40, boilerplate: 12, name: 80, chars: 200_000 } as const;

export interface FormatSection {
  title: string;
  /** 2 = a main section, 3 = a part of one. */
  level: 2 | 3;
  /** In how many of the documents it was found. */
  seen: number;
}
export interface DocFormat {
  id: number;
  name: string;
  sections: FormatSection[];
  /** Paragraphs that come back word for word, with the section they sit in ('' = before the first). */
  boilerplate: { section: string; text: string }[];
  /** How the documents are written, one plain line each. */
  tone: string[];
  /** The Library documents it was learned from. */
  from: { id: number; name: string }[];
  createdAt: string;
}

export class FormatError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('doc-formats', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_formats (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sections TEXT NOT NULL, boilerplate TEXT NOT NULL,
    tone TEXT NOT NULL, from_docs TEXT NOT NULL, created_at TEXT NOT NULL)`);
});

type Row = Record<string, unknown>;
const toFormat = (r: Row): DocFormat => ({ id: Number(r.id), name: String(r.name), sections: JSON.parse(String(r.sections)), boilerplate: JSON.parse(String(r.boilerplate)), tone: JSON.parse(String(r.tone)), from: JSON.parse(String(r.from_docs)), createdAt: String(r.created_at) });

/** A heading as a key: no numbering, no case, no punctuation ("2. Scope of work:" → "scope of work"). */
export const headingKey = (s: string): string =>
  s
    .toLowerCase()
    .replace(/^\s*((\d+|[ivx]+|[a-z])[.)]\s*)+/i, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const paraKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[“”"]/g, '"').trim();

interface Parsed {
  headings: { title: string; level: 2 | 3; at: number }[];
  paragraphs: { section: string; text: string }[];
  text: string;
  numbered: boolean;
}

/**
 * A document's outline from its Markdown (or plain text): # headings, or in plain text a short line
 * without a full stop that stands alone above a longer one ("Background", "3. Budget", "TERMS").
 */
export function parseOutline(src: string): Parsed {
  const text = src.replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const md = /^#{1,3}\s+\S/m.test(text);
  const headings: Parsed['headings'] = [];
  const paragraphs: Parsed['paragraphs'] = [];
  let section = '';
  let numbered = 0;
  let firstTitle = true;
  blocks.forEach((b, i) => {
    const firstLine = b.split('\n')[0].trim();
    let title: string | undefined;
    let level: 2 | 3 = 2;
    const m = /^(#{1,6})\s+(.*)$/.exec(firstLine);
    if (md && m) {
      // The first # is the document's own title, not a section.
      if (m[1].length === 1 && firstTitle) {
        firstTitle = false;
        return;
      }
      title = m[2].replace(/[#*]+/g, '').trim();
      level = m[1].length >= 3 ? 3 : 2;
    } else if (!md && !b.includes('\n') && firstLine.length <= 70 && firstLine.split(/\s+/).length <= 8 && !/[.!?,;:]$/.test(firstLine.replace(/:$/, '')) && /\p{L}/u.test(firstLine) && (blocks[i + 1]?.length ?? 0) > firstLine.length) {
      if (i === 0) return; // the title line
      title = firstLine.replace(/:$/, '');
      level = /^\d+\.\d+/.test(title) ? 3 : 2;
    }
    if (title) {
      if (/^\s*(\d+|[ivx]+)[.)]\s/i.test(title)) numbered++;
      headings.push({ title, level, at: i / Math.max(1, blocks.length) });
      section = headingKey(title);
      const rest = b.split('\n').slice(1).join('\n').trim();
      if (rest) paragraphs.push({ section, text: rest });
      return;
    }
    paragraphs.push({ section, text: b });
  });
  return { headings, paragraphs, text, numbered: headings.length > 1 && numbered >= headings.length / 2 };
}

/** The tone notes: measured, in plain words. */
export function toneNotes(docs: Parsed[]): string[] {
  const all = docs.flatMap((d) => d.paragraphs.map((p) => p.text)).join('\n');
  const prose = all.split('\n').filter((l) => !/^\s*([-*•]|\d+\.)\s/.test(l)).join(' ');
  const sentences = prose.split(/(?<=[.!?])\s+/).filter((s) => /\p{L}{2,}/u.test(s));
  const words = (s: string) => (s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
  const out: string[] = [];
  if (sentences.length) {
    const avg = Math.round(sentences.reduce((n, s) => n + words(s), 0) / sentences.length);
    out.push(`Sentences average ${avg} words${avg <= 14 ? ' (short and direct)' : avg >= 24 ? ' (long and formal)' : ''}.`);
  }
  const count = (re: RegExp) => (all.match(re) ?? []).length;
  const we = count(/\b(we|our|us)\b/gi);
  const i = count(/\b(I|my|me)\b/g);
  const you = count(/\b(you|your)\b/gi);
  const voice = [we >= Math.max(3, i * 2) ? 'Speaks as "we" (the team or company).' : i >= Math.max(3, we * 2) ? 'Speaks as "I".' : '', you >= 3 ? 'Talks to the reader as "you".' : ''].filter(Boolean);
  out.push(...voice);
  const contractions = count(/\b\w+['’](s|re|ll|ve|d|t)\b/gi);
  const n = Math.max(1, words(all));
  if (contractions / n > 0.01) out.push('Uses contractions (it’s, we’ll): a friendly tone.');
  else if (n > 150) out.push('No contractions: a formal tone.');
  const bullets = all.split('\n').filter((l) => /^\s*([-*•]|\d+\.)\s/.test(l)).length;
  if (bullets >= 4) out.push('Uses lists often.');
  if (docs.some((d) => d.numbered)) out.push('Headings are numbered.');
  return out;
}

/** What a set of documents share: sections (in most of them, in their usual order), boilerplate, tone. */
export function learnFrom(docs: Parsed[]): Pick<DocFormat, 'sections' | 'boilerplate' | 'tone'> {
  const need = Math.max(1, Math.ceil(docs.length / 2));
  const seen = new Map<string, { title: string; level: 2 | 3; docs: Set<number>; at: number[] }>();
  docs.forEach((d, i) => {
    for (const h of d.headings) {
      const k = headingKey(h.title);
      if (!k) continue;
      const e = seen.get(k) ?? { title: h.title.replace(/^\s*((\d+|[ivx]+)[.)]\s*)+/i, '').trim(), level: h.level, docs: new Set<number>(), at: [] };
      e.docs.add(i);
      e.at.push(h.at);
      seen.set(k, e);
    }
  });
  const sections = [...seen.values()]
    .filter((e) => e.docs.size >= need)
    .sort((a, b) => a.at.reduce((x, y) => x + y, 0) / a.at.length - b.at.reduce((x, y) => x + y, 0) / b.at.length)
    .slice(0, FORMAT_LIMITS.sections)
    .map((e) => ({ title: e.title, level: e.level, seen: e.docs.size }));
  // Boilerplate: a paragraph of some length found word for word in two or more of the documents.
  const paras = new Map<string, { section: string; text: string; docs: Set<number> }>();
  docs.forEach((d, i) => {
    for (const p of d.paragraphs) {
      if (p.text.length < 40) continue;
      const k = paraKey(p.text);
      const e = paras.get(k) ?? { section: p.section, text: p.text, docs: new Set<number>() };
      e.docs.add(i);
      paras.set(k, e);
    }
  });
  const boilerplate = docs.length < 2 ? [] : [...paras.values()].filter((e) => e.docs.size >= 2).slice(0, FORMAT_LIMITS.boilerplate).map((e) => ({ section: e.section, text: e.text.slice(0, 4000) }));
  return { sections, boilerplate, tone: toneNotes(docs) };
}

/** A Library document's text as Markdown where it can be (Word keeps its headings). */
export async function libraryMarkdown(app: AppContext, id: number): Promise<{ name: string; text: string }> {
  const doc = app.library?.get(id);
  if (!doc) throw new FormatError(404, en('That document isn’t in the Library.'));
  const bytes = app.library!.file(doc);
  const name = doc.name;
  if (bytes && /\.(docx|dotx)$/i.test(name)) {
    try {
      return { name, text: docxToMarkdown(bytes).slice(0, FORMAT_LIMITS.chars) };
    } catch {
      /* read it the usual way below */
    }
  }
  if (bytes && /\.(md|markdown|txt)$/i.test(name)) return { name, text: decodeText(bytes).slice(0, FORMAT_LIMITS.chars) };
  const kept = app.library!.text(id, FORMAT_LIMITS.chars);
  if (kept.trim()) return { name, text: kept };
  if (!bytes) throw new FormatError(422, en('That document has no text to read.'));
  const r = await readDocument(name, bytes, { maxChars: FORMAT_LIMITS.chars });
  return { name, text: r.parts.map((p) => (p.heading ? `## ${p.heading}\n\n${p.text}` : p.text)).join('\n\n') };
}

export class DocFormats {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  constructor(app: AppContext) {
    this.#app = app;
    this.#db = app.store.db;
    ensureSchema(this.#db, SCHEMA);
  }
  list(): DocFormat[] {
    return (this.#db.prepare('SELECT * FROM doc_formats ORDER BY id DESC').all() as Row[]).map(toFormat);
  }
  get(id: number): DocFormat | undefined {
    const r = this.#db.prepare('SELECT * FROM doc_formats WHERE id = ?').get(id) as Row | undefined;
    return r ? toFormat(r) : undefined;
  }
  remove(id: number): boolean {
    return this.#db.prepare('DELETE FROM doc_formats WHERE id = ?').run(id).changes > 0;
  }
  /** Learns a format from Library documents (1 to 8) and keeps it. */
  async learn(v: { libraryIds: unknown; name?: unknown }): Promise<DocFormat> {
    const ids = [...new Set((Array.isArray(v.libraryIds) ? v.libraryIds : [v.libraryIds]).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) throw new FormatError(400, en('Pick at least one past document.'));
    if (ids.length > FORMAT_LIMITS.docs) throw new FormatError(400, en('Pick up to 8 documents.'));
    if (this.list().length >= FORMAT_LIMITS.formats) throw new FormatError(409, en('That’s the most formats this keeps. Remove one first.'));
    const read = [];
    for (const id of ids) read.push({ id, ...(await libraryMarkdown(this.#app, id)) });
    const parsed = read.map((r) => parseOutline(r.text));
    if (!parsed.some((p) => p.headings.length)) throw new FormatError(422, en('No headings were found in those documents, so there is no structure to learn.'));
    const learned = learnFrom(parsed);
    const name = String(v.name ?? '').replace(/\s+/g, ' ').trim().slice(0, FORMAT_LIMITS.name) || read[0].name.replace(/\.[a-z0-9]+$/i, '').slice(0, FORMAT_LIMITS.name);
    const from = read.map((r) => ({ id: r.id, name: r.name }));
    const id = Number(this.#db.prepare('INSERT INTO doc_formats (name, sections, boilerplate, tone, from_docs, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, JSON.stringify(learned.sections), JSON.stringify(learned.boilerplate), JSON.stringify(learned.tone), JSON.stringify(from), this.#app.now().toISOString()).lastInsertRowid);
    return this.get(id)!;
  }
}

const STORES = new WeakMap<object, DocFormats>();
export function docFormatsFor(app: AppContext): DocFormats {
  let s = STORES.get(app.store.db);
  if (!s) STORES.set(app.store.db, (s = new DocFormats(app)));
  return s;
}
