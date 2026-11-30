// T175: contents and section summaries for documents without pages (Word .docx, EPUB), the way
// long PDFs have them (src/library/bigread.ts).
//   contents   made on this device while the document is read: the book's own table of contents
//              (EPUB nav / NCX, ≥ 2 entries), else its headings (Word heading styles, XHTML h1-h6).
//              A section points at passages (their ord), not pages: `pos` .. `posEnd`.
//   summaries  2 to 4 sentences per top-level section, then the whole document, written by the
//              background model only when the owner opens a long document or asks her about its
//              contents. Never in private local mode unless that model is on this computer, and at
//              most SECTION_CAP calls a day (the owner's local day, src/budget.ts DailyLedger).
// She cites a section as "section N" (its number in the contents) with an in-app link
// (/#view=library:<doc>:s<N>) that opens the Library at that section.
import type { AppContext } from '../chat.ts';
import { resolveFor } from '../chat.ts';
import { ledgerOf } from '../cheap.ts';
import { privateLocalOn } from '../net-guard.ts';
import { onThisComputer } from '../private-local.ts';
import { usageScope } from '../usage.ts';
import { parseJsonObject, sample, summaryTargets, yielding } from './bigread.ts';
import type { DocOutline } from './read.ts';
import { type LibraryDoc, type LibraryStore, type PartIn, type PassageTrack, type Section, type SectionRow, toPassages } from './store.ts';
import { readInThread } from './read-thread.ts';
import { complete, convFor } from './worker.ts';

/** Kinds of document whose contents point at passages (no pages). */
export const PAGELESS_KINDS = ['docx', 'epub'] as const;
/** Documents at least this long (about 30 pages of text) get section summaries. */
export const LONG_TEXT_CHARS = 60_000;
/** Model calls for section summaries a day, across every document (the daily cap). */
export const SECTION_CAP = { runs: 200 } as const;
/** The ledger's source for those calls. */
export const SECTION_SOURCE = 'library-sections';
/** Text a section summary reads (start, middle and end of a long section). */
const SUMMARY_CHARS = 12_000;
/** Passages per part when a long document has no headings at all. */
const PART_PASSAGES = 36;
/** After a run that failed, opening the document again doesn't retry for this long. */
const RETRY_MS = 10 * 60_000;

export const isPageless = (doc: Pick<LibraryDoc, 'kind' | 'pages'>): boolean => !doc.pages && (PAGELESS_KINDS as readonly string[]).includes(doc.kind ?? '');

/** The in-app link that opens a document at a section (her citations). */
export const sectionLink = (docId: number, n: number) => `/#view=library:${docId}:s${n}`;
export const sectionCite = (docId: number, n: number) => `[section ${n}](${sectionLink(docId, n)})`;

const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The contents of a document without pages, from the parts it was read into: its own table of
 * contents when it has at least two entries, else its headings, else (long documents) parts of
 * about 36 passages. Each entry runs to the passage before the next one at the same or a higher level.
 */
export function contentsFromParts(parts: PartIn[], outline?: DocOutline[]): SectionRow[] {
  const track: PassageTrack = { headings: [], partStart: [] };
  const total = toPassages(parts, undefined, undefined, track).length;
  const chars = parts.reduce((n, p) => n + String(p.text ?? '').length, 0);
  let rows: { level: number; title: string; pos: number; source: 'outline' | 'heading' }[] = [];
  if (outline && outline.length >= 2) {
    let last = 0;
    for (const o of outline) {
      const start = track.partStart[o.part];
      if (start === undefined) continue;
      // A link into a chapter finds its heading there by the title; else the chapter's start.
      const h = track.headings.find((x) => x.part === o.part && x.at >= Math.max(start, last) && same(x.title, o.title));
      const pos = Math.max(last, h ? h.at : start);
      rows.push({ level: o.level, title: o.title, pos, source: 'outline' });
      last = pos;
    }
  }
  if (rows.length < 2) rows = headingRows(track.headings);
  return finish(rows, total, chars);
}

/**
 * Documents read before T175 have passages but no contents: their headings are found again from
 * the stored passages (a passage that starts a section begins with its "# Title" line).
 */
export function contentsFromPassages(passages: { ord: number; text: string }[], chars: number): SectionRow[] {
  const headings: { level: number; title: string; at: number }[] = [];
  for (const p of passages) {
    const m = /^(#{1,6})\s+(.{1,200})$/m.exec(p.text.split('\n', 1)[0] ?? '');
    if (m) headings.push({ level: m[1].length, title: m[2].trim(), at: p.ord });
  }
  const last = passages.length ? passages[passages.length - 1].ord + 1 : 0;
  return finish(headingRows(headings), last, chars);
}

function headingRows(headings: { level: number; title: string; at: number }[]): { level: number; title: string; pos: number; source: 'heading' }[] {
  let hs = headings.filter((h) => h.title.length <= 120 && /\p{L}/u.test(h.title));
  hs = hs.filter((h, i) => i === 0 || !(h.title === hs[i - 1].title && h.at === hs[i - 1].at));
  if (hs.length > 2000) {
    const top = Math.min(...hs.map((h) => h.level));
    hs = hs.filter((h) => h.level === top);
  }
  return hs.slice(0, 5000).map((h) => ({ level: h.level, title: h.title, pos: h.at, source: 'heading' as const }));
}

function finish(rows: { level: number; title: string; pos: number; source: 'outline' | 'heading' }[], total: number, chars: number): SectionRow[] {
  if (!total) return [];
  rows = rows.map((r) => ({ ...r, pos: Math.min(Math.max(0, r.pos), total - 1) }));
  if (!rows.length && chars >= LONG_TEXT_CHARS) {
    for (let p = 0, n = 1; p < total; p += PART_PASSAGES, n++) rows.push({ level: 1, title: `Part ${n}`, pos: p, source: 'heading' });
  }
  return rows.map((r, i) => {
    let end = total - 1;
    for (let k = i + 1; k < rows.length; k++) {
      if (rows[k].level <= r.level) {
        end = Math.max(r.pos, rows[k].pos - 1);
        break;
      }
    }
    return { level: r.level, title: r.title, page: 0, pageEnd: 0, source: r.source, pos: r.pos, posEnd: end };
  });
}

/** Documents whose missing contents were looked for in this process (a document without headings isn't read again). */
const backfilled = new Map<string, Promise<Section[]>>();

/**
 * The contents of a Word or EPUB document. One read before T175 has none: the file is read again
 * (in the reader thread) and its contents kept when its passages come out the same as the stored
 * ones; else the headings are found from the stored passages (a heading directly above another one
 * is lost there).
 */
export async function ensureContents(lib: LibraryStore, doc: LibraryDoc): Promise<Section[]> {
  const secs = lib.sections(doc.id);
  if (secs.length || !isPageless(doc) || doc.status !== 'ready' || !doc.passages) return secs;
  const key = keyOf(lib, doc.id);
  let job = backfilled.get(key);
  if (!job) {
    job = (async () => {
      const stored = lib.passages(doc.id, { limit: 1_000_000 });
      let rows: SectionRow[] = [];
      const bytes = lib.file(doc);
      if (bytes) {
        try {
          const r = await readInThread(doc.name, bytes);
          const again = toPassages(r.parts);
          if (again.length === stored.length && again.every((p, i) => stored[i].ord === i && stored[i].text === p.text)) rows = contentsFromParts(r.parts, r.outline);
        } catch {
          rows = [];
        }
      }
      if (!rows.length) rows = contentsFromPassages(stored, doc.chars);
      // Read again meanwhile: that read made its own contents.
      if (lib.sections(doc.id).length || !lib.get(doc.id)) return lib.sections(doc.id);
      return rows.length ? lib.setSections(doc.id, rows) : [];
    })();
    backfilled.set(key, job);
  }
  return job;
}

/** The section (1-based number in the contents, and the entry) a passage belongs to: the deepest that holds it. */
export function sectionOf(secs: Section[], ord: number): { n: number; sec: Section } | undefined {
  let best: { n: number; sec: Section } | undefined;
  secs.forEach((sec, i) => {
    if (sec.pos === null || sec.pos > ord || (sec.posEnd ?? sec.pos) < ord) return;
    if (!best || sec.level >= best.sec.level) best = { n: i + 1, sec };
  });
  return best;
}

// ---------------------------------------------------------------- summaries

/**
 * Where a document's section summaries stand:
 * 'none' (no contents, or not a Word/EPUB document), 'short' (not long enough for summaries),
 * 'done', 'writing', 'cap' (today's calls are used up), 'private' (private local mode and the
 * background model is not on this computer), 'no-model', 'failed' (the model didn't answer; tried
 * again after a while).
 */
export type SummaryState = 'none' | 'short' | 'done' | 'writing' | 'cap' | 'private' | 'no-model' | 'failed';

const running = new Map<string, Promise<void>>();
const failed = new Map<string, number>();
/** Documents whose whole-document summary was asked for in this process (not asked again on every open). */
const overviewAsked = new Set<string>();
const keyOf = (lib: LibraryStore, docId: number) => `${lib.dir}|${docId}`;

/** Tests: wait for a document's summaries run, if one is going. */
export async function summariesSettled(lib: LibraryStore, docId: number): Promise<void> {
  await running.get(keyOf(lib, docId));
}

/** Tests: forget failed runs (as after the retry wait). */
export function forgetSummaryFailures(): void {
  failed.clear();
  overviewAsked.clear();
  backfilled.clear();
}

/** The background model for this document, or why there is none it may use now. */
function modelFor(app: AppContext, doc: LibraryDoc): { ok: true } | { ok: false; why: 'private' | 'no-model' } {
  let r: ReturnType<typeof resolveFor>;
  try {
    r = resolveFor(app, convFor(app, doc), 'background');
  } catch {
    return { ok: false, why: privateLocalOn() ? 'private' : 'no-model' };
  }
  if (privateLocalOn() && !onThisComputer(r.provider.config, r.model)) return { ok: false, why: 'private' };
  return { ok: true };
}

/**
 * The owner opened a long Word or EPUB document, or asked her about its contents: section
 * summaries that are missing are written now, in the background (chat goes first). Returns where
 * they stand; never waits for the model.
 */
export async function wantSectionSummaries(app: AppContext, lib: LibraryStore, doc: LibraryDoc): Promise<SummaryState> {
  if (!isPageless(doc) || doc.status !== 'ready') return 'none';
  const secs = await ensureContents(lib, doc);
  if (!secs.length) return 'none';
  if (doc.chars < LONG_TEXT_CHARS) return 'short';
  const key = keyOf(lib, doc.id);
  if (running.has(key)) return 'writing';
  const missing = summaryTargets(secs).some((s) => !s.summary && s.pos !== null);
  if (!missing && (lib.get(doc.id)?.overview || overviewAsked.has(key))) return 'done';
  if ((failed.get(key) ?? 0) > Date.now() - RETRY_MS) return 'failed';
  const m = modelFor(app, doc);
  if (!m.ok) return m.why;
  if (!ledgerOf(app).fits(SECTION_SOURCE, SECTION_CAP)) return 'cap';
  const run = writeSummaries(app, lib, doc.id)
    .then((ok) => {
      if (!ok) failed.set(key, Date.now());
    })
    .catch(() => {
      failed.set(key, Date.now());
    })
    .finally(() => {
      running.delete(key);
      app.events?.publish({ type: 'library', id: doc.id });
    });
  running.set(key, run);
  return 'writing';
}

/** Writes the missing section summaries, then the whole document's. False when the model stopped answering. */
async function writeSummaries(app: AppContext, lib: LibraryStore, docId: number): Promise<boolean> {
  const ledger = ledgerOf(app);
  let failures = 0;
  const one = async (doc: LibraryDoc, messages: { role: 'system' | 'user'; content: string }[], maxTokens: number): Promise<string | null> => {
    // Checked again before every call: private local mode may have been switched on meanwhile.
    if (!modelFor(app, doc).ok || !ledger.fits(SECTION_SOURCE, SECTION_CAP)) return null;
    ledger.add(SECTION_SOURCE, { runs: 1 });
    return usageScope.run({ purpose: 'library-sections' }, () => yielding(app, undefined, (s) => complete(app, convFor(app, doc), 'background', messages, maxTokens, s)));
  };
  const secs = lib.sections(docId);
  for (const sec of summaryTargets(secs)) {
    const doc = lib.get(docId);
    if (!doc) return true;
    if (sec.summary || sec.pos === null) continue;
    const n = secs.findIndex((x) => x.id === sec.id) + 1;
    const body = sample(lib.sectionText(docId, sec.pos, sec.posEnd ?? sec.pos, SUMMARY_CHARS * 4), SUMMARY_CHARS);
    if (!body.trim()) continue;
    try {
      const out = await one(
        doc,
        [
          { role: 'system', content: 'You summarise sections of long documents accurately. Output only the summary.' },
          { role: 'user', content: `Below is section ${n}, "${sec.title}", of the document "${doc.title || doc.name}". Write 2 to 4 plain sentences on what it covers. Keep names, numbers, limits and part numbers exact. Don't add anything that isn't in the text.\n\nTEXT:\n${body}` },
        ],
        400,
      );
      if (out === null) return true; // the cap, or private local mode: the rest waits
      // A model that answers with no words failed this one, as if it hadn't answered.
      if (!out.trim()) throw new Error('no words');
      lib.setSectionSummary(sec.id, out.replace(/^summary:\s*/i, ''));
      failures = 0;
      app.events?.publish({ type: 'library', id: docId });
    } catch {
      if (++failures >= 2) return false;
    }
  }
  const doc = lib.get(docId);
  const done = lib.sections(docId).filter((s) => s.summary);
  if (!doc || !done.length || doc.overview) return true;
  const list = done.map((s) => `- ${s.title}: ${s.summary}`).join('\n').slice(0, 24_000);
  try {
    const out = await one(
      doc,
      [
        { role: 'system', content: 'You summarise long documents accurately. Output only valid JSON.' },
        { role: 'user', content: `Below are the sections of the document "${doc.title || doc.name}", each with a short summary.\n\nAnswer with only this JSON: {"about": "one line saying what this document is (kind, subject, who, when)", "overview": "5 to 8 plain sentences on what the whole document covers, in order"}\n\nSECTIONS:\n${list}` },
      ],
      900,
    );
    if (out === null) return true;
    overviewAsked.add(keyOf(lib, docId));
    const j = parseJsonObject(out);
    const overview = typeof j?.overview === 'string' ? j.overview : out.trim().startsWith('{') ? '' : out;
    lib.setOverview(docId, overview || null, typeof j?.about === 'string' ? j.about : null);
  } catch {
    return false;
  }
  return true;
}
