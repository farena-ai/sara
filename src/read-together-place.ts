// F7 (docs/ROADMAP_AFTER_3.42.md item 7): her place in what they read together.
// - A web article opened once by the owner (E6's guarded fetch: https public targets, redirects
//   checked again, 10 s, 2 MB), held in memory like a feed and split into passages like a library
//   document. Its text is strangers' words.
// - The window around his place: the passage he is at plus a little of the text before and after
//   (RT.side characters each way), never the whole document, so the context stays small.
// - Her pointer: she quotes a passage (reading_point) and the panel scrolls to it and marks it.
// - Where were we: the last place (and her marks) of each chat, kept in the companion's own
//   database (the chat's row cascades it away), so a later visit can resume there. The text itself
//   is never kept: a library document is read again from the library, an article fetched again.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type FetchWords, FeedError, fetchPublic, type OpenFeedOptions } from './feed-together.ts';
import { en } from './i18n.ts';
import { blocksToParts, htmlToText } from './library/html.ts';
import { toPassages } from './library/store.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

/** One passage as read together (a library row, or a passage of an opened article). */
export interface Psg { ord: number; place: string; heading: string | null; text: string }
export interface PageSnapshot { url: string; host: string; title: string; rev: string; passages: Psg[]; at: string }
/** A passage she pointed at: offsets in that passage's text. */
export interface Highlight { ord: number; start: number; end: number; place: string; note: string; at: string; /** T80: in a video, the time (seconds) she points at. */ time?: number }
/** Where a chat stopped reading together (never the text). T80: a video keeps its address and the time (whole seconds) in `ord`. */
export interface SavedPlace { source: 'doc' | 'page' | 'video'; docId: number | null; url: string | null; name: string; ord: number; place: string; mode: 'passage' | 'follow'; highlights: Highlight[]; at: string }

export const PLACE = {
  /** Characters of the text just before and just after his place that go with it. */
  side: 700,
  maxArticlePassages: 400,
  maxHighlights: 12,
  maxQuote: 600,
  minQuote: 8,
  maxNote: 200,
} as const;

const PAGE_WORDS: FetchWords = {
  address: {
    invalid: en('That address is not valid.'),
    userinfo: en('The address may not contain a user name or password.'),
    https: en('Use an https:// address.'),
    private: en('{brand} only opens pages at public addresses (not this computer, the home network or Tailscale).'),
    dns: en("Couldn't find that site."),
    'private-name': en('That name points to a private address; {brand} only opens pages at public addresses.'),
  },
  timeout: en('The page took too long to answer.'),
  network: en("Couldn't reach the page."),
  redirects: en('The page sent {brand} on to too many other addresses.'),
  status: en("The page's site answered with an error."),
  tooLarge: en('The page is too large (over 2 MB).'),
};

/** Open (or Reload) one web article: the guarded fetch, then its text in passages. Nothing is stored. */
export async function openPage(url: string, opts: OpenFeedOptions = {}): Promise<PageSnapshot> {
  const { first, target, bytes, contentType } = await fetchPublic(url, { ...opts, what: 'page', words: PAGE_WORDS, accept: 'text/html, application/xhtml+xml, text/plain;q=0.8' });
  const type = contentType.toLowerCase();
  const raw = new TextDecoder('utf-8').decode(bytes);
  const html = /html|xml/.test(type) || (!type && /<html|<body|<p[\s>]/i.test(raw));
  if (!html && !type.startsWith('text/plain')) throw new FeedError(422, 'kind', en("That address isn't a page Sara can read together. Save the file to her library instead."));
  const read = html ? htmlToText(raw) : undefined;
  const parts = read ? blocksToParts(read.blocks) : [{ text: raw, where: '' }];
  const passages = toPassages(parts).slice(0, PLACE.maxArticlePassages).map((p, ord) => ({ ord, ...p }));
  if (!passages.length) throw new FeedError(422, 'empty', en('There is no text to read on that page.'));
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const title = (read?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || host;
  return { url: first.href, host, title, rev: createHash('sha256').update(bytes).digest('hex'), passages, at: (opts.now?.() ?? new Date()).toISOString() };
}

/** The passages ordFrom..ordTo out of rows that start at ordFrom (ords may skip); too many is 'too-long'. */
export function takeRun(rows: readonly Psg[], ordFrom: number, ordTo: number, max: number): Psg[] | 'too-long' | undefined {
  const run = rows.filter((p) => p.ord >= ordFrom && p.ord <= ordTo);
  if (run.length > max) return 'too-long';
  if (!run.length || run[0]!.ord !== ordFrom || run.at(-1)!.ord !== ordTo) return undefined;
  return run;
}

/** The excerpt: start in the first passage, end in the last, passages joined by a blank line. */
export function cutRun(run: readonly Psg[], start: number, end: number): string | undefined {
  const last = run.length - 1;
  if (last < 0 || start > run[0]!.text.length || end > run[last]!.text.length || (last === 0 && end <= start)) return undefined;
  return last === 0 ? run[0]!.text.slice(start, end) : [run[0]!.text.slice(start), ...run.slice(1, last).map((p) => p.text), run[last]!.text.slice(0, end)].join('\n\n');
}

/** A little of the text around his place: the end of the passage before, the start of the one after. */
export function windowAround(before: Psg | undefined, after: Psg | undefined, side: number = PLACE.side): { before?: string; after?: string } {
  const out: { before?: string; after?: string } = {};
  if (before?.text) out.before = before.text.length <= side ? before.text : `…${before.text.slice(-(side - 1)).replace(/^\S*\s+/, '')}`;
  if (after?.text) out.after = after.text.length <= side ? after.text : `${after.text.slice(0, side - 1).replace(/\s+\S*$/, '')}…`;
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where her quote stands in the text: the exact words first, then the same words with any spacing
 * and case. Passages near his place are searched first (`near`), then the rest in reading order.
 */
export function findQuote(passages: readonly Psg[], quote: string, near: readonly number[] = []): { ord: number; start: number; end: number; place: string } | undefined {
  const q = quote.trim().replace(/^["“'‘]+|["”'’]+$/g, '').trim();
  if (q.length < PLACE.minQuote) return undefined;
  const words = q.split(/\s+/).map(escapeRe);
  const loose = new RegExp(words.join('\\s+'), 'iu');
  const order = [...passages].sort((a, b) => Number(!near.includes(a.ord)) - Number(!near.includes(b.ord)) || a.ord - b.ord);
  for (const p of order) {
    const at = p.text.indexOf(q);
    if (at >= 0) return { ord: p.ord, start: at, end: at + q.length, place: p.place };
  }
  for (const p of order) {
    const m = loose.exec(p.text);
    if (m) return { ord: p.ord, start: m.index, end: m.index + m[0].length, place: p.place };
  }
  return undefined;
}

type Row = Record<string, unknown>;

/** D1: the read-together-place tables (versioned: src/db-schema.ts). */
const READING_PLACES_SCHEMA = defineSchema('read-together-place', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS reading_places (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    source TEXT NOT NULL, doc_id INTEGER, url TEXT, name TEXT NOT NULL, ord INTEGER NOT NULL,
    place TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, highlights TEXT NOT NULL DEFAULT '[]', at TEXT NOT NULL)`);
});

/** F7: the last place of each chat, in the companion's own database (one row per chat). */
export class ReadingPlaces {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    ensureSchema(db, READING_PLACES_SCHEMA);
  }

  get(conversationId: string): SavedPlace | undefined {
    const r = this.#db.prepare('SELECT * FROM reading_places WHERE conversation_id = ?').get(conversationId) as Row | undefined;
    if (!r) return undefined;
    let highlights: Highlight[] = [];
    try {
      highlights = JSON.parse(String(r.highlights)) as Highlight[];
    } catch {
      highlights = [];
    }
    return { source: r.source === 'page' || r.source === 'video' ? r.source : 'doc', docId: r.doc_id === null ? null : Number(r.doc_id), url: (r.url as string | null) ?? null, name: String(r.name), ord: Number(r.ord), place: String(r.place ?? ''), mode: r.mode === 'follow' ? 'follow' : 'passage', highlights, at: String(r.at) };
  }

  /** A new place; her marks stay when it is the same document or article, otherwise they go. */
  save(conversationId: string, p: Omit<SavedPlace, 'highlights'>): void {
    const old = this.get(conversationId);
    const same = old && old.source === p.source && old.docId === p.docId && old.url === p.url;
    this.#db
      .prepare('INSERT OR REPLACE INTO reading_places (conversation_id, source, doc_id, url, name, ord, place, mode, highlights, at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM conversations WHERE id = ?)')
      .run(conversationId, p.source, p.docId, p.url, p.name.slice(0, 300), p.ord, p.place.slice(0, 80), p.mode, JSON.stringify(same ? old.highlights : []), p.at, conversationId);
  }

  setHighlights(conversationId: string, list: readonly Highlight[]): void {
    this.#db.prepare('UPDATE reading_places SET highlights = ? WHERE conversation_id = ?').run(JSON.stringify(list.slice(-PLACE.maxHighlights)), conversationId);
  }

  forget(conversationId: string): boolean {
    return Number(this.#db.prepare('DELETE FROM reading_places WHERE conversation_id = ?').run(conversationId).changes) > 0;
  }
}
